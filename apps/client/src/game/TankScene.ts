import * as THREE from 'three';
import {
  ARENA_HALF,
  ARENA_SIZE,
  BARREL_MAX_PITCH,
  BARREL_MIN_PITCH,
  OBSTACLES,
  TANK_MUZZLE_HEIGHT,
  clamp,
  type HitEvent,
  type PlayerInput,
  type ProjectileState,
  type TankState,
} from '@irongrid/shared';
import type { SoundEngine } from './soundEngine';

export interface ReticleTelemetry {
  gunScreenX: number;
  gunScreenY: number;
  gunVisible: boolean;
  sniperMode: boolean;
  pointerLocked: boolean;
  cameraYaw: number;
}

interface TankVisual {
  root: THREE.Group;
  turretPivot: THREE.Group;
  barrelPivot: THREE.Group;
  hpBillboard: THREE.Group | null;
  hpFill: THREE.Mesh | null;
  targetPos: THREE.Vector3;
  targetBodyYaw: number;
  targetTurretYaw: number;
  targetBarrelPitch: number;
  engineDamaged: boolean;
  alive: boolean;
}

interface ParticleEffect {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  grow: number;
}

function createNameTagSprite(name: string, team: 'blue' | 'orange'): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 48;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = 'bold 24px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
  ctx.fillRect(24, 6, 208, 36);
  ctx.fillStyle = team === 'blue' ? '#7dd3fc' : '#fdba74';
  ctx.fillText(name.slice(0, 14), 128, 25);

  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(3.4, 0.65, 1);
  sprite.position.set(0, 0.52, 0);
  sprite.renderOrder = 20;
  return sprite;
}

export class TankScene {
  private readonly container: HTMLElement;
  private readonly playerId: string;
  private readonly sound: SoundEngine;
  private readonly onInput: (input: PlayerInput) => void;
  private readonly onTelemetry: (tel: ReticleTelemetry) => void;

  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly raycaster = new THREE.Raycaster();
  private readonly worldColliders: THREE.Object3D[] = [];

  private readonly tanks = new Map<string, TankVisual>();
  private readonly projectiles = new Map<string, THREE.Mesh>();
  private readonly seenProjectileIds = new Set<string>();
  private readonly particles: ParticleEffect[] = [];

  private readonly keys = new Set<string>();
  private mouseDown = false;
  private rightDragging = false;
  private pointerLocked = false;
  private sniperMode = false;
  private repairQueued = false;

  // Free orbit camera (decoupled from tank chassis — WoT / Tanki Online style!)
  private cameraYaw = Math.PI;
  private cameraPitch = 0.22; // positive = camera sits higher looking slightly down
  private cameraDistance = 15.5;
  private cameraInitialized = false;

  private inputSeq = 0;
  private desiredTurretYaw = Math.PI;
  private desiredBarrelPitch = 0;
  private prevReload = 0;

  private rafId = 0;
  private inputIntervalId = 0;
  private lastFrameTime = performance.now();
  private smokeTimer = 0;

