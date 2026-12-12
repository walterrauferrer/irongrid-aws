export interface Obstacle {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly halfW: number;
  readonly halfD: number;
  readonly height: number;
  readonly kind?: 'bunker' | 'wall' | 'low-cover';
}

export const ARENA_SIZE = 140;
export const ARENA_HALF = ARENA_SIZE / 2;

// Medium tactical arena designed for 4 players (2v2) and scalable up to 7v7
export const OBSTACLES: readonly Obstacle[] = [
  // Central fortress split into two pillars creating a contested center corridor
  { id: 'center-west', x: -10, z: 0, halfW: 6, halfD: 4.5, height: 4.6, kind: 'bunker' },
  { id: 'center-east', x: 10, z: 0, halfW: 6, halfD: 4.5, height: 4.6, kind: 'bunker' },

  // Hull-down low covers north/south of center (protects hull, lets turret peek!)
  { id: 'hulldown-north', x: 0, z: -18, halfW: 7, halfD: 1.8, height: 1.35, kind: 'low-cover' },
  { id: 'hulldown-south', x: 0, z: 18, halfW: 7, halfD: 1.8, height: 1.35, kind: 'low-cover' },

  // Symmetrical flanking walls for sidescraping & angled armor duels
  { id: 'flank-nw', x: -34, z: -22, halfW: 5, halfD: 10, height: 4.2, kind: 'wall' },
  { id: 'flank-ne', x: 34, z: -22, halfW: 5, halfD: 10, height: 4.2, kind: 'wall' },
  { id: 'flank-sw', x: -34, z: 22, halfW: 5, halfD: 10, height: 4.2, kind: 'wall' },
  { id: 'flank-se', x: 34, z: 22, halfW: 5, halfD: 10, height: 4.2, kind: 'wall' },

  // Mid-flank angled cover blocks
  { id: 'mid-west', x: -46, z: 0, halfW: 4, halfD: 6, height: 3.4, kind: 'wall' },
  { id: 'mid-east', x: 46, z: 0, halfW: 4, halfD: 6, height: 3.4, kind: 'wall' },

  // Spawn shields so players can't be sniped instantly on respawn
  { id: 'spawn-north', x: 0, z: -44, halfW: 11, halfD: 2.2, height: 3.8, kind: 'wall' },
  { id: 'spawn-south', x: 0, z: 44, halfW: 11, halfD: 2.2, height: 3.8, kind: 'wall' },
];

export const TICK_RATE = 20;
export const TICK_DT = 1 / TICK_RATE;

export const TANK_RADIUS = 1.95;
export const TANK_HEIGHT = 2.45;
export const TANK_HULL_HEIGHT = 1.25;
export const TANK_TRACKS_HEIGHT = 0.72;
export const TANK_MUZZLE_HEIGHT = 1.78;
export const TANK_MUZZLE_OFFSET = 3.25;

export const TANK_MAX_HP = 150;
export const TANK_FORWARD_SPEED = 12.5;
export const TANK_REVERSE_SPEED = 7.0;
export const TANK_TURN_SPEED = 1.95;
export const TURRET_TURN_SPEED = 2.8;
export const BARREL_MIN_PITCH = -0.14; // -8 deg depression
export const BARREL_MAX_PITCH = 0.38; // +22 deg elevation
export const BARREL_PITCH_SPEED = 1.6;

export const RELOAD_SECONDS = 2.0;
export const SHELL_SPEED = 62;
export const SHELL_GRAVITY = 12.5;
export const SHELL_DAMAGE = 40;
export const SHELL_CRIT_MULTIPLIER = 1.35;
export const SHELL_BASE_PENETRATION = 115; // mm
export const SHELL_MAX_TTL = 4.5;

// Armor thicknesses (mm)
export const ARMOR_FRONT_MM = 92;
export const ARMOR_SIDE_MM = 56;
export const ARMOR_REAR_MM = 28;
export const RICOCHET_ANGLE_DEG = 67; // oblique impacts above this angle ricochet!

// Module repair timers
export const MODULE_AUTO_REPAIR_SECONDS = 7.5;
export const REPAIR_KIT_COOLDOWN_SECONDS = 20;

export const RESPAWN_SECONDS = 3.5;
export const KILLS_TO_WIN_1V1 = 5;
export const KILLS_TO_WIN_2V2 = 10;
export const KILLS_TO_WIN_7V7 = 25;
export const MATCH_DURATION_SECONDS = 240;
