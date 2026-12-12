export type Team = 'blue' | 'orange';

export interface PlayerInput {
  readonly seq: number;
  readonly throttle: number; // -1..1
  readonly turn: number; // -1..1
  readonly turretYaw: number; // world-space desired turret yaw (radians)
  readonly barrelPitch: number; // desired gun pitch (radians)
  readonly fire: boolean;
}

export interface TankState {
  id: string;
  name: string;
  team: Team;
  x: number;
  z: number;
  bodyYaw: number;
  turretYaw: number;
  barrelPitch: number;
  hp: number;
  maxHp: number;
  reloadRemaining: number;
  alive: boolean;
  respawnRemaining: number;
  kills: number;
  deaths: number;
  isBot: boolean;
}

export interface ProjectileState {
  id: string;
  ownerId: string;
  team: Team;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ttl: number;
}

export interface RoomSummary {
  readonly roomId: string;
  readonly name: string;
  readonly maxPerTeam: number;
  readonly blueCount: number;
  readonly orangeCount: number;
  readonly humanCount: number;
  readonly status: 'waiting' | 'playing' | 'finished';
  readonly createdAt: number;
}

export interface HitEvent {
  readonly projectileId: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly kind: 'tank' | 'obstacle' | 'ground';
  readonly targetId?: string;
  readonly attackerId?: string;
  readonly damage?: number;
  readonly destroyed?: boolean;
}

export interface MatchSummary {
  readonly roomId: string;
  readonly winner: Team | 'draw';
  readonly blueScore: number;
  readonly orangeScore: number;
  readonly durationSeconds: number;
  readonly players: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly team: Team;
    readonly kills: number;
    readonly deaths: number;
    readonly isBot: boolean;
  }>;
}

export type ClientMessage =
  | { type: 'list_rooms' }
  | { type: 'create_room'; name: string; withBot?: boolean; callsign?: string }
  | { type: 'join_room'; roomId: string; callsign?: string }
  | { type: 'leave_room' }
  | { type: 'input'; input: PlayerInput }
  | { type: 'ping'; clientTime: number };

export type ServerMessage =
  | { type: 'welcome'; playerId: string; email: string; callsign: string; rooms: RoomSummary[] }
  | { type: 'rooms_list'; rooms: RoomSummary[] }
  | { type: 'room_joined'; roomId: string; team: Team; roomName: string; maxPerTeam: number }
  | {
      type: 'state';
      tick: number;
      serverTime: number;
      status: 'waiting' | 'playing' | 'finished';
      timeRemaining: number;
      blueScore: number;
      orangeScore: number;
      tanks: TankState[];
      projectiles: ProjectileState[];
      events: HitEvent[];
    }
  | { type: 'match_ended'; summary: MatchSummary }
  | { type: 'pong'; clientTime: number; serverTime: number }
  | { type: 'error'; message: string };
