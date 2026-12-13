export type Team = 'allies' | 'axis';
export type TankClass = 'light' | 'medium' | 'heavy' | 'td';
export type GameType = 'elimination' | 'capture';
export type MapId =
  | 'fortress'
  | 'iron_ridge'
  | 'sunken_town'
  | 'flag_valley'
  | 'hill_73'
  | 'river_crossing';

export interface TerrainHill {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly height: number; // positive = hill/ridge, negative = valley/basin/riverbed
}

export interface Obstacle {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly halfW: number;
  readonly halfD: number;
  readonly height: number;
  readonly kind?: 'bunker' | 'wall' | 'low-cover' | 'pillar';
}

export interface FlagDefinition {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export type MapBiome =
  | 'industrial'
  | 'desert'
  | 'autumn_village'
  | 'valley'
  | 'winter'
  | 'river';

export interface MapDefinition {
  readonly id: MapId;
  readonly name: string;
  readonly subtitle: string;
  readonly biome: MapBiome;
  readonly gameType: GameType;
  readonly arenaSize: number;
  readonly arenaHalf: number;
  readonly hills: readonly TerrainHill[];
  readonly obstacles: readonly Obstacle[];
  readonly flags: readonly FlagDefinition[];
  readonly alliesSpawnZ: number;
  readonly axisSpawnZ: number;
}

export interface TankClassBalance {
  maxHp: number;
  forwardSpeed: number;
  reverseSpeed: number;
  turnSpeed: number;
  turretTurnSpeed: number;
  reloadSeconds: number;
  shellSpeed: number;
  shellGravity: number;
  shellDamage: number;
  penetrationMm: number;
  armorFrontMm: number;
  armorSideMm: number;
  armorRearMm: number;
  ricochetAngleDeg: number;
}

export interface TankClassSpec extends TankClassBalance {
  readonly id: TankClass;
  readonly label: string;
  readonly role: string;
  readonly axisName: string;
  readonly alliesName: string;
  readonly hasTurret: boolean;
  readonly gunTraverseHalfArc: number; // radians for turretless TD (Math.PI for turreted)
  readonly hasRockets: boolean;
  readonly radius: number;
  readonly muzzleHeight: number;
  readonly muzzleOffset: number;
}

export interface RocketBalance {
  count: number;
  salvoInterval: number;
  cooldownSeconds: number;
  speed: number;
  gravity: number;
  damage: number;
  penetrationMm: number;
  spreadRad: number;
}

export interface MatchRulesBalance {
  blitzDurationSec: number; // Base Blitz duration (Batalla = 2x, Guerra = 4x)
  capturePointsBase: number; // Base Capture goal in Blitz (Batalla = 2x, Guerra = 4x)
  kills1v1: number; // Base Elimination 1v1 kills in Blitz
  kills2v2: number; // Base Elimination 2v2 kills in Blitz
  kills5v5: number; // Base Elimination 5v5 kills in Blitz
  kills7v7: number; // Base Elimination 7v7 kills in Blitz
}

export interface GameBalanceConfig {
  classes: Record<TankClass, TankClassBalance>;
  rockets: RocketBalance;
  matchRules?: MatchRulesBalance;
  adminEmails: string[];
}

export const SUPER_ADMIN_EMAIL = 'walterrauferrer@gmail.com';

export const TANK_CLASSES: Record<TankClass, TankClassSpec> = {
  light: {
    id: 'light',
    label: 'Ligero',
    role: 'Gran velocidad y cañón automático',
    axisName: 'Kugelblitz',
    alliesName: 'Gyro-Strike',
    maxHp: 260,
    forwardSpeed: 11.4,
    reverseSpeed: 6.4,
    turnSpeed: 1.55,
    hasTurret: true,
    turretTurnSpeed: 2.25,
    gunTraverseHalfArc: Math.PI,
    reloadSeconds: 0.75,
    shellSpeed: 88,
    shellGravity: 2.6,
    shellDamage: 16,
    penetrationMm: 68, // Pens Light everywhere, Med/TD sides & rear, Heavy REAR only!
    armorFrontMm: 42,
    armorSideMm: 30,
    armorRearMm: 20,
    ricochetAngleDeg: 66,
    hasRockets: false,
    radius: 1.5,
    muzzleHeight: 1.55,
    muzzleOffset: 2.45,
  },
  medium: {
    id: 'medium',
    label: 'Mediano',
    role: 'Equilibrado, con salva de cohetes [F]',
    axisName: 'Panzer-Wurf',
    alliesName: 'T64-Calliope',
    maxHp: 420,
    forwardSpeed: 8.5,
    reverseSpeed: 4.8,
    turnSpeed: 1.12,
    hasTurret: true,
    turretTurnSpeed: 1.48,
    gunTraverseHalfArc: Math.PI,
    reloadSeconds: 3.6,
    shellSpeed: 88,
    shellGravity: 2.6,
    shellDamage: 58,
    penetrationMm: 118, // Bounces off Heavy front (155mm), pens Heavy side/rear & Med/TD!
    armorFrontMm: 102,
    armorSideMm: 55,
    armorRearMm: 28,
    ricochetAngleDeg: 61,
    hasRockets: true,
    radius: 1.9,
    muzzleHeight: 1.82,
    muzzleOffset: 3.25,
  },
  heavy: {
    id: 'heavy',
    label: 'Pesado',
    role: 'Gran daño y blindaje, pero lento',
    axisName: 'Koloss',
    alliesName: 'Leviathan',
    maxHp: 680,
    forwardSpeed: 5.8,
    reverseSpeed: 3.3,
    turnSpeed: 0.72,
    hasTurret: true,
    turretTurnSpeed: 0.92,
    gunTraverseHalfArc: Math.PI,
    reloadSeconds: 5.6,
    shellSpeed: 84,
    shellGravity: 2.8,
    shellDamage: 96,
    penetrationMm: 142, // Heavy punch, struggles vs angled Heavy front (155mm)!
    armorFrontMm: 155,
    armorSideMm: 90,
    armorRearMm: 55,
    ricochetAngleDeg: 70,
    hasRockets: false,
    radius: 2.55,
    muzzleHeight: 2.38,
    muzzleOffset: 4.55,
  },
  td: {
    id: 'td',
    label: 'Cazatanques',
    role: 'Sin torreta, gran potencia de fuego',
    axisName: 'Viper',
    alliesName: 'Molot',
    maxHp: 360,
    forwardSpeed: 7.4,
    reverseSpeed: 4.3,
    turnSpeed: 0.98,
    hasTurret: false,
    turretTurnSpeed: 1.2,
    gunTraverseHalfArc: 0.25,
    reloadSeconds: 5.1,
    shellSpeed: 115, // High-velocity flat sniper shell!
    shellGravity: 1.2, // Minimal drop!
    shellDamage: 108,
    penetrationMm: 188, // Punches straight through Heavy front (155mm)!
    armorFrontMm: 118,
    armorSideMm: 48,
    armorRearMm: 25,
    ricochetAngleDeg: 57,
    hasRockets: false,
    radius: 1.95,
    muzzleHeight: 1.52,
    muzzleOffset: 3.8,
  },
};

export const ROCKET_SALVO_COUNT = 5;
export const ROCKET_SALVO_INTERVAL = 0.14;
export const ROCKET_COOLDOWN_SECONDS = 16;
export const ROCKET_SPEED = 56;
export const ROCKET_GRAVITY = 2.6;
export const ROCKET_DAMAGE = 28;
export const ROCKET_PENETRATION_MM = 84;
export const ROCKET_SPREAD_RAD = 0.075; // Imprecise area-suppression barrage!

export function createDefaultRocketBalance(): RocketBalance {
  return {
    count: ROCKET_SALVO_COUNT,
    salvoInterval: ROCKET_SALVO_INTERVAL,
    cooldownSeconds: ROCKET_COOLDOWN_SECONDS,
    speed: ROCKET_SPEED,
    gravity: ROCKET_GRAVITY,
    damage: ROCKET_DAMAGE,
    penetrationMm: ROCKET_PENETRATION_MM,
    spreadRad: ROCKET_SPREAD_RAD,
  };
}

export function getEffectiveRocketSpec(balance?: GameBalanceConfig): RocketBalance {
  const base = createDefaultRocketBalance();
  if (!balance?.rockets) return base;
  return { ...base, ...balance.rockets };
}

export function createDefaultMatchRules(): MatchRulesBalance {
  return {
    blitzDurationSec: MATCH_DURATION_SECONDS,
    capturePointsBase: CAPTURE_POINTS_TO_WIN,
    kills1v1: KILLS_TO_WIN_1V1,
    kills2v2: KILLS_TO_WIN_2V2,
    kills5v5: KILLS_TO_WIN_5V5,
    kills7v7: KILLS_TO_WIN_7V7,
  };
}

export function getEffectiveMatchRules(balance?: GameBalanceConfig): MatchRulesBalance {
  const base = createDefaultMatchRules();
  if (!balance?.matchRules) return base;
  return { ...base, ...balance.matchRules };
}

export function createDefaultBalanceConfig(): GameBalanceConfig {
  const extract = (s: TankClassSpec): TankClassBalance => ({
    maxHp: s.maxHp,
    forwardSpeed: s.forwardSpeed,
    reverseSpeed: s.reverseSpeed,
    turnSpeed: s.turnSpeed,
    turretTurnSpeed: s.turretTurnSpeed,
    reloadSeconds: s.reloadSeconds,
    shellSpeed: s.shellSpeed,
    shellGravity: s.shellGravity,
    shellDamage: s.shellDamage,
    penetrationMm: s.penetrationMm,
    armorFrontMm: s.armorFrontMm,
    armorSideMm: s.armorSideMm,
    armorRearMm: s.armorRearMm,
    ricochetAngleDeg: s.ricochetAngleDeg,
  });
  return {
    classes: {
      light: extract(TANK_CLASSES.light),
      medium: extract(TANK_CLASSES.medium),
      heavy: extract(TANK_CLASSES.heavy),
      td: extract(TANK_CLASSES.td),
    },
    rockets: createDefaultRocketBalance(),
    matchRules: createDefaultMatchRules(),
    adminEmails: [SUPER_ADMIN_EMAIL],
  };
}

export function getEffectiveTankSpec(
  tankClass: TankClass,
  balance?: GameBalanceConfig
): TankClassSpec {
  const base = TANK_CLASSES[tankClass];
  if (!balance?.classes?.[tankClass]) return base;
  return { ...base, ...balance.classes[tankClass] };
}

export const MAPS: Record<MapId, MapDefinition> = {
  // =========================================================================
  // ELIMINACIÓN (3 mapas)
  // =========================================================================
  fortress: {
    id: 'fortress',
    name: 'Fortaleza Central',
    subtitle: 'Complejo industrial · Concreto y búnkeres',
    biome: 'industrial',
    gameType: 'elimination',
    arenaSize: 140,
    arenaHalf: 70,
    alliesSpawnZ: 54,
    axisSpawnZ: -54,
    flags: [],
    hills: [
      { x: -24, z: -6, radius: 22, height: 1.4 },
      { x: 26, z: 10, radius: 24, height: 1.2 },
      { x: 0, z: 2, radius: 14, height: -0.9 },
      { x: -38, z: 28, radius: 18, height: 1.5 },
      { x: 40, z: -26, radius: 18, height: 1.3 },
    ],
    obstacles: [
      { id: 'center-west', x: -11, z: -2, halfW: 6, halfD: 4.5, height: 4.6, kind: 'bunker' },
      { id: 'center-east', x: 12, z: 3, halfW: 5.5, halfD: 4.8, height: 4.6, kind: 'bunker' },
      { id: 'hulldown-north', x: -2, z: -19, halfW: 7, halfD: 1.8, height: 1.3, kind: 'low-cover' },
      { id: 'hulldown-south', x: 4, z: 18, halfW: 7, halfD: 1.8, height: 1.3, kind: 'low-cover' },
      { id: 'flank-nw', x: -34, z: -20, halfW: 5, halfD: 9, height: 4.2, kind: 'wall' },
      { id: 'flank-ne', x: 36, z: -24, halfW: 4.5, halfD: 10, height: 4.2, kind: 'wall' },
      { id: 'flank-sw', x: -36, z: 23, halfW: 5, halfD: 9, height: 4.2, kind: 'wall' },
      { id: 'flank-se', x: 32, z: 20, halfW: 4.8, halfD: 8.5, height: 4.2, kind: 'wall' },
      { id: 'mid-west', x: -48, z: 2, halfW: 4, halfD: 6, height: 3.4, kind: 'wall' },
      { id: 'mid-east', x: 46, z: -4, halfW: 4, halfD: 6, height: 3.4, kind: 'wall' },
      { id: 'spawn-north', x: 2, z: -44, halfW: 10, halfD: 2.2, height: 3.8, kind: 'wall' },
      { id: 'spawn-south', x: -3, z: 44, halfW: 10, halfD: 2.2, height: 3.8, kind: 'wall' },
    ],
  },
  iron_ridge: {
    id: 'iron_ridge',
    name: 'Cresta de Hierro',
    subtitle: 'Desierto rocoso · Dunas y desfiladero',
    biome: 'desert',
    gameType: 'elimination',
    arenaSize: 150,
    arenaHalf: 75,
    alliesSpawnZ: 58,
    axisSpawnZ: -58,
    flags: [],
    hills: [
      { x: -34, z: -4, radius: 34, height: 3.4 }, // Commanding west ridge!
      { x: -28, z: 24, radius: 22, height: 2.2 },
      { x: 14, z: -6, radius: 26, height: -1.6 }, // Sunken central canyon road
      { x: 18, z: 18, radius: 22, height: -1.3 },
      { x: 46, z: -22, radius: 26, height: 2.5 }, // Asymmetric east sniper knoll
      { x: 42, z: 28, radius: 24, height: 1.9 },
      { x: -6, z: -34, radius: 20, height: 1.4 },
    ],
    obstacles: [
      { id: 'ir-ridge-bunk', x: -36, z: -6, halfW: 4.5, halfD: 6.5, height: 3.6, kind: 'bunker' },
      { id: 'ir-ridge-berm', x: -20, z: 6, halfW: 2.2, halfD: 7.5, height: 1.35, kind: 'low-cover' },
      { id: 'ir-canyon-1', x: 6, z: -15, halfW: 4.2, halfD: 3.2, height: 4.4, kind: 'pillar' },
      { id: 'ir-canyon-2', x: 22, z: 4, halfW: 5.2, halfD: 3.6, height: 4.2, kind: 'bunker' },
      { id: 'ir-canyon-3', x: -4, z: 20, halfW: 6.2, halfD: 2.0, height: 1.3, kind: 'low-cover' },
      { id: 'ir-east-ruin', x: 46, z: -24, halfW: 6.5, halfD: 4.2, height: 4.6, kind: 'wall' },
      { id: 'ir-east-pil', x: 48, z: 16, halfW: 3.5, halfD: 3.5, height: 4.0, kind: 'pillar' },
      { id: 'ir-nw-cover', x: -42, z: -36, halfW: 7.5, halfD: 2.4, height: 3.6, kind: 'wall' },
      { id: 'ir-se-cover', x: 24, z: 40, halfW: 8.5, halfD: 2.4, height: 3.6, kind: 'wall' },
      { id: 'ir-sw-ruin', x: -34, z: 42, halfW: 5.5, halfD: 4.0, height: 3.8, kind: 'bunker' },
    ],
  },
  sunken_town: {
    id: 'sunken_town',
    name: 'Pueblo Hundido',
    subtitle: 'Aldea otoñal en ruinas · Plaza adoquinada',
    biome: 'autumn_village',
    gameType: 'elimination',
    arenaSize: 150,
    arenaHalf: 75,
    alliesSpawnZ: 58,
    axisSpawnZ: -58,
    flags: [],
    hills: [
      { x: 0, z: 0, radius: 36, height: -1.7 }, // Sunken bombed-out village basin!
      { x: -46, z: -24, radius: 28, height: 2.9 }, // NW overlook hill
      { x: 48, z: 22, radius: 28, height: 2.8 }, // SE overlook hill
      { x: 44, z: -30, radius: 22, height: 2.1 },
      { x: -44, z: 32, radius: 22, height: 2.0 },
      { x: 10, z: -28, radius: 16, height: 1.2 },
    ],
    obstacles: [
      { id: 'st-plaza-w', x: -13, z: -8, halfW: 5.2, halfD: 3.8, height: 4.8, kind: 'wall' },
      { id: 'st-plaza-e', x: 15, z: 6, halfW: 4.6, halfD: 5.6, height: 4.8, kind: 'wall' },
      { id: 'st-mid-berm', x: -2, z: 10, halfW: 5.5, halfD: 1.8, height: 1.3, kind: 'low-cover' },
      { id: 'st-church', x: 2, z: -18, halfW: 5.5, halfD: 4.2, height: 5.2, kind: 'bunker' },
      { id: 'st-west-house', x: -32, z: 6, halfW: 4.2, halfD: 7.5, height: 4.5, kind: 'wall' },
      { id: 'st-east-house', x: 34, z: -10, halfW: 4.4, halfD: 6.8, height: 4.5, kind: 'wall' },
      { id: 'st-nw-pil', x: -46, z: -26, halfW: 3.2, halfD: 3.2, height: 3.8, kind: 'pillar' },
      { id: 'st-se-pil', x: 48, z: 24, halfW: 3.2, halfD: 3.2, height: 3.8, kind: 'pillar' },
      { id: 'st-s-berm', x: -18, z: 38, halfW: 8.5, halfD: 2.0, height: 1.35, kind: 'low-cover' },
      { id: 'st-n-berm', x: 22, z: -40, halfW: 8.5, halfD: 2.0, height: 3.5, kind: 'wall' },
    ],
  },

  // =========================================================================
  // CAPTURA DE BANDERAS (3 mapas)
  // =========================================================================
  flag_valley: {
    id: 'flag_valley',
    name: 'Valle de Banderas',
    subtitle: 'Pradera europea · 3 sectores amplios',
    biome: 'valley',
    gameType: 'capture',
    arenaSize: 160,
    arenaHalf: 80,
    alliesSpawnZ: 64,
    axisSpawnZ: -64,
    hills: [
      { x: -50, z: -6, radius: 26, height: 1.6 },
      { x: 52, z: 8, radius: 26, height: 1.8 },
      { x: 0, z: 0, radius: 24, height: -0.8 },
      { x: -18, z: -38, radius: 22, height: 1.3 },
      { x: 22, z: 38, radius: 22, height: 1.3 },
    ],
    flags: [
      { id: 'flag-a', label: 'A', x: -48, z: 0, radius: 10.5 },
      { id: 'flag-b', label: 'B', x: 0, z: 0, radius: 11.0 },
      { id: 'flag-c', label: 'C', x: 48, z: 0, radius: 10.5 },
    ],
    obstacles: [
      // West Ruins around Flag A (Heavy/Medium brawling)
      { id: 'a-cover-n', x: -48, z: -16, halfW: 8, halfD: 2.2, height: 3.8, kind: 'wall' },
      { id: 'a-cover-s', x: -48, z: 16, halfW: 8, halfD: 2.2, height: 3.8, kind: 'wall' },
      { id: 'a-cover-in', x: -35, z: 0, halfW: 2.4, halfD: 8, height: 4.2, kind: 'bunker' },

      // Center Plaza around Flag B (Wide passages >= 9m so Heavy tanks pass easily!)
      { id: 'b-berm-n', x: 0, z: -19, halfW: 6.5, halfD: 1.8, height: 1.3, kind: 'low-cover' },
      { id: 'b-berm-s', x: 0, z: 19, halfW: 6.5, halfD: 1.8, height: 1.3, kind: 'low-cover' },
      { id: 'b-pillar-nw', x: -21, z: -15, halfW: 2.6, halfD: 2.6, height: 4.5, kind: 'pillar' },
      { id: 'b-pillar-ne', x: 21, z: -15, halfW: 2.6, halfD: 2.6, height: 4.5, kind: 'pillar' },
      { id: 'b-pillar-sw', x: -21, z: 15, halfW: 2.6, halfD: 2.6, height: 4.5, kind: 'pillar' },
      { id: 'b-pillar-se', x: 21, z: 15, halfW: 2.6, halfD: 2.6, height: 4.5, kind: 'pillar' },

      // East Flank Pass around Flag C (Fast Light & Medium duels)
      { id: 'c-cover-in', x: 35, z: 0, halfW: 2.4, halfD: 8, height: 4.0, kind: 'bunker' },
      { id: 'c-pillar-n', x: 54, z: -18, halfW: 4.5, halfD: 4.5, height: 3.4, kind: 'pillar' },
      { id: 'c-pillar-s', x: 54, z: 18, halfW: 4.5, halfD: 4.5, height: 3.4, kind: 'pillar' },

      // Spawn cover walls
      { id: 'fv-spawn-n1', x: -22, z: -48, halfW: 9, halfD: 2.2, height: 3.8, kind: 'wall' },
      { id: 'fv-spawn-n2', x: 22, z: -48, halfW: 9, halfD: 2.2, height: 3.8, kind: 'wall' },
      { id: 'fv-spawn-s1', x: -22, z: 48, halfW: 9, halfD: 2.2, height: 3.8, kind: 'wall' },
      { id: 'fv-spawn-s2', x: 22, z: 48, halfW: 9, halfD: 2.2, height: 3.8, kind: 'wall' },
    ],
  },
  hill_73: {
    id: 'hill_73',
    name: 'Colina 73',
    subtitle: 'Frente invernal nevado · Cima B',
    biome: 'winter',
    gameType: 'capture',
    arenaSize: 164,
    arenaHalf: 82,
    alliesSpawnZ: 66,
    axisSpawnZ: -66,
    hills: [
      { x: 0, z: 0, radius: 32, height: 3.4 }, // Commanding Hill 73 at Flag B!
      { x: -50, z: 10, radius: 26, height: -1.7 }, // Sunken Quarry at Flag A!
      { x: 52, z: -10, radius: 28, height: 2.3 }, // Elevated Forest Ridge at Flag C!
      { x: -34, z: -36, radius: 22, height: 1.9 },
      { x: 36, z: 38, radius: 22, height: 1.8 },
    ],
    flags: [
      { id: 'flag-a', label: 'A', x: -50, z: 10, radius: 10.5 },
      { id: 'flag-b', label: 'B', x: 0, z: 0, radius: 11.5 },
      { id: 'flag-c', label: 'C', x: 52, z: -10, radius: 10.5 },
    ],
    obstacles: [
      { id: 'h73-b-nw', x: -13, z: -13, halfW: 4.2, halfD: 2.0, height: 1.35, kind: 'low-cover' },
      { id: 'h73-b-se', x: 14, z: 13, halfW: 4.5, halfD: 2.0, height: 1.35, kind: 'low-cover' },
      { id: 'h73-b-bunk', x: 17, z: -14, halfW: 3.5, halfD: 3.5, height: 3.8, kind: 'pillar' },
      { id: 'h73-a-n', x: -46, z: -8, halfW: 7.5, halfD: 2.4, height: 4.0, kind: 'wall' },
      { id: 'h73-a-in', x: -33, z: 16, halfW: 2.8, halfD: 6.5, height: 3.8, kind: 'bunker' },
      { id: 'h73-c-s', x: 48, z: 10, halfW: 7.0, halfD: 2.4, height: 4.2, kind: 'wall' },
      { id: 'h73-c-in', x: 35, z: -18, halfW: 3.2, halfD: 5.5, height: 4.0, kind: 'bunker' },
      { id: 'h73-n-cov', x: -16, z: -46, halfW: 8.5, halfD: 2.4, height: 3.8, kind: 'wall' },
      { id: 'h73-n-pil', x: 28, z: -44, halfW: 3.5, halfD: 3.5, height: 4.0, kind: 'pillar' },
      { id: 'h73-s-cov', x: 18, z: 46, halfW: 8.5, halfD: 2.4, height: 3.8, kind: 'wall' },
      { id: 'h73-s-pil', x: -28, z: 44, halfW: 3.5, halfD: 3.5, height: 4.0, kind: 'pillar' },
    ],
  },
  river_crossing: {
    id: 'river_crossing',
    name: 'Paso del Río',
    subtitle: 'Cruce fluvial con puentes y orillas altas',
    biome: 'river',
    gameType: 'capture',
    arenaSize: 164,
    arenaHalf: 82,
    alliesSpawnZ: 66,
    axisSpawnZ: -66,
    hills: [
      // Diagonal sunken riverbed running SW -> NE
      { x: -42, z: 18, radius: 22, height: -1.7 },
      { x: -14, z: 6, radius: 22, height: -1.8 },
      { x: 14, z: -6, radius: 22, height: -1.8 },
      { x: 42, z: -18, radius: 22, height: -1.7 },
      // Elevated opposing riverbanks!
      { x: -34, z: -26, radius: 28, height: 2.5 },
      { x: 34, z: 26, radius: 28, height: 2.5 },
      { x: 46, z: -46, radius: 22, height: 1.7 },
      { x: -46, z: 46, radius: 22, height: 1.7 },
    ],
    flags: [
      { id: 'flag-a', label: 'A', x: -46, z: -6, radius: 10.5 },
      { id: 'flag-b', label: 'B', x: 0, z: 0, radius: 11.0 },
      { id: 'flag-c', label: 'C', x: 46, z: 6, radius: 10.5 },
    ],
    obstacles: [
      { id: 'rc-mill-nw', x: -26, z: -16, halfW: 5.5, halfD: 4.5, height: 4.8, kind: 'wall' },
      { id: 'rc-mill-se', x: 26, z: 16, halfW: 5.5, halfD: 4.5, height: 4.8, kind: 'wall' },
      { id: 'rc-bridge-n', x: -12, z: -16, halfW: 5.0, halfD: 1.8, height: 1.35, kind: 'low-cover' },
      { id: 'rc-bridge-s', x: 12, z: 16, halfW: 5.0, halfD: 1.8, height: 1.35, kind: 'low-cover' },
      { id: 'rc-a-bunk', x: -56, z: 12, halfW: 4.5, halfD: 5.5, height: 4.2, kind: 'bunker' },
      { id: 'rc-c-bunk', x: 56, z: -12, halfW: 4.5, halfD: 5.5, height: 4.2, kind: 'bunker' },
      { id: 'rc-pil-1', x: -24, z: 26, halfW: 3.2, halfD: 3.2, height: 4.2, kind: 'pillar' },
      { id: 'rc-pil-2', x: 24, z: -26, halfW: 3.2, halfD: 3.2, height: 4.2, kind: 'pillar' },
      { id: 'rc-sp-n', x: 6, z: -48, halfW: 10, halfD: 2.2, height: 3.8, kind: 'wall' },
      { id: 'rc-sp-s', x: -6, z: 48, halfW: 10, halfD: 2.2, height: 3.8, kind: 'wall' },
    ],
  },
};

export const MAPS_BY_GAME_TYPE: Record<GameType, readonly MapId[]> = {
  elimination: ['fortress', 'iron_ridge', 'sunken_town'],
  capture: ['flag_valley', 'hill_73', 'river_crossing'],
};

// Backwards-compatible defaults
export const ARENA_SIZE = MAPS.fortress.arenaSize;
export const ARENA_HALF = MAPS.fortress.arenaHalf;
export const OBSTACLES = MAPS.fortress.obstacles;

export const TICK_RATE = 20;
export const TICK_DT = 1 / TICK_RATE;

export const TANK_HEIGHT = 2.45;
export const TANK_HULL_HEIGHT = 1.25;
export const TANK_TRACKS_HEIGHT = 0.72;
export const TANK_MUZZLE_HEIGHT = 1.78;
export const BARREL_MIN_PITCH = -0.20;
export const BARREL_MAX_PITCH = 0.38;
export const BARREL_PITCH_SPEED = 1.65;

export const SHELL_CRIT_MULTIPLIER = 1.35;
export const SHELL_MAX_TTL = 4.8;

export const MODULE_MAX_HP: Record<
  TankClass,
  { tracks: number; engine: number; gun: number; turret: number }
> = {
  light: { tracks: 50, engine: 55, gun: 50, turret: 50 },
  medium: { tracks: 68, engine: 72, gun: 68, turret: 68 },
  heavy: { tracks: 88, engine: 95, gun: 85, turret: 85 },
  td: { tracks: 68, engine: 72, gun: 70, turret: 70 },
};

export const MODULE_AUTO_REPAIR_SECONDS = 8.0;
export const TRACKS_BROKEN_REPAIR_SECONDS = 5.5;
export const ENGINE_BROKEN_REPAIR_SECONDS = 5.5;
export const REPAIR_KIT_COOLDOWN_SECONDS = 18;
export const SPAWN_PROTECTION_SECONDS = 2.0;

export const COUNTDOWN_SECONDS = 8;
export const RESPAWN_SECONDS = 5;

export const KILLS_TO_WIN_1V1 = 5;
export const KILLS_TO_WIN_2V2 = 10;
export const KILLS_TO_WIN_5V5 = 18;
export const KILLS_TO_WIN_7V7 = 25;
export const CAPTURE_POINTS_TO_WIN = 500;
export const FLAG_CAPTURE_SPEED = 0.18; // ~5.5s to capture from 0 to 1
export const FLAG_POINTS_PER_SECOND = 2.2;
export const CAPTURE_KILL_BONUS = 15;
export const MATCH_DURATION_SECONDS = 240;
export const WAR_MATCH_DURATION_SECONDS = 480;
