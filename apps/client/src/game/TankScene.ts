import * as THREE from 'three';
import {
  BARREL_MAX_PITCH,
  BARREL_MIN_PITCH,
  MAPS,
  TANK_CLASSES,
  clamp,
  getEffectiveTankSpec,
  type FlagState,
  type GameBalanceConfig,
  type HitEvent,
  type MapDefinition,
  type MapId,
  type PlayerInput,
  type ProjectileState,
  type TankClass,
  type TankModules,
  type TankState,
  type Team,
} from '@irongrid/shared';
import type { SoundEngine } from './soundEngine';
import { buildWunderwaffeTank } from './tankModels';

export type AimPenStatus = 'none' | 'pen' | 'risk' | 'bounce';

export interface ReticleTelemetry {
  gunScreenX: number;
  gunScreenY: number;
  gunVisible: boolean;
  sniperMode: boolean;
  pointerLocked: boolean;
  cameraYaw: number;
  speedKmh: number;
  aimPenStatus: AimPenStatus;
  aimDistanceM: number;
  aimTargetName: string;
  aimTargetClass: string;
}

interface TankVisual {
  id: string;
  name: string;
  root: THREE.Group;
  chassisGroup: THREE.Group;
  turretPivot: THREE.Group;
  barrelPivot: THREE.Group;
  recoilGroup: THREE.Group;
  trackGroups: THREE.Group[];
  trackMaterial: THREE.MeshStandardMaterial;
  primaryMaterial: THREE.MeshStandardMaterial;
  wheels: THREE.Mesh[];
  muzzleFlash: THREE.Mesh;
  muzzleFlashTimer: number;
  recoilOffset: number;
  pitchRock: number;
  pitchRockVel: number;
  rollRock: number;
  hpBillboard: THREE.Group | null;
  hpFill: THREE.Mesh | null;
  tankClass: TankClass;
  team: Team;
  targetPos: THREE.Vector3;
  targetSpeed: number;
  prevSpeed: number;
  targetBodyYaw: number;
  targetTurretYaw: number;
  targetBarrelPitch: number;
  modules: TankModules;
  alive: boolean;
  wreckTimer: number; // Leaves smoking charred tank wreck for 4.2s when destroyed!
}

interface FlagVisual {
  banner: THREE.Mesh;
  ring: THREE.Mesh;
  prevOwner: Team | null;
}

interface ParticleEffect {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  age: number;
  maxAge: number;
  grow: number;
}

function createTextSprite(text: string, color: string, bg: string, scaleW = 3.8, scaleH = 0.72): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 56;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = bg;
  ctx.fillRect(10, 6, 236, 44);
  ctx.font = 'bold 21px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text.slice(0, 17), 128, 28);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(scaleW, scaleH, 1);
  sprite.renderOrder = 20;
  return sprite;
}

function createSkyDome(isValley: boolean): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  if (isValley) {
    // Warm sunlit European valley sky (WoTB Mines / Normandy feel)
    grad.addColorStop(0.0, '#1e3a5f');
    grad.addColorStop(0.38, '#4f7ea8');
    grad.addColorStop(0.66, '#a9c4d4');
    grad.addColorStop(0.82, '#e6d3b3');
    grad.addColorStop(1.0, '#7e8f75');
  } else {
    // Dramatic overcast dusk industrial fortress sky
    grad.addColorStop(0.0, '#121e33');
    grad.addColorStop(0.4, '#2c415c');
    grad.addColorStop(0.68, '#647990');
    grad.addColorStop(0.84, '#b89474');
    grad.addColorStop(1.0, '#3e4756');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Soft sunlit atmospheric cloud wisps
  for (let i = 0; i < 42; i++) {
    const cx = Math.random() * 512;
    const cy = 50 + Math.random() * 95;
    const rx = 22 + Math.random() * 65;
    const ry = 6 + Math.random() * 14;
    ctx.fillStyle = isValley ? 'rgba(255, 250, 240, 0.22)' : 'rgba(226, 232, 240, 0.14)';
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Sun glow disc
  const sunGrad = ctx.createRadialGradient(380, 128, 4, 380, 128, 64);
  sunGrad.addColorStop(0, 'rgba(255, 251, 224, 0.92)');
  sunGrad.addColorStop(0.35, 'rgba(253, 224, 150, 0.38)');
  sunGrad.addColorStop(1, 'rgba(253, 224, 150, 0)');
  ctx.fillStyle = sunGrad;
  ctx.fillRect(310, 60, 140, 140);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(
    new THREE.SphereGeometry(320, 24, 16),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false })
  );
}

