import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  CAPTURE_KILL_BONUS,
  COUNTDOWN_SECONDS,
  ENGINE_BROKEN_REPAIR_SECONDS,
  FLAG_CAPTURE_SPEED,
  FLAG_POINTS_PER_SECOND,
  MAPS,
  MATCH_DURATION_SECONDS,
  MODULE_AUTO_REPAIR_SECONDS,
  MODULE_MAX_HP,
  REPAIR_KIT_COOLDOWN_SECONDS,
  RESPAWN_SECONDS,
  SHELL_MAX_TTL,
  SPAWN_PROTECTION_SECONDS,
  TANK_CLASSES,
  TICK_DT,
  TICK_RATE,
  TRACKS_BROKEN_REPAIR_SECONDS,
  clamp,
  createHealthyModules,
  getEffectiveMatchRules,
  getEffectiveRocketSpec,
  getEffectiveTankSpec,
  getTerrainHeight,
  normalizeAngle,
  pointInsideObstacle,
  resolveArmorImpact,
  resolveTankCollisions,
  resolveTankToTankCollisions,
  stepProjectile,
  stepTankMotion,
  type ChatMessage,
  type FlagState,
  type GameType,
  type HitEvent,
  type MapDefinition,
  type MapId,
  type MatchLength,
  type MatchSummary,
  type ModuleName,
  type PlayerClassContribution,
  type PlayerInput,
  type ProjectileState,
  type RoomMode,
  type RoomStatus,
  type RoomSummary,
  type ServerMessage,
  type TankClass,
  type TankState,
  type Team,
} from '@irongrid/shared';
import { reportMatchEnded } from './awsReporter.js';
import { getBalanceConfig } from './configStore.js';

export interface ConnectedPlayer {
  readonly id: string;
  readonly name: string;
  readonly ws: WebSocket;
}

interface PendingRocketSalvo {
  remaining: number;
  timer: number;
}

interface BotBrain {
  lane: number;
  assignedFlagIdx: number;
  currentTargetId: string | null;
  targetLockTimer: number;
  lastAttackerId: string | null;
  attackerMemoryTimer: number;
  repairDelayTimer: number;
  lastCheckX: number;
  lastCheckZ: number;
  stuckCheckTimer: number;
  unstickTimer: number;
  unstickTurnDir: number;
  aimJitter: number;
}

const DEFAULT_INPUT: PlayerInput = {
  seq: 0,
  throttle: 0,
  turn: 0,
  turretYaw: 0,
  barrelPitch: 0,
  fire: false,
  fireRockets: false,
  repair: false,
};

const ALLIES_BOT_NAMES = [
  '[BOT] Miller',
  '[BOT] Carter',
  '[BOT] Jack',
  '[BOT] Ivan',
  '[BOT] Cole',
  '[BOT] Reed',
  '[BOT] Mason',
  '[BOT] Grant',
];
const AXIS_BOT_NAMES = [
  '[BOT] Klaus',
  '[BOT] Otto',
  '[BOT] Hans',
  '[BOT] Erwin',
  '[BOT] Viktor',
  '[BOT] Max',
  '[BOT] Fritz',
  '[BOT] Lukas',
];
const ALL_TANK_CLASSES: readonly TankClass[] = ['light', 'medium', 'heavy', 'td'];

function pickRandomTankClass(previous?: TankClass): TankClass {
  // 75% chance to switch to a different class on respawn so matches stay varied and lively!
  if (previous && Math.random() < 0.75) {
    const others = ALL_TANK_CLASSES.filter((c) => c !== previous);
    return others[Math.floor(Math.random() * others.length)];
  }
  return ALL_TANK_CLASSES[Math.floor(Math.random() * ALL_TANK_CLASSES.length)];
}

export function maxPerTeamForMode(mode: RoomMode): number {
  if (mode === '7v7') return 7;
  if (mode === '5v5') return 5;
  if (mode === '2v2') return 2;
  return 1;
}

function lengthMultiplier(matchLength: MatchLength): number {
  if (matchLength === 'war') return 4;
  if (matchLength === 'battle') return 2;
  return 1;
}

function scoreToWinForRoom(
  mode: RoomMode,
  gameType: GameType,
  matchLength: MatchLength
): number {
  const rules = getEffectiveMatchRules(getBalanceConfig());
  const mult = lengthMultiplier(matchLength);
  if (gameType === 'capture') return rules.capturePointsBase * mult;
  if (mode === '7v7') return rules.kills7v7 * mult;
  if (mode === '5v5') return rules.kills5v5 * mult;
  if (mode === '2v2') return rules.kills2v2 * mult;
  return rules.kills1v1 * mult;
}

export class GameRoom {
  public readonly roomId: string;
  public readonly name: string;
  public readonly mode: RoomMode;
  public readonly matchLength: MatchLength;
  public readonly gameType: GameType;
  public readonly mapId: MapId;
  public readonly map: MapDefinition;
  public readonly maxPerTeam: number;
  public readonly fillBots: boolean;
  public readonly waitInLobby: boolean;
  public hostId: string;
  public readonly scoreToWin: number;
  public readonly createdAt: number = Date.now();
  public status: RoomStatus = 'waiting';

  private readonly clients = new Map<string, ConnectedPlayer>();
  private readonly tanks = new Map<string, TankState>();
  private readonly inputs = new Map<string, PlayerInput>();
  private readonly botBrains = new Map<string, BotBrain>();
  private readonly rocketSalvos = new Map<string, PendingRocketSalvo>();
  private readonly playerClassStats = new Map<
    string,
    Partial<Record<TankClass, PlayerClassContribution>>
  >();
  private readonly flags: FlagState[];
  private readonly chatHistory: ChatMessage[] = [];
  private projectiles: ProjectileState[] = [];

  private tickCount = 0;
  private botCounter = 0;
  private countdownRemaining = COUNTDOWN_SECONDS;
  private timeRemaining = MATCH_DURATION_SECONDS;
  private alliesScore = 0;
  private axisScore = 0;
  private matchStartTime = 0;
  private lastHumanTime = Date.now();
  private loopHandle: ReturnType<typeof setInterval> | null = null;
  private readonly onChange: () => void;

  constructor(
    roomId: string,
    name: string,
    mode: RoomMode,
    matchLength: MatchLength,
    gameType: GameType,
    mapId: MapId,
    fillBots: boolean,
    waitInLobby: boolean,
    hostId: string,
    onChange: () => void
  ) {
    this.roomId = roomId;
    this.name = name;
    this.mode = mode;
    this.matchLength = matchLength;
    this.gameType = gameType;
    this.mapId = mapId;
    this.map = MAPS[mapId];
    this.maxPerTeam = maxPerTeamForMode(mode);
    this.scoreToWin = scoreToWinForRoom(mode, gameType, matchLength);
    this.timeRemaining =
      getEffectiveMatchRules(getBalanceConfig()).blitzDurationSec * lengthMultiplier(matchLength);
    this.fillBots = fillBots;
    this.waitInLobby = waitInLobby;
    this.hostId = hostId;
    this.status = waitInLobby ? 'staging' : 'waiting';
    this.onChange = onChange;

    this.flags = this.map.flags.map((f) => ({
      id: f.id,
      label: f.label,
      x: f.x,
      z: f.z,
      radius: f.radius,
      owner: null,
      captureProgress: 0,
      contested: false,
    }));

    this.loopHandle = setInterval(() => {
      try {
        this.tick();
      } catch (err) {
        console.error(
          JSON.stringify({
            event: 'room_tick_error',
            roomId: this.roomId,
            error: (err as Error).message,
          })
        );
      }
    }, 1000 / TICK_RATE);
  }

