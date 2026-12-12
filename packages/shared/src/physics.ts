import {
  ARENA_HALF,
  ARMOR_FRONT_MM,
  ARMOR_REAR_MM,
  ARMOR_SIDE_MM,
  BARREL_MAX_PITCH,
  BARREL_MIN_PITCH,
  BARREL_PITCH_SPEED,
  OBSTACLES,
  Obstacle,
  RICOCHET_ANGLE_DEG,
  SHELL_BASE_PENETRATION,
  SHELL_CRIT_MULTIPLIER,
  SHELL_DAMAGE,
  SHELL_GRAVITY,
  TANK_FORWARD_SPEED,
  TANK_HEIGHT,
  TANK_HULL_HEIGHT,
  TANK_RADIUS,
  TANK_REVERSE_SPEED,
  TANK_TRACKS_HEIGHT,
  TANK_TURN_SPEED,
  TURRET_TURN_SPEED,
} from './constants.js';
import type {
  ImpactOutcome,
  ModuleName,
  PlayerInput,
  ProjectileState,
  TankModules,
  TankState,
} from './protocol.js';

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function normalizeAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function rotateTowards(current: number, target: number, maxDelta: number): number {
  const diff = normalizeAngle(target - current);
  if (Math.abs(diff) <= maxDelta) {
    return normalizeAngle(target);
  }
  return normalizeAngle(current + Math.sign(diff) * maxDelta);
}

export function createHealthyModules(): TankModules {
  return {
    tracks: 'ok',
    engine: 'ok',
    gun: 'ok',
    turret: 'ok',
    tracksTimer: 0,
    engineTimer: 0,
    gunTimer: 0,
    turretTimer: 0,
  };
}

export function resolveTankCollisions(
  x: number,
  z: number,
  radius: number = TANK_RADIUS,
  arenaHalf: number = ARENA_HALF,
  obstacles: readonly Obstacle[] = OBSTACLES
): { x: number; z: number } {
  let nx = clamp(x, -arenaHalf + radius, arenaHalf - radius);
  let nz = clamp(z, -arenaHalf + radius, arenaHalf - radius);

  for (const obs of obstacles) {
    const closestX = clamp(nx, obs.x - obs.halfW, obs.x + obs.halfW);
    const closestZ = clamp(nz, obs.z - obs.halfD, obs.z + obs.halfD);
    const dx = nx - closestX;
    const dz = nz - closestZ;
    const distSq = dx * dx + dz * dz;

    if (distSq < radius * radius) {
      if (distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const overlap = radius - dist;
        nx += (dx / dist) * overlap;
        nz += (dz / dist) * overlap;
      } else {
        const penX = obs.halfW + radius - Math.abs(nx - obs.x);
        const penZ = obs.halfD + radius - Math.abs(nz - obs.z);
        if (penX < penZ) {
          nx += nx >= obs.x ? penX : -penX;
        } else {
          nz += nz >= obs.z ? penZ : -penZ;
        }
      }
    }
  }

  return {
    x: clamp(nx, -arenaHalf + radius, arenaHalf - radius),
    z: clamp(nz, -arenaHalf + radius, arenaHalf - radius),
  };
}

