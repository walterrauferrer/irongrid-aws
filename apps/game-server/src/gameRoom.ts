import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  KILLS_TO_WIN,
  MATCH_DURATION_SECONDS,
  RELOAD_SECONDS,
  RESPAWN_SECONDS,
  SHELL_DAMAGE,
  SHELL_MAX_TTL,
  SHELL_SPEED,
  TANK_MAX_HP,
  TANK_MUZZLE_HEIGHT,
  TANK_MUZZLE_OFFSET,
  TICK_DT,
  TICK_RATE,
  normalizeAngle,
  stepProjectile,
  stepTankMotion,
  type HitEvent,
  type MatchSummary,
  type PlayerInput,
  type ProjectileState,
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
};

export class GameRoom {
  public readonly roomId: string;
  public readonly name: string;
  public readonly maxPerTeam: number;
  public readonly createdAt: number = Date.now();
  public status: 'waiting' | 'playing' | 'finished' = 'waiting';

  private readonly clients = new Map<string, ConnectedPlayer>();
  private readonly tanks = new Map<string, TankState>();
  private readonly inputs = new Map<string, PlayerInput>();
  private projectiles: ProjectileState[] = [];

  private tickCount = 0;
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
    maxPerTeam: number,
    withBot: boolean,
    onChange: () => void
  ) {
    this.roomId = roomId;
    this.name = name;
    this.maxPerTeam = maxPerTeam;
    this.onChange = onChange;

    if (withBot) {
      this.spawnBot('orange');
    }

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

    // Count humans per team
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

    // Hot-swap a bot on this team if team is already at max capacity
    const teamTanks = [...this.tanks.values()].filter((t) => t.team === team);
    if (teamTanks.length >= this.maxPerTeam) {
      const botToReplace = teamTanks.find((t) => t.isBot);
      if (botToReplace) {
        this.tanks.delete(botToReplace.id);
        this.inputs.delete(botToReplace.id);
      }
    }

    const spawn = this.getSpawnPoint(team, teamTanks.length);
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
      alive: true,
      respawnRemaining: 0,
      kills: 0,
      deaths: 0,
      isBot: false,
    };

    this.clients.set(player.id, player);
    this.tanks.set(player.id, tank);
    this.inputs.set(player.id, { ...DEFAULT_INPUT, turretYaw: spawn.yaw });
    this.lastHumanTime = Date.now();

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

  private spawnBot(team: Team): void {
    const botId = `bot-${crypto.randomBytes(3).toString('hex')}`;
    const spawn = this.getSpawnPoint(team, 0);
    const bot: TankState = {
      id: botId,
      name: 'Bot-Alfa',
      team,
      x: spawn.x,
      z: spawn.z,
      bodyYaw: spawn.yaw,
      turretYaw: spawn.yaw,
      barrelPitch: 0,
      hp: TANK_MAX_HP,
      maxHp: TANK_MAX_HP,
      reloadRemaining: 0.5,
      alive: true,
      respawnRemaining: 0,
      kills: 0,
      deaths: 0,
      isBot: true,
    };
    this.tanks.set(botId, bot);
  }

  private getSpawnPoint(team: Team, slotIndex: number): { x: number; z: number; yaw: number } {
    const laneOffset = ((slotIndex % 7) - 3) * 6;
    const clampedX = Math.max(-34, Math.min(34, slotIndex === 0 ? 0 : laneOffset));
    if (team === 'blue') {
      return { x: clampedX, z: 32, yaw: Math.PI };
    }
    return { x: clampedX, z: -32, yaw: 0 };
  }

  private computeBotInput(bot: TankState): PlayerInput {
    // Simple sparring AI: strafe around center cover, aim at nearest live enemy
    let target: TankState | null = null;
    let bestDistSq = Infinity;
    for (const other of this.tanks.values()) {
      if (!other.alive || other.team === bot.team) continue;
      const dx = other.x - bot.x;
      const dz = other.z - bot.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        target = other;
      }
    }

    const patrolPhase = Math.sin(this.tickCount * 0.025);
    const desiredX = patrolPhase * 22;
    const desiredZ = bot.team === 'orange' ? -18 : 18;
    const toPatrolYaw = Math.atan2(desiredX - bot.x, desiredZ - bot.z);
    const yawDiff = normalizeAngle(toPatrolYaw - bot.bodyYaw);

    let turretYaw = bot.turretYaw;
    let barrelPitch = 0.02;
    let fire = false;

    if (target) {
      const dx = target.x - bot.x;
      const dz = target.z - bot.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      turretYaw = Math.atan2(dx, dz);
      // Simple ballistic elevation compensation
      barrelPitch = Math.min(0.28, (dist / SHELL_SPEED) * 0.14);
      const aimError = Math.abs(normalizeAngle(turretYaw - bot.turretYaw));
      fire = aimError < 0.18 && bot.reloadRemaining <= 0 && dist < 72;
    }

    return {
      seq: this.tickCount,
      throttle: 0.55,
      turn: Math.abs(yawDiff) > 0.15 ? Math.sign(yawDiff) * 0.7 : 0,
      turretYaw,
      barrelPitch,
      fire,
    };
  }

  private tick(): void {
    this.tickCount++;
    const events: HitEvent[] = [];

    if (this.status === 'playing') {
      this.timeRemaining = Math.max(0, this.timeRemaining - TICK_DT);
    }

    const tankList = [...this.tanks.values()];

    // Step tanks
    for (const tank of tankList) {
      if (!tank.alive) {
        tank.respawnRemaining = Math.max(0, tank.respawnRemaining - TICK_DT);
        if (tank.respawnRemaining <= 0 && this.status !== 'finished') {
          const sp = this.getSpawnPoint(tank.team, Math.floor(Math.random() * 3));
          tank.x = sp.x;
          tank.z = sp.z;
          tank.bodyYaw = sp.yaw;
          tank.turretYaw = sp.yaw;
          tank.barrelPitch = 0;
          tank.hp = tank.maxHp;
          tank.reloadRemaining = 0.5;
          tank.alive = true;
        }
        continue;
      }

      if (tank.reloadRemaining > 0) {
        tank.reloadRemaining = Math.max(0, tank.reloadRemaining - TICK_DT);
      }

      const input = tank.isBot
        ? this.computeBotInput(tank)
        : (this.inputs.get(tank.id) ?? DEFAULT_INPUT);

      stepTankMotion(tank, input, TICK_DT);

      if (input.fire && tank.reloadRemaining <= 0 && this.status !== 'finished') {
        tank.reloadRemaining = RELOAD_SECONDS;
        const cosPitch = Math.cos(tank.barrelPitch);
        const dirX = Math.sin(tank.turretYaw) * cosPitch;
        const dirY = Math.sin(tank.barrelPitch);
        const dirZ = Math.cos(tank.turretYaw) * cosPitch;

        this.projectiles.push({
          id: `p-${this.tickCount}-${crypto.randomBytes(2).toString('hex')}`,
          ownerId: tank.id,
          team: tank.team,
          x: tank.x + Math.sin(tank.turretYaw) * TANK_MUZZLE_OFFSET,
          y: TANK_MUZZLE_HEIGHT + Math.sin(tank.barrelPitch) * 1.4,
          z: tank.z + Math.cos(tank.turretYaw) * TANK_MUZZLE_OFFSET,
          vx: dirX * SHELL_SPEED,
          vy: dirY * SHELL_SPEED,
          vz: dirZ * SHELL_SPEED,
          ttl: SHELL_MAX_TTL,
        });
      }
    }

    // Step projectiles
    const survivingProjectiles: ProjectileState[] = [];
    for (const proj of this.projectiles) {
      const res = stepProjectile(proj, tankList, TICK_DT);
      if (res.hit === 'none') {
        if (proj.ttl > 0) {
          survivingProjectiles.push(proj);
        }
        continue;
      }

      if (res.hit === 'tank' && res.target) {
        const target = res.target;
        target.hp = Math.max(0, target.hp - SHELL_DAMAGE);
        const destroyed = target.hp <= 0;

        if (destroyed) {
          target.alive = false;
          target.deaths += 1;
          target.respawnRemaining = RESPAWN_SECONDS;
          const attacker = this.tanks.get(proj.ownerId);
          if (attacker) {
            attacker.kills += 1;
          }
          if (proj.team === 'blue') this.blueScore += 1;
          else this.orangeScore += 1;
        }

        events.push({
          projectileId: proj.id,
          x: proj.x,
          y: proj.y,
          z: proj.z,
          kind: 'tank',
          targetId: target.id,
          attackerId: proj.ownerId,
          damage: SHELL_DAMAGE,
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

    // Broadcast authoritative snapshot
    const stateMsg: ServerMessage = {
      type: 'state',
      tick: this.tickCount,
      serverTime: Date.now(),
      status: this.status,
      timeRemaining: Math.ceil(this.timeRemaining),
      blueScore: this.blueScore,
      orangeScore: this.orangeScore,
      tanks: tankList,
      projectiles: this.projectiles,
      events,
    };
    this.broadcast(stateMsg);

    // Check match end condition
    if (
      this.status === 'playing' &&
      (this.blueScore >= KILLS_TO_WIN ||
        this.orangeScore >= KILLS_TO_WIN ||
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
