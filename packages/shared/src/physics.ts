import {
  ARENA_HALF,
  BARREL_MAX_PITCH,
  BARREL_MIN_PITCH,
  BARREL_PITCH_SPEED,
  OBSTACLES,
  Obstacle,
  SHELL_GRAVITY,
  TANK_FORWARD_SPEED,
  TANK_HEIGHT,
  TANK_RADIUS,
  TANK_REVERSE_SPEED,
  TANK_TURN_SPEED,
  TURRET_TURN_SPEED,
} from './constants.js';
import type { PlayerInput, ProjectileState, TankState } from './protocol.js';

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
        // Center is inside box; push out along shallowest axis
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
  tank: Pick<TankState, 'x' | 'z' | 'bodyYaw' | 'turretYaw' | 'barrelPitch'>,
  input: Pick<PlayerInput, 'throttle' | 'turn' | 'turretYaw' | 'barrelPitch'>,
  dt: number
): void {
  const throttle = clamp(input.throttle, -1, 1);
  const turn = clamp(input.turn, -1, 1);

  // Tank hull rotation (left = positive yaw in right-handed Y-up coordinates)
  tank.bodyYaw = normalizeAngle(tank.bodyYaw + turn * TANK_TURN_SPEED * dt);

  const speed = throttle >= 0 ? throttle * TANK_FORWARD_SPEED : throttle * TANK_REVERSE_SPEED;
  const nextX = tank.x + Math.sin(tank.bodyYaw) * speed * dt;
  const nextZ = tank.z + Math.cos(tank.bodyYaw) * speed * dt;

  const resolved = resolveTankCollisions(nextX, nextZ);
  tank.x = resolved.x;
  tank.z = resolved.z;

  // Independent turret yaw and barrel pitch
  tank.turretYaw = rotateTowards(tank.turretYaw, input.turretYaw, TURRET_TURN_SPEED * dt);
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

export function stepProjectile(
  proj: ProjectileState,
  tanks: readonly TankState[],
  dt: number
): { hit: 'none' | 'ground' | 'obstacle' | 'tank'; target?: TankState } {
  const substeps = 4;
  const subDt = dt / substeps;

  for (let i = 0; i < substeps; i++) {
    proj.vy -= SHELL_GRAVITY * subDt;
    proj.x += proj.vx * subDt;
    proj.y += proj.vy * subDt;
    proj.z += proj.vz * subDt;

    if (proj.y <= 0 || Math.abs(proj.x) > ARENA_HALF || Math.abs(proj.z) > ARENA_HALF) {
      proj.y = Math.max(0, proj.y);
      return { hit: 'ground' };
    }

    if (pointInsideObstacle(proj.x, proj.y, proj.z)) {
      return { hit: 'obstacle' };
    }

    for (const tank of tanks) {
      if (!tank.alive || tank.id === proj.ownerId || tank.team === proj.team) continue;
      if (proj.y < 0 || proj.y > TANK_HEIGHT + 0.3) continue;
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