export function stepTankMotion(
  tank: Pick<TankState, 'x' | 'z' | 'bodyYaw' | 'turretYaw' | 'barrelPitch' | 'modules'>,
  input: Pick<PlayerInput, 'throttle' | 'turn' | 'turretYaw' | 'barrelPitch'>,
  dt: number
): void {
  const throttle = clamp(input.throttle, -1, 1);
  const turn = clamp(input.turn, -1, 1);

  // Module penalties!
  let moveMult = 1;
  let turnMult = 1;
  if (tank.modules.tracks === 'broken') {
    moveMult = 0;
    turnMult = 0;
  } else if (tank.modules.tracks === 'damaged') {
    moveMult *= 0.6;
    turnMult *= 0.65;
  }
  if (tank.modules.engine === 'broken') {
    moveMult *= 0.4;
  } else if (tank.modules.engine === 'damaged') {
    moveMult *= 0.62;
  }

  const turretMult =
    tank.modules.turret === 'broken' ? 0.35 : tank.modules.turret === 'damaged' ? 0.55 : 1;

  tank.bodyYaw = normalizeAngle(tank.bodyYaw + turn * TANK_TURN_SPEED * turnMult * dt);

  const baseSpeed = throttle >= 0 ? throttle * TANK_FORWARD_SPEED : throttle * TANK_REVERSE_SPEED;
  const speed = baseSpeed * moveMult;
  const nextX = tank.x + Math.sin(tank.bodyYaw) * speed * dt;
  const nextZ = tank.z + Math.cos(tank.bodyYaw) * speed * dt;

  const resolved = resolveTankCollisions(nextX, nextZ);
  tank.x = resolved.x;
  tank.z = resolved.z;

  // Independent turret yaw & gun barrel elevation/depression
  tank.turretYaw = rotateTowards(
    tank.turretYaw,
    input.turretYaw,
    TURRET_TURN_SPEED * turretMult * dt
  );
  const clampedTargetPitch = clamp(input.barrelPitch, BARREL_MIN_PITCH, BARREL_MAX_PITCH);
  const pitchDiff = clampedTargetPitch - tank.barrelPitch;
  const maxPitchStep = BARREL_PITCH_SPEED * dt;
  if (Math.abs(pitchDiff) <= maxPitchStep) {
    tank.barrelPitch = clampedTargetPitch;
  } else {
    tank.barrelPitch += Math.sign(pitchDiff) * maxPitchStep;
  }
}

export function pointInsideObstacle(
  x: number,
  y: number,
  z: number,
  obstacles: readonly Obstacle[] = OBSTACLES
): boolean {
  for (const obs of obstacles) {
    if (
      y <= obs.height &&
      x >= obs.x - obs.halfW &&
      x <= obs.x + obs.halfW &&
      z >= obs.z - obs.halfD &&
      z <= obs.z + obs.halfD
    ) {
      return true;
    }
  }
  return false;
}

export interface ArmorResolution {
  readonly outcome: ImpactOutcome;
  readonly zone: 'front' | 'side' | 'rear' | 'tracks' | 'turret';
  readonly damage: number;
  readonly damagedModule?: ModuleName;
  readonly ricochetVx?: number;
  readonly ricochetVy?: number;
  readonly ricochetVz?: number;
}

/**
 * World of Tanks / War Thunder-inspired armor angle, ricochet, track absorption & module damage.
 */
