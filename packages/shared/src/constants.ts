export interface Obstacle {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly halfW: number;
  readonly halfD: number;
  readonly height: number;
}

export const ARENA_SIZE = 90;
export const ARENA_HALF = ARENA_SIZE / 2;

export const OBSTACLES: readonly Obstacle[] = [
  {
    id: 'center-cover',
    x: 0,
    z: 0,
    halfW: 9,
    halfD: 4.5,
    height: 4.2,
  },
];

export const TICK_RATE = 20;
export const TICK_DT = 1 / TICK_RATE;

export const TANK_RADIUS = 1.9;
export const TANK_HEIGHT = 2.4;
export const TANK_MUZZLE_HEIGHT = 1.75;
export const TANK_MUZZLE_OFFSET = 3.2;

export const TANK_MAX_HP = 100;
export const TANK_FORWARD_SPEED = 11.5;
export const TANK_REVERSE_SPEED = 6.5;
export const TANK_TURN_SPEED = 1.9;
export const TURRET_TURN_SPEED = 3.4;
export const BARREL_MIN_PITCH = -0.08;
export const BARREL_MAX_PITCH = 0.35;
export const BARREL_PITCH_SPEED = 1.8;

export const RELOAD_SECONDS = 1.5;
export const SHELL_SPEED = 52;
export const SHELL_GRAVITY = 12;
export const SHELL_DAMAGE = 35;
export const SHELL_MAX_TTL = 4;

export const RESPAWN_SECONDS = 3;
export const KILLS_TO_WIN = 5;
export const MATCH_DURATION_SECONDS = 180;