  public get humanCount(): number {
    return this.clients.size;
  }

  public isEmptyForTooLong(now: number, graceMs = 25_000): boolean {
    return this.clients.size === 0 && now - this.lastHumanTime > graceMs;
  }

  public getSummary(): RoomSummary {
    let alliesCount = 0;
    let axisCount = 0;
    for (const tank of this.tanks.values()) {
      if (tank.team === 'allies') alliesCount++;
      else axisCount++;
    }
    return {
      roomId: this.roomId,
      name: this.name,
      mode: this.mode,
      matchLength: this.matchLength,
      gameType: this.gameType,
      mapId: this.mapId,
      maxPerTeam: this.maxPerTeam,
      alliesCount,
      axisCount,
      humanCount: this.clients.size,
      fillBots: this.fillBots,
      waitInLobby: this.waitInLobby,
      hostId: this.hostId,
      status: this.status,
      createdAt: this.createdAt,
    };
  }

  public getHumanCounts(): { allies: number; axis: number; total: number } {
    let allies = 0;
    let axis = 0;
    for (const t of this.tanks.values()) {
      if (!t.isBot) {
        if (t.team === 'allies') allies++;
        else axis++;
      }
    }
    return { allies, axis, total: allies + axis };
  }

  public hasHumanSlot(): boolean {
    if (this.status === 'finished') return false;
    const h = this.getHumanCounts();
    return h.allies < this.maxPerTeam || h.axis < this.maxPerTeam;
  }

  public addPlayer(player: ConnectedPlayer, preferredTeam?: Team): Team | null {
    if (this.status === 'finished') return null;

    const { allies: alliesHumans, axis: axisHumans } = this.getHumanCounts();

    let team: Team | null = null;
    if (preferredTeam === 'allies' && alliesHumans < this.maxPerTeam) {
      // In staging lobby, NEVER auto-balance teams! Only avoid 2v0 stall on auto-start no-bot rooms
      if (
        this.status !== 'staging' &&
        !this.fillBots &&
        alliesHumans >= 1 &&
        axisHumans === 0 &&
        axisHumans < this.maxPerTeam
      ) {
        team = 'axis';
      } else {
        team = 'allies';
      }
    } else if (preferredTeam === 'axis' && axisHumans < this.maxPerTeam) {
      if (
        this.status !== 'staging' &&
        !this.fillBots &&
        axisHumans >= 1 &&
        alliesHumans === 0 &&
        alliesHumans < this.maxPerTeam
      ) {
        team = 'allies';
      } else {
        team = 'axis';
      }
    } else if (alliesHumans < this.maxPerTeam && alliesHumans <= axisHumans) {
      team = 'allies';
    } else if (axisHumans < this.maxPerTeam) {
      team = 'axis';
    } else if (alliesHumans < this.maxPerTeam) {
      team = 'allies';
    }

    if (!team) return null;

    if (!this.hostId || !this.clients.has(this.hostId)) {
      this.hostId = player.id;
    }

    // Hot-swap a bot if team already full
    const teamTanks = [...this.tanks.values()].filter((t) => t.team === team);
    if (teamTanks.length >= this.maxPerTeam) {
      const botToReplace = teamTanks.find((t) => t.isBot);
      if (botToReplace) {
        this.tanks.delete(botToReplace.id);
        this.inputs.delete(botToReplace.id);
        this.botBrains.delete(botToReplace.id);
        this.rocketSalvos.delete(botToReplace.id);
      }
    }

    const slot = [...this.tanks.values()].filter((t) => t.team === team).length;
    const spawn = this.getSpawnPoint(team, slot);
    const defaultClass: TankClass = 'medium';
    const tank = this.createTank(player.id, player.name, team, defaultClass, spawn, false);

    this.clients.set(player.id, player);
    this.tanks.set(player.id, tank);
    this.inputs.set(player.id, { ...DEFAULT_INPUT, turretYaw: spawn.yaw });
    this.lastHumanTime = Date.now();

    if (this.fillBots && this.status !== 'staging') {
      this.ensureBotsFilled();
    }

    this.evaluateMatchStart();
    this.onChange();
    return team;
  }

  public switchTeam(playerId: string): Team | null {
    const tank = this.tanks.get(playerId);
    if (!tank || tank.isBot || this.status === 'finished') return null;
    const targetTeam: Team = tank.team === 'allies' ? 'axis' : 'allies';
    const targetHumans = [...this.tanks.values()].filter(
      (t) => !t.isBot && t.team === targetTeam
    ).length;
    if (targetHumans >= this.maxPerTeam) return null;

    // Make room if a bot occupies the target team
    const targetTanks = [...this.tanks.values()].filter((t) => t.team === targetTeam);
    if (targetTanks.length >= this.maxPerTeam) {
      const botToRemove = targetTanks.find((t) => t.isBot);
      if (botToRemove) {
        this.tanks.delete(botToRemove.id);
        this.inputs.delete(botToRemove.id);
        this.botBrains.delete(botToRemove.id);
        this.rocketSalvos.delete(botToRemove.id);
      }
    }

    tank.team = targetTeam;
    const sp = this.getSpawnPoint(targetTeam, Math.floor(Math.random() * 6));
    tank.x = sp.x;
    tank.z = sp.z;
    tank.bodyYaw = sp.yaw;
    tank.turretYaw = sp.yaw;
    tank.speed = 0;
    tank.spawnProtection = SPAWN_PROTECTION_SECONDS;
    if (this.status === 'playing' && !tank.alive) {
      tank.alive = true;
      tank.respawnRemaining = 0;
      this.applyClassToTank(tank, tank.pendingClass);
    }

    if (this.fillBots && this.status !== 'staging') {
      this.ensureBotsFilled();
    }
    this.onChange();
    return targetTeam;
  }

  public startMatch(playerId: string): boolean {
    if (this.status !== 'staging') return false;
    if (this.hostId && this.clients.has(this.hostId) && playerId !== this.hostId) {
      return false;
    }
    if (this.fillBots) {
      this.ensureBotsFilled();
    }
    this.status = 'waiting';
    this.evaluateMatchStart();
    this.onChange();
    return true;
  }

  public selectClass(playerId: string, tankClass: TankClass): void {
    const tank = this.tanks.get(playerId);
    if (!tank || !TANK_CLASSES[tankClass]) return;
    tank.pendingClass = tankClass;

    // Apply immediately during staging, waiting, or pre-match countdown!
    if (this.status === 'staging' || this.status === 'waiting' || this.status === 'countdown') {
      this.applyClassToTank(tank, tankClass);
    }
  }

