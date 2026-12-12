import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  KILLS_TO_WIN_1V1,
  KILLS_TO_WIN_2V2,
  KILLS_TO_WIN_7V7,
  MATCH_DURATION_SECONDS,
  MODULE_AUTO_REPAIR_SECONDS,
  RELOAD_SECONDS,
  REPAIR_KIT_COOLDOWN_SECONDS,
  RESPAWN_SECONDS,
  SHELL_GRAVITY,
  SHELL_MAX_TTL,
  SHELL_SPEED,
  TANK_MAX_HP,
  TANK_MUZZLE_HEIGHT,
  TANK_MUZZLE_OFFSET,
  TICK_DT,
  TICK_RATE,
  clamp,
  createHealthyModules,
  normalizeAngle,
  pointInsideObstacle,
  resolveArmorImpact,
  stepProjectile,
  stepTankMotion,
  type HitEvent,
  type MatchSummary,
  type ModuleName,
  type PlayerInput,
  type ProjectileState,
  type RoomMode,
  type RoomSummary,
  type ServerMessage,
  type TankState,
  type Team,
} from '@irongrid/shared';
import { reportMatchEnded } from './awsReporter.js';

export interface ConnectedPlayer {
  readonly id: string;
  readonly name: string;
  readonly ws: WebSocket;
}

const DEFAULT_INPUT: PlayerInput = {
  seq: 0,
  throttle: 0,
  turn: 0,
  turretYaw: 0,
  barrelPitch: 0,
  fire: false,
  repair: false,
};

const BOT_NAMES = ['Bot-Tiger', 'Bot-Panther', 'Bot-Sherman', 'Bot-T34', 'Bot-Leopard', 'Bot-KV1', 'Bot-IS3', 'Bot-Centurion', 'Bot-Abrams', 'Bot-Merkava', 'Bot-Maus', 'Bot-Cromwell', 'Bot-Patton', 'Bot-Walker'];

export function maxPerTeamForMode(mode: RoomMode): number {
  if (mode === '7v7') return 7;
  if (mode === '2v2') return 2;
  return 1;
}

function killsToWinForMode(mode: RoomMode): number {
  if (mode === '7v7') return KILLS_TO_WIN_7V7;
  if (mode === '2v2') return KILLS_TO_WIN_2V2;
  return KILLS_TO_WIN_1V1;
}

export class GameRoom {
  public readonly roomId: string;
  public readonly name: string;
  public readonly mode: RoomMode;
  public readonly maxPerTeam: number;
  public readonly fillBots: boolean;
  public readonly killsToWin: number;
  public readonly createdAt: number = Date.now();
  public status: 'waiting' | 'playing' | 'finished' = 'waiting';

  private readonly clients = new Map<string, ConnectedPlayer>();
  private readonly tanks = new Map<string, TankState>();
  private readonly inputs = new Map<string, PlayerInput>();
  private readonly botLanes = new Map<string, number>();
  private projectiles: ProjectileState[] = [];

  private tickCount = 0;
  private botCounter = 0;
  private timeRemaining = MATCH_DURATION_SECONDS;
  private blueScore = 0;
  private orangeScore = 0;
  private matchStartTime = 0;
  private lastHumanTime = Date.now();
  private loopHandle: ReturnType<typeof setInterval> | null = null;
  private readonly onChange: () => void;

  constructor(
    roomId: string,
    name: string,
    mode: RoomMode,
    fillBots: boolean,
    onChange: () => void
  ) {
    this.roomId = roomId;
    this.name = name;
    this.mode = mode;
    this.maxPerTeam = maxPerTeamForMode(mode);
    this.killsToWin = killsToWinForMode(mode);
    this.fillBots = fillBots;
    this.onChange = onChange;

    this.loopHandle = setInterval(() => this.tick(), 1000 / TICK_RATE);
  }

  public get humanCount(): number {
    return this.clients.size;
  }

  public isEmptyForTooLong(now: number, graceMs = 25_000): boolean {
    return this.clients.size === 0 && now - this.lastHumanTime > graceMs;
  }

