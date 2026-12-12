import {
  BARREL_MAX_PITCH,
  BARREL_MIN_PITCH,
  BARREL_PITCH_SPEED,
  MAPS,
  SHELL_CRIT_MULTIPLIER,
  TANK_CLASSES,
  TANK_HEIGHT,
  TANK_HULL_HEIGHT,
  TANK_TRACKS_HEIGHT,
  getEffectiveTankSpec,
  type GameBalanceConfig,
  type MapDefinition,
  type Obstacle,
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
  radius: number,
  map: MapDefinition = MAPS.fortress
): { x: number; z: number } {
  const arenaHalf = map.arenaHalf;
  let nx = clamp(x, -arenaHalf + radius, arenaHalf - radius);
  let nz = clamp(z, -arenaHalf + radius, arenaHalf - radius);

  for (const obs of map.obstacles) {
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
  tank: Pick<
    TankState,
    'tankClass' | 'x' | 'z' | 'speed' | 'bodyYaw' | 'turretYaw' | 'barrelPitch' | 'modules'
  >,
  input: Pick<PlayerInput, 'throttle' | 'turn' | 'turretYaw' | 'barrelPitch'>,
  dt: number,
  map: MapDefinition = MAPS.fortress,
  balance?: GameBalanceConfig
): void {
  const spec = getEffectiveTankSpec(tank.tankClass, balance);
  const throttle = clamp(input.throttle, -1, 1);
  const turn = clamp(input.turn, -1, 1);

  let moveMult = 1;
  let turnMult = 1;
  if (tank.modules.tracks === 'broken') {
    // Broken tracks: COMPLETE immobilization until repaired (auto-repair or [R] kit)!
    moveMult = 0;
    turnMult = 0;
    tank.speed = 0;
  } else if (tank.modules.tracks === 'damaged') {
    moveMult *= 0.62;
    turnMult *= 0.65;
  }
  if (tank.modules.engine === 'broken') {
    moveMult *= 0.38;
  } else if (tank.modules.engine === 'damaged') {
    moveMult *= 0.65;
  }

  const turretMult =
    tank.modules.turret === 'broken' ? 0.32 : tank.modules.turret === 'damaged' ? 0.58 : 1;

  // Authentic tank hull traverse (slower when stationary vs neutral-steer feel)
  tank.bodyYaw = normalizeAngle(tank.bodyYaw + turn * spec.turnSpeed * turnMult * dt);

  // Authentic tank mass & inertia (Lights snappy, Heavies heavy diesel torque!)
  const targetSpeed =
    (throttle >= 0 ? throttle * spec.forwardSpeed : throttle * spec.reverseSpeed) * moveMult;
  const accelRate =
    tank.tankClass === 'light'
      ? 24
      : tank.tankClass === 'heavy'
        ? 9.5
        : tank.tankClass === 'td'
          ? 14.5
          : 16.5;
  const decelRate = accelRate * 1.65;

  if (moveMult === 0) {
    tank.speed = 0;
  } else {
    const rate = Math.abs(targetSpeed) > Math.abs(tank.speed) ? accelRate : decelRate;
    const diff = targetSpeed - tank.speed;
    const maxStep = rate * dt;
    if (Math.abs(diff) <= maxStep) {
      tank.speed = targetSpeed;
    } else {
      tank.speed += Math.sign(diff) * maxStep;
    }
  }

  const nextX = tank.x + Math.sin(tank.bodyYaw) * tank.speed * dt;
  const nextZ = tank.z + Math.cos(tank.bodyYaw) * tank.speed * dt;

  const resolved = resolveTankCollisions(nextX, nextZ, spec.radius, map);
  // Dampen speed if ramming into an obstacle or arena wall
  if (Math.hypot(resolved.x - nextX, resolved.z - nextZ) > 0.02) {
    tank.speed *= 0.4;
  }
  tank.x = resolved.x;
  tank.z = resolved.z;

  // Turreted tanks rotate 360 deg; turretless Tank Destroyers clamp gun traverse inside limited casemate arc!
  if (spec.hasTurret) {
    tank.turretYaw = rotateTowards(
      tank.turretYaw,
      input.turretYaw,
      spec.turretTurnSpeed * turretMult * dt
    );
  } else {
    const desiredRel = clamp(
      normalizeAngle(input.turretYaw - tank.bodyYaw),
      -spec.gunTraverseHalfArc,
      spec.gunTraverseHalfArc
    );
    const clampedWorldTarget = normalizeAngle(tank.bodyYaw + desiredRel);
    const stepped = rotateTowards(
      tank.turretYaw,
      clampedWorldTarget,
      spec.turretTurnSpeed * turretMult * dt
    );
    const finalRel = clamp(
      normalizeAngle(stepped - tank.bodyYaw),
      -spec.gunTraverseHalfArc,
      spec.gunTraverseHalfArc
    );
    tank.turretYaw = normalizeAngle(tank.bodyYaw + finalRel);
  }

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
  obstacles: readonly Obstacle[] = MAPS.fortress.obstacles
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
 * Class-aware Wunderwaffe armor, slope-based ricochet, track absorption & module damage.
 */
export function resolveArmorImpact(
  proj: ProjectileState,
  target: TankState,
  balance?: GameBalanceConfig
): ArmorResolution {
  const targetSpec = getEffectiveTankSpec(target.tankClass, balance);

  const horizSpeed = Math.hypot(proj.vx, proj.vz) || 1;
  const inX = -proj.vx / horizSpeed;
  const inZ = -proj.vz / horizSpeed;

  const fwdX = Math.sin(target.bodyYaw);
  const fwdZ = Math.cos(target.bodyYaw);
  const rightX = Math.cos(target.bodyYaw);
  const rightZ = -Math.sin(target.bodyYaw);

  const relX = proj.x - target.x;
  const relZ = proj.z - target.z;
  const localForward = relX * fwdX + relZ * fwdZ;
  const localRight = relX * rightX + relZ * rightZ;

  const hitTurret = targetSpec.hasTurret && proj.y > TANK_HULL_HEIGHT;
  const hitTracks =
    proj.y <= TANK_TRACKS_HEIGHT + 0.14 && Math.abs(localRight) > targetSpec.radius * 0.42;

  const normForward = localForward / (targetSpec.radius * 1.15);
  const normRight = localRight / (targetSpec.radius * 0.78);
  let face: 'front' | 'side' | 'rear';
  let normalX: number;
  let normalZ: number;
  let baseArmorMm: number;

  if (Math.abs(normForward) >= Math.abs(normRight)) {
    if (normForward >= 0) {
      face = 'front';
      normalX = fwdX;
      normalZ = fwdZ;
      baseArmorMm = targetSpec.armorFrontMm;
    } else {
      face = 'rear';
      normalX = -fwdX;
      normalZ = -fwdZ;
      baseArmorMm = targetSpec.armorRearMm;
    }
  } else {
    face = 'side';
    const sideSign = normRight >= 0 ? 1 : -1;
    normalX = rightX * sideSign;
    normalZ = rightZ * sideSign;
    baseArmorMm = targetSpec.armorSideMm;
  }

  const cosAngle = clamp(inX * normalX + inZ * normalZ, 0.08, 1);
  const angleDeg = (Math.acos(cosAngle) * 180) / Math.PI;

  // Track absorption (low angled side shots get eaten by tracks -> 0 HP dmg, tracks snapped!)
  if (hitTracks && face === 'side' && angleDeg > 34) {
    return {
      outcome: 'absorbed',
      zone: 'tracks',
      damage: 0,
      damagedModule: 'tracks',
    };
  }

  // Ricochet check (sloped Medium/TD bounce at shallower angles than boxy Heavy!)
  const ricochetThreshold = face === 'front' ? targetSpec.ricochetAngleDeg : 68;
  if (!proj.bounced && proj.kind === 'shell' && face !== 'rear' && angleDeg >= ricochetThreshold) {
    const vDotN = proj.vx * normalX + proj.vz * normalZ;
    const rx = (proj.vx - 2 * vDotN * normalX) * 0.65;
    const rz = (proj.vz - 2 * vDotN * normalZ) * 0.65;
    const ry = Math.abs(proj.vy) * 0.45 + 8.5;
    return {
      outcome: 'ricochet',
      zone: hitTurret ? 'turret' : face,
      damage: 0,
      ricochetVx: rx,
      ricochetVy: ry,
      ricochetVz: rz,
    };
  }

  // Effective armor vs shell/rocket penetration
  // Keep flat front shots true to class table (Light 68 vs Med 102/Heavy 155, Med 118 vs Heavy 155, TD 188 vs Heavy 155!)
  const effectiveArmorMm = baseArmorMm / Math.max(0.42, cosAngle);
  const falloff = proj.kind === 'rocket' ? 0 : proj.distanceTraveled * 0.14;
  const penetrationMm = Math.max(35, proj.penetrationMm - falloff);

  if (effectiveArmorMm > penetrationMm) {
    return {
      outcome: 'non_pen',
      zone: hitTurret ? 'turret' : face,
      damage: 0,
    };
  }

  // Penetration!
  const isCritical = face === 'rear';
  const damage = Math.round(proj.damage * (isCritical ? SHELL_CRIT_MULTIPLIER : 1));

  let damagedModule: ModuleName | undefined;
  if (face === 'rear') {
    damagedModule = 'engine';
  } else if (hitTracks) {
    damagedModule = 'tracks';
  } else if (hitTurret) {
    damagedModule = face === 'front' ? 'gun' : 'turret';
  } else if (!targetSpec.hasTurret && face === 'front' && proj.y > 1.05) {
    damagedModule = 'gun';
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
  dt: number,
  map: MapDefinition = MAPS.fortress
): { hit: 'none' | 'ground' | 'obstacle' | 'tank'; target?: TankState } {
  const substeps = 4;
  const subDt = dt / substeps;

  for (let i = 0; i < substeps; i++) {
    const prevX = proj.x;
    const prevZ = proj.z;
    proj.vy -= proj.gravity * subDt;
    proj.x += proj.vx * subDt;
    proj.y += proj.vy * subDt;
    proj.z += proj.vz * subDt;
    proj.distanceTraveled += Math.hypot(proj.x - prevX, proj.z - prevZ);

    if (proj.y <= 0 || Math.abs(proj.x) > map.arenaHalf || Math.abs(proj.z) > map.arenaHalf) {
      proj.y = Math.max(0, proj.y);
      return { hit: 'ground' };
    }

    if (pointInsideObstacle(proj.x, proj.y, proj.z, map.obstacles)) {
      return { hit: 'obstacle' };
    }

    for (const tank of tanks) {
      if (!tank.alive || tank.id === proj.ownerId || tank.team === proj.team) continue;
      if (proj.y < 0 || proj.y > TANK_HEIGHT + 0.35) continue;
      const r = TANK_CLASSES[tank.tankClass].radius + 0.35;
      const dx = proj.x - tank.x;
      const dz = proj.z - tank.z;
      if (dx * dx + dz * dz <= r * r) {
        return { hit: 'tank', target: tank };
      }
    }
  }

  proj.ttl -= dt;
  return { hit: 'none' };
}