  public removePlayer(playerId: string): void {
    this.clients.delete(playerId);
    this.tanks.delete(playerId);
    this.inputs.delete(playerId);
    this.rocketSalvos.delete(playerId);
    this.lastHumanTime = Date.now();

    if (this.hostId === playerId) {
      const nextHost = this.clients.keys().next().value;
      this.hostId = nextHost ?? '';
    }

    if (this.fillBots && this.clients.size > 0 && this.status !== 'finished' && this.status !== 'staging') {
      this.ensureBotsFilled();
    }
    this.onChange();
  }

  public setInput(playerId: string, input: PlayerInput): void {
    if (!this.tanks.has(playerId)) return;
    this.inputs.set(playerId, input);
  }

  public getPlayerTeam(playerId: string): Team | undefined {
    return this.tanks.get(playerId)?.team;
  }

  public getChatHistory(): ChatMessage[] {
    return [...this.chatHistory];
  }

  public broadcastChat(message: ChatMessage): void {
    this.chatHistory.push(message);
    if (this.chatHistory.length > 40) {
      this.chatHistory.shift();
    }
    const payload = JSON.stringify({ type: 'chat_message', message } satisfies ServerMessage);
    for (const client of this.clients.values()) {
      if (client.ws.readyState === client.ws.OPEN) {
        client.ws.send(payload);
      }
    }
  }

  public dispose(): void {
    if (this.loopHandle) {
      clearInterval(this.loopHandle);
      this.loopHandle = null;
    }
  }

  private evaluateMatchStart(): void {
    if (this.status !== 'waiting') return;
    let alliesCount = 0;
    let axisCount = 0;
    for (const t of this.tanks.values()) {
      if (t.team === 'allies') alliesCount++;
      else axisCount++;
    }
    // Start countdown once at least 1 tank on each team is present!
    if (alliesCount >= 1 && axisCount >= 1) {
      this.status = 'countdown';
      this.countdownRemaining = COUNTDOWN_SECONDS;
    }
  }

  private createTank(
    id: string,
    name: string,
    team: Team,
    tankClass: TankClass,
    spawn: { x: number; z: number; yaw: number },
    isBot: boolean
  ): TankState {
    const spec = getEffectiveTankSpec(tankClass, getBalanceConfig());
    return {
      id,
      name,
      team,
      tankClass,
      pendingClass: tankClass,
      x: spawn.x,
      z: spawn.z,
      speed: 0,
      bodyYaw: spawn.yaw,
      turretYaw: spawn.yaw,
      barrelPitch: 0,
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      reloadRemaining: 0,
      reloadTotal: spec.reloadSeconds,
      rocketCooldown: 0,
      repairKitCooldown: 0,
      modules: createHealthyModules(tankClass),
      alive: true,
      respawnRemaining: 0,
      spawnProtection: SPAWN_PROTECTION_SECONDS,
      kills: 0,
      deaths: 0,
      damageDealt: 0,
      damageBlocked: 0,
      bounces: 0,
      flagsCaptured: 0,
      isBot,
    };
  }

  private getOrCreateClassStat(tank: TankState): PlayerClassContribution {
    let map = this.playerClassStats.get(tank.id);
    if (!map) {
      map = {};
      this.playerClassStats.set(tank.id, map);
    }
    let entry = map[tank.tankClass];
    if (!entry) {
      entry = {
        kills: 0,
        deaths: 0,
        damageDealt: 0,
        damageBlocked: 0,
        bounces: 0,
        flagsCaptured: 0,
      };
      map[tank.tankClass] = entry;
    }
    return entry;
  }

  private applyClassToTank(tank: TankState, tankClass: TankClass): void {
    const spec = getEffectiveTankSpec(tankClass, getBalanceConfig());
    tank.tankClass = tankClass;
    tank.pendingClass = tankClass;
    tank.speed = 0;
    tank.maxHp = spec.maxHp;
    tank.hp = spec.maxHp;
    tank.reloadTotal = spec.reloadSeconds;
    tank.reloadRemaining = 0;
    tank.rocketCooldown = 0;
    tank.turretYaw = tank.bodyYaw;
    tank.barrelPitch = 0;
    tank.modules = createHealthyModules(tankClass);
    this.getOrCreateClassStat(tank);
  }

  private ensureBotsFilled(): void {
    for (const team of ['allies', 'axis'] as const) {
      let count = [...this.tanks.values()].filter((t) => t.team === team).length;
      while (count < this.maxPerTeam) {
        this.spawnBot(team, count);
        count++;
      }
    }
  }

  private spawnBot(team: Team, slotIndex: number): void {
    const botId = `bot-${crypto.randomBytes(3).toString('hex')}`;
    const pool = team === 'allies' ? ALLIES_BOT_NAMES : AXIS_BOT_NAMES;
    const usedNames = new Set([...this.tanks.values()].map((t) => t.name));
    const available = pool.filter((n) => !usedNames.has(n));
    const name =
      available.length > 0
        ? available[Math.floor(Math.random() * available.length)]
        : `${pool[this.botCounter % pool.length]}-${this.botCounter + 1}`;
    const tankClass = pickRandomTankClass();
    this.botCounter++;
    const spawn = this.getSpawnPoint(team, slotIndex);
    const bot = this.createTank(botId, name, team, tankClass, spawn, true);
    bot.reloadRemaining = 0.8 + Math.random() * 1.1;
    this.tanks.set(botId, bot);
    const lanes = [-1, 1, 0];
    this.botBrains.set(botId, {
      lane: lanes[slotIndex % lanes.length],
      assignedFlagIdx: slotIndex % Math.max(1, this.flags.length),
      currentTargetId: null,
      targetLockTimer: 0,
      lastAttackerId: null,
      attackerMemoryTimer: 0,
      repairDelayTimer: 0,
      lastCheckX: spawn.x,
      lastCheckZ: spawn.z,
      stuckCheckTimer: 1.0,
      unstickTimer: 0,
      unstickTurnDir: slotIndex % 2 === 0 ? 1 : -1,
      aimJitter: (Math.random() - 0.5) * 0.055,
    });
  }

  private getSpawnPoint(team: Team, slotIndex: number): { x: number; z: number; yaw: number } {
    const offsets = [-20, 20, -38, 38, -10, 10, 0];
    const x = offsets[slotIndex % offsets.length];
    if (team === 'allies') {
      return { x, z: this.map.alliesSpawnZ, yaw: Math.PI };
    }
    return { x, z: this.map.axisSpawnZ, yaw: 0 };
  }

