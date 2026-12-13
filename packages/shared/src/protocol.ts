import type { GameBalanceConfig, GameType, MapId, TankClass, Team } from './constants.js';

export type { GameBalanceConfig, GameType, MapId, TankClass, Team };
export type RoomMode = '1v1' | '2v2' | '5v5' | '7v7';
export type MatchLength = 'blitz' | 'battle' | 'war';
export type RoomStatus = 'staging' | 'waiting' | 'countdown' | 'playing' | 'finished';
export type ModuleName = 'tracks' | 'engine' | 'gun' | 'turret';
export type ModuleStatus = 'ok' | 'damaged' | 'broken';
export type ProjectileKind = 'shell' | 'rocket';

export interface TankModules {
  tracks: ModuleStatus;
  engine: ModuleStatus;
  gun: ModuleStatus;
  turret: ModuleStatus;
  tracksHp: number;
  engineHp: number;
  gunHp: number;
  turretHp: number;
  tracksTimer: number;
  engineTimer: number;
  gunTimer: number;
  turretTimer: number;
}

export interface PlayerInput {
  readonly seq: number;
  readonly throttle: number; // -1..1
  readonly turn: number; // -1..1
  readonly turretYaw: number; // world-space desired aim yaw (radians)
  readonly barrelPitch: number; // desired gun pitch (radians)
  readonly fire: boolean;
  readonly fireRockets?: boolean;
  readonly repair?: boolean;
}

export interface TankState {
  id: string;
  name: string;
  team: Team;
  tankClass: TankClass;
  pendingClass: TankClass;
  x: number;
  z: number;
  speed: number; // current forward/reverse m/s (with tank inertia)
  bodyYaw: number;
  turretYaw: number;
  barrelPitch: number;
  hp: number;
  maxHp: number;
  reloadRemaining: number;
  reloadTotal: number;
  rocketCooldown: number;
  repairKitCooldown: number;
  modules: TankModules;
  alive: boolean;
  respawnRemaining: number;
  spawnProtection: number; // seconds of spawn invulnerability remaining
  kills: number;
  deaths: number;
  damageDealt: number;
  damageBlocked: number;
  bounces: number;
  flagsCaptured: number;
  isBot: boolean;
}

export interface ProjectileState {
  id: string;
  kind: ProjectileKind;
  ownerId: string;
  team: Team;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  damage: number;
  penetrationMm: number;
  ttl: number;
  bounced: boolean;
  distanceTraveled: number;
}

export interface FlagState {
  id: string;
  label: string;
  x: number;
  z: number;
  radius: number;
  owner: Team | null;
  // -1 = full axis, 0 = neutral, +1 = full allies
  captureProgress: number;
  contested: boolean;
}

export interface RoomSummary {
  readonly roomId: string;
  readonly name: string;
  readonly mode: RoomMode;
  readonly matchLength: MatchLength;
  readonly gameType: GameType;
  readonly mapId: MapId;
  readonly maxPerTeam: number;
  readonly alliesCount: number;
  readonly axisCount: number;
  readonly humanCount: number;
  readonly fillBots: boolean;
  readonly waitInLobby?: boolean;
  readonly hostId?: string;
  readonly status: RoomStatus;
  readonly createdAt: number;
}

export type ImpactOutcome = 'penetration' | 'critical' | 'ricochet' | 'non_pen' | 'absorbed';

export interface HitEvent {
  readonly projectileId: string;
  readonly projectileKind: ProjectileKind;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly kind: 'tank' | 'obstacle' | 'ground';
  readonly outcome?: ImpactOutcome;
  readonly zone?: 'front' | 'side' | 'rear' | 'tracks' | 'turret';
  readonly damagedModule?: ModuleName;
  readonly targetId?: string;
  readonly targetName?: string;
  readonly targetTeam?: Team;
  readonly targetClass?: TankClass;
  readonly attackerId?: string;
  readonly attackerName?: string;
  readonly attackerTeam?: Team;
  readonly attackerClass?: TankClass;
  readonly attackerX?: number;
  readonly attackerZ?: number;
  readonly damage?: number;
  readonly destroyed?: boolean;
}

export interface PlayerClassContribution {
  kills: number;
  deaths: number;
  damageDealt: number;
  damageBlocked: number;
  bounces: number;
  flagsCaptured: number;
}

