import {
  BARREL_MAX_PITCH,
  BARREL_MIN_PITCH,
  BARREL_PITCH_SPEED,
  MAPS,
  MODULE_MAX_HP,
  SHELL_CRIT_MULTIPLIER,
  TANK_CLASSES,
  TANK_HEIGHT,
  TANK_HULL_HEIGHT,
  TANK_TRACKS_HEIGHT,
  getEffectiveTankSpec,
  type GameBalanceConfig,
  type MapDefinition,
  type Obstacle,
  type TankClass,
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

export function createHealthyModules(tankClass: TankClass = 'medium'): TankModules {
  const max = MODULE_MAX_HP[tankClass] ?? MODULE_MAX_HP.medium;
  return {
    tracks: 'ok',
    engine: 'ok',
    gun: 'ok',
    turret: 'ok',
    tracksHp: max.tracks,
    engineHp: max.engine,
    gunHp: max.gun,
    turretHp: max.turret,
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
  // Broken tracks OR broken engine -> TOTAL immobilization (0 speed, 0 hull turn) until repaired!
  if (tank.modules.tracks === 'broken' || tank.modules.engine === 'broken') {
    moveMult = 0;
    turnMult = 0;
    tank.speed = 0;
  } else {
    if (tank.modules.tracks === 'damaged') {
      moveMult *= 0.62;
      turnMult *= 0.62;
    }
    if (tank.modules.engine === 'damaged') {
      moveMult *= 0.58;
      turnMult *= 0.72;
    }
  }

  const turretMult =
    tank.modules.turret === 'broken' ? 0.32 : tank.modules.turret === 'damaged' ? 0.58 : 1;

  // Intuitive WoT/car-style reverse steering: backing up + A curves LEFT, backing up + D curves RIGHT!
  const turnDrag = Math.abs(turn) > 0.15 ? 0.78 : 1.0;
  const reverseSteer = throttle < -0.1 || (Math.abs(throttle) <= 0.1 && tank.speed < -0.5);
  const effectiveTurn = reverseSteer ? -turn : turn;
  tank.bodyYaw = normalizeAngle(tank.bodyYaw + effectiveTurn * spec.turnSpeed * turnMult * dt);

  // Authentic tactical tank mass, diesel torque & crisp tracked ground braking (zero skating!)
  const targetSpeed =
    (throttle >= 0 ? throttle * spec.forwardSpeed : throttle * spec.reverseSpeed) *
    moveMult *
    turnDrag;
  const accelRate =
    tank.tankClass === 'light'
      ? 14.5
      : tank.tankClass === 'heavy'
        ? 5.8
        : tank.tankClass === 'td'
          ? 8.5
          : 10.2;
  // High track friction when braking or coasting so tanks plant firmly instead of sliding!
  const decelRate = accelRate * 3.4;

  if (moveMult === 0) {
    tank.speed = 0;
  } else {
    const accelerating =
      Math.sign(targetSpeed) === Math.sign(tank.speed) &&
      Math.abs(targetSpeed) > Math.abs(tank.speed);
    const rate = accelerating ? accelRate : decelRate;
    const diff = targetSpeed - tank.speed;
    const maxStep = rate * dt;
    if (Math.abs(diff) <= maxStep) {
      tank.speed = targetSpeed;
    } else {
      tank.speed += Math.sign(diff) * maxStep;
    }
    // Snap tiny crawl speeds to dead stop
    if (Math.abs(throttle) < 0.05 && Math.abs(tank.speed) < 0.25) {
      tank.speed = 0;
    }
  }

  const nextX = tank.x + Math.sin(tank.bodyYaw) * tank.speed * dt;
  const nextZ = tank.z + Math.cos(tank.bodyYaw) * tank.speed * dt;

  const resolved = resolveTankCollisions(nextX, nextZ, spec.radius, map);
  if (Math.hypot(resolved.x - nextX, resolved.z - nextZ) > 0.02) {
    tank.speed *= 0.25;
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

export function getTerrainHeight(map: MapDefinition, x: number, z: number): number {
  if (!map.hills || map.hills.length === 0) return 0;
  let h = 0;
  for (const hill of map.hills) {
    const dx = x - hill.x;
    const dz = z - hill.z;
    const distSq = dx * dx + dz * dz;
    const rSq = hill.radius * hill.radius;
    if (distSq < rSq) {
      const t = Math.sqrt(distSq) / hill.radius;
      h += hill.height * 0.5 * (1 + Math.cos(Math.PI * t));
    }
  }
  return h;
}

export function getTerrainSlope(
  map: MapDefinition,
  x: number,
  z: number
): { dhdx: number; dhdz: number } {
  const eps = 0.6;
  const dhdx = (getTerrainHeight(map, x + eps, z) - getTerrainHeight(map, x - eps, z)) / (2 * eps);
  const dhdz = (getTerrainHeight(map, x, z + eps) - getTerrainHeight(map, x, z - eps)) / (2 * eps);
  return { dhdx, dhdz };
}

export function pointInsideObstacle(
  x: number,
  y: number,
  z: number,
  obstacles: readonly Obstacle[] = MAPS.fortress.obstacles,
  map?: MapDefinition
): boolean {
  for (const obs of obstacles) {
    if (
      x >= obs.x - obs.halfW &&
      x <= obs.x + obs.halfW &&
      z >= obs.z - obs.halfD &&
      z <= obs.z + obs.halfD
    ) {
      const baseY = map ? getTerrainHeight(map, obs.x, obs.z) : 0;
      if (y <= baseY + obs.height) {
        return true;
      }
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
  balance?: GameBalanceConfig,
  map: MapDefinition = MAPS.fortress
): ArmorResolution {
  const targetSpec = getEffectiveTankSpec(target.tankClass, balance);
  const targetGroundY = getTerrainHeight(map, target.x, target.z);
  const localHitY = proj.y - targetGroundY;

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

  const hitTurret = targetSpec.hasTurret && localHitY > TANK_HULL_HEIGHT;
  const hitTracks =
    localHitY <= TANK_TRACKS_HEIGHT + 0.14 && Math.abs(localRight) > targetSpec.radius * 0.42;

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

  // Penetration! WoTB-style ±15% random damage roll (0.85..1.15), ALWAYS rounded up (Math.ceil)!
  const isCritical = face === 'rear';
  const baseDamage = proj.damage * (isCritical ? SHELL_CRIT_MULTIPLIER : 1);
  const rngRoll = 0.85 + Math.random() * 0.30;
  const damage = Math.ceil(baseDamage * rngRoll);

  let damagedModule: ModuleName | undefined;
  if (face === 'rear') {
    damagedModule = 'engine';
  } else if (hitTracks) {
    damagedModule = 'tracks';
  } else if (hitTurret) {
    damagedModule = face === 'front' ? 'gun' : 'turret';
  } else if (!targetSpec.hasTurret && face === 'front' && localHitY > 1.05) {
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

    const groundY = getTerrainHeight(map, proj.x, proj.z);
    // Generous -0.26m crest clearance prevents shots skimming over hill ridges from clipping invisible math lips
    if (
      proj.y <= groundY - 0.26 ||
      Math.abs(proj.x) > map.arenaHalf ||
      Math.abs(proj.z) > map.arenaHalf
    ) {
      proj.y = Math.max(groundY, proj.y);
      return { hit: 'ground' };
    }

    if (pointInsideObstacle(proj.x, proj.y, proj.z, map.obstacles, map)) {
      return { hit: 'obstacle' };
    }

    for (const tank of tanks) {
      if (!tank.alive || tank.id === proj.ownerId || tank.team === proj.team) continue;
      const tankY = getTerrainHeight(map, tank.x, tank.z);
      if (proj.y < tankY - 0.15 || proj.y > tankY + TANK_HEIGHT + 0.4) continue;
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

function tankMass(tankClass: TankState['tankClass']): number {
  if (tankClass === 'heavy') return 3.4;
  if (tankClass === 'td') return 1.8;
  if (tankClass === 'medium') return 1.6;
  return 0.9;
}

/**
 * Directional hull extent along collision normal (nx, nz):
 * Tanks are elongated steel hulls (~1.34x radius lengthwise, ~1.06x radius widthwise),
 * so using oriented hull extent prevents front/rear fenders from clipping into each other!
 */
function orientedHullExtent(
  tankClass: TankState['tankClass'],
  bodyYaw: number,
  nx: number,
  nz: number
): number {
  const baseR = TANK_CLASSES[tankClass].radius;
  const fwdX = Math.sin(bodyYaw);
  const fwdZ = Math.cos(bodyYaw);
  const cosAlign = Math.abs(nx * fwdX + nz * fwdZ);
  const lengthR = baseR * 1.36;
  const widthR = baseR * 1.08;
  return widthR + (lengthR - widthR) * cosAlign;
}

/**
 * Mass-weighted solid oriented tank-to-tank collision resolution (3 solver passes + directional stop).
 * Prevents tanks from overlapping/ghosting through each other; Heavies hold ground against Lights!
 */
export function resolveTankToTankCollisions(
  tanks: readonly TankState[],
  map: MapDefinition = MAPS.fortress
): void {
  const alive = tanks.filter((t) => t.alive);
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < alive.length; i++) {
      const a = alive[i];
      const rA = TANK_CLASSES[a.tankClass].radius;
      const mA = tankMass(a.tankClass);

      for (let j = i + 1; j < alive.length; j++) {
        const b = alive[j];
        const rB = TANK_CLASSES[b.tankClass].radius;
        const mB = tankMass(b.tankClass);

        let dx = b.x - a.x;
        let dz = b.z - a.z;
        let distSq = dx * dx + dz * dz;
        const maxPossible = (rA + rB) * 1.45;
        if (distSq >= maxPossible * maxPossible) continue;

        if (distSq < 1e-6) {
          dx = 0.01;
          dz = 0;
          distSq = 1e-4;
        }
        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const nz = dz / dist;

        const minDist =
          orientedHullExtent(a.tankClass, a.bodyYaw, nx, nz) +
          orientedHullExtent(b.tankClass, b.bodyYaw, nx, nz) +
          0.12;

        if (dist < minDist) {
          const overlap = minDist - dist;

          // Heavier tank moves proportionally less!
          const invA = 1 / mA;
          const invB = 1 / mB;
          const invSum = invA + invB;
          const pushA = overlap * (invA / invSum);
          const pushB = overlap * (invB / invSum);

          a.x -= nx * pushA;
          a.z -= nz * pushA;
          b.x += nx * pushB;
          b.z += nz * pushB;

          // Stop forward velocity pushing directly into the other tank!
          const aIntoB = (Math.sin(a.bodyYaw) * nx + Math.cos(a.bodyYaw) * nz) * a.speed;
          if (aIntoB > 0) a.speed *= 0.25;
          const bIntoA = (Math.sin(b.bodyYaw) * -nx + Math.cos(b.bodyYaw) * -nz) * b.speed;
          if (bIntoA > 0) b.speed *= 0.25;

          // Re-clamp against obstacles & arena bounds so nobody is pushed into a wall
          const cA = resolveTankCollisions(a.x, a.z, rA, map);
          a.x = cA.x;
          a.z = cA.z;
          const cB = resolveTankCollisions(b.x, b.z, rB, map);
          b.x = cB.x;
          b.z = cB.z;
        }
      }
    }
  }
}

/**
 * Fast client-side prediction collision clamp against other alive tanks so your predicted tank
 * NEVER ghosts inside an ally or enemy tank even for 1 frame!
 */
export function clampPredictedTankAgainstOthers(
  self: { x: number; z: number; speed: number; bodyYaw: number; tankClass: TankState['tankClass'] },
  others: ReadonlyArray<{ x: number; z: number; bodyYaw: number; tankClass: TankState['tankClass'] }>,
  map: MapDefinition
): void {
  const rSelf = TANK_CLASSES[self.tankClass].radius;
  for (let pass = 0; pass < 2; pass++) {
    for (const other of others) {
      let dx = self.x - other.x;
      let dz = self.z - other.z;
      let distSq = dx * dx + dz * dz;
      const maxCheck = (rSelf + TANK_CLASSES[other.tankClass].radius) * 1.45;
      if (distSq >= maxCheck * maxCheck) continue;
      if (distSq < 1e-6) {
        dx = 0.01;
        dz = 0;
        distSq = 1e-4;
      }
      const dist = Math.sqrt(distSq);
      const nx = dx / dist;
      const nz = dz / dist;
      const minDist =
        orientedHullExtent(self.tankClass, self.bodyYaw, nx, nz) +
        orientedHullExtent(other.tankClass, other.bodyYaw, nx, nz) +
        0.12;
      if (dist < minDist) {
        const push = minDist - dist;
        self.x += nx * push;
        self.z += nz * push;
        const intoOther = (Math.sin(self.bodyYaw) * -nx + Math.cos(self.bodyYaw) * -nz) * self.speed;
        if (intoOther > 0) self.speed *= 0.25;
        const clamped = resolveTankCollisions(self.x, self.z, rSelf, map);
        self.x = clamped.x;
        self.z = clamped.z;
      }
    }
  }
}