function createTerrainTexture(mapId: MapId): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const isValley = mapId === 'flag_valley';

  ctx.fillStyle = isValley ? '#49593b' : '#3a424d';
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 3200; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const r = 2 + Math.random() * (isValley ? 11 : 7);
    ctx.fillStyle = isValley
      ? Math.random() > 0.42
        ? '#586b45'
        : '#4c4230'
      : Math.random() > 0.5
        ? '#485260'
        : '#2b323c';
    ctx.globalAlpha = 0.16;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (isValley) {
    ctx.strokeStyle = 'rgba(138, 114, 82, 0.65)';
    ctx.lineWidth = 30;
    ctx.beginPath();
    ctx.moveTo(256, 26);
    ctx.lineTo(256, 486);
    ctx.moveTo(60, 256);
    ctx.lineTo(452, 256);
    ctx.moveTo(98, 66);
    ctx.lineTo(94, 446);
    ctx.moveTo(414, 66);
    ctx.lineTo(418, 446);
    ctx.stroke();

    // Subtle tank track grooves on muddy dirt roads
    ctx.strokeStyle = 'rgba(78, 62, 42, 0.42)';
    ctx.lineWidth = 4;
    ctx.setLineDash([9, 7]);
    ctx.beginPath();
    ctx.moveTo(246, 26);
    ctx.lineTo(246, 486);
    ctx.moveTo(266, 26);
    ctx.lineTo(266, 486);
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    ctx.strokeStyle = 'rgba(20, 25, 32, 0.48)';
    ctx.lineWidth = 2;
    for (let p = 0; p <= 512; p += 32) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, 512);
      ctx.moveTo(0, p);
      ctx.lineTo(512, p);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(180, 170, 150, 0.16)';
    ctx.lineWidth = 20;
    ctx.beginPath();
    ctx.moveTo(256, 0);
    ctx.lineTo(256, 512);
    ctx.moveTo(0, 256);
    ctx.lineTo(512, 256);
    ctx.stroke();
  }

  // Scattered shell impact scorch marks for battlefield atmosphere
  for (let i = 0; i < 16; i++) {
    const cx = 60 + Math.random() * 392;
    const cy = 60 + Math.random() * 392;
    const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, 8 + Math.random() * 8);
    g.addColorStop(0, 'rgba(15, 18, 22, 0.45)');
    g.addColorStop(1, 'rgba(15, 18, 22, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, 16, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createConcreteTexture(isValley: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = isValley ? '#7a7266' : '#5c6672';
  ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 550; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? '#8e8679' : '#404750';
    ctx.globalAlpha = 0.18;
    ctx.fillRect(Math.random() * 128, Math.random() * 128, 4, 3);
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(15,23,42,0.38)';
  ctx.lineWidth = 2;
  ctx.strokeRect(2, 2, 124, 124);
  for (let y = 32; y < 128; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(128, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class TankScene {
  private readonly container: HTMLElement;
  private readonly playerId: string;
  private readonly map: MapDefinition;
  private readonly sound: SoundEngine;
  private readonly onInput: (input: PlayerInput) => void;
  private readonly onTelemetry: (tel: ReticleTelemetry) => void;
  private balanceConfig: GameBalanceConfig | undefined;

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
  private interactiveMode = false;
  private mouseDown = false;
  private rightDragging = false;
  private pointerLocked = false;
  private sniperMode = false;
  private repairQueued = false;
  private rocketsQueued = false;

  private cameraYaw = Math.PI;
  private cameraPitch = 0.21;
  private cameraDistance = 15.8;
  private cameraInitialized = false;
  private cameraShake = 0;

  private inputSeq = 0;
  private desiredTurretYaw = Math.PI;
  private desiredBarrelPitch = 0;
  private prevReload = 0;
  private prevSelfModules: TankModules | null = null;

  private rafId = 0;
  private inputIntervalId = 0;
  private lastFrameTime = performance.now();
  private fxTimer = 0;

  constructor(
    container: HTMLElement,
    playerId: string,
    mapId: MapId,
    sound: SoundEngine,
    onInput: (input: PlayerInput) => void,
    onTelemetry: (tel: ReticleTelemetry) => void,
    balanceConfig?: GameBalanceConfig
  ) {
    this.container = container;
    this.playerId = playerId;
    this.map = MAPS[mapId];
    this.sound = sound;
    this.onInput = onInput;
    this.onTelemetry = onTelemetry;
    this.balanceConfig = balanceConfig;

    const isValley = mapId === 'flag_valley';
    this.scene.fog = new THREE.FogExp2(isValley ? 0x9ab3bf : 0x56687c, 0.0046);
    this.scene.add(createSkyDome(isValley));

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(56, w / h, 0.35, 420);
    this.camera.position.set(0, 24, 72);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    container.appendChild(this.renderer.domElement);

    // Pseudo-WoTB multi-point warm sunlight + sky hemisphere + cool rim bounce
    const hemi = new THREE.HemisphereLight(
      isValley ? 0xe0f2fe : 0xcbd5e1,
      isValley ? 0x4b5336 : 0x2b3340,
      0.95
    );
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(isValley ? 0xfff4d6 : 0xffdfc2, 1.85);
    sun.position.set(70, 95, 48);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.camera.left = -105;
    sun.shadow.camera.right = 105;
    sun.shadow.camera.top = 105;
    sun.shadow.camera.bottom = -105;
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0x93c5fd, 0.45);
    rim.position.set(-65, 35, -60);
    this.scene.add(rim);

    this.buildArena();
    this.bindEvents();

    this.inputIntervalId = window.setInterval(() => this.emitInput(), 50);
    this.animate();
  }

  public setBalanceConfig(cfg: GameBalanceConfig): void {
    this.balanceConfig = cfg;
  }

  public setInteractiveMode(active: boolean): void {
    this.interactiveMode = active;
    if (!active) {
      this.mouseDown = false;
      this.rightDragging = false;
      if (this.sniperMode) {
        this.sniperMode = false;
        this.camera.fov = 56;
        this.camera.updateProjectionMatrix();
      }
      if (document.pointerLockElement === this.renderer.domElement) {
        document.exitPointerLock();
      }
      this.pointerLocked = false;
    }
  }

  private buildArena(): void {
    const isValley = this.map.id === 'flag_valley';
    const half = this.map.arenaHalf;
    const size = this.map.arenaSize;

    const terrainTex = createTerrainTexture(this.map.id);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshStandardMaterial({ map: terrainTex, roughness: 0.94, metalness: 0.04 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.worldColliders.push(floor);

    const outerGround = new THREE.Mesh(
      new THREE.PlaneGeometry(size * 3.8, size * 3.8),
      new THREE.MeshStandardMaterial({
        color: isValley ? 0x3e4d34 : 0x2b3340,
        roughness: 1,
      })
    );
    outerGround.rotation.x = -Math.PI / 2;
    outerGround.position.y = -0.06;
    this.scene.add(outerGround);

    const alliesPad = new THREE.Mesh(
      new THREE.PlaneGeometry(58, 14),
      new THREE.MeshBasicMaterial({ color: 0x84cc16, transparent: true, opacity: 0.14 })
    );
    alliesPad.rotation.x = -Math.PI / 2;
    alliesPad.position.set(0, 0.03, this.map.alliesSpawnZ);
    this.scene.add(alliesPad);

    const axisPad = new THREE.Mesh(
      new THREE.PlaneGeometry(58, 14),
      new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.14 })
    );
    axisPad.rotation.x = -Math.PI / 2;
    axisPad.position.set(0, 0.03, this.map.axisSpawnZ);
    this.scene.add(axisPad);

    const concreteTex = createConcreteTexture(isValley);
    const wallMat = new THREE.MeshStandardMaterial({ map: concreteTex, roughness: 0.86 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x2d3744, roughness: 0.78 });
    const sandbagMat = new THREE.MeshStandardMaterial({ color: 0x9c8867, roughness: 0.95 });
    const crateMat = new THREE.MeshStandardMaterial({ color: 0x5c4a32, roughness: 0.88 });
    const darkSlitMat = new THREE.MeshBasicMaterial({ color: 0x0b0f17 });

    const wallSpecs: Array<[number, number, number, number]> = [
      [0, -half - 0.8, size + 3.2, 1.6],
      [0, half + 0.8, size + 3.2, 1.6],
      [-half - 0.8, 0, 1.6, size],
      [half + 0.8, 0, 1.6, size],
    ];
    for (const [wx, wz, ww, wd] of wallSpecs) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(ww, 3.4, wd), wallMat);
      wall.position.set(wx, 1.7, wz);
      wall.receiveShadow = true;
      wall.castShadow = true;
      this.scene.add(wall);
      this.worldColliders.push(wall);
    }

    for (const obs of this.map.obstacles) {
      const w = obs.halfW * 2;
      const d = obs.halfD * 2;
      const h = obs.height;
      const group = new THREE.Group();
      group.position.set(obs.x, 0, obs.z);

      const core = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
      core.position.y = h / 2;
      core.castShadow = true;
      core.receiveShadow = true;
      group.add(core);
      this.worldColliders.push(core);

      if (obs.kind === 'bunker') {
        const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.45, 0.48, d + 0.45), trimMat);
        cap.position.y = h + 0.16;
        cap.castShadow = true;
        group.add(cap);

        const base = new THREE.Mesh(new THREE.BoxGeometry(w + 0.35, 0.58, d + 0.35), trimMat);
        base.position.y = 0.29;
        group.add(base);

        // Rooftop radar/vent + ammo crate prop
        const crate = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.8, 1.0), crateMat);
        crate.position.set(-w * 0.24, h + 0.78, 0);
        crate.castShadow = true;
        group.add(crate);

        for (const sz of [-d / 2 - 0.02, d / 2 + 0.02]) {
          const slit = new THREE.Mesh(new THREE.BoxGeometry(w * 0.62, 0.45, 0.08), darkSlitMat);
          slit.position.set(0, h * 0.65, sz);
          group.add(slit);
        }
      } else if (obs.kind === 'low-cover') {
        // Sandbagged hull-down trench parapet!
        const cap = new THREE.Mesh(new THREE.BoxGeometry(w * 0.98, 0.28, d * 0.8), sandbagMat);
        cap.position.y = h + 0.1;
        cap.castShadow = true;
        group.add(cap);
      } else if (obs.kind === 'pillar') {
        const cap = new THREE.Mesh(new THREE.BoxGeometry(w * 0.85, 0.65, d * 0.85), trimMat);
        cap.position.y = h + 0.26;
        cap.castShadow = true;
        group.add(cap);
      } else {
        const topRim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.24, 0.3, d + 0.24), trimMat);
        topRim.position.y = h + 0.12;
        group.add(topRim);
      }

      this.scene.add(group);
    }

    this.buildOuterScenery(isValley, half);

    for (const f of this.map.flags) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(f.radius - 0.65, f.radius, 48),
        new THREE.MeshBasicMaterial({
          color: 0xe2e8f0,
          transparent: true,
          opacity: 0.75,
          side: THREE.DoubleSide,
        })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(f.x, 0.06, f.z);
      this.scene.add(ring);

      const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.5, 0.48, 12), trimMat);
      pedestal.position.set(f.x, 0.24, f.z);
      this.scene.add(pedestal);

      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.22, 10.5, 8),
        new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.65, roughness: 0.3 })
      );
      pole.position.set(f.x, 5.25, f.z);
      pole.castShadow = true;
      this.scene.add(pole);

      const banner = new THREE.Mesh(
        new THREE.BoxGeometry(3.6, 1.85, 0.14),
        new THREE.MeshBasicMaterial({ color: 0xe2e8f0 })
      );
      banner.position.set(f.x + 1.85, 2.5, f.z);
      this.scene.add(banner);

      const badge = createTextSprite(`BANDERA ${f.label}`, '#ffffff', 'rgba(15,23,42,0.88)', 4.5, 0.95);
      badge.position.set(f.x, 11.6, f.z);
      this.scene.add(badge);

      this.flagVisuals.set(f.id, { banner, ring, prevOwner: null });
    }
  }

  private buildOuterScenery(isValley: boolean, half: number): void {
    const hillMat = new THREE.MeshStandardMaterial({
      color: isValley ? 0x45583c : 0x343f4e,
      roughness: 1,
    });
    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2;
      const dist = half + 62 + (i % 3) * 18;
      const hill = new THREE.Mesh(
        new THREE.ConeGeometry(30 + (i % 4) * 10, 20 + (i % 3) * 9, 7),
        hillMat
      );
      hill.position.set(Math.cos(ang) * dist, 8, Math.sin(ang) * dist);
      this.scene.add(hill);
    }

    if (isValley) {
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.95 });
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x33542d, roughness: 0.88 });
      for (let i = 0; i < 52; i++) {
        const side = i % 4;
        const along = ((i * 37) % (half * 2 + 24)) - (half + 12);
        const out = half + 6 + ((i * 13) % 26);
        const tx = side === 0 ? along : side === 1 ? along : side === 2 ? -out : out;
        const tz = side === 0 ? -out : side === 1 ? out : along;

        const tree = new THREE.Group();
        tree.position.set(tx, 0, tz);
        const s = 0.85 + (i % 4) * 0.16;
        tree.scale.setScalar(s);
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.48, 2.8, 6), trunkMat);
        trunk.position.y = 1.4;
        tree.add(trunk);
        const cone1 = new THREE.Mesh(new THREE.ConeGeometry(2.5, 5.4, 7), foliageMat);
        cone1.position.y = 4.8;
        cone1.castShadow = true;
        tree.add(cone1);
        const cone2 = new THREE.Mesh(new THREE.ConeGeometry(1.75, 4.0, 7), foliageMat);
        cone2.position.y = 7.7;
        tree.add(cone2);
        this.scene.add(tree);
      }
    } else {
      const towerMat = new THREE.MeshStandardMaterial({ color: 0x414d5c, roughness: 0.82 });
      const beaconMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const tower = new THREE.Group();
          tower.position.set(sx * (half + 6), 0, sz * (half + 6));
          const shaft = new THREE.Mesh(new THREE.BoxGeometry(5, 14, 5), towerMat);
          shaft.position.y = 7;
          shaft.castShadow = true;
          tower.add(shaft);
          const cab = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.2, 6.8), towerMat);
          cab.position.y = 15.2;
          tower.add(cab);
          const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.8, 1.2), beaconMat);
          lamp.position.y = 17.2;
          tower.add(lamp);
          this.scene.add(tower);
        }
      }
    }
  }

  public applyServerState(
    tankStates: readonly TankState[],
    projStates: readonly ProjectileState[],
    flags: readonly FlagState[],
    events: readonly HitEvent[]
  ): void {
    for (const f of flags) {
      const fv = this.flagVisuals.get(f.id);
      if (!fv) continue;
      if (f.owner && f.owner !== fv.prevOwner) {
        this.sound.playFlagCaptured();
      }
      fv.prevOwner = f.owner;

      const progress = Math.abs(f.captureProgress);
      fv.banner.position.y = 2.3 + progress * 6.8;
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

        // Detect newly broken module on self -> WoTB warning klaxon!
        if (ts.alive && this.prevSelfModules) {
          if (ts.modules.tracks === 'broken' && this.prevSelfModules.tracks !== 'broken') {
            this.sound.playModuleBroken(true);
            this.cameraShake = Math.max(this.cameraShake, 0.42);
          } else if (
            (ts.modules.engine === 'broken' && this.prevSelfModules.engine !== 'broken') ||
            (ts.modules.gun === 'broken' && this.prevSelfModules.gun !== 'broken') ||
            (ts.modules.turret === 'broken' && this.prevSelfModules.turret !== 'broken')
          ) {
            this.sound.playModuleBroken(false);
            this.cameraShake = Math.max(this.cameraShake, 0.3);
          }
        }
        this.prevSelfModules = { ...ts.modules };
      }

      let vis = this.tanks.get(ts.id);
      if (vis && (vis.tankClass !== ts.tankClass || vis.team !== ts.team)) {
        this.scene.remove(vis.root);
        if (vis.hpBillboard) this.scene.remove(vis.hpBillboard);
        this.tanks.delete(ts.id);
        vis = undefined;
      }

      if (!vis) {
        vis = this.createTankVisual(ts.id, ts.name, ts.team, ts.tankClass, isSelf);
        vis.root.position.set(ts.x, 0, ts.z);
        vis.root.rotation.y = ts.bodyYaw;
        vis.turretPivot.rotation.y = ts.turretYaw - ts.bodyYaw;
        vis.barrelPivot.rotation.x = -ts.barrelPitch;
        this.scene.add(vis.root);
        if (vis.hpBillboard) this.scene.add(vis.hpBillboard);
        this.tanks.set(ts.id, vis);
      }

      // Transition alive -> dead: leave charred smoking wreck for 4.2s!
      if (vis.alive && !ts.alive) {
        vis.wreckTimer = 4.2;
        vis.primaryMaterial.color.setHex(0x27272a);
        vis.primaryMaterial.emissive.setHex(0x451a03);
      } else if (!vis.alive && ts.alive) {
        vis.wreckTimer = 0;
        vis.primaryMaterial.color.setHex(0xffffff);
        vis.primaryMaterial.emissive.setHex(0x000000);
      }

      vis.alive = ts.alive;
      vis.root.visible = ts.alive || vis.wreckTimer > 0;
      if (vis.hpBillboard) vis.hpBillboard.visible = ts.alive;
      vis.modules = { ...ts.modules };

      // Suspension rocking impulse from acceleration / hard braking!
      const speedDelta = (ts.speed ?? 0) - vis.prevSpeed;
      if (Math.abs(speedDelta) > 0.35 && ts.alive) {
        vis.pitchRockVel += clamp(-speedDelta * 0.045, -0.32, 0.32);
      }
      vis.prevSpeed = ts.speed ?? 0;
      vis.targetSpeed = ts.speed ?? 0;

      vis.targetPos.set(ts.x, 0, ts.z);
      vis.targetBodyYaw = ts.bodyYaw;
      vis.targetTurretYaw = ts.turretYaw;
      vis.targetBarrelPitch = ts.barrelPitch;

      // Visual broken tracks tint + slight sag!
      if (ts.alive && ts.modules.tracks === 'broken') {
        vis.trackMaterial.emissive.setHex(0x991b1b);
        vis.trackMaterial.emissiveIntensity = 0.85;
        vis.trackGroups.forEach((tg, i) => {
          tg.rotation.z = i === 0 ? 0.07 : -0.07;
        });
      } else if (ts.alive && ts.modules.tracks === 'damaged') {
        vis.trackMaterial.emissive.setHex(0x92400e);
        vis.trackMaterial.emissiveIntensity = 0.45;
        vis.trackGroups.forEach((tg) => {
          tg.rotation.z = 0;
        });
      } else {
        vis.trackMaterial.emissive.setHex(0x000000);
        vis.trackMaterial.emissiveIntensity = 0;
        vis.trackGroups.forEach((tg) => {
          tg.rotation.z = 0;
        });
      }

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

    // Projectiles + gun recoil + chassis kickback + muzzle flash!
    const activeProjIds = new Set<string>();
    for (const p of projStates) {
      activeProjIds.add(p.id);
      let mesh = this.projectiles.get(p.id);
      if (!mesh) {
        const isRocket = p.kind === 'rocket';
        mesh = new THREE.Mesh(
          new THREE.CapsuleGeometry(isRocket ? 0.2 : 0.14, isRocket ? 1.2 : 1.05, 4, 8),
          new THREE.MeshBasicMaterial({
            color: p.bounced
              ? 0xffffff
              : isRocket
                ? 0xf97316
                : p.team === 'allies'
                  ? 0xd9f99d
                  : 0xfef08a,
          })
        );
        this.scene.add(mesh);
        this.projectiles.set(p.id, mesh);

        if (!this.seenProjectileIds.has(p.id)) {
          this.seenProjectileIds.add(p.id);
          const shooterVis = this.tanks.get(p.ownerId);
          const shooterClass = shooterVis?.tankClass ?? 'medium';
          if (isRocket) {
            this.sound.playRocketLaunch(p.ownerId === this.playerId ? 0.28 : 0.12);
          } else {
            this.sound.playCannonFire(p.ownerId === this.playerId ? 0.42 : 0.16, shooterClass);
            if (shooterVis) {
              shooterVis.recoilOffset = shooterClass === 'heavy' ? 0.72 : shooterClass === 'light' ? 0.26 : 0.52;
              shooterVis.muzzleFlashTimer = 0.085;
              // Chassis suspension kickback on main cannon shot!
              const relTurret = shooterVis.turretPivot.rotation.y;
              const kick = shooterClass === 'heavy' ? 0.55 : shooterClass === 'light' ? 0.16 : 0.36;
              shooterVis.pitchRockVel -= Math.cos(relTurret) * kick;
              shooterVis.rollRock += Math.sin(relTurret) * kick * 0.14;
            }
            if (p.ownerId === this.playerId) {
              this.cameraShake = Math.max(
                this.cameraShake,
                shooterClass === 'heavy' ? 0.36 : shooterClass === 'light' ? 0.1 : 0.22
              );
            }
          }
          // Bright flash + grey gunpowder smoke ring!
          this.spawnBurst(p.x, p.y, p.z, isRocket ? 0xf97316 : 0xfef08a, 0.58, 0.16, 3, 2);
          this.spawnBurst(p.x, p.y, p.z, 0xcbd5e1, 0.65, 0.55, 4, -1.5);
        }
      }

      mesh.position.set(p.x, p.y, p.z);
      const vel = new THREE.Vector3(p.vx, p.vy, p.vz);
      if (vel.lengthSq() > 0.01) {
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vel.normalize());
      }
      if (p.kind === 'rocket' && Math.random() < 0.7) {
        this.spawnBurst(p.x, p.y, p.z, 0xd6d3d1, 0.32, 0.36, 1, -1);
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

    for (const ev of events) {
      if (ev.targetId === this.playerId && ev.damage && ev.damage > 0) {
        this.cameraShake = Math.max(this.cameraShake, 0.45);
      }
      if (ev.destroyed) {
        this.sound.playExplosion();
        this.spawnBurst(ev.x, ev.y + 0.6, ev.z, 0xef4444, 2.6, 0.85, 11, 5);
        this.spawnBurst(ev.x, ev.y + 0.9, ev.z, 0xf97316, 1.8, 0.58, 8, 3);
        this.spawnBurst(ev.x, ev.y + 1.2, ev.z, 0x1e293b, 1.4, 1.4, 7, -3.5);
      } else if (ev.outcome === 'ricochet') {
        this.sound.playRicochet();
        this.spawnBurst(ev.x, ev.y, ev.z, 0xe0f2fe, 0.65, 0.32, 8, 12);
      } else if (ev.outcome === 'non_pen' || ev.outcome === 'absorbed') {
        this.sound.playNonPen();
        this.spawnBurst(ev.x, ev.y, ev.z, ev.outcome === 'absorbed' ? 0xf59e0b : 0xcbd5e1, 0.58, 0.28, 5, 10);
      } else if (ev.kind === 'tank') {
        this.sound.playPenetration(ev.outcome === 'critical');
        this.spawnBurst(ev.x, ev.y, ev.z, ev.outcome === 'critical' ? 0xf97316 : 0xfacc15, 1.0, 0.36, 8, 8);
      } else {
        // Dirt / concrete impact puff
        this.spawnBurst(ev.x, ev.y, ev.z, ev.projectileKind === 'rocket' ? 0xf97316 : 0xa89f91, 0.72, 0.42, 4, 9);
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
    count: number,
    gravity = 12
  ): void {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(radius * (0.4 + Math.random() * 0.55), 7, 7),
        new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.9 })
      );
      mesh.position.set(x, Math.max(0.2, y), z);
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vx: (Math.random() - 0.5) * 9,
        vy: (gravity < 0 ? 1.8 : 2.2) + Math.random() * 5.2,
        vz: (Math.random() - 0.5) * 9,
        gravity,
        age: 0,
        maxAge,
        grow: gravity < 0 ? 2.1 : 1.25,
      });
    }
  }

  private createTankVisual(
    id: string,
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

      const unitName = team === 'axis' ? TANK_CLASSES[tankClass].axisName : TANK_CLASSES[tankClass].alliesName;
      const tagSprite = createTextSprite(
        `${name} · ${unitName}`,
        team === 'allies' ? '#bef264' : '#fca5a5',
        'rgba(2, 6, 23, 0.78)'
      );
      tagSprite.position.set(0, 0.52, 0);
      hpBillboard.add(tagSprite);
    }

    return {
      id,
      name,
      root: rig.root,
      chassisGroup: rig.chassisGroup,
      turretPivot: rig.turretPivot,
      barrelPivot: rig.barrelPivot,
      recoilGroup: rig.recoilGroup,
      trackGroups: rig.trackGroups,
      trackMaterial: rig.trackMaterial,
      primaryMaterial: rig.primaryMaterial,
      wheels: rig.wheels,
      muzzleFlash: rig.muzzleFlash,
      muzzleFlashTimer: 0,
      recoilOffset: 0,
      pitchRock: 0,
      pitchRockVel: 0,
      rollRock: 0,
      hpBillboard,
      hpFill,
      tankClass,
      team,
      targetPos: new THREE.Vector3(),
      targetSpeed: 0,
      prevSpeed: 0,
      targetBodyYaw: 0,
      targetTurretYaw: 0,
      targetBarrelPitch: 0,
      modules: {
        tracks: 'ok',
        engine: 'ok',
        gun: 'ok',
        turret: 'ok',
        tracksTimer: 0,
        engineTimer: 0,
        gunTimer: 0,
        turretTimer: 0,
      },
      alive: true,
      wreckTimer: 0,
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
    if (!this.pointerLocked) {
      this.mouseDown = false;
    }
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    this.sound.unlock();
    if (!this.interactiveMode) return;
    this.keys.add(e.code);
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      this.sniperMode = !this.sniperMode;
      this.sound.playZoomToggle(this.sniperMode);
      this.camera.fov = this.sniperMode ? 24 : 56;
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
    if (!this.interactiveMode) return;
    if (!this.pointerLocked && !this.rightDragging) return;
    const sensitivity = this.sniperMode ? 0.0012 : 0.0025;
    this.cameraYaw -= e.movementX * sensitivity;
    const minPitch = this.sniperMode ? -0.36 : -0.18;
    const maxPitch = this.sniperMode ? 0.16 : 0.65;
    this.cameraPitch = clamp(this.cameraPitch + e.movementY * sensitivity, minPitch, maxPitch);
  };

  private readonly handleMouseDown = (e: MouseEvent): void => {
    this.sound.unlock();
    if (!this.interactiveMode) return;
    if (e.button === 0) {
      if (!this.pointerLocked) {
        this.renderer.domElement.requestPointerLock?.();
      }
      this.mouseDown = true;
    } else if (e.button === 2) {
      if (this.pointerLocked) {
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
    if (!this.interactiveMode) return;
    if (e.deltaY < 0) {
      if (this.cameraDistance <= 9.5) {
        if (!this.sniperMode) {
          this.sniperMode = true;
          this.sound.playZoomToggle(true);
          this.camera.fov = 24;
          this.camera.updateProjectionMatrix();
        }
      } else {
        this.cameraDistance = Math.max(9.0, this.cameraDistance - 2.2);
      }
    } else {
      if (this.sniperMode) {
        this.sniperMode = false;
        this.sound.playZoomToggle(false);
        this.camera.fov = 56;
        this.camera.updateProjectionMatrix();
      } else {
        this.cameraDistance = Math.min(28, this.cameraDistance + 2.2);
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

  private estimateArmorPreview(
    selfVis: TankVisual,
    rayOrigin: THREE.Vector3,
    rayDir: THREE.Vector3
  ): { status: AimPenStatus; distanceM: number; targetName: string; targetClass: string } {
    const mySpec = getEffectiveTankSpec(selfVis.tankClass, this.balanceConfig);
    let bestEnemy: TankVisual | null = null;
    let bestDist = Infinity;

    for (const other of this.tanks.values()) {
      if (!other.alive || other.team === selfVis.team) continue;
      const center = new THREE.Vector3(other.root.position.x, 1.35, other.root.position.z);
      const toCenter = center.clone().sub(rayOrigin);
      const proj = toCenter.dot(rayDir);
      if (proj < 3 || proj > 140) continue;
      const closest = rayOrigin.clone().addScaledVector(rayDir, proj);
      const r = TANK_CLASSES[other.tankClass].radius + 0.55;
      if (closest.distanceTo(center) <= r && proj < bestDist) {
        bestDist = proj;
        bestEnemy = other;
      }
    }

    if (!bestEnemy) {
      return { status: 'none', distanceM: 0, targetName: '', targetClass: '' };
    }

    const enemySpec = getEffectiveTankSpec(bestEnemy.tankClass, this.balanceConfig);
    const dx = selfVis.root.position.x - bestEnemy.root.position.x;
    const dz = selfVis.root.position.z - bestEnemy.root.position.z;
    const dist = Math.hypot(dx, dz) || 1;
    const inX = dx / dist;
    const inZ = dz / dist;

    const fwdX = Math.sin(bestEnemy.root.rotation.y);
    const fwdZ = Math.cos(bestEnemy.root.rotation.y);
    const rightX = Math.cos(bestEnemy.root.rotation.y);
    const rightZ = -Math.sin(bestEnemy.root.rotation.y);

    const dotF = inX * fwdX + inZ * fwdZ;
    const dotR = inX * rightX + inZ * rightZ;
    let baseArmor: number;
    let cosAngle: number;
    if (Math.abs(dotF) >= Math.abs(dotR)) {
      baseArmor = dotF >= 0 ? enemySpec.armorFrontMm : enemySpec.armorRearMm;
      cosAngle = clamp(Math.abs(dotF), 0.42, 1);
    } else {
      baseArmor = enemySpec.armorSideMm;
      cosAngle = clamp(Math.abs(dotR), 0.42, 1);
    }

    const effectiveArmor = baseArmor / cosAngle;
    const effectivePen = Math.max(35, mySpec.penetrationMm - dist * 0.14);
    const ratio = effectivePen / Math.max(1, effectiveArmor);
    const status: AimPenStatus = ratio >= 1.08 ? 'pen' : ratio >= 0.88 ? 'risk' : 'bounce';
    const unitName = bestEnemy.team === 'axis' ? enemySpec.axisName : enemySpec.alliesName;

    return {
      status,
      distanceM: Math.round(dist),
      targetName: bestEnemy.name,
      targetClass: unitName,
    };
  }

  private updateCameraAndAim(selfVis: TankVisual): void {
    const tx = selfVis.root.position.x;
    const tz = selfVis.root.position.z;
    const muzzleH = TANK_CLASSES[selfVis.tankClass].muzzleHeight;

    const shakeX = this.cameraShake > 0 ? (Math.random() - 0.5) * this.cameraShake : 0;
    const shakeY = this.cameraShake > 0 ? (Math.random() - 0.5) * this.cameraShake : 0;

    if (this.sniperMode && this.interactiveMode) {
      const lookPitch = -this.cameraPitch;
      const cosP = Math.cos(lookPitch);
      const dirX = Math.sin(this.cameraYaw) * cosP;
      const dirY = Math.sin(lookPitch);
      const dirZ = Math.cos(this.cameraYaw) * cosP;

      this.camera.position.set(tx + dirX * 1.45 + shakeX * 0.35, muzzleH + 0.65 + shakeY * 0.35, tz + dirZ * 1.45);
      this.camera.lookAt(
        this.camera.position.x + dirX * 55,
        this.camera.position.y + dirY * 55,
        this.camera.position.z + dirZ * 55
      );
    } else {
      const dist = selfVis.tankClass === 'heavy' ? this.cameraDistance + 3.0 : this.cameraDistance;
      const horizDist = Math.cos(this.cameraPitch) * dist;
      const camX = tx - Math.sin(this.cameraYaw) * horizDist + shakeX;
      const camY = Math.max(2.6, 3.6 + Math.sin(this.cameraPitch) * dist + shakeY);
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

    const pen = this.estimateArmorPreview(
      selfVis,
      this.raycaster.ray.origin,
      this.raycaster.ray.direction
    );

    this.onTelemetry({
      gunScreenX: (projected.x * 0.5 + 0.5) * 100,
      gunScreenY: (-projected.y * 0.5 + 0.5) * 100,
      gunVisible,
      sniperMode: this.sniperMode,
      pointerLocked: this.pointerLocked,
      cameraYaw: this.cameraYaw,
      speedKmh: Math.round(Math.abs(selfVis.targetSpeed) * 3.1),
      aimPenStatus: pen.status,
      aimDistanceM: pen.distanceM,
      aimTargetName: pen.targetName,
      aimTargetClass: pen.targetClass,
    });
  }

  private emitInput(): void {
    const selfVis = this.tanks.get(this.playerId);
    if (!this.interactiveMode) {
      this.sound.updateEngine(0, false, selfVis?.tankClass ?? 'medium', false);
      return;
    }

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

    const spec = getEffectiveTankSpec(selfVis?.tankClass ?? 'medium', this.balanceConfig);
    const speedRatio = selfVis ? Math.abs(selfVis.targetSpeed) / Math.max(1, spec.forwardSpeed) : 0;
    this.sound.updateEngine(
      speedRatio,
      turn !== 0,
      selfVis?.tankClass ?? 'medium',
      selfVis?.modules.tracks === 'broken'
    );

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
    this.fxTimer += dt;
    if (this.cameraShake > 0) {
      this.cameraShake = Math.max(0, this.cameraShake - dt * 2.4);
    }

    const smooth = 1 - Math.exp(-15 * dt);
    const spawnFxTick = this.fxTimer > 0.14;

    for (const vis of this.tanks.values()) {
      if (!vis.alive) {
        if (vis.wreckTimer > 0) {
          vis.wreckTimer = Math.max(0, vis.wreckTimer - dt);
          if (vis.wreckTimer <= 0) vis.root.visible = false;
          if (spawnFxTick && vis.wreckTimer > 0.4) {
            this.spawnBurst(vis.root.position.x, 1.4, vis.root.position.z, 0x1e293b, 0.55, 0.9, 1, -3);
            if (Math.random() < 0.55) {
              this.spawnBurst(vis.root.position.x, 1.1, vis.root.position.z, 0xf97316, 0.4, 0.35, 1, -2);
            }
          }
        }
        continue;
      }

      vis.root.position.lerp(vis.targetPos, smooth);
      vis.root.rotation.y = this.lerpAngle(vis.root.rotation.y, vis.targetBodyYaw, smooth);
      const localTurretTarget = vis.targetTurretYaw - vis.root.rotation.y;
      vis.turretPivot.rotation.y = this.lerpAngle(
        vis.turretPivot.rotation.y,
        localTurretTarget,
        smooth
      );
      vis.barrelPivot.rotation.x += (-vis.targetBarrelPitch - vis.barrelPivot.rotation.x) * smooth;

      // Spring-damper suspension rock (pitch & roll) for weighty tank feel!
      const springK = 36;
      const damp = 7.5;
      vis.pitchRockVel += (-springK * vis.pitchRock - damp * vis.pitchRockVel) * dt;
      vis.pitchRock = clamp(vis.pitchRock + vis.pitchRockVel * dt, -0.09, 0.09);
      vis.rollRock *= Math.exp(-6.5 * dt);
      vis.chassisGroup.rotation.x = vis.pitchRock;
      vis.chassisGroup.rotation.z = vis.rollRock;

      // Spin road wheels with real velocity!
      if (Math.abs(vis.targetSpeed) > 0.25) {
        const wheelSpin = vis.targetSpeed * dt * 2.1;
        for (const w of vis.wheels) {
          w.rotation.x += wheelSpin;
        }
      }

      // Gun recoil recovery & muzzle flash
      if (vis.recoilOffset > 0.002) {
        vis.recoilOffset = Math.max(0, vis.recoilOffset - dt * 2.1);
        vis.recoilGroup.position.z = -vis.recoilOffset;
      } else {
        vis.recoilGroup.position.z = 0;
      }

      if (vis.muzzleFlashTimer > 0) {
        vis.muzzleFlashTimer -= dt;
        vis.muzzleFlash.visible = vis.muzzleFlashTimer > 0;
      } else {
        vis.muzzleFlash.visible = false;
      }

      // Periodic 3D visual effects: dust plumes + broken module smoke/sparks!
      if (spawnFxTick) {
        const sinY = Math.sin(vis.root.rotation.y);
        const cosY = Math.cos(vis.root.rotation.y);

        // Moving tank track dust kicks
        if (Math.abs(vis.targetSpeed) > 2.2) {
          const dustColor = this.map.id === 'flag_valley' ? 0x9c8b70 : 0x717985;
          this.spawnBurst(
            vis.root.position.x - sinY * 1.8,
            0.25,
            vis.root.position.z - cosY * 1.8,
            dustColor,
            0.42,
            0.45,
            1,
            -1.2
          );
        }

        // Visual broken/damaged Engine: thick rear exhaust smoke!
        if (vis.modules.engine !== 'ok') {
          this.spawnBurst(
            vis.root.position.x - sinY * 1.5,
            1.65,
            vis.root.position.z - cosY * 1.5,
            vis.modules.engine === 'broken' ? 0x1e293b : 0x475569,
            vis.modules.engine === 'broken' ? 0.52 : 0.36,
            0.8,
            1,
            -2.8
          );
        }

        // Visual broken Tracks: glowing metallic sparks on treads!
        if (vis.modules.tracks === 'broken') {
          const side = Math.random() > 0.5 ? 1.3 : -1.3;
          this.spawnBurst(
            vis.root.position.x + cosY * side,
            0.45,
            vis.root.position.z - sinY * side,
            0xf97316,
            0.22,
            0.28,
            2,
            10
          );
        }

        // Visual broken Gun or Turret: sparks on turret/mantlet!
        if (vis.modules.gun === 'broken' || vis.modules.turret === 'broken') {
          this.spawnBurst(
            vis.root.position.x,
            1.95,
            vis.root.position.z,
            0xfacc15,
            0.2,
            0.25,
            1,
            8
          );
        }
      }
    }
    if (spawnFxTick) this.fxTimer = 0;

    const selfVis = this.tanks.get(this.playerId);
    if (selfVis) {
      this.updateCameraAndAim(selfVis);
    }

    for (const vis of this.tanks.values()) {
      if (vis.hpBillboard && vis.alive) {
        const barHeight = vis.tankClass === 'heavy' ? 4.35 : vis.tankClass === 'light' ? 3.1 : 3.6;
        vis.hpBillboard.position.set(vis.root.position.x, barHeight, vis.root.position.z);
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
        p.vy -= p.gravity * dt;
        p.mesh.scale.setScalar(1 + ratio * p.grow);
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - ratio);
      }
    }

    this.renderer.render(this.scene, this.camera);
  };
}