  public getSummary(): RoomSummary {
    let blueCount = 0;
    let orangeCount = 0;
    for (const tank of this.tanks.values()) {
      if (tank.team === 'blue') blueCount++;
      else orangeCount++;
    }
    return {
      roomId: this.roomId,
      name: this.name,
      mode: this.mode,
      maxPerTeam: this.maxPerTeam,
      blueCount,
      orangeCount,
      humanCount: this.clients.size,
      status: this.status,
      createdAt: this.createdAt,
    };
  }

  public addPlayer(player: ConnectedPlayer): Team | null {
    if (this.status === 'finished') return null;

    let blueHumans = 0;
    let orangeHumans = 0;
    for (const t of this.tanks.values()) {
      if (!t.isBot) {
        if (t.team === 'blue') blueHumans++;
        else orangeHumans++;
      }
    }

    let team: Team | null = null;
    if (blueHumans < this.maxPerTeam && blueHumans <= orangeHumans) {
      team = 'blue';
    } else if (orangeHumans < this.maxPerTeam) {
      team = 'orange';
    } else if (blueHumans < this.maxPerTeam) {
      team = 'blue';
    }

    if (!team) return null;

    // Hot-swap a bot on this team if team is already full
    const teamTanks = [...this.tanks.values()].filter((t) => t.team === team);
    if (teamTanks.length >= this.maxPerTeam) {
      const botToReplace = teamTanks.find((t) => t.isBot);
      if (botToReplace) {
        this.tanks.delete(botToReplace.id);
        this.inputs.delete(botToReplace.id);
        this.botLanes.delete(botToReplace.id);
      }
    }

    const slot = [...this.tanks.values()].filter((t) => t.team === team).length;
    const spawn = this.getSpawnPoint(team, slot);
    const tank: TankState = {
      id: player.id,
      name: player.name,
      team,
      x: spawn.x,
      z: spawn.z,
      bodyYaw: spawn.yaw,
      turretYaw: spawn.yaw,
      barrelPitch: 0,
      hp: TANK_MAX_HP,
      maxHp: TANK_MAX_HP,
      reloadRemaining: 0,
      reloadTotal: RELOAD_SECONDS,
      repairKitCooldown: 0,
      modules: createHealthyModules(),
      alive: true,
      respawnRemaining: 0,
      kills: 0,
      deaths: 0,
      damageDealt: 0,
      bounces: 0,
      isBot: false,
    };

    this.clients.set(player.id, player);
    this.tanks.set(player.id, tank);
    this.inputs.set(player.id, { ...DEFAULT_INPUT, turretYaw: spawn.yaw });
    this.lastHumanTime = Date.now();

    if (this.fillBots) {
      this.ensureBotsFilled();
    }

    if (this.status === 'waiting' && this.tanks.size >= 2) {
      this.status = 'playing';
      this.matchStartTime = Date.now();
    }

    this.onChange();
    return team;
  }

  public removePlayer(playerId: string): void {
    this.clients.delete(playerId);
    this.tanks.delete(playerId);
    this.inputs.delete(playerId);
    this.lastHumanTime = Date.now();

    if (this.fillBots && this.clients.size > 0 && this.status !== 'finished') {
      this.ensureBotsFilled();
    }
    this.onChange();
  }

  public setInput(playerId: string, input: PlayerInput): void {
    if (!this.tanks.has(playerId)) return;
    this.inputs.set(playerId, input);
  }

  public dispose(): void {
    if (this.loopHandle) {
      clearInterval(this.loopHandle);
      this.loopHandle = null;
    }
  }

  private ensureBotsFilled(): void {
    for (const team of ['blue', 'orange'] as const) {
      let count = [...this.tanks.values()].filter((t) => t.team === team).length;
      while (count < this.maxPerTeam) {
        this.spawnBot(team, count);
        count++;
      }
    }
  }