export function resolveArmorImpact(proj: ProjectileState, target: TankState): ArmorResolution {
  // Incoming horizontal direction vector (pointing FROM target TOWARD incoming shell)
  const horizSpeed = Math.hypot(proj.vx, proj.vz) || 1;
  const inX = -proj.vx / horizSpeed;
  const inZ = -proj.vz / horizSpeed;

  // Tank forward & right vectors in world XZ
  const fwdX = Math.sin(target.bodyYaw);
  const fwdZ = Math.cos(target.bodyYaw);
  const rightX = Math.cos(target.bodyYaw);
  const rightZ = -Math.sin(target.bodyYaw);

  // Relative hit offset from tank center
  const relX = proj.x - target.x;
  const relZ = proj.z - target.z;
  const localForward = relX * fwdX + relZ * fwdZ;
  const localRight = relX * rightX + relZ * rightZ;

  // Determine hit height zone: tracks (lower side), hull, or turret
  const hitTurret = proj.y > TANK_HULL_HEIGHT;
  const hitTracks = proj.y <= TANK_TRACKS_HEIGHT && Math.abs(localRight) > 0.95;

  // Determine facing surface normal based on impact position on box (width 2.8, length 4.0)
  const normForward = localForward / 2.0;
  const normRight = localRight / 1.4;
  let face: 'front' | 'side' | 'rear';
  let normalX: number;
  let normalZ: number;
  let baseArmorMm: number;

  if (Math.abs(normForward) >= Math.abs(normRight)) {
    if (normForward >= 0) {
      face = 'front';
      normalX = fwdX;
      normalZ = fwdZ;
      baseArmorMm = hitTurret ? ARMOR_FRONT_MM + 12 : ARMOR_FRONT_MM;
    } else {
      face = 'rear';
      normalX = -fwdX;
      normalZ = -fwdZ;
      baseArmorMm = hitTurret ? ARMOR_REAR_MM + 15 : ARMOR_REAR_MM;
    }
  } else {
    face = 'side';
    const sideSign = normRight >= 0 ? 1 : -1;
    normalX = rightX * sideSign;
    normalZ = rightZ * sideSign;
    baseArmorMm = hitTurret ? ARMOR_SIDE_MM + 10 : ARMOR_SIDE_MM;
  }

  // Incidence angle between incoming shell vector and armor plate normal (0 deg = flat, 90 deg = grazing)
  const cosAngle = clamp(inX * normalX + inZ * normalZ, 0.05, 1);
  const angleDeg = (Math.acos(cosAngle) * 180) / Math.PI;

  // Track absorption: low side shots can be eaten by tracks/suspension (0 HP dmg, tracks broken/damaged!)
  if (hitTracks && face === 'side' && angleDeg > 32) {
    return {
      outcome: 'absorbed',
      zone: 'tracks',
      damage: 0,
      damagedModule: 'tracks',
    };
  }

  // Ricochet check: oblique angle on front or side armor deflects shell physically!
  if (!proj.bounced && face !== 'rear' && angleDeg >= RICOCHET_ANGLE_DEG) {
    // Reflect horizontal velocity off armor normal: v' = v - 2(v·n)n
    const vDotN = proj.vx * normalX + proj.vz * normalZ;
    const rx = (proj.vx - 2 * vDotN * normalX) * 0.65;
    const rz = (proj.vz - 2 * vDotN * normalZ) * 0.65;
    const ry = Math.abs(proj.vy) * 0.5 + 8;
    return {
      outcome: 'ricochet',
      zone: hitTurret ? 'turret' : face,
      damage: 0,
      ricochetVx: rx,
      ricochetVy: ry,
      ricochetVz: rz,
    };
  }

  // Effective armor vs shell penetration (with slight distance falloff)
  const effectiveArmorMm = baseArmorMm / cosAngle;
  const penetrationMm = Math.max(
    65,
    SHELL_BASE_PENETRATION - proj.distanceTraveled * 0.25
  );

  if (effectiveArmorMm > penetrationMm) {
    return {
      outcome: 'non_pen',
      zone: hitTurret ? 'turret' : face,
      damage: 0,
    };
  }

  // Penetration! Calculate damage & contextual module damage
  const isCritical = face === 'rear';
  const damage = Math.round(SHELL_DAMAGE * (isCritical ? SHELL_CRIT_MULTIPLIER : 1));

  let damagedModule: ModuleName | undefined;
  if (face === 'rear') {
    damagedModule = 'engine';
  } else if (hitTracks) {
    damagedModule = 'tracks';
  } else if (hitTurret) {
    damagedModule = face === 'front' ? 'gun' : 'turret';
  } else if (face === 'side' && Math.abs(localForward) > 0.7) {
    damagedModule = localForward < 0 ? 'engine' : 'tracks';
  }

  return {
    outcome: isCritical ? 'critical' : 'penetration',
    zone: hitTurret ? 'turret' : face,
    damage,
    damagedModule,
  };
}

export function stepProjectile(
  proj: ProjectileState,
  tanks: readonly TankState[],
  dt: number
): { hit: 'none' | 'ground' | 'obstacle' | 'tank'; target?: TankState } {
  const substeps = 4;
  const subDt = dt / substeps;

  for (let i = 0; i < substeps; i++) {
    const prevX = proj.x;
    const prevZ = proj.z;
    proj.vy -= SHELL_GRAVITY * subDt;
    proj.x += proj.vx * subDt;
    proj.y += proj.vy * subDt;
    proj.z += proj.vz * subDt;
    proj.distanceTraveled += Math.hypot(proj.x - prevX, proj.z - prevZ);

    if (proj.y <= 0 || Math.abs(proj.x) > ARENA_HALF || Math.abs(proj.z) > ARENA_HALF) {
      proj.y = Math.max(0, proj.y);
      return { hit: 'ground' };
    }

    if (pointInsideObstacle(proj.x, proj.y, proj.z)) {
      return { hit: 'obstacle' };
    }

    for (const tank of tanks) {
      if (!tank.alive || tank.id === proj.ownerId || tank.team === proj.team) continue;
      if (proj.y < 0 || proj.y > TANK_HEIGHT + 0.35) continue;
      const dx = proj.x - tank.x;
      const dz = proj.z - tank.z;
      if (dx * dx + dz * dz <= (TANK_RADIUS + 0.35) * (TANK_RADIUS + 0.35)) {
        return { hit: 'tank', target: tank };
      }
    }
  }

  proj.ttl -= dt;
  return { hit: 'none' };
}