  private hasLineOfSight(x1: number, z1: number, x2: number, z2: number, height: number): boolean {
    const dist = Math.hypot(x2 - x1, z2 - z1);
    const steps = Math.max(8, Math.min(28, Math.ceil(dist / 3.5)));
    const y1 = getTerrainHeight(this.map, x1, z1) + height;
    const y2 = getTerrainHeight(this.map, x2, z2) + height;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const px = x1 + (x2 - x1) * t;
      const pz = z1 + (z2 - z1) * t;
      const py = y1 + (y2 - y1) * t;
      if (py < getTerrainHeight(this.map, px, pz) + 0.35) {
        return false;
      }
      if (pointInsideObstacle(px, py, pz, this.map.obstacles, this.map)) {
        return false;
      }
    }
    return true;
  }

  private isRayBlocked(bot: TankState, angle: number, maxDist: number): boolean {
    const r = TANK_CLASSES[bot.tankClass].radius + 0.65;
    const sinA = Math.sin(angle);
    const cosA = Math.cos(angle);
    for (let d = 2.4; d <= maxDist; d += 2.2) {
      const px = bot.x + sinA * d;
      const pz = bot.z + cosA * d;
      if (Math.abs(px) > this.map.arenaHalf - r || Math.abs(pz) > this.map.arenaHalf - r) {
        return true;
      }
      if (pointInsideObstacle(px, 0.9, pz, this.map.obstacles)) {
        return true;
      }
      // Check slightly left & right whiskers for hull width clearance
      const wx = cosA * (r * 0.72);
      const wz = -sinA * (r * 0.72);
      if (
        pointInsideObstacle(px + wx, 0.9, pz + wz, this.map.obstacles) ||
        pointInsideObstacle(px - wx, 0.9, pz - wz, this.map.obstacles)
      ) {
        return true;
      }
    }
    // Also avoid ramming straight into another alive tank right in front!
    for (const other of this.tanks.values()) {
      if (!other.alive || other.id === bot.id) continue;
      const dx = other.x - bot.x;
      const dz = other.z - bot.z;
      const dist = Math.hypot(dx, dz);
      const safeDist = r + TANK_CLASSES[other.tankClass].radius + 2.2;
      if (dist < safeDist) {
        const angDiff = Math.abs(normalizeAngle(Math.atan2(dx, dz) - angle));
        if (angDiff < 0.42) return true;
      }
    }
    return false;
  }

  private computeBotInput(bot: TankState): PlayerInput {
    const spec = getEffectiveTankSpec(bot.tankClass, getBalanceConfig());
    let brain = this.botBrains.get(bot.id);
    if (!brain) {
      brain = {
        lane: 0,
        assignedFlagIdx: 0,
        currentTargetId: null,
        targetLockTimer: 0,
        lastAttackerId: null,
        attackerMemoryTimer: 0,
        repairDelayTimer: 0,
        lastCheckX: bot.x,
        lastCheckZ: bot.z,
        stuckCheckTimer: 1.0,
        unstickTimer: 0,
        unstickTurnDir: 1,
        aimJitter: 0,
      };
      this.botBrains.set(bot.id, brain);
    }

    brain.targetLockTimer = Math.max(0, brain.targetLockTimer - TICK_DT);
    brain.attackerMemoryTimer = Math.max(0, brain.attackerMemoryTimer - TICK_DT);
    if (brain.attackerMemoryTimer <= 0) brain.lastAttackerId = null;

    const immobilized = bot.modules.tracks === 'broken' || bot.modules.engine === 'broken';

    // -------------------------------------------------------------------------
    // 1. FAIR STRICT LINE-OF-SIGHT TARGETING (no wall-hack snapping onto human!)
    // -------------------------------------------------------------------------
    const MAX_SPOT_DIST = 92;
    let target: TankState | null = null;

    // Keep current locked target while alive & visible (prevents abrupt switching from bot -> human!)
    if (brain.currentTargetId && brain.targetLockTimer > 0) {
      const existing = this.tanks.get(brain.currentTargetId);
      if (
        existing &&
        existing.alive &&
        existing.team !== bot.team &&
        existing.spawnProtection <= 0
      ) {
        const d = Math.hypot(existing.x - bot.x, existing.z - bot.z);
        if (d <= MAX_SPOT_DIST && this.hasLineOfSight(bot.x, bot.z, existing.x, existing.z, spec.muzzleHeight)) {
          target = existing;
        }
      }
    }

    // Otherwise acquire ONLY from enemies with actual clear Line of Sight!
    if (!target) {
      let bestScore = Infinity;
      for (const other of this.tanks.values()) {
        if (!other.alive || other.team === bot.team || other.spawnProtection > 0) continue;
        const dist = Math.hypot(other.x - bot.x, other.z - bot.z);
        if (dist > MAX_SPOT_DIST) continue;
        if (!this.hasLineOfSight(bot.x, bot.z, other.x, other.z, spec.muzzleHeight)) continue;

        // Slight priority to whoever actually shot this bot; zero anti-human bias!
        const retaliationBonus = other.id === brain.lastAttackerId ? -22 : 0;
        const score = dist + retaliationBonus;
        if (score < bestScore) {
          bestScore = score;
          target = other;
        }
      }

      if (target) {
        brain.currentTargetId = target.id;
        brain.targetLockTimer = 3.6;
        brain.aimJitter = (Math.random() - 0.5) * 0.065;
      } else {
        brain.currentTargetId = null;
      }
    }

    // -------------------------------------------------------------------------
    // 2. OBJECTIVE & FLAG CAPTURE NAVIGATION (Bots actually cap & hold flags!)
    // -------------------------------------------------------------------------
    let goalX = brain.lane * 28;
    let goalZ = bot.team === 'axis' ? -14 : 14;
    let holdingFlag = false;

    if (this.gameType === 'capture' && this.flags.length > 0) {
      // Pick assigned flag if unowned/enemy, otherwise nearest unowned/contested flag
      let desiredFlag: FlagState | null = null;
      const assigned = this.flags[brain.assignedFlagIdx % this.flags.length];
      if (assigned && (assigned.owner !== bot.team || assigned.contested)) {
        desiredFlag = assigned;
      } else {
        let bestFlagDist = Infinity;
        for (const f of this.flags) {
          if (f.owner === bot.team && !f.contested) continue;
          const fd = Math.hypot(f.x - bot.x, f.z - bot.z);
          if (fd < bestFlagDist) {
            bestFlagDist = fd;
            desiredFlag = f;
          }
        }
      }

      if (desiredFlag) {
        goalX = desiredFlag.x;
        goalZ = desiredFlag.z;
        const distToFlag = Math.hypot(desiredFlag.x - bot.x, desiredFlag.z - bot.z);
        // Inside capture ring and still capping -> HOLD inside the circle to finish capturing!
        if (distToFlag <= desiredFlag.radius * 0.72 && desiredFlag.owner !== bot.team) {
          holdingFlag = true;
        }
      } else {
        // All 3 flags owned -> defend assigned flag perimeter!
        const defFlag = assigned ?? this.flags[0];
        goalX = defFlag.x;
        goalZ = defFlag.z + (bot.team === 'axis' ? 12 : -12);
        if (Math.hypot(goalX - bot.x, goalZ - bot.z) < 8) {
          holdingFlag = true;
        }
      }
    } else {
      // Elimination mode: patrol active mid lanes cleanly (move toward nearest visible enemy if far)
      if (target) {
        const distToTarget = Math.hypot(target.x - bot.x, target.z - bot.z);
        if (distToTarget > 48) {
          goalX = target.x;
          goalZ = target.z;
        } else {
          holdingFlag = true; // Stop/angle at good combat distance
        }
      } else {
        goalX = brain.lane * 30 + Math.sin(this.tickCount * 0.008 + brain.lane * 2) * 10;
        goalZ = (bot.team === 'axis' ? 14 : -14) + Math.cos(this.tickCount * 0.007 + brain.lane) * 14;
      }
    }

    // -------------------------------------------------------------------------
    // 3. 5-RAY WHISKER OBSTACLE AVOIDANCE + STUCK ESCAPE RECOVERY
    // -------------------------------------------------------------------------
    let throttle = 0;
    let turn = 0;

    if (!immobilized) {
      // Detect if wedged against an obstacle when trying to move
      brain.stuckCheckTimer -= TICK_DT;
      if (brain.stuckCheckTimer <= 0) {
        brain.stuckCheckTimer = 1.0;
        const moved = Math.hypot(bot.x - brain.lastCheckX, bot.z - brain.lastCheckZ);
        brain.lastCheckX = bot.x;
        brain.lastCheckZ = bot.z;
        if (!holdingFlag && moved < 0.75 && brain.unstickTimer <= 0) {
          brain.unstickTimer = 1.35;
          brain.unstickTurnDir = -brain.unstickTurnDir;
        }
      }

      if (brain.unstickTimer > 0) {
        brain.unstickTimer = Math.max(0, brain.unstickTimer - TICK_DT);
        throttle = -0.85;
        turn = brain.unstickTurnDir * 0.95;
      } else if (holdingFlag) {
        // Hold position inside flag / firing position; angle hull toward target!
        throttle = 0;
        if (target) {
          const toTargetYaw = Math.atan2(target.x - bot.x, target.z - bot.z);
          const desiredHull = !spec.hasTurret
            ? toTargetYaw
            : bot.tankClass === 'heavy'
              ? normalizeAngle(toTargetYaw + 0.48)
              : toTargetYaw;
          const err = normalizeAngle(desiredHull - bot.bodyYaw);
          turn = Math.abs(err) > 0.12 ? Math.sign(err) * 0.7 : 0;
        }
      } else {
        const directGoalYaw = Math.atan2(goalX - bot.x, goalZ - bot.z);
        const whiskerOffsets = [0, 0.42, -0.42, 0.92, -0.92, 1.45, -1.45];
        let chosenYaw = directGoalYaw;
        let foundClear = false;

        for (const off of whiskerOffsets) {
          const cand = normalizeAngle(directGoalYaw + off);
          if (!this.isRayBlocked(bot, cand, 8.8)) {
            chosenYaw = cand;
            foundClear = true;
            break;
          }
        }

        if (!foundClear) {
          // Boxed in ahead -> trigger clean reverse-turn escape!
          brain.unstickTimer = 1.1;
          brain.unstickTurnDir = Math.random() > 0.5 ? 1 : -1;
          throttle = -0.8;
          turn = brain.unstickTurnDir;
        } else {
          const yawDiff = normalizeAngle(chosenYaw - bot.bodyYaw);
          if (Math.abs(yawDiff) > 1.25) {
            // Pivot first before driving into wall
            throttle = 0.15;
            turn = Math.sign(yawDiff) * 0.95;
          } else {
            throttle = Math.abs(yawDiff) > 0.55 ? 0.52 : 0.86;
            turn = Math.abs(yawDiff) > 0.1 ? clamp(yawDiff * 1.4, -0.9, 0.9) : 0;
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // 4. TURRET AIMING & FAIR FIRING
    // -------------------------------------------------------------------------
    let turretYaw = bot.bodyYaw;
    let barrelPitch = 0.01;
    let fire = false;
    let fireRockets = false;

    if (target) {
      const dx = target.x - bot.x;
      const dz = target.z - bot.z;
      const dist = Math.hypot(dx, dz);
      turretYaw = normalizeAngle(Math.atan2(dx, dz) + brain.aimJitter);
      barrelPitch = clamp(
        Math.asin(clamp((dist * spec.shellGravity) / (spec.shellSpeed * spec.shellSpeed * 2), 0, 0.35)),
        -0.08,
        0.32
      );

      // If TD has a visible target and isn't actively escaping an obstacle, turn hull to bring gun on target
      if (!spec.hasTurret && !immobilized && brain.unstickTimer <= 0 && dist < 64) {
        const hullErr = normalizeAngle(turretYaw - bot.bodyYaw);
        if (Math.abs(hullErr) > 0.16) {
          throttle = holdingFlag ? 0 : 0.15;
          turn = Math.sign(hullErr) * 0.9;
        }
      }

      const aimError = Math.abs(normalizeAngle(turretYaw - bot.turretYaw));
      fire = aimError < 0.12 && bot.reloadRemaining <= 0 && dist < MAX_SPOT_DIST;
      fireRockets =
        spec.hasRockets &&
        aimError < 0.2 &&
        bot.rocketCooldown <= 0 &&
        dist > 18 &&
        dist < 60;
    }

    // Realistic 2.2s bot reaction delay before using Repair Kit (so breaking tracks/engine visibly stops them!)
    const needRepair =
      bot.modules.tracks === 'broken' ||
      bot.modules.engine === 'broken' ||
      bot.modules.gun === 'broken';
    let triggerRepair = false;
    if (needRepair && bot.repairKitCooldown <= 0) {
      brain.repairDelayTimer += TICK_DT;
      if (brain.repairDelayTimer >= 2.2) {
        triggerRepair = true;
        brain.repairDelayTimer = 0;
      }
    } else {
      brain.repairDelayTimer = 0;
    }

    return {
      seq: this.tickCount,
      throttle,
      turn,
      turretYaw,
      barrelPitch,
      fire,
      fireRockets,
      repair: triggerRepair,
    };
  }

  /**
   * WoT-style Module HP damage:
   * - Light autocannon (~23 module dmg) needs 2-4 hits to break a module (never 1-shots engine/tracks!)
   * - TD (~108+ module dmg) breaks any module in 1 direct hit!
   * - CRITICAL: Once a module is already 'broken', further hits DO NOT reset or extend its repair timer!
   */
  private applyModuleDamage(
    tank: TankState,
    mod: ModuleName,
    moduleDmg: number
  ): 'damaged' | 'broken' | null {
    const m = tank.modules;
    if (m[mod] === 'broken') {
      // Never re-break or reset repair countdown while module is already broken!
      return null;
    }

    const maxHp = MODULE_MAX_HP[tank.tankClass][mod];
    const hpKey = `${mod}Hp` as 'tracksHp' | 'engineHp' | 'gunHp' | 'turretHp';
    const timerKey = `${mod}Timer` as 'tracksTimer' | 'engineTimer' | 'gunTimer' | 'turretTimer';

    const prevStatus = m[mod];
    m[hpKey] = Math.max(0, m[hpKey] - moduleDmg);

    if (m[hpKey] <= 0) {
      m[mod] = 'broken';
      m[timerKey] =
        mod === 'tracks'
          ? TRACKS_BROKEN_REPAIR_SECONDS
          : mod === 'engine'
            ? ENGINE_BROKEN_REPAIR_SECONDS
            : MODULE_AUTO_REPAIR_SECONDS;
      if (mod === 'tracks' || mod === 'engine') {
        tank.speed = 0;
      }
      return 'broken';
    }

    if (m[hpKey] <= maxHp * 0.55 && prevStatus === 'ok') {
      m[mod] = 'damaged';
      m[timerKey] = MODULE_AUTO_REPAIR_SECONDS;
      return 'damaged';
    }

    return null;
  }

  private stepModuleTimers(tank: TankState): void {
    const m = tank.modules;
    const max = MODULE_MAX_HP[tank.tankClass];
    if (m.tracks !== 'ok') {
      m.tracksTimer = Math.max(0, m.tracksTimer - TICK_DT);
      if (m.tracksTimer <= 0) {
        m.tracks = 'ok';
        m.tracksHp = Math.round(max.tracks * 0.8);
      }
    }
    if (m.engine !== 'ok') {
      m.engineTimer = Math.max(0, m.engineTimer - TICK_DT);
      if (m.engineTimer <= 0) {
        m.engine = 'ok';
        m.engineHp = Math.round(max.engine * 0.8);
      }
    }
    if (m.gun !== 'ok') {
      m.gunTimer = Math.max(0, m.gunTimer - TICK_DT);
      if (m.gunTimer <= 0) {
        m.gun = 'ok';
        m.gunHp = Math.round(max.gun * 0.8);
      }
    }
    if (m.turret !== 'ok') {
      m.turretTimer = Math.max(0, m.turretTimer - TICK_DT);
      if (m.turretTimer <= 0) {
        m.turret = 'ok';
        m.turretHp = Math.round(max.turret * 0.8);
      }
    }
    if (tank.repairKitCooldown > 0) {
      tank.repairKitCooldown = Math.max(0, tank.repairKitCooldown - TICK_DT);
    }
    if (tank.rocketCooldown > 0) {
      tank.rocketCooldown = Math.max(0, tank.rocketCooldown - TICK_DT);
    }
  }

  private useRepairKit(tank: TankState): void {
    if (tank.repairKitCooldown > 0) return;
    const m = tank.modules;
    if (m.tracks === 'ok' && m.engine === 'ok' && m.gun === 'ok' && m.turret === 'ok') return;
    tank.modules = createHealthyModules(tank.tankClass);
    tank.repairKitCooldown = REPAIR_KIT_COOLDOWN_SECONDS;
  }

  private spawnRocketFromTank(tank: TankState): void {
    const spec = TANK_CLASSES[tank.tankClass];
    const rSpec = getEffectiveRocketSpec(getBalanceConfig());
    const groundY = getTerrainHeight(this.map, tank.x, tank.z);
    const yaw = tank.turretYaw + (Math.random() - 0.5) * rSpec.spreadRad * 2;
    const pitch = clamp(
      tank.barrelPitch + 0.04 + (Math.random() - 0.5) * rSpec.spreadRad,
      -0.08,
      0.42
    );
    const cosP = Math.cos(pitch);
    const sideOffset = (Math.random() > 0.5 ? 1 : -1) * 1.1;
    const rightX = Math.cos(tank.turretYaw);
    const rightZ = -Math.sin(tank.turretYaw);

    this.projectiles.push({
      id: `r-${this.tickCount}-${crypto.randomBytes(2).toString('hex')}`,
      kind: 'rocket',
      ownerId: tank.id,
      team: tank.team,
      x: tank.x + rightX * sideOffset + Math.sin(tank.turretYaw) * 1.4,
      y: groundY + spec.muzzleHeight + 0.45,
      z: tank.z + rightZ * sideOffset + Math.cos(tank.turretYaw) * 1.4,
      vx: Math.sin(yaw) * cosP * rSpec.speed,
      vy: Math.sin(pitch) * rSpec.speed,
      vz: Math.cos(yaw) * cosP * rSpec.speed,
      gravity: rSpec.gravity,
      damage: rSpec.damage,
      penetrationMm: rSpec.penetrationMm,
      ttl: SHELL_MAX_TTL,
      bounced: false,
      distanceTraveled: 0,
    });
  }

  private stepCaptureFlags(tankList: readonly TankState[]): void {
    if (this.gameType !== 'capture' || this.status !== 'playing') return;

    for (const flag of this.flags) {
      const prevOwner = flag.owner;
      const alliesTanksIn: TankState[] = [];
      const axisTanksIn: TankState[] = [];
      for (const t of tankList) {
        if (!t.alive) continue;
        const d = Math.hypot(t.x - flag.x, t.z - flag.z);
        if (d <= flag.radius) {
          if (t.team === 'allies') alliesTanksIn.push(t);
          else axisTanksIn.push(t);
        }
      }
      const alliesIn = alliesTanksIn.length;
      const axisIn = axisTanksIn.length;

      flag.contested = alliesIn > 0 && axisIn > 0;
      if (!flag.contested) {
        if (alliesIn > 0) {
          flag.captureProgress = clamp(
            flag.captureProgress + FLAG_CAPTURE_SPEED * Math.min(2, alliesIn) * TICK_DT,
            -1,
            1
          );
          if (flag.captureProgress >= 1) flag.owner = 'allies';
          else if (flag.captureProgress > 0 && flag.owner === 'axis') flag.owner = null;
        } else if (axisIn > 0) {
          flag.captureProgress = clamp(
            flag.captureProgress - FLAG_CAPTURE_SPEED * Math.min(2, axisIn) * TICK_DT,
            -1,
            1
          );
          if (flag.captureProgress <= -1) flag.owner = 'axis';
          else if (flag.captureProgress < 0 && flag.owner === 'allies') flag.owner = null;
        }
      }

      // Credit flag capture to every tank inside the zone when ownership flips!
      if (flag.owner && flag.owner !== prevOwner) {
        const capturers = flag.owner === 'allies' ? alliesTanksIn : axisTanksIn;
        for (const ct of capturers) {
          ct.flagsCaptured += 1;
          this.getOrCreateClassStat(ct).flagsCaptured += 1;
        }
      }

      if (flag.owner === 'allies') {
        this.alliesScore += FLAG_POINTS_PER_SECOND * TICK_DT;
      } else if (flag.owner === 'axis') {
        this.axisScore += FLAG_POINTS_PER_SECOND * TICK_DT;
      }
    }
  }

  private tick(): void {
    this.tickCount++;
    const events: HitEvent[] = [];
    const tankList = [...this.tanks.values()];

    // Handle pre-match countdown phase (frozen tanks while selecting class!)
    if (this.status === 'countdown') {
      this.countdownRemaining = Math.max(0, this.countdownRemaining - TICK_DT);
      if (this.countdownRemaining <= 0) {
        this.status = 'playing';
        this.matchStartTime = Date.now();
        for (const t of tankList) {
          t.spawnProtection = SPAWN_PROTECTION_SECONDS;
        }
        this.onChange();
      }
    } else if (this.status === 'playing') {
      this.timeRemaining = Math.max(0, this.timeRemaining - TICK_DT);
    }

    // Only simulate movement, combat and flags during active playing phase
    if (this.status === 'playing') {
      for (const tank of tankList) {
        if (!tank.alive) {
          tank.respawnRemaining = Math.max(0, tank.respawnRemaining - TICK_DT);
          if (tank.respawnRemaining <= 0) {
            // Smart auto-balance (only when bots are OFF and human team difference >= 2, e.g. 1v3 -> 2v2, never on 2v3!)
            if (!this.fillBots && !tank.isBot) {
              let alliesHumans = 0;
              let axisHumans = 0;
              for (const t of this.tanks.values()) {
                if (!t.isBot) {
                  if (t.team === 'allies') alliesHumans++;
                  else axisHumans++;
                }
              }
              if (
                tank.team === 'allies' &&
                alliesHumans - axisHumans >= 2 &&
                axisHumans < this.maxPerTeam
              ) {
                tank.team = 'axis';
                this.onChange();
              } else if (
                tank.team === 'axis' &&
                axisHumans - alliesHumans >= 2 &&
                alliesHumans < this.maxPerTeam
              ) {
                tank.team = 'allies';
                this.onChange();
              }
            }

            const sp = this.getSpawnPoint(tank.team, Math.floor(Math.random() * 6));
            tank.x = sp.x;
            tank.z = sp.z;
            tank.bodyYaw = sp.yaw;
            const nextClass = tank.isBot ? pickRandomTankClass(tank.tankClass) : tank.pendingClass;
            this.applyClassToTank(tank, nextClass);
            tank.reloadRemaining = 0.5;
            tank.spawnProtection = SPAWN_PROTECTION_SECONDS;
            tank.alive = true;
          }
          continue;
        }

        if (tank.spawnProtection > 0) {
          tank.spawnProtection = Math.max(0, tank.spawnProtection - TICK_DT);
        }

        const balance = getBalanceConfig();
        const spec = getEffectiveTankSpec(tank.tankClass, balance);
        if (tank.maxHp !== spec.maxHp) {
          const ratio = tank.hp / Math.max(1, tank.maxHp);
          tank.maxHp = spec.maxHp;
          tank.hp = Math.max(1, Math.round(spec.maxHp * ratio));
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

        stepTankMotion(tank, input, TICK_DT, this.map, balance);

        // Main cannon fire + physical hull recoil impulse!
        if (input.fire && tank.reloadRemaining <= 0) {
          const gunReloadMult =
            tank.modules.gun === 'broken' ? 1.85 : tank.modules.gun === 'damaged' ? 1.45 : 1;
          const reloadTime = spec.reloadSeconds * gunReloadMult;
          tank.reloadTotal = reloadTime;
          tank.reloadRemaining = reloadTime;

          // Physical cannon recoil kickback along barrel firing vector!
          const relFireYaw = normalizeAngle(tank.turretYaw - tank.bodyYaw);
          const recoilImpulse =
            tank.tankClass === 'heavy'
              ? 2.8
              : tank.tankClass === 'td'
                ? 2.6
                : tank.tankClass === 'medium'
                  ? 1.65
                  : 0.22;
          const canMove = tank.modules.tracks !== 'broken' && tank.modules.engine !== 'broken';
          if (canMove) {
            tank.speed = clamp(
              tank.speed - Math.cos(relFireYaw) * recoilImpulse,
              -spec.reverseSpeed,
              spec.forwardSpeed
            );
            const nudge = recoilImpulse * 0.085;
            const nx = tank.x - Math.sin(tank.turretYaw) * nudge;
            const nz = tank.z - Math.cos(tank.turretYaw) * nudge;
            const resolved = resolveTankCollisions(nx, nz, spec.radius, this.map);
            tank.x = resolved.x;
            tank.z = resolved.z;
          }

          const spread =
            tank.modules.gun === 'broken' ? 0.06 : tank.modules.gun === 'damaged' ? 0.028 : 0.003;
          const fireYaw = tank.turretYaw + (Math.random() - 0.5) * spread;
          const firePitch = tank.barrelPitch + (Math.random() - 0.5) * spread * 0.5;
          const cosP = Math.cos(firePitch);

          const groundY = getTerrainHeight(this.map, tank.x, tank.z);
          this.projectiles.push({
            id: `s-${this.tickCount}-${crypto.randomBytes(2).toString('hex')}`,
            kind: 'shell',
            ownerId: tank.id,
            team: tank.team,
            x: tank.x + Math.sin(fireYaw) * spec.muzzleOffset,
            y: groundY + spec.muzzleHeight + Math.sin(firePitch) * 1.4,
            z: tank.z + Math.cos(fireYaw) * spec.muzzleOffset,
            vx: Math.sin(fireYaw) * cosP * spec.shellSpeed,
            vy: Math.sin(firePitch) * spec.shellSpeed,
            vz: Math.cos(fireYaw) * cosP * spec.shellSpeed,
            gravity: spec.shellGravity,
            damage: spec.shellDamage,
            penetrationMm: spec.penetrationMm,
            ttl: SHELL_MAX_TTL,
            bounced: false,
            distanceTraveled: 0,
          });
        }

        // Medium Tank Rocket Barrage ability (fully tunable from Admin Panel)!
        const rSpec = getEffectiveRocketSpec(balance);
        if (spec.hasRockets && input.fireRockets && tank.rocketCooldown <= 0) {
          tank.rocketCooldown = rSpec.cooldownSeconds;
          this.rocketSalvos.set(tank.id, { remaining: rSpec.count, timer: 0 });
        }

        const salvo = this.rocketSalvos.get(tank.id);
        if (salvo) {
          salvo.timer -= TICK_DT;
          if (salvo.timer <= 0) {
            this.spawnRocketFromTank(tank);
            salvo.remaining -= 1;
            salvo.timer = rSpec.salvoInterval;
            if (salvo.remaining <= 0) {
              this.rocketSalvos.delete(tank.id);
            }
          }
        }
      }

      // Solid mass-weighted tank-to-tank collisions!
      resolveTankToTankCollisions(tankList, this.map);

      // Step projectiles
      const surviving: ProjectileState[] = [];
      for (const proj of this.projectiles) {
        const res = stepProjectile(proj, tankList, TICK_DT, this.map);
        if (res.hit === 'none') {
          if (proj.ttl > 0) surviving.push(proj);
          continue;
        }

        if (res.hit === 'tank' && res.target) {
          const target = res.target;

          // 2-second Spawn Protection: completely invulnerable!
          if (target.spawnProtection > 0) {
            events.push({
              projectileId: proj.id,
              projectileKind: proj.kind,
              x: proj.x,
              y: proj.y,
              z: proj.z,
              kind: 'tank',
              outcome: 'non_pen',
              zone: 'front',
              targetId: target.id,
              attackerId: proj.ownerId,
              damage: 0,
              destroyed: false,
            });
            continue;
          }

          // Let bot brain remember who hit it for fair retaliation
          const targetBrain = this.botBrains.get(target.id);
          if (targetBrain) {
            targetBrain.lastAttackerId = proj.ownerId;
            targetBrain.attackerMemoryTimer = 5.0;
          }

          const armor = resolveArmorImpact(proj, target, getBalanceConfig(), this.map);

          if (armor.outcome === 'ricochet') {
            target.bounces += 1;
            target.damageBlocked += proj.damage;
            const tStat = this.getOrCreateClassStat(target);
            tStat.bounces += 1;
            tStat.damageBlocked += proj.damage;
            proj.bounced = true;
            proj.vx = armor.ricochetVx ?? -proj.vx * 0.5;
            proj.vy = armor.ricochetVy ?? 8;
            proj.vz = armor.ricochetVz ?? -proj.vz * 0.5;
            proj.x += proj.vx * 0.06;
            proj.y += Math.max(0.4, proj.vy * 0.06);
            proj.z += proj.vz * 0.06;
            proj.ttl = Math.min(proj.ttl, 1.3);
            surviving.push(proj);

            events.push({
              projectileId: proj.id,
              projectileKind: proj.kind,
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
            target.damageBlocked += proj.damage;
            const tStat = this.getOrCreateClassStat(target);
            tStat.bounces += 1;
            tStat.damageBlocked += proj.damage;
            events.push({
              projectileId: proj.id,
              projectileKind: proj.kind,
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
            target.damageBlocked += proj.damage;
            this.getOrCreateClassStat(target).damageBlocked += proj.damage;
            let triggeredMod: ModuleName | undefined;
            if (armor.damagedModule) {
              const modDmg = proj.damage <= 24 ? proj.damage * 1.45 : proj.damage * 1.15;
              const modResult = this.applyModuleDamage(target, armor.damagedModule, modDmg);
              if (modResult) triggeredMod = armor.damagedModule;
            }
            events.push({
              projectileId: proj.id,
              projectileKind: proj.kind,
              x: proj.x,
              y: proj.y,
              z: proj.z,
              kind: 'tank',
              outcome: 'absorbed',
              zone: armor.zone,
              damagedModule: triggeredMod,
              targetId: target.id,
              attackerId: proj.ownerId,
              damage: 0,
              destroyed: false,
            });
            continue;
          }

          // Penetration or Critical
          target.hp = Math.max(0, target.hp - armor.damage);
          let triggeredMod: ModuleName | undefined;
          if (armor.damagedModule) {
            const baseModDmg = proj.damage <= 24 ? proj.damage * 1.45 : proj.damage;
            const modDmg = baseModDmg * (armor.outcome === 'critical' ? 1.18 : 1.0);
            const modResult = this.applyModuleDamage(target, armor.damagedModule, modDmg);
            if (modResult) triggeredMod = armor.damagedModule;
          }
          const attacker = this.tanks.get(proj.ownerId);
          if (attacker) {
            attacker.damageDealt += armor.damage;
            this.getOrCreateClassStat(attacker).damageDealt += armor.damage;
          }

          const destroyed = target.hp <= 0;
          if (destroyed) {
            target.alive = false;
            target.speed = 0;
            target.deaths += 1;
            this.getOrCreateClassStat(target).deaths += 1;
            target.respawnRemaining = RESPAWN_SECONDS;
            this.rocketSalvos.delete(target.id);
            if (attacker) {
              attacker.kills += 1;
              this.getOrCreateClassStat(attacker).kills += 1;
            }

            const pts = this.gameType === 'capture' ? CAPTURE_KILL_BONUS : 1;
            if (proj.team === 'allies') this.alliesScore += pts;
            else this.axisScore += pts;
          }

          events.push({
            projectileId: proj.id,
            projectileKind: proj.kind,
            x: proj.x,
            y: proj.y,
            z: proj.z,
            kind: 'tank',
            outcome: armor.outcome,
            zone: armor.zone,
            damagedModule: triggeredMod,
            targetId: target.id,
            targetName: target.name,
            targetTeam: target.team,
            targetClass: target.tankClass,
            attackerId: proj.ownerId,
            attackerName: attacker?.name,
            attackerTeam: attacker?.team,
            attackerClass: attacker?.tankClass,
            attackerX: attacker?.x,
            attackerZ: attacker?.z,
            damage: armor.damage,
            destroyed,
          });
        } else {
          events.push({
            projectileId: proj.id,
            projectileKind: proj.kind,
            x: proj.x,
            y: proj.y,
            z: proj.z,
            kind: res.hit === 'obstacle' ? 'obstacle' : 'ground',
          });
        }
      }
      this.projectiles = surviving;

      this.stepCaptureFlags(tankList);
    }

    const stateMsg: ServerMessage = {
      type: 'state',
      tick: this.tickCount,
      serverTime: Date.now(),
      status: this.status,
      hostId: this.hostId,
      countdownRemaining: Math.ceil(this.countdownRemaining),
      timeRemaining: Math.ceil(this.timeRemaining),
      scoreToWin: this.scoreToWin,
      alliesScore: Math.floor(this.alliesScore),
      axisScore: Math.floor(this.axisScore),
      flags: this.flags,
      tanks: tankList,
      projectiles: this.projectiles,
      events,
    };
    this.broadcast(stateMsg);

    if (
      this.status === 'playing' &&
      (this.alliesScore >= this.scoreToWin ||
        this.axisScore >= this.scoreToWin ||
        this.timeRemaining <= 0)
    ) {
      this.finishMatch();
    }
  }

  private finishMatch(): void {
    this.status = 'finished';
    const finalAllies = Math.floor(this.alliesScore);
    const finalAxis = Math.floor(this.axisScore);
    const winner: Team | 'draw' =
      finalAllies > finalAxis ? 'allies' : finalAxis > finalAllies ? 'axis' : 'draw';

    const durationSeconds = this.matchStartTime
      ? Math.max(1, Math.round((Date.now() - this.matchStartTime) / 1000))
      : 0;

    const summary: MatchSummary = {
      roomId: this.roomId,
      mode: this.mode,
      gameType: this.gameType,
      mapId: this.mapId,
      winner,
      alliesScore: finalAllies,
      axisScore: finalAxis,
      durationSeconds,
      players: [...this.tanks.values()].map((t) => ({
        id: t.id,
        name: t.name,
        team: t.team,
        tankClass: t.tankClass,
        kills: t.kills,
        deaths: t.deaths,
        damageDealt: t.damageDealt,
        damageBlocked: t.damageBlocked,
        bounces: t.bounces,
        flagsCaptured: t.flagsCaptured,
        classStats: this.playerClassStats.get(t.id),
        // Exclude Demo Guest sessions from ranked leaderboard aggregation!
        isBot: t.isBot || t.id.startsWith('guest-'),
      })),
    };

    this.broadcast({ type: 'match_ended', summary });
    this.onChange();
    void reportMatchEnded(summary);
  }

  private broadcast(msg: ServerMessage): void {
    const payload = JSON.stringify(msg);
    for (const client of this.clients.values()) {
      if (client.ws.readyState === client.ws.OPEN && client.ws.bufferedAmount < 64_000) {
        client.ws.send(payload);
      }
    }
  }
}
