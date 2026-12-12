import * as THREE from 'three';
import {
  BARREL_MAX_PITCH,
  BARREL_MIN_PITCH,
  MAPS,
  TANK_CLASSES,
  clamp,
  type FlagState,
  type HitEvent,
  type MapDefinition,
  type MapId,
  type PlayerInput,
  type ProjectileState,
  type TankClass,
  type TankState,
  type Team,
} from '@irongrid/shared';
import type { SoundEngine } from './soundEngine';
import { buildWunderwaffeTank } from './tankModels';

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
  tankClass: TankClass;
  team: Team;
  targetPos: THREE.Vector3;
  targetBodyYaw: number;
  targetTurretYaw: number;
  targetBarrelPitch: number;
  engineDamaged: boolean;
  alive: boolean;
}

interface FlagVisual {
  banner: THREE.Mesh;
  ring: THREE.Mesh;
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

function createTextSprite(text: string, color: string, bg: string, scaleW = 3.6, scaleH = 0.7): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 56;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = bg;
  ctx.fillRect(14, 6, 228, 44);
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text.slice(0, 16), 128, 28);

  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(scaleW, scaleH, 1);
  sprite.renderOrder = 20;
  return sprite;
}

export class TankScene {
  private readonly container: HTMLElement;
  private readonly playerId: string;
  private readonly map: MapDefinition;
  private readonly sound: SoundEngine;
  private readonly onInput: (input: PlayerInput) => void;
  private readonly onTelemetry: (tel: ReticleTelemetry) => void;

  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly raycaster = new THREE.Raycaster();
  private readonly worldColliders: THREE.Object3D[] = [];

  private readonly tanks = new Map<string, TankVisual>();
  private readonly flagVisuals = new Map<string, FlagVisual>();
  private readonly projectiles = new Map<string, THREE.Mesh>();
  private readonly seenProjectileIds = new Set<string>();
  private readonly particles: ParticleEffect[] = [];

  private readonly keys = new Set<string>();
  private mouseDown = false;
  private rightDragging = false;
  private pointerLocked = false;
  private sniperMode = false;
  private repairQueued = false;
  private rocketsQueued = false;