export interface MatchSummary {
  readonly roomId: string;
  readonly mode: RoomMode;
  readonly gameType: GameType;
  readonly mapId: MapId;
  readonly winner: Team | 'draw';
  readonly alliesScore: number;
  readonly axisScore: number;
  readonly durationSeconds: number;
  readonly players: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly team: Team;
    readonly tankClass: TankClass;
    readonly kills: number;
    readonly deaths: number;
    readonly damageDealt: number;
    readonly damageBlocked: number;
    readonly bounces: number;
    readonly flagsCaptured: number;
    readonly classStats?: Partial<Record<TankClass, PlayerClassContribution>>;
    readonly isBot: boolean;
  }>;
}

export type LeaderboardModeFilter = 'all' | GameType;
export type LeaderboardClassFilter = 'all' | TankClass;
export type LeaderboardSortBy = 'damage' | 'kills' | 'winRate' | 'flags' | 'bounces' | 'matches';

export interface LeaderboardRow {
  readonly playerId?: string;
  readonly callsign: string;
  readonly wins: number;
  readonly matches: number;
  readonly winRate: number;
  readonly kills: number;
  readonly deaths: number;
  readonly kdRatio: number;
  readonly damageDealt: number;
  readonly avgDamage: number;
  readonly damageBlocked: number;
  readonly bounces: number;
  readonly flagsCaptured: number;
}

export type ChatChannel = 'lobby' | 'room';

export interface ChatMessage {
  readonly id: string;
  readonly channel: ChatChannel;
  readonly senderId: string;
  readonly senderName: string;
  readonly team?: Team;
  readonly isAdmin?: boolean;
  readonly text: string;
  readonly timestamp: number;
}

export interface PresenceStats {
  readonly onlineCount: number;
  readonly inLobbyCount: number;
  readonly inMatchCount: number;
}

export type ClientMessage =
  | { type: 'list_rooms' }
  | {
      type: 'create_room';
      name: string;
      mode?: RoomMode;
      matchLength?: MatchLength;
      gameType?: GameType;
      mapId?: MapId;
      fillBots?: boolean;
      waitInLobby?: boolean;
      preferredTeam?: Team;
      callsign?: string;
    }
  | { type: 'join_room'; roomId: string; preferredTeam?: Team; callsign?: string }
  | { type: 'quick_match'; callsign?: string }
  | { type: 'switch_team' }
  | { type: 'start_match' }
  | { type: 'select_class'; tankClass: TankClass }
  | { type: 'leave_room' }
  | { type: 'input'; input: PlayerInput }
  | { type: 'chat_send'; channel: ChatChannel; text: string }
  | { type: 'update_callsign'; callsign: string }
  | { type: 'ping'; clientTime: number }
  | { type: 'admin_save_config'; config: GameBalanceConfig }
  | { type: 'admin_reset_config' };

export type ServerMessage =
  | {
      type: 'welcome';
      playerId: string;
      email: string;
      callsign: string;
      isAdmin: boolean;
      isGuest?: boolean;
      balanceConfig: GameBalanceConfig;
      rooms: RoomSummary[];
      presence: PresenceStats;
      lobbyChat: ChatMessage[];
    }
  | { type: 'guest_queue'; position: number; totalWaiting: number; maxSlots: number }
  | { type: 'balance_updated'; balanceConfig: GameBalanceConfig; isAdmin: boolean; notice?: string }
  | { type: 'rooms_list'; rooms: RoomSummary[]; presence: PresenceStats }
  | { type: 'presence'; presence: PresenceStats }
  | { type: 'chat_message'; message: ChatMessage }
  | {
      type: 'room_joined';
      roomId: string;
      team: Team;
      roomName: string;
      mode: RoomMode;
      matchLength: MatchLength;
      gameType: GameType;
      mapId: MapId;
      maxPerTeam: number;
      waitInLobby: boolean;
      hostId: string;
      roomChat: ChatMessage[];
    }
  | {
      type: 'state';
      tick: number;
      serverTime: number;
      status: RoomStatus;
      hostId: string;
      countdownRemaining: number;
      timeRemaining: number;
      scoreToWin: number;
      alliesScore: number;
      axisScore: number;
      flags: FlagState[];
      tanks: TankState[];
      projectiles: ProjectileState[];
      events: HitEvent[];
    }
  | { type: 'match_ended'; summary: MatchSummary }
  | { type: 'pong'; clientTime: number; serverTime: number }
  | { type: 'error'; message: string };
