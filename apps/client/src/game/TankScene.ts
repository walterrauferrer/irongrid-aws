import * as THREE from 'three';
import {
  ARENA_HALF,
  ARENA_SIZE,
  BARREL_MAX_PITCH,
  BARREL_MIN_PITCH,
  OBSTACLES,
  SHELL_GRAVITY,
  SHELL_SPEED,
  TANK_MUZZLE_HEIGHT,
  clamp,
  type HitEvent,
  type PlayerInput,
  type ProjectileState,
  type TankState,
} from '@irongrid/shared';

interface TankVisual {
  root: THREE.Group;
  turretPivot: THREE.Group;
  barrelPivot: THREE.Group;
  hpBarFill: THREE.Mesh;
  targetPos: THREE.Vector3;
  targetBodyYaw: number;
  targetTurretYaw: number;
  targetBarrelPitch: number;
}

interface ExplosionEffect {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
}

export class TankScene {
  private readonly container: HTMLElement;
  private readonly playerId: string;
  private readonly onInput: (input: PlayerInput) => void;

  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly raycaster = new THREE.Raycaster();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -TANK_MUZZLE_HEIGHT);
  private readonly mouseNdc = new THREE.Vector2(0, 0);
  private readonly aimMarker: THREE.Mesh;

  private readonly tanks = new Map<string, TankVisual>();
  private readonly projectiles = new Map<string, THREE.Mesh>();
  private readonly explosions: ExplosionEffect[] = [];

  private readonly keys = new Set<string>();
  private mouseDown = false;
  private inputSeq = 0;
  private desiredTurretYaw = 0;
  private desiredBarrelPitch = 0.04;
  private manualPitchOffset = 0;

  private rafId = 0;
  private inputIntervalId = 0;
  private lastFrameTime = performance.now();

  constructor(
    container: HTMLElement,
    playerId: string,
    onInput: (input: PlayerInput) => void
  ) {
    this.container = container;
    this.playerId = playerId;
    this.onInput = onInput;

    this.scene.background = new THREE.Color(0x0f172a);
    this.scene.fog = new THREE.Fog(0x0f172a, 65, 160);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(58, w / h, 0.5, 250);
    this.camera.position.set(0, 26, 48);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    container.appendChild(this.renderer.domElement);

    // Lights
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.9);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xffffff, 1.1);
    dir.position.set(35, 55, 25);
    dir.castShadow = true;
    dir.shadow.mapSize.set(1024, 1024);
    dir.shadow.camera.left = -55;
    dir.shadow.camera.right = 55;
    dir.shadow.camera.top = 55;
    dir.shadow.camera.bottom = -55;
    this.scene.add(dir);

    // Arena floor + grid
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA_SIZE, ARENA_SIZE),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.9 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(ARENA_SIZE, 18, 0x334155, 0x263449);
    grid.position.y = 0.02;
    this.scene.add(grid);

    // Low perimeter walls
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.8 });
    const wallSpecs: Array<[number, number, number, number]> = [
      [0, -ARENA_HALF - 0.5, ARENA_SIZE + 2, 1],
      [0, ARENA_HALF + 0.5, ARENA_SIZE + 2, 1],
      [-ARENA_HALF - 0.5, 0, 1, ARENA_SIZE],
      [ARENA_HALF + 0.5, 0, 1, ARENA_SIZE],
    ];
    for (const [wx, wz, ww, wd] of wallSpecs) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(ww, 2.5, wd), wallMat);
      wall.position.set(wx, 1.25, wz);
      wall.receiveShadow = true;
      wall.castShadow = true;
      this.scene.add(wall);
    }

    // Obstacles (central cover)
    const coverMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.75 });
    for (const obs of OBSTACLES) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(obs.halfW * 2, obs.height, obs.halfD * 2),
        coverMat
      );
      mesh.position.set(obs.x, obs.height / 2, obs.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }

    // Aim reticle ring on ground
    this.aimMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.7, 1.0, 20),
      new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide })
    );
    this.aimMarker.rotation.x = -Math.PI / 2;
    this.aimMarker.position.y = 0.08;
    this.scene.add(this.aimMarker);

    this.bindEvents();
    this.inputIntervalId = window.setInterval(() => this.emitInput(), 50);
    this.animate();
  }

  public applyServerState(
    tankStates: readonly TankState[],
    projStates: readonly ProjectileState[],
    events: readonly HitEvent[]
  ): void {
    const activeTankIds = new Set<string>();
    for (const ts of tankStates) {
      activeTankIds.add(ts.id);
      let vis = this.tanks.get(ts.id);
      if (!vis) {
        vis = this.createTankVisual(ts.team === 'blue' ? 0x38bdf8 : 0xf97316, ts.id === this.playerId);
        vis.root.position.set(ts.x, 0, ts.z);
        vis.root.rotation.y = ts.bodyYaw;
        vis.turretPivot.rotation.y = ts.turretYaw - ts.bodyYaw;
        vis.barrelPivot.rotation.x = -ts.barrelPitch;
        this.scene.add(vis.root);
        this.tanks.set(ts.id, vis);
      }

      vis.root.visible = ts.alive;
      vis.targetPos.set(ts.x, 0, ts.z);
      vis.targetBodyYaw = ts.bodyYaw;
      vis.targetTurretYaw = ts.turretYaw;
      vis.targetBarrelPitch = ts.barrelPitch;

      const hpRatio = clamp(ts.hp / ts.maxHp, 0.001, 1);
      vis.hpBarFill.scale.x = hpRatio;
      vis.hpBarFill.position.x = -(1 - hpRatio) * 1.4;
      (vis.hpBarFill.material as THREE.MeshBasicMaterial).color.setHex(
        hpRatio > 0.5 ? 0x22c55e : hpRatio > 0.25 ? 0xf59e0b : 0xef4444
      );
    }

    for (const [id, vis] of this.tanks.entries()) {
      if (!activeTankIds.has(id)) {
        this.scene.remove(vis.root);
        this.tanks.delete(id);
      }
    }

    // Update projectiles
    const activeProjIds = new Set<string>();
    for (const p of projStates) {
      activeProjIds.add(p.id);
      let mesh = this.projectiles.get(p.id);
      if (!mesh) {
        mesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.32, 10, 10),
          new THREE.MeshBasicMaterial({ color: p.team === 'blue' ? 0x7dd3fc : 0xfdba74 })
        );
        this.scene.add(mesh);
        this.projectiles.set(p.id, mesh);
      }
      mesh.position.set(p.x, p.y, p.z);
    }

    for (const [id, mesh] of this.projectiles.entries()) {
      if (!activeProjIds.has(id)) {
        this.scene.remove(mesh);
        this.projectiles.delete(id);
      }
    }

    // Spawn hit/explosion flashes
    for (const ev of events) {
      const color = ev.destroyed ? 0xef4444 : ev.kind === 'tank' ? 0xfacc15 : 0x94a3b8;
      const radius = ev.destroyed ? 2.6 : ev.kind === 'tank' ? 1.2 : 0.7;
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(radius, 12, 12),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 })
      );
      mesh.position.set(ev.x, Math.max(0.4, ev.y), ev.z);
      this.scene.add(mesh);
      this.explosions.push({ mesh, age: 0, maxAge: ev.destroyed ? 0.55 : 0.25 });
    }
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    clearInterval(this.inputIntervalId);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('resize', this.handleResize);
    this.renderer.domElement.removeEventListener('mousemove', this.handleMouseMove);
    this.renderer.domElement.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  private createTankVisual(colorHex: number, isSelf: boolean): TankVisual {
    const root = new THREE.Group();

    const hullMat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: 0.55,
      metalness: 0.25,
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.9 });

    // Hull box
    const hull = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.0, 3.8), hullMat);
    hull.position.y = 0.75;
    hull.castShadow = true;
    hull.receiveShadow = true;
    root.add(hull);

    // Front marker bar so player immediately sees hull facing (+Z)
    const frontLight = new THREE.Mesh(
      new THREE.BoxGeometry(1.6, 0.22, 0.2),
      new THREE.MeshBasicMaterial({ color: isSelf ? 0xfef08a : 0xe2e8f0 })
    );
    frontLight.position.set(0, 0.95, 1.95);
    root.add(frontLight);

    // Left & right tracks
    for (const side of [-1.45, 1.45]) {
      const track = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.7, 4.1), darkMat);
      track.position.set(side, 0.4, 0);
      track.castShadow = true;
      root.add(track);
    }

    // Turret pivot (rotates independently around Y)
    const turretPivot = new THREE.Group();
    turretPivot.position.set(0, 1.35, 0);
    root.add(turretPivot);

    const turret = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.85, 2.0), hullMat);
    turret.position.y = 0.35;
    turret.castShadow = true;
    turretPivot.add(turret);

    // Barrel pivot (tilts up/down around X; negative X raises +Z barrel)
    const barrelPivot = new THREE.Group();
    barrelPivot.position.set(0, 0.4, 0.95);
    turretPivot.add(barrelPivot);

    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.2, 2.7, 10),
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.5, roughness: 0.35 })
    );
    barrel.rotation.x = Math.PI / 2;
    barrel.position.z = 1.3;
    barrel.castShadow = true;
    barrelPivot.add(barrel);

    // Floating HP bar above tank
    const hpBg = new THREE.Mesh(
      new THREE.PlaneGeometry(2.8, 0.28),
      new THREE.MeshBasicMaterial({ color: 0x020617, side: THREE.DoubleSide })
    );
    hpBg.position.set(0, 3.1, 0);
    root.add(hpBg);

    const hpBarFill = new THREE.Mesh(
      new THREE.PlaneGeometry(2.8, 0.22),
      new THREE.MeshBasicMaterial({ color: 0x22c55e, side: THREE.DoubleSide })
    );
    hpBarFill.position.set(0, 3.1, 0.02);
    root.add(hpBarFill);

    return {
      root,
      turretPivot,
      barrelPivot,
      hpBarFill,
      targetPos: new THREE.Vector3(),
      targetBodyYaw: 0,
      targetTurretYaw: 0,
      targetBarrelPitch: 0,
    };
  }

  private bindEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('resize', this.handleResize);
    this.renderer.domElement.addEventListener('mousemove', this.handleMouseMove);
    this.renderer.domElement.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
  }

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    this.keys.add(e.code);
    if (e.code === 'KeyE') {
      this.manualPitchOffset = clamp(this.manualPitchOffset + 0.04, -0.1, 0.25);
    } else if (e.code === 'KeyQ') {
      this.manualPitchOffset = clamp(this.manualPitchOffset - 0.04, -0.1, 0.25);
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly handleMouseMove = (e: MouseEvent): void => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.mouseNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouseNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  };

  private readonly handleMouseDown = (e: MouseEvent): void => {
    if (e.button === 0) this.mouseDown = true;
  };

  private readonly handleMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.mouseDown = false;
  };

  private readonly handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private updateAimFromMouse(): void {
    const selfVis = this.tanks.get(this.playerId);
    if (!selfVis) return;

    this.raycaster.setFromCamera(this.mouseNdc, this.camera);
    const hitPoint = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.groundPlane, hitPoint)) {
      this.aimMarker.position.set(hitPoint.x, 0.08, hitPoint.z);
      const dx = hitPoint.x - selfVis.root.position.x;
      const dz = hitPoint.z - selfVis.root.position.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      this.desiredTurretYaw = Math.atan2(dx, dz);

      // Gentle automatic ballistic elevation + optional Q/E manual offset
      const autoPitch = Math.asin(
        clamp((dist * SHELL_GRAVITY) / (SHELL_SPEED * SHELL_SPEED * 2), 0, 0.35)
      );
      this.desiredBarrelPitch = clamp(
        autoPitch + this.manualPitchOffset,
        BARREL_MIN_PITCH,
        BARREL_MAX_PITCH
      );
    }
  }

  private emitInput(): void {
    const throttle =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const turn =
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) -
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0);
    const fire = this.mouseDown || this.keys.has('Space');

    this.onInput({
      seq: ++this.inputSeq,
      throttle,
      turn,
      turretYaw: this.desiredTurretYaw,
      barrelPitch: this.desiredBarrelPitch,
      fire,
    });
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  private readonly animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;

    const smooth = 1 - Math.exp(-14 * dt);

    for (const vis of this.tanks.values()) {
      vis.root.position.lerp(vis.targetPos, smooth);
      vis.root.rotation.y = this.lerpAngle(vis.root.rotation.y, vis.targetBodyYaw, smooth);
      const localTurretTarget = vis.targetTurretYaw - vis.root.rotation.y;
      vis.turretPivot.rotation.y = this.lerpAngle(
        vis.turretPivot.rotation.y,
        localTurretTarget,
        smooth
      );
      vis.barrelPivot.rotation.x += (-vis.targetBarrelPitch - vis.barrelPivot.rotation.x) * smooth;
      vis.hpBarFill.parent?.children.slice(-2).forEach((bar) => bar.lookAt(this.camera.position));
    }

    // Follow self tank with smooth tactical 3rd-person camera
    const selfVis = this.tanks.get(this.playerId);
    if (selfVis) {
      const desiredCam = new THREE.Vector3(
        selfVis.root.position.x - Math.sin(selfVis.root.rotation.y) * 17,
        15,
        selfVis.root.position.z - Math.cos(selfVis.root.rotation.y) * 17
      );
      this.camera.position.lerp(desiredCam, 1 - Math.exp(-6 * dt));
      this.camera.lookAt(
        selfVis.root.position.x,
        1.5,
        selfVis.root.position.z
      );
    }

    this.updateAimFromMouse();

    // Update hit/explosion animations
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const exp = this.explosions[i];
      exp.age += dt;
      const ratio = exp.age / exp.maxAge;
      if (ratio >= 1) {
        this.scene.remove(exp.mesh);
        this.explosions.splice(i, 1);
      } else {
        exp.mesh.scale.setScalar(1 + ratio * 1.4);
        (exp.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - ratio;
      }
    }

    this.renderer.render(this.scene, this.camera);
  };
}