  // Free orbit camera decoupled from hull (WoT / Tanki style!)
  private cameraYaw = Math.PI;
  private cameraPitch = 0.22;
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
    mapId: MapId,
    sound: SoundEngine,
    onInput: (input: PlayerInput) => void,
    onTelemetry: (tel: ReticleTelemetry) => void
  ) {
    this.container = container;
    this.playerId = playerId;
    this.map = MAPS[mapId];
    this.sound = sound;
    this.onInput = onInput;
    this.onTelemetry = onTelemetry;

    const isValley = mapId === 'flag_valley';
    this.scene.background = new THREE.Color(isValley ? 0x1e2c26 : 0x152033);
    this.scene.fog = new THREE.Fog(isValley ? 0x1e2c26 : 0x152033, 105, 250);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(58, w / h, 0.4, 340);
    this.camera.position.set(0, 22, 70);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // Brighter tactical dusk/daylight lighting so olive & gray tanks stand out sharply!
    const hemi = new THREE.HemisphereLight(0xf1f5f9, 0x263238, 1.15);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xfffbeb, 1.35);
    dir.position.set(55, 85, 45);
    dir.castShadow = true;
    dir.shadow.mapSize.set(2048, 2048);
    dir.shadow.camera.left = -95;
    dir.shadow.camera.right = 95;
    dir.shadow.camera.top = 95;
    dir.shadow.camera.bottom = -95;
    this.scene.add(dir);

    this.buildArena();
    this.bindEvents();

    this.inputIntervalId = window.setInterval(() => this.emitInput(), 50);
    this.animate();
  }

  private buildArena(): void {
    const isValley = this.map.id === 'flag_valley';
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(this.map.arenaSize, this.map.arenaSize),
      new THREE.MeshStandardMaterial({
        color: isValley ? 0x2d3a2d : 0x243044,
        roughness: 0.92,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.worldColliders.push(floor);

    const grid = new THREE.GridHelper(
      this.map.arenaSize,
      Math.round(this.map.arenaSize / 5),
      isValley ? 0x3f523e : 0x3b4d68,
      isValley ? 0x324232 : 0x2a3950
    );
    grid.position.y = 0.02;
    this.scene.add(grid);

    // Spawn base markings (Allies South = Olive/Green, Axis North = Crimson/Steel)
    const alliesPad = new THREE.Mesh(
      new THREE.PlaneGeometry(58, 14),
      new THREE.MeshBasicMaterial({ color: 0x65a30d, transparent: true, opacity: 0.16 })
    );
    alliesPad.rotation.x = -Math.PI / 2;
    alliesPad.position.set(0, 0.03, this.map.alliesSpawnZ);
    this.scene.add(alliesPad);

    const axisPad = new THREE.Mesh(
      new THREE.PlaneGeometry(58, 14),
      new THREE.MeshBasicMaterial({ color: 0xdc2626, transparent: true, opacity: 0.16 })
    );
    axisPad.rotation.x = -Math.PI / 2;
    axisPad.position.set(0, 0.03, this.map.axisSpawnZ);
    this.scene.add(axisPad);

    // Perimeter walls
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85 });
    const half = this.map.arenaHalf;
    const size = this.map.arenaSize;
    const wallSpecs: Array<[number, number, number, number]> = [
      [0, -half - 0.75, size + 3, 1.5],
      [0, half + 0.75, size + 3, 1.5],
      [-half - 0.75, 0, 1.5, size],
      [half + 0.75, 0, 1.5, size],
    ];
    for (const [wx, wz, ww, wd] of wallSpecs) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(ww, 3.4, wd), wallMat);
      wall.position.set(wx, 1.7, wz);
      wall.receiveShadow = true;
      wall.castShadow = true;
      this.scene.add(wall);
      this.worldColliders.push(wall);
    }

    // Obstacles
    const bunkerMat = new THREE.MeshStandardMaterial({ color: 0x525e6f, roughness: 0.72, metalness: 0.15 });
    const wallObsMat = new THREE.MeshStandardMaterial({ color: isValley ? 0x57534e : 0x435166, roughness: 0.82 });
    const lowCoverMat = new THREE.MeshStandardMaterial({ color: isValley ? 0x78716c : 0x6b7c93, roughness: 0.88 });
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.75 });

    for (const obs of this.map.obstacles) {
      const mat =
        obs.kind === 'bunker'
          ? bunkerMat
          : obs.kind === 'low-cover'
            ? lowCoverMat
            : obs.kind === 'pillar'
              ? pillarMat
              : wallObsMat;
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

    // 3D Capture Flags (for flag_valley!)
    for (const f of this.map.flags) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(f.radius - 0.55, f.radius, 48),
        new THREE.MeshBasicMaterial({
          color: 0xe2e8f0,
          transparent: true,
          opacity: 0.65,
          side: THREE.DoubleSide,
        })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(f.x, 0.06, f.z);
      this.scene.add(ring);

      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.22, 9.5, 8),
        new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.6 })
      );
      pole.position.set(f.x, 4.75, f.z);
      pole.castShadow = true;
      this.scene.add(pole);

      const banner = new THREE.Mesh(
        new THREE.BoxGeometry(3.2, 1.7, 0.14),
        new THREE.MeshBasicMaterial({ color: 0xe2e8f0 })
      );
      banner.position.set(f.x + 1.65, 2.5, f.z);
      this.scene.add(banner);

      const badge = createTextSprite(`BANDERA ${f.label}`, '#ffffff', 'rgba(15,23,42,0.85)', 4.2, 0.9);
      badge.position.set(f.x, 10.6, f.z);
      this.scene.add(badge);

      this.flagVisuals.set(f.id, { banner, ring });
    }
  }

  public applyServerState(
    tankStates: readonly TankState[],
    projStates: readonly ProjectileState[],
    flags: readonly FlagState[],
    events: readonly HitEvent[]
  ): void {
    // Update 3D flags height & faction color
    for (const f of flags) {
      const fv = this.flagVisuals.get(f.id);
      if (!fv) continue;
      const progress = Math.abs(f.captureProgress);
      fv.banner.position.y = 2.2 + progress * 6.0;
      const color = f.contested
        ? 0xfacc15
        : f.captureProgress > 0.05
          ? 0x84cc16
          : f.captureProgress < -0.05
            ? 0xef4444
            : 0xe2e8f0;
      (fv.banner.material as THREE.MeshBasicMaterial).color.setHex(color);
      (fv.ring.material as THREE.MeshBasicMaterial).color.setHex(color);
    }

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
      // Rebuild 3D mesh live if player switched tank class!
      if (vis && (vis.tankClass !== ts.tankClass || vis.team !== ts.team)) {
        this.scene.remove(vis.root);
        if (vis.hpBillboard) this.scene.remove(vis.hpBillboard);
        this.tanks.delete(ts.id);
        vis = undefined;
      }

      if (!vis) {
        vis = this.createTankVisual(ts.name, ts.team, ts.tankClass, isSelf);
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

    // Projectiles (shells + medium tank rockets!)
    const activeProjIds = new Set<string>();
    for (const p of projStates) {
      activeProjIds.add(p.id);
      let mesh = this.projectiles.get(p.id);
      if (!mesh) {
        const isRocket = p.kind === 'rocket';
        mesh = new THREE.Mesh(
          new THREE.CapsuleGeometry(isRocket ? 0.22 : 0.16, isRocket ? 1.05 : 0.72, 4, 8),
          new THREE.MeshBasicMaterial({
            color: p.bounced
              ? 0xffffff
              : isRocket
                ? 0xf97316
                : p.team === 'allies'
                  ? 0xbef264
                  : 0xfca5a5,
          })
        );
        this.scene.add(mesh);
        this.projectiles.set(p.id, mesh);

        if (!this.seenProjectileIds.has(p.id)) {
          this.seenProjectileIds.add(p.id);
          if (isRocket) {
            this.sound.playRocketLaunch(p.ownerId === this.playerId ? 0.26 : 0.12);
          } else {
            this.sound.playCannonFire(p.ownerId === this.playerId ? 0.36 : 0.14);
          }
          this.spawnBurst(p.x, p.y, p.z, isRocket ? 0xf97316 : 0xfef08a, 0.5, 0.16, 2);
        }
      }

      mesh.position.set(p.x, p.y, p.z);
      const vel = new THREE.Vector3(p.vx, p.vy, p.vz);
      if (vel.lengthSq() > 0.01) {
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vel.normalize());
      }
      if (p.kind === 'rocket' && Math.random() < 0.65) {
        this.spawnBurst(p.x, p.y, p.z, 0xd6d3d1, 0.28, 0.32, 1);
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
    if (this.seenProjectileIds.size > 500) {
      this.seenProjectileIds.clear();
    }

    // Impact effects & audio
    for (const ev of events) {
      if (ev.destroyed) {
        this.sound.playExplosion();
        this.spawnBurst(ev.x, ev.y + 0.5, ev.z, 0xef4444, 2.3, 0.65, 8);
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
        this.spawnBurst(ev.x, ev.y, ev.z, ev.projectileKind === 'rocket' ? 0xf97316 : 0x94a3b8, 0.55, 0.25, 3);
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
        vy: 2 + Math.random() * 6.5,
        vz: (Math.random() - 0.5) * 10,
        age: 0,
        maxAge,
        grow: 1.3,
      });
    }
  }

  private createTankVisual(
    name: string,
    team: Team,
    tankClass: TankClass,
    isSelf: boolean
  ): TankVisual {
    const rig = buildWunderwaffeTank(tankClass, team, isSelf);

    let hpBillboard: THREE.Group | null = null;
    let hpFill: THREE.Mesh | null = null;
    if (!isSelf) {
      hpBillboard = new THREE.Group();

      const bg = new THREE.Mesh(
        new THREE.PlaneGeometry(2.96, 0.36),
        new THREE.MeshBasicMaterial({ color: 0x020617, depthTest: false })
      );
      bg.renderOrder = 10;
      hpBillboard.add(bg);

      hpFill = new THREE.Mesh(
        new THREE.PlaneGeometry(2.8, 0.22),
        new THREE.MeshBasicMaterial({ color: 0x22c55e, depthTest: false })
      );
      hpFill.position.z = 0.03;
      hpFill.renderOrder = 11;
      hpBillboard.add(hpFill);

      const classTag = TANK_CLASSES[tankClass].label[0];
      const tagSprite = createTextSprite(
        `[${classTag}] ${name}`,
        team === 'allies' ? '#bef264' : '#fca5a5',
        'rgba(2, 6, 23, 0.74)'
      );
      tagSprite.position.set(0, 0.52, 0);
      hpBillboard.add(tagSprite);
    }

    return {
      root: rig.root,
      turretPivot: rig.turretPivot,
      barrelPivot: rig.barrelPivot,
      hpBillboard,
      hpFill,
      tankClass,
      team,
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
    } else if (e.code === 'KeyF') {
      this.rocketsQueued = true;
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly handleMouseMove = (e: MouseEvent): void => {
    if (!this.pointerLocked && !this.rightDragging) return;
    const sensitivity = this.sniperMode ? 0.0014 : 0.0026;
    this.cameraYaw -= e.movementX * sensitivity;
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
      if (this.pointerLocked) {
        // Right-click while locked fires Medium tank Rocket Barrage!
        this.rocketsQueued = true;
      } else {
        this.rightDragging = true;
      }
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
    const muzzleH = TANK_CLASSES[selfVis.tankClass].muzzleHeight;

    if (this.sniperMode) {
      const lookPitch = -this.cameraPitch;
      const cosP = Math.cos(lookPitch);
      const dirX = Math.sin(this.cameraYaw) * cosP;
      const dirY = Math.sin(lookPitch);
      const dirZ = Math.cos(this.cameraYaw) * cosP;

      this.camera.position.set(tx + dirX * 1.2, muzzleH + 0.55, tz + dirZ * 1.2);
      this.camera.lookAt(
        this.camera.position.x + dirX * 55,
        this.camera.position.y + dirY * 55,
        this.camera.position.z + dirZ * 55
      );
    } else {
      const horizDist = Math.cos(this.cameraPitch) * this.cameraDistance;
      const camX = tx - Math.sin(this.cameraYaw) * horizDist;
      const camY = Math.max(2.3, 3.3 + Math.sin(this.cameraPitch) * this.cameraDistance);
      const camZ = tz - Math.cos(this.cameraYaw) * horizDist;

      this.camera.position.set(camX, camY, camZ);
      const lookAheadDist = 28;
      const lookY = clamp(2.1 - this.cameraPitch * 14, -4, 16);
      this.camera.lookAt(
        tx + Math.sin(this.cameraYaw) * lookAheadDist,
        lookY,
        tz + Math.cos(this.cameraYaw) * lookAheadDist
      );
    }

    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const hits = this.raycaster.intersectObjects(this.worldColliders, false);
    const validHit = hits.find((h) => h.distance > (this.sniperMode ? 2 : this.cameraDistance * 0.7));
    const aimPoint = validHit
      ? validHit.point
      : this.raycaster.ray.origin
          .clone()
          .add(this.raycaster.ray.direction.clone().multiplyScalar(120));

    const dx = aimPoint.x - tx;
    const dy = aimPoint.y - muzzleH;
    const dz = aimPoint.z - tz;
    const horiz = Math.hypot(dx, dz) || 1;

    this.desiredTurretYaw = Math.atan2(dx, dz);
    this.desiredBarrelPitch = clamp(Math.atan2(dy, horiz), BARREL_MIN_PITCH, BARREL_MAX_PITCH);

    const actualYaw = selfVis.root.rotation.y + selfVis.turretPivot.rotation.y;
    const actualPitch = -selfVis.barrelPivot.rotation.x;
    const gunDir = new THREE.Vector3(
      Math.sin(actualYaw) * Math.cos(actualPitch),
      Math.sin(actualPitch),
      Math.cos(actualYaw) * Math.cos(actualPitch)
    );
    const gunWorldTarget = new THREE.Vector3(tx, muzzleH, tz).addScaledVector(
      gunDir,
      Math.min(85, Math.max(18, horiz))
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
    const fireRockets = this.rocketsQueued;
    this.repairQueued = false;
    this.rocketsQueued = false;

    this.sound.updateEngine(throttle !== 0 || turn !== 0);

    this.onInput({
      seq: ++this.inputSeq,
      throttle,
      turn,
      turretYaw: this.desiredTurretYaw,
      barrelPitch: this.desiredBarrelPitch,
      fire,
      fireRockets,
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

      if (vis.alive && vis.engineDamaged && this.smokeTimer > 0.18) {
        this.spawnBurst(vis.root.position.x, 1.5, vis.root.position.z, 0x475569, 0.35, 0.65, 1);
      }
    }
    if (this.smokeTimer > 0.18) this.smokeTimer = 0;

    const selfVis = this.tanks.get(this.playerId);
    if (selfVis) {
      this.updateCameraAndAim(selfVis);
    }

    for (const vis of this.tanks.values()) {
      if (vis.hpBillboard && vis.alive) {
        vis.hpBillboard.position.set(vis.root.position.x, 3.45, vis.root.position.z);
        vis.hpBillboard.lookAt(this.camera.position);
      }
    }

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