  constructor(
    container: HTMLElement,
    playerId: string,
    sound: SoundEngine,
    onInput: (input: PlayerInput) => void,
    onTelemetry: (tel: ReticleTelemetry) => void
  ) {
    this.container = container;
    this.playerId = playerId;
    this.sound = sound;
    this.onInput = onInput;
    this.onTelemetry = onTelemetry;

    this.scene.background = new THREE.Color(0x0c1424);
    this.scene.fog = new THREE.Fog(0x0c1424, 95, 220);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(58, w / h, 0.4, 300);
    this.camera.position.set(0, 22, 65);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // Lighting
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.95);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xfff7ed, 1.2);
    dir.position.set(45, 75, 35);
    dir.castShadow = true;
    dir.shadow.mapSize.set(2048, 2048);
    dir.shadow.camera.left = -85;
    dir.shadow.camera.right = 85;
    dir.shadow.camera.top = 85;
    dir.shadow.camera.bottom = -85;
    this.scene.add(dir);

    this.buildArena();
    this.bindEvents();

    this.inputIntervalId = window.setInterval(() => this.emitInput(), 50);
    this.animate();
  }

  private buildArena(): void {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA_SIZE, ARENA_SIZE),
      new THREE.MeshStandardMaterial({ color: 0x1a2538, roughness: 0.92 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.worldColliders.push(floor);

    const grid = new THREE.GridHelper(ARENA_SIZE, 28, 0x334155, 0x223047);
    grid.position.y = 0.02;
    this.scene.add(grid);

    // Center tactical ring + team spawn pads
    const centerRing = new THREE.Mesh(
      new THREE.RingGeometry(15.5, 16.4, 48),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.28, side: THREE.DoubleSide })
    );
    centerRing.rotation.x = -Math.PI / 2;
    centerRing.position.y = 0.04;
    this.scene.add(centerRing);

    const bluePad = new THREE.Mesh(
      new THREE.PlaneGeometry(54, 14),
      new THREE.MeshBasicMaterial({ color: 0x0284c7, transparent: true, opacity: 0.14 })
    );
    bluePad.rotation.x = -Math.PI / 2;
    bluePad.position.set(0, 0.03, 54);
    this.scene.add(bluePad);

    const orangePad = new THREE.Mesh(
      new THREE.PlaneGeometry(54, 14),
      new THREE.MeshBasicMaterial({ color: 0xea580c, transparent: true, opacity: 0.14 })
    );
    orangePad.rotation.x = -Math.PI / 2;
    orangePad.position.set(0, 0.03, -54);
    this.scene.add(orangePad);

    // Perimeter walls
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x2b394f, roughness: 0.85 });
    const wallSpecs: Array<[number, number, number, number]> = [
      [0, -ARENA_HALF - 0.75, ARENA_SIZE + 3, 1.5],
      [0, ARENA_HALF + 0.75, ARENA_SIZE + 3, 1.5],
      [-ARENA_HALF - 0.75, 0, 1.5, ARENA_SIZE],
      [ARENA_HALF + 0.75, 0, 1.5, ARENA_SIZE],
    ];
    for (const [wx, wz, ww, wd] of wallSpecs) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(ww, 3.2, wd), wallMat);
      wall.position.set(wx, 1.6, wz);
      wall.receiveShadow = true;
      wall.castShadow = true;
      this.scene.add(wall);
      this.worldColliders.push(wall);
    }

    // Tactical obstacles (bunkers, flanking walls, hull-down low covers)
    const bunkerMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.72, metalness: 0.15 });
    const flankMat = new THREE.MeshStandardMaterial({ color: 0x3b495e, roughness: 0.8 });
    const lowCoverMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.85 });

    for (const obs of OBSTACLES) {
      const mat =
        obs.kind === 'bunker' ? bunkerMat : obs.kind === 'low-cover' ? lowCoverMat : flankMat;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(obs.halfW * 2, obs.height, obs.halfD * 2),
        mat
      );
      mesh.position.set(obs.x, obs.height / 2, obs.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.worldColliders.push(mesh);
    }
  }

  public applyServerState(
    tankStates: readonly TankState[],
    projStates: readonly ProjectileState[],
    events: readonly HitEvent[]
  ): void {
    const activeTankIds = new Set<string>();
    for (const ts of tankStates) {
      activeTankIds.add(ts.id);
      const isSelf = ts.id === this.playerId;

      if (isSelf && !this.cameraInitialized) {
        this.cameraYaw = ts.bodyYaw;
        this.desiredTurretYaw = ts.turretYaw;
        this.cameraInitialized = true;
      }

      if (isSelf) {
        if (this.prevReload > 0 && ts.reloadRemaining <= 0 && ts.alive) {
          this.sound.playReloadReady();
        }
        this.prevReload = ts.reloadRemaining;
      }

      let vis = this.tanks.get(ts.id);
      if (!vis) {
        vis = this.createTankVisual(ts.name, ts.team, isSelf);
        vis.root.position.set(ts.x, 0, ts.z);
        vis.root.rotation.y = ts.bodyYaw;
        vis.turretPivot.rotation.y = ts.turretYaw - ts.bodyYaw;
        vis.barrelPivot.rotation.x = -ts.barrelPitch;
        this.scene.add(vis.root);
        if (vis.hpBillboard) this.scene.add(vis.hpBillboard);
        this.tanks.set(ts.id, vis);
      }

      vis.alive = ts.alive;
      vis.root.visible = ts.alive;
      if (vis.hpBillboard) vis.hpBillboard.visible = ts.alive;
      vis.engineDamaged = ts.modules.engine !== 'ok';

      vis.targetPos.set(ts.x, 0, ts.z);
      vis.targetBodyYaw = ts.bodyYaw;
      vis.targetTurretYaw = ts.turretYaw;
      vis.targetBarrelPitch = ts.barrelPitch;

      // Fixed HP bar scaling anchored strictly to left edge of billboard!
      if (vis.hpFill) {
        const hpRatio = clamp(ts.hp / ts.maxHp, 0.001, 1);
        const fullWidth = 2.8;
        vis.hpFill.scale.x = hpRatio;
        vis.hpFill.position.x = -fullWidth * 0.5 * (1 - hpRatio);
        (vis.hpFill.material as THREE.MeshBasicMaterial).color.setHex(
          hpRatio > 0.55 ? 0x22c55e : hpRatio > 0.28 ? 0xf59e0b : 0xef4444
        );
      }
    }

    for (const [id, vis] of this.tanks.entries()) {
      if (!activeTankIds.has(id)) {
        this.scene.remove(vis.root);
        if (vis.hpBillboard) this.scene.remove(vis.hpBillboard);
        this.tanks.delete(id);
      }
    }

    // Projectiles (with cannon fire sound on newly spawned shells!)
    const activeProjIds = new Set<string>();
    for (const p of projStates) {
      activeProjIds.add(p.id);
      let mesh = this.projectiles.get(p.id);
      if (!mesh) {
        mesh = new THREE.Mesh(
          new THREE.CapsuleGeometry(0.18, 0.75, 4, 8),
          new THREE.MeshBasicMaterial({
            color: p.bounced ? 0xffffff : p.team === 'blue' ? 0x7dd3fc : 0xfdba74,
          })
        );
        this.scene.add(mesh);
        this.projectiles.set(p.id, mesh);

        if (!this.seenProjectileIds.has(p.id)) {
          this.seenProjectileIds.add(p.id);
          this.sound.playCannonFire(p.ownerId === this.playerId ? 0.36 : 0.14);
          this.spawnBurst(p.x, p.y, p.z, 0xfef08a, 0.55, 0.16, 2);
        }
      }

      mesh.position.set(p.x, p.y, p.z);
      const vel = new THREE.Vector3(p.vx, p.vy, p.vz);
      if (vel.lengthSq() > 0.01) {
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vel.normalize());
      }
      if (p.bounced) {
        (mesh.material as THREE.MeshBasicMaterial).color.setHex(0xffffff);
      }
    }

    for (const [id, mesh] of this.projectiles.entries()) {
      if (!activeProjIds.has(id)) {
        this.scene.remove(mesh);
        this.projectiles.delete(id);
      }
    }
    if (this.seenProjectileIds.size > 400) {
      this.seenProjectileIds.clear();
    }

    // Impact effects & audio
    for (const ev of events) {
      if (ev.destroyed) {
        this.sound.playExplosion();
        this.spawnBurst(ev.x, ev.y + 0.5, ev.z, 0xef4444, 2.2, 0.65, 8);
        this.spawnBurst(ev.x, ev.y + 0.8, ev.z, 0xf97316, 1.5, 0.45, 6);
      } else if (ev.outcome === 'ricochet') {
        this.sound.playRicochet();
        this.spawnBurst(ev.x, ev.y, ev.z, 0xe0f2fe, 0.6, 0.3, 6);
      } else if (ev.outcome === 'non_pen' || ev.outcome === 'absorbed') {
        this.sound.playNonPen();
        this.spawnBurst(ev.x, ev.y, ev.z, 0xcbd5e1, 0.55, 0.25, 4);
      } else if (ev.kind === 'tank') {
        this.sound.playPenetration(ev.outcome === 'critical');
        this.spawnBurst(ev.x, ev.y, ev.z, ev.outcome === 'critical' ? 0xf97316 : 0xfacc15, 0.9, 0.32, 6);
      } else {
        this.spawnBurst(ev.x, ev.y, ev.z, 0x94a3b8, 0.5, 0.24, 3);
      }
    }
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    clearInterval(this.inputIntervalId);
    this.sound.stopEngine();
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock();
    }
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('mouseup', this.handleMouseUp);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    document.removeEventListener('mousemove', this.handleMouseMove);
    this.renderer.domElement.removeEventListener('mousedown', this.handleMouseDown);
    this.renderer.domElement.removeEventListener('wheel', this.handleWheel);
    this.renderer.domElement.removeEventListener('contextmenu', this.preventContext);
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  private spawnBurst(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    radius: number,
    maxAge: number,
    count: number
  ): void {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(radius * (0.4 + Math.random() * 0.5), 8, 8),
        new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.92 })
      );
      mesh.position.set(x, Math.max(0.25, y), z);
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vx: (Math.random() - 0.5) * 10,
        vy: 2 + Math.random() * 7,
        vz: (Math.random() - 0.5) * 10,
        age: 0,
        maxAge,
        grow: 1.3,
      });
    }
  }

  private createTankVisual(name: string, team: 'blue' | 'orange', isSelf: boolean): TankVisual {
    const colorHex = team === 'blue' ? 0x38bdf8 : 0xf97316;
    const root = new THREE.Group();

    const hullMat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: 0.5,
      metalness: 0.3,
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.9 });

    // Sloped-feel hull
    const hull = new THREE.Mesh(new THREE.BoxGeometry(2.65, 1.0, 3.9), hullMat);
    hull.position.y = 0.75;
    hull.castShadow = true;
    hull.receiveShadow = true;
    root.add(hull);

    // Front glacis indicator
    const frontLight = new THREE.Mesh(
      new THREE.BoxGeometry(1.7, 0.22, 0.22),
      new THREE.MeshBasicMaterial({ color: isSelf ? 0xfef08a : 0xe2e8f0 })
    );
    frontLight.position.set(0, 0.95, 1.98);
    root.add(frontLight);

    // Rear engine deck vents (visual cue for rear weakspot!)
    const engineDeck = new THREE.Mesh(
      new THREE.BoxGeometry(1.7, 0.14, 0.9),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.95 })
    );
    engineDeck.position.set(0, 1.26, -1.3);
    root.add(engineDeck);

    // Tracks
    for (const side of [-1.48, 1.48]) {
      const track = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.72, 4.15), darkMat);
      track.position.set(side, 0.4, 0);
      track.castShadow = true;
      root.add(track);
    }

    // Turret pivot
    const turretPivot = new THREE.Group();
    turretPivot.position.set(0, 1.35, 0);
    root.add(turretPivot);

    const turret = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.85, 2.1), hullMat);
    turret.position.y = 0.35;
    turret.castShadow = true;
    turretPivot.add(turret);

    // Barrel pivot
    const barrelPivot = new THREE.Group();
    barrelPivot.position.set(0, 0.4, 1.0);
    turretPivot.add(barrelPivot);

    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.2, 2.9, 10),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.55, roughness: 0.3 })
    );
    barrel.rotation.x = Math.PI / 2;
    barrel.position.z = 1.4;
    barrel.castShadow = true;
    barrelPivot.add(barrel);

    // Separate world-space HP billboard for OTHER tanks (zero clipping/rotation bug!)
    let hpBillboard: THREE.Group | null = null;
    let hpFill: THREE.Mesh | null = null;
    if (!isSelf) {
      hpBillboard = new THREE.Group();

      const bg = new THREE.Mesh(
        new THREE.PlaneGeometry(2.96, 0.38),
        new THREE.MeshBasicMaterial({ color: 0x020617, depthTest: false })
      );
      bg.renderOrder = 10;
      hpBillboard.add(bg);

      hpFill = new THREE.Mesh(
        new THREE.PlaneGeometry(2.8, 0.24),
        new THREE.MeshBasicMaterial({ color: 0x22c55e, depthTest: false })
      );
      hpFill.position.z = 0.03;
      hpFill.renderOrder = 11;
      hpBillboard.add(hpFill);

      hpBillboard.add(createNameTagSprite(name, team));
    }

    return {
      root,
      turretPivot,
      barrelPivot,
      hpBillboard,
      hpFill,
      targetPos: new THREE.Vector3(),
      targetBodyYaw: 0,
      targetTurretYaw: 0,
      targetBarrelPitch: 0,
      engineDamaged: false,
      alive: true,
    };
  }

  private bindEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('mouseup', this.handleMouseUp);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    document.addEventListener('mousemove', this.handleMouseMove);
    this.renderer.domElement.addEventListener('mousedown', this.handleMouseDown);
    this.renderer.domElement.addEventListener('wheel', this.handleWheel, { passive: true });
    this.renderer.domElement.addEventListener('contextmenu', this.preventContext);
  }

  private readonly preventContext = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private readonly handlePointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    this.sound.unlock();
    this.keys.add(e.code);
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      this.sniperMode = !this.sniperMode;
      this.camera.fov = this.sniperMode ? 28 : 58;
      this.camera.updateProjectionMatrix();
    } else if (e.code === 'KeyR') {
      this.repairQueued = true;
      this.sound.playRepair();
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly handleMouseMove = (e: MouseEvent): void => {
    if (!this.pointerLocked && !this.rightDragging) return;
    const sensitivity = this.sniperMode ? 0.0014 : 0.0026;
    this.cameraYaw -= e.movementX * sensitivity;
    // Mouse up (negative movementY) lowers camera behind tank / elevates gun!
    const minPitch = this.sniperMode ? -0.36 : -0.18;
    const maxPitch = this.sniperMode ? 0.16 : 0.65;
    this.cameraPitch = clamp(this.cameraPitch + e.movementY * sensitivity, minPitch, maxPitch);
  };

  private readonly handleMouseDown = (e: MouseEvent): void => {
    this.sound.unlock();
    if (e.button === 0) {
      if (!this.pointerLocked) {
        this.renderer.domElement.requestPointerLock?.();
      }
      this.mouseDown = true;
    } else if (e.button === 2) {
      this.rightDragging = true;
    }
  };

  private readonly handleMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.mouseDown = false;
    if (e.button === 2) this.rightDragging = false;
  };

  private readonly handleWheel = (e: WheelEvent): void => {
    if (e.deltaY < 0) {
      if (this.cameraDistance <= 9) {
        this.sniperMode = true;
        this.camera.fov = 28;
        this.camera.updateProjectionMatrix();
      } else {
        this.cameraDistance = Math.max(8.5, this.cameraDistance - 2.2);
      }
    } else {
      if (this.sniperMode) {
        this.sniperMode = false;
        this.camera.fov = 58;
        this.camera.updateProjectionMatrix();
      } else {
        this.cameraDistance = Math.min(26, this.cameraDistance + 2.2);
      }
    }
  };

  private readonly handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private updateCameraAndAim(selfVis: TankVisual): void {
    const tx = selfVis.root.position.x;
    const tz = selfVis.root.position.z;

    if (this.sniperMode) {
      // Sniper optics seated on turret looking in cameraYaw / -cameraPitch
      const lookPitch = -this.cameraPitch;
      const cosP = Math.cos(lookPitch);
      const dirX = Math.sin(this.cameraYaw) * cosP;
      const dirY = Math.sin(lookPitch);
      const dirZ = Math.cos(this.cameraYaw) * cosP;

      this.camera.position.set(tx + dirX * 1.1, TANK_MUZZLE_HEIGHT + 0.55, tz + dirZ * 1.1);
      this.camera.lookAt(
        this.camera.position.x + dirX * 50,
        this.camera.position.y + dirY * 50,
        this.camera.position.z + dirZ * 50
      );
    } else {
      // WoT / Tanki Online 3rd-person orbit camera completely decoupled from hull!
      const horizDist = Math.cos(this.cameraPitch) * this.cameraDistance;
      const camX = tx - Math.sin(this.cameraYaw) * horizDist;
      const camY = Math.max(2.2, 3.2 + Math.sin(this.cameraPitch) * this.cameraDistance);
      const camZ = tz - Math.cos(this.cameraYaw) * horizDist;

      this.camera.position.set(camX, camY, camZ);
      const lookAheadDist = 26;
      const lookY = clamp(2.1 - this.cameraPitch * 14, -4, 16);
      this.camera.lookAt(
        tx + Math.sin(this.cameraYaw) * lookAheadDist,
        lookY,
        tz + Math.cos(this.cameraYaw) * lookAheadDist
      );
    }

    // Cast ray straight through center of camera to compute exact turret yaw & barrel pitch!
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const hits = this.raycaster.intersectObjects(this.worldColliders, false);

    let aimPoint: THREE.Vector3;
    const validHit = hits.find((h) => h.distance > (this.sniperMode ? 2 : this.cameraDistance * 0.7));
    if (validHit) {
      aimPoint = validHit.point;
    } else {
      aimPoint = this.raycaster.ray.origin
        .clone()
        .add(this.raycaster.ray.direction.clone().multiplyScalar(110));
    }

    const dx = aimPoint.x - tx;
    const dy = aimPoint.y - TANK_MUZZLE_HEIGHT;
    const dz = aimPoint.z - tz;
    const horiz = Math.hypot(dx, dz) || 1;

    this.desiredTurretYaw = Math.atan2(dx, dz);
    this.desiredBarrelPitch = clamp(Math.atan2(dy, horiz), BARREL_MIN_PITCH, BARREL_MAX_PITCH);

    // Project actual physical gun barrel aim point to screen for WoT-style moving gun reticle!
    const actualYaw = selfVis.root.rotation.y + selfVis.turretPivot.rotation.y;
    const actualPitch = -selfVis.barrelPivot.rotation.x;
    const gunDir = new THREE.Vector3(
      Math.sin(actualYaw) * Math.cos(actualPitch),
      Math.sin(actualPitch),
      Math.cos(actualYaw) * Math.cos(actualPitch)
    );
    const gunWorldTarget = new THREE.Vector3(tx, TANK_MUZZLE_HEIGHT, tz).addScaledVector(
      gunDir,
      Math.min(80, Math.max(18, horiz))
    );
    const projected = gunWorldTarget.clone().project(this.camera);
    const gunVisible = projected.z < 1 && projected.z > -1;

    this.onTelemetry({
      gunScreenX: (projected.x * 0.5 + 0.5) * 100,
      gunScreenY: (-projected.y * 0.5 + 0.5) * 100,
      gunVisible,
      sniperMode: this.sniperMode,
      pointerLocked: this.pointerLocked,
      cameraYaw: this.cameraYaw,
    });
  }

  private emitInput(): void {
    const throttle =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const turn =
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) -
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0);
    const fire = this.mouseDown || this.keys.has('Space');
    const repair = this.repairQueued;
    this.repairQueued = false;

    this.sound.updateEngine(throttle !== 0 || turn !== 0);

    this.onInput({
      seq: ++this.inputSeq,
      throttle,
      turn,
      turretYaw: this.desiredTurretYaw,
      barrelPitch: this.desiredBarrelPitch,
      fire,
      repair,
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
    this.smokeTimer += dt;

    const smooth = 1 - Math.exp(-15 * dt);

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

      // Damaged engine smoke puffs
      if (vis.alive && vis.engineDamaged && this.smokeTimer > 0.18) {
        this.spawnBurst(vis.root.position.x, 1.5, vis.root.position.z, 0x475569, 0.35, 0.65, 1);
      }
    }
    if (this.smokeTimer > 0.18) this.smokeTimer = 0;

    const selfVis = this.tanks.get(this.playerId);
    if (selfVis) {
      this.updateCameraAndAim(selfVis);
    }

    // Update world-space HP billboards AFTER camera moved so they face camera cleanly!
    for (const vis of this.tanks.values()) {
      if (vis.hpBillboard && vis.alive) {
        vis.hpBillboard.position.set(vis.root.position.x, 3.25, vis.root.position.z);
        vis.hpBillboard.lookAt(this.camera.position);
      }
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      const ratio = p.age / p.maxAge;
      if (ratio >= 1) {
        this.scene.remove(p.mesh);
        this.particles.splice(i, 1);
      } else {
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        p.vy -= 14 * dt;
        p.mesh.scale.setScalar(1 + ratio * p.grow);
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - ratio);
      }
    }

    this.renderer.render(this.scene, this.camera);
  };
}