  private spawnBot(team: Team, slotIndex: number): void {
    const botId = `bot-${crypto.randomBytes(3).toString('hex')}`;
    const name = BOT_NAMES[this.botCounter++ % BOT_NAMES.length];
    const spawn = this.getSpawnPoint(team, slotIndex);
    const bot: TankState = {
      id: botId,
      name,
      team,
      x: spawn.x,
      z: spawn.z,
      bodyYaw: spawn.yaw,
      turretYaw: spawn.yaw,
      barrelPitch: 0,
      hp: TANK_MAX_HP,
      maxHp: TANK_MAX_HP,
      reloadRemaining: 0.8 + Math.random() * 0.8,
      reloadTotal: RELOAD_SECONDS,
      repairKitCooldown: 0,
      modules: createHealthyModules(),
      alive: true,
      respawnRemaining: 0,
      kills: 0,
      deaths: 0,
      damageDealt: 0,
      bounces: 0,
      isBot: true,
    };
    this.tanks.set(botId, bot);
    // Assign flank lane (-1 west, 0 center, +1 east)
    const lanes = [-1, 1, 0];
    this.botLanes.set(botId, lanes[slotIndex % lanes.length]);
  }

  private getSpawnPoint(team: Team, slotIndex: number): { x: number; z: number; yaw: number } {
    const offsets = [-20, 20, -36, 36, -10, 10, 0];
    const x = offsets[slotIndex % offsets.length];
    if (team === 'blue') {
      return { x, z: 54, yaw: Math.PI };
    }
    return { x, z: -54, yaw: 0 };
  }

  private hasLineOfSight(x1: number, z1: number, x2: number, z2: number): boolean {
    const steps = 12;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const px = x1 + (x2 - x1) * t;
      const pz = z1 + (z2 - z1) * t;
      if (pointInsideObstacle(px, TANK_MUZZLE_HEIGHT, pz)) {
        return false;
      }
    }
    return true;
  }

  private computeBotInput(bot: TankState): PlayerInput {
    let target: TankState | null = null;
    let bestScore = Infinity;

    for (const other of this.tanks.values()) {
      if (!other.alive || other.team === bot.team) continue;
      const dist = Math.hypot(other.x - bot.x, other.z - bot.z);
      const losBonus = this.hasLineOfSight(bot.x, bot.z, other.x, other.z) ? 0 : 40;
      const score = dist + losBonus;
      if (score < bestScore) {
        bestScore = score;
        target = other;
      }
    }

    const lane = this.botLanes.get(bot.id) ?? 0;
    const wave = Math.sin(this.tickCount * 0.018 + lane * 2.1);
    let goalX = lane === 0 ? wave * 24 : lane * (24 + wave * 14);
    let goalZ = bot.team === 'orange' ? -24 + Math.cos(this.tickCount * 0.015) * 16 : 24 - Math.cos(this.tickCount * 0.015) * 16;

    if (target) {
      const distToTarget = Math.hypot(target.x - bot.x, target.z - bot.z);
      if (distToTarget > 48) {
        goalX = target.x * 0.5 + goalX * 0.5;
        goalZ = target.z * 0.5 + goalZ * 0.5;
      }
    }

    // Obstacle avoidance probe 6m ahead
    const probeX = bot.x + Math.sin(bot.bodyYaw) * 6.5;
    const probeZ = bot.z + Math.cos(bot.bodyYaw) * 6.5;
    const blockedAhead = pointInsideObstacle(probeX, 1.0, probeZ);

    const desiredYaw = Math.atan2(goalX - bot.x, goalZ - bot.z);
    const yawDiff = normalizeAngle(desiredYaw - bot.bodyYaw);

    let throttle = blockedAhead ? -0.45 : 0.72;
    let turn = blockedAhead ? 0.95 : Math.abs(yawDiff) > 0.14 ? Math.sign(yawDiff) * 0.85 : 0;

    let turretYaw = bot.turretYaw;
    let barrelPitch = 0.03;
    let fire = false;

    if (target) {
      const dx = target.x - bot.x;
      const dz = target.z - bot.z;
      const dist = Math.hypot(dx, dz);
      turretYaw = Math.atan2(dx, dz);
      barrelPitch = clamp(
        Math.asin(clamp((dist * SHELL_GRAVITY) / (SHELL_SPEED * SHELL_SPEED * 2), 0, 0.35)),
        -0.08,
        0.32
      );
      const aimError = Math.abs(normalizeAngle(turretYaw - bot.turretYaw));
      const hasLos = this.hasLineOfSight(bot.x, bot.z, target.x, target.z);
      if (hasLos && dist < 44) {
        // Angle hull slightly (~30 deg) while engaging to encourage ricochets!
        const angleHullTarget = normalizeAngle(turretYaw + 0.55);
        const hullErr = normalizeAngle(angleHullTarget - bot.bodyYaw);
        throttle = 0.15;
        turn = Math.abs(hullErr) > 0.12 ? Math.sign(hullErr) * 0.65 : 0;
      }
      fire = hasLos && aimError < 0.14 && bot.reloadRemaining <= 0 && dist < 82;
    }

    const needRepair =
      bot.modules.tracks === 'broken' ||
      bot.modules.gun === 'broken' ||
      bot.modules.engine === 'broken';

    return {
      seq: this.tickCount,
      throttle,
      turn,
      turretYaw,
      barrelPitch,
      fire,
      repair: needRepair && bot.repairKitCooldown <= 0,
    };
  }

  private applyModuleDamage(tank: TankState, mod: ModuleName, severe: boolean): void {
    const m = tank.modules;
    if (mod === 'tracks') {
      m.tracks = severe || m.tracks === 'damaged' ? 'broken' : 'damaged';
      m.tracksTimer = m.tracks === 'broken' ? 3.8 : MODULE_AUTO_REPAIR_SECONDS;
    } else if (mod === 'engine') {
      m.engine = severe || m.engine === 'damaged' ? 'broken' : 'damaged';
      m.engineTimer = MODULE_AUTO_REPAIR_SECONDS;
    } else if (mod === 'gun') {
      m.gun = severe || m.gun === 'damaged' ? 'broken' : 'damaged';
      m.gunTimer = MODULE_AUTO_REPAIR_SECONDS;
    } else if (mod === 'turret') {
      m.turret = severe || m.turret === 'damaged' ? 'broken' : 'damaged';
      m.turretTimer = MODULE_AUTO_REPAIR_SECONDS;
    }
  }

  private stepModuleTimers(tank: TankState): void {
    const m = tank.modules;
    if (m.tracks !== 'ok') {
      m.tracksTimer = Math.max(0, m.tracksTimer - TICK_DT);
      if (m.tracksTimer <= 0) m.tracks = 'ok';
    }
    if (m.engine !== 'ok') {
      m.engineTimer = Math.max(0, m.engineTimer - TICK_DT);
      if (m.engineTimer <= 0) m.engine = 'ok';
    }
    if (m.gun !== 'ok') {
      m.gunTimer = Math.max(0, m.gunTimer - TICK_DT);
      if (m.gunTimer <= 0) m.gun = 'ok';
    }
    if (m.turret !== 'ok') {
      m.turretTimer = Math.max(0, m.turretTimer - TICK_DT);
      if (m.turretTimer <= 0) m.turret = 'ok';
    }
    if (tank.repairKitCooldown > 0) {
      tank.repairKitCooldown = Math.max(0, tank.repairKitCooldown - TICK_DT);
    }
  }

  private useRepairKit(tank: TankState): void {
    if (tank.repairKitCooldown > 0) return;
    const m = tank.modules;
    const anyDamaged =
      m.tracks !== 'ok' || m.engine !== 'ok' || m.gun !== 'ok' || m.turret !== 'ok';
    if (!anyDamaged) return;

    tank.modules = createHealthyModules();
    tank.repairKitCooldown = REPAIR_KIT_COOLDOWN_SECONDS;
  }

  private tick(): void {
    this.tickCount++;
    const events: HitEvent[] = [];

    if (this.status === 'playing') {
      this.timeRemaining = Math.max(0, this.timeRemaining - TICK_DT);
    }

    const tankList = [...this.tanks.values()];

    for (const tank of tankList) {
      if (!tank.alive) {
        tank.respawnRemaining = Math.max(0, tank.respawnRemaining - TICK_DT);
        if (tank.respawnRemaining <= 0 && this.status !== 'finished') {
          const sp = this.getSpawnPoint(tank.team, Math.floor(Math.random() * 5));
          tank.x = sp.x;
          tank.z = sp.z;
          tank.bodyYaw = sp.yaw;
          tank.turretYaw = sp.yaw;
          tank.barrelPitch = 0;
          tank.hp = tank.maxHp;
          tank.reloadRemaining = 0.6;
          tank.reloadTotal = RELOAD_SECONDS;
          tank.modules = createHealthyModules();
          tank.alive = true;
        }
        continue;
      }

      this.stepModuleTimers(tank);

      if (tank.reloadRemaining > 0) {
        tank.reloadRemaining = Math.max(0, tank.reloadRemaining - TICK_DT);
      }

      const input = tank.isBot
        ? this.computeBotInput(tank)
        : (this.inputs.get(tank.id) ?? DEFAULT_INPUT);

      if (input.repair) {
        this.useRepairKit(tank);
      }

      stepTankMotion(tank, input, TICK_DT);

      if (input.fire && tank.reloadRemaining <= 0 && this.status !== 'finished') {
        const gunReloadMult =
          tank.modules.gun === 'broken' ? 1.85 : tank.modules.gun === 'damaged' ? 1.45 : 1;
        const reloadTime = RELOAD_SECONDS * gunReloadMult;
        tank.reloadTotal = reloadTime;
        tank.reloadRemaining = reloadTime;

        // Damaged gun introduces slight inaccuracy spread
        const spread =
          tank.modules.gun === 'broken' ? 0.065 : tank.modules.gun === 'damaged' ? 0.03 : 0.004;
        const yawJitter = (Math.random() - 0.5) * spread;
        const pitchJitter = (Math.random() - 0.5) * spread * 0.6;
        const fireYaw = tank.turretYaw + yawJitter;
        const firePitch = tank.barrelPitch + pitchJitter;

        const cosPitch = Math.cos(firePitch);
        const dirX = Math.sin(fireYaw) * cosPitch;
        const dirY = Math.sin(firePitch);
        const dirZ = Math.cos(fireYaw) * cosPitch;

        this.projectiles.push({
          id: `p-${this.tickCount}-${crypto.randomBytes(2).toString('hex')}`,
          ownerId: tank.id,
          team: tank.team,
          x: tank.x + Math.sin(fireYaw) * TANK_MUZZLE_OFFSET,
          y: TANK_MUZZLE_HEIGHT + Math.sin(firePitch) * 1.4,
          z: tank.z + Math.cos(fireYaw) * TANK_MUZZLE_OFFSET,
          vx: dirX * SHELL_SPEED,
          vy: dirY * SHELL_SPEED,
          vz: dirZ * SHELL_SPEED,
          ttl: SHELL_MAX_TTL,
          bounced: false,
          distanceTraveled: 0,
        });
      }
    }

    // Step projectiles with armor, ricochet, track absorption & module damage
    const survivingProjectiles: ProjectileState[] = [];
    for (const proj of this.projectiles) {
      const res = stepProjectile(proj, tankList, TICK_DT);
      if (res.hit === 'none') {
        if (proj.ttl > 0) survivingProjectiles.push(proj);
        continue;
      }

      if (res.hit === 'tank' && res.target) {
        const target = res.target;
        const armor = resolveArmorImpact(proj, target);

        if (armor.outcome === 'ricochet') {
          target.bounces += 1;
          proj.bounced = true;
          proj.vx = armor.ricochetVx ?? -proj.vx * 0.5;
          proj.vy = armor.ricochetVy ?? 8;
          proj.vz = armor.ricochetVz ?? -proj.vz * 0.5;
          // Nudge deflected shell outside target hitbox so it flies away visibly
          proj.x += proj.vx * 0.06;
          proj.y += Math.max(0.4, proj.vy * 0.06);
          proj.z += proj.vz * 0.06;
          proj.ttl = Math.min(proj.ttl, 1.4);
          survivingProjectiles.push(proj);

          events.push({
            projectileId: proj.id,
            x: proj.x,
            y: proj.y,
            z: proj.z,
            kind: 'tank',
            outcome: 'ricochet',
            zone: armor.zone,
            targetId: target.id,
            attackerId: proj.ownerId,
            damage: 0,
            destroyed: false,
          });
          continue;
        }

        if (armor.outcome === 'non_pen') {
          target.bounces += 1;
          events.push({
            projectileId: proj.id,
            x: proj.x,
            y: proj.y,
            z: proj.z,
            kind: 'tank',
            outcome: 'non_pen',
            zone: armor.zone,
            targetId: target.id,
            attackerId: proj.ownerId,
            damage: 0,
            destroyed: false,
          });
          continue;
        }

        if (armor.outcome === 'absorbed') {
          if (armor.damagedModule) {
            this.applyModuleDamage(target, armor.damagedModule, true);
          }
          events.push({
            projectileId: proj.id,
            x: proj.x,
            y: proj.y,
            z: proj.z,
            kind: 'tank',
            outcome: 'absorbed',
            zone: armor.zone,
            damagedModule: armor.damagedModule,
            targetId: target.id,
            attackerId: proj.ownerId,
            damage: 0,
            destroyed: false,
          });
          continue;
        }

        // Penetration or Critical hit
        target.hp = Math.max(0, target.hp - armor.damage);
        if (armor.damagedModule) {
          this.applyModuleDamage(target, armor.damagedModule, armor.outcome === 'critical');
        }
        const attacker = this.tanks.get(proj.ownerId);
        if (attacker) {
          attacker.damageDealt += armor.damage;
        }

        const destroyed = target.hp <= 0;
        if (destroyed) {
          target.alive = false;
          target.deaths += 1;
          target.respawnRemaining = RESPAWN_SECONDS;
          if (attacker) attacker.kills += 1;
          if (proj.team === 'blue') this.blueScore += 1;
          else this.orangeScore += 1;
        }

        events.push({
          projectileId: proj.id,
          x: proj.x,
          y: proj.y,
          z: proj.z,
          kind: 'tank',
          outcome: armor.outcome,
          zone: armor.zone,
          damagedModule: armor.damagedModule,
          targetId: target.id,
          attackerId: proj.ownerId,
          damage: armor.damage,
          destroyed,
        });
      } else {
        events.push({
          projectileId: proj.id,
          x: proj.x,
          y: proj.y,
          z: proj.z,
          kind: res.hit === 'obstacle' ? 'obstacle' : 'ground',
        });
      }
    }
    this.projectiles = survivingProjectiles;

    const stateMsg: ServerMessage = {
      type: 'state',
      tick: this.tickCount,
      serverTime: Date.now(),
      status: this.status,
      timeRemaining: Math.ceil(this.timeRemaining),
      killsToWin: this.killsToWin,
      blueScore: this.blueScore,
      orangeScore: this.orangeScore,
      tanks: tankList,
      projectiles: this.projectiles,
      events,
    };
    this.broadcast(stateMsg);

    if (
      this.status === 'playing' &&
      (this.blueScore >= this.killsToWin ||
        this.orangeScore >= this.killsToWin ||
        this.timeRemaining <= 0)
    ) {
      this.finishMatch();
    }
  }

  private finishMatch(): void {
    this.status = 'finished';
    const winner: Team | 'draw' =
      this.blueScore > this.orangeScore
        ? 'blue'
        : this.orangeScore > this.blueScore
          ? 'orange'
          : 'draw';

    const durationSeconds = this.matchStartTime
      ? Math.max(1, Math.round((Date.now() - this.matchStartTime) / 1000))
      : 0;

    const summary: MatchSummary = {
      roomId: this.roomId,
      mode: this.mode,
      winner,
      blueScore: this.blueScore,
      orangeScore: this.orangeScore,
      durationSeconds,
      players: [...this.tanks.values()].map((t) => ({
        id: t.id,
        name: t.name,
        team: t.team,
        kills: t.kills,
        deaths: t.deaths,
        damageDealt: t.damageDealt,
        bounces: t.bounces,
        isBot: t.isBot,
      })),
    };

    this.broadcast({ type: 'match_ended', summary });
    this.onChange();
    void reportMatchEnded(summary);
  }

  private broadcast(msg: ServerMessage): void {
    const payload = JSON.stringify(msg);
    for (const client of this.clients.values()) {
      if (client.ws.readyState === client.ws.OPEN) {
        client.ws.send(payload);
      }
    }
  }
}
