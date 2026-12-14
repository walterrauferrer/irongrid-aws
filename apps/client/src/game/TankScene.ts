import * as THREE from 'three';
import {
  BARREL_MAX_PITCH,
  BARREL_MIN_PITCH,
  MAPS,
  TANK_CLASSES,
  clamp,
  clampPredictedTankAgainstOthers,
  createHealthyModules,
  getEffectiveTankSpec,
  getTerrainHeight,
  getTerrainSlope,
  normalizeAngle,
  pointInsideObstacle,
  stepTankMotion,
  type FlagState,
  type GameBalanceConfig,
  type HitEvent,
  type MapBiome,
  type MapDefinition,
  type MapId,
  type PlayerInput,
  type ProjectileState,
  type TankClass,
  type TankModules,
  type TankState,
  type Team,
} from '@irongrid/shared';
import { mergeStaticGroupByMaterial } from './meshMerge';
import { reportClientError } from './errorTelemetry';
import {
  createBattlefieldEnvMap,
  getBattlefieldGroundPbr,
  getBrickRuinPbr,
  getConcretePbr,
} from './pbrTextures';
import type { SoundEngine } from './soundEngine';
import { buildWunderwaffeTank } from './tankModels';
import { TANK_CAMOS, type PlayerPreferences, type TankCamoId } from '../playerPrefs';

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
  muzzleFlash: THREE.Group;
  shieldMesh: THREE.Mesh;
  exhaustLocalZ: number;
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
  extrapAge: number;
  modules: TankModules;
  alive: boolean;
  wreckTimer: number;
}

interface ProjectileVisual {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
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

function createTextSprite(
  text: string,
  color: string,
  bg: string,
  scaleW = 3.8,
  scaleH = 0.72
): THREE.Sprite {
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

function createSkyDome(biome: MapBiome): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  if (biome === 'desert') {
    grad.addColorStop(0.0, '#2a6298');
    grad.addColorStop(0.32, '#7db2cf');
    grad.addColorStop(0.58, '#e8cda0');
    grad.addColorStop(0.78, '#f3bf78');
    grad.addColorStop(1.0, '#9e7545');
  } else if (biome === 'winter') {
    grad.addColorStop(0.0, '#496682');
    grad.addColorStop(0.34, '#8fa9bf');
    grad.addColorStop(0.6, '#d3e1ec');
    grad.addColorStop(0.78, '#eef5fa');
    grad.addColorStop(1.0, '#9db0c0');
  } else if (biome === 'autumn_village') {
    grad.addColorStop(0.0, '#343b4c');
    grad.addColorStop(0.34, '#6d6968');
    grad.addColorStop(0.58, '#b58d6b');
    grad.addColorStop(0.78, '#d9a473');
    grad.addColorStop(1.0, '#5a4230');
  } else if (biome === 'river') {
    grad.addColorStop(0.0, '#2f5f8c');
    grad.addColorStop(0.32, '#73a5c4');
    grad.addColorStop(0.58, '#c5d9df');
    grad.addColorStop(0.78, '#e6e0c8');
    grad.addColorStop(1.0, '#5a6d56');
  } else if (biome === 'valley') {
    grad.addColorStop(0.0, '#506b85');
    grad.addColorStop(0.32, '#8da4b5');
    grad.addColorStop(0.56, '#c8d1d4');
    grad.addColorStop(0.75, '#e2d6c0');
    grad.addColorStop(1.0, '#787161');
  } else {
    grad.addColorStop(0.0, '#2a3c54');
    grad.addColorStop(0.34, '#5a6e82');
    grad.addColorStop(0.6, '#96a1a8');
    grad.addColorStop(0.78, '#c7b093');
    grad.addColorStop(1.0, '#4f4a43');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 512);

  // Soft layered atmospheric storm/daylight cloud decks
  for (let i = 0; i < 85; i++) {
    const cx = Math.random() * 1024;
    const cy = 70 + Math.random() * 220;
    const rx = 40 + Math.random() * 130;
    const ry = 10 + Math.random() * 28;
    ctx.fillStyle =
      i % 3 === 0
        ? 'rgba(255, 250, 240, 0.24)'
        : i % 3 === 1
          ? 'rgba(180, 192, 200, 0.18)'
          : 'rgba(100, 112, 126, 0.14)';
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Soft diffused sun glow behind thin overcast clouds
  const sunGrad = ctx.createRadialGradient(740, 210, 8, 740, 210, 130);
  sunGrad.addColorStop(0, 'rgba(255, 250, 232, 0.92)');
  sunGrad.addColorStop(0.4, 'rgba(248, 228, 185, 0.35)');
  sunGrad.addColorStop(1, 'rgba(248, 228, 185, 0)');
  ctx.fillStyle = sunGrad;
  ctx.fillRect(600, 75, 280, 270);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(
    new THREE.SphereGeometry(340, 32, 20),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false })
  );
}

/**
 * Rusted steel Czech Hedgehog anti-tank obstacle (3 crossed I-beams).
 */
function createCzechHedgehog(mat: THREE.Material, scale = 1): THREE.Group {
  const g = new THREE.Group();
  const beamGeo = new THREE.BoxGeometry(0.14 * scale, 1.85 * scale, 0.14 * scale);
  const angles: Array<[number, number, number]> = [
    [0.62, 0, 0.62],
    [-0.62, 0, 0.62],
    [0, 0.62, -0.62],
  ];
  for (const [rx, ry, rz] of angles) {
    const b = new THREE.Mesh(beamGeo, mat);
    b.rotation.set(rx, ry, rz);
    b.position.y = 0.65 * scale;
    b.castShadow = true;
    g.add(b);
  }
  return g;
}

/**
 * Concrete Dragon's Tooth anti-tank pyramid.
 */
function createDragonsTooth(mat: THREE.Material, scale = 1): THREE.Mesh {
  const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.68 * scale, 1.15 * scale, 4), mat);
  tooth.position.y = 0.52 * scale;
  tooth.rotation.y = Math.PI / 4;
  tooth.castShadow = true;
  tooth.receiveShadow = true;
  return tooth;
}

/**
 * Multi-tiered realistic European spruce / pine tree.
 */
function createSpruceTree(
  trunkMat: THREE.Material,
  foliageMat: THREE.Material,
  foliageDarkMat: THREE.Material,
  scale = 1
): THREE.Group {
  const tree = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.42, 4.4, 8), trunkMat);
  trunk.position.y = 2.2;
  trunk.castShadow = true;
  tree.add(trunk);

  const tiers = [
    { y: 4.1, r: 2.6, h: 3.1, mat: foliageDarkMat },
    { y: 6.1, r: 2.15, h: 2.9, mat: foliageMat },
    { y: 7.9, r: 1.6, h: 2.6, mat: foliageDarkMat },
    { y: 9.5, r: 1.0, h: 2.1, mat: foliageMat },
  ];
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i];
    const c = new THREE.Mesh(new THREE.ConeGeometry(t.r, t.h, 9), t.mat);
    c.position.y = t.y;
    c.rotation.y = i * 0.6;
    c.castShadow = true;
    tree.add(c);
  }
  tree.scale.setScalar(scale);
  return tree;
}

export class TankScene {
  private readonly container: HTMLElement;
  private readonly playerId: string;
  private readonly map: MapDefinition;
  private readonly sound: SoundEngine;
  private readonly onInput: (input: PlayerInput) => void;
  private readonly onTelemetry: (tel: ReticleTelemetry) => void;
  private readonly onReticleMove?: (xPct: number, yPct: number, visible: boolean) => void;
  private readonly onWebglContextChange?: (lost: boolean) => void;
  private balanceConfig: GameBalanceConfig | undefined;
  private aimSensitivity = 1.0;
  private tankCamo: TankCamoId = 'standard';

  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly raycaster = new THREE.Raycaster();
  private readonly worldColliders: THREE.Object3D[] = [];
  private readonly obstacleColliders: THREE.Object3D[] = [];
  private readonly smokeStacks: Array<{ x: number; y: number; z: number }> = [];

  private readonly tanks = new Map<string, TankVisual>();
  private readonly flagVisuals = new Map<string, FlagVisual>();
  private readonly projectiles = new Map<string, ProjectileVisual>();
  private readonly seenProjectileIds = new Set<string>();
  private readonly particles: ParticleEffect[] = [];
  private readonly particleGeo = new THREE.SphereGeometry(1, 7, 7);
  private readonly shellGeo = new THREE.CapsuleGeometry(0.13, 1.15, 4, 8);
  private readonly rocketGeo = new THREE.CapsuleGeometry(0.18, 1.25, 4, 8);
  private lastTelemetryAt = 0;
  private rttMs = 150;
  private currentCamDist = 11.8;
  private readonly selfPred = {
    initialized: false,
    x: 0,
    z: 0,
    speed: 0,
    bodyYaw: 0,
    turretYaw: 0,
    barrelPitch: 0,
  };

  private readonly keys = new Set<string>();
  private interactiveMode = false;
  private mouseDown = false;
  private rightDragging = false;
  private pointerLocked = false;
  private sniperMode = false;
  private repairQueued = false;
  private rocketsQueued = false;

  // Multi-touch mobile controls state
  private touchThrottle = 0;
  private touchTurn = 0;
  private touchFire = false;
  private fireQueued = false; // Latches ultra-fast taps (<50ms) so mobile & quick clicks NEVER drop shots!
  private aimTouchId: number | null = null;
  private lastTouchX = 0;
  private lastTouchY = 0;

  private cameraYaw = Math.PI;
  private cameraPitch = 0.11;
  private cameraDistance = 11.8;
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
  private envMap: THREE.Texture | null = null;

  constructor(
    container: HTMLElement,
    playerId: string,
    mapId: MapId,
    sound: SoundEngine,
    onInput: (input: PlayerInput) => void,
    onTelemetry: (tel: ReticleTelemetry) => void,
    balanceConfig?: GameBalanceConfig,
    onReticleMove?: (xPct: number, yPct: number, visible: boolean) => void,
    onWebglContextChange?: (lost: boolean) => void
  ) {
    this.container = container;
    this.playerId = playerId;
    this.map = MAPS[mapId];
    this.sound = sound;
    this.onInput = onInput;
    this.onTelemetry = onTelemetry;
    this.onReticleMove = onReticleMove;
    this.onWebglContextChange = onWebglContextChange;
    this.balanceConfig = balanceConfig;

    const biome = this.map.biome;
    const fogColorByBiome: Record<MapBiome, number> = {
      industrial: 0x777e84,
      desert: 0xd9be93,
      autumn_village: 0x9b8773,
      valley: 0xb5b7ad,
      winter: 0xcbd8e4,
      river: 0xaabcc2,
    };
    this.scene.fog = new THREE.FogExp2(fogColorByBiome[biome], biome === 'desert' ? 0.0034 : 0.004);
    this.scene.add(createSkyDome(biome));

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(54, w / h, 0.35, 420);
    this.camera.position.set(0, 24, 72);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = biome === 'winter' ? 1.02 : biome === 'desert' ? 1.12 : 1.08;
    container.appendChild(this.renderer.domElement);

    // PMREM Environment Map tuned to the active theater biome
    this.envMap = createBattlefieldEnvMap(this.renderer, biome);
    this.scene.environment = this.envMap;

    const hemiSky: Record<MapBiome, number> = {
      industrial: 0xcbd5e1,
      desert: 0xfef3c7,
      autumn_village: 0xfde68a,
      valley: 0xdbeafe,
      winter: 0xe0f2fe,
      river: 0xdbeafe,
    };
    const hemiGround: Record<MapBiome, number> = {
      industrial: 0x3b3a36,
      desert: 0x8a6437,
      autumn_village: 0x5c4330,
      valley: 0x5c5340,
      winter: 0x94a3b8,
      river: 0x3e4f3a,
    };
    const hemi = new THREE.HemisphereLight(hemiSky[biome], hemiGround[biome], biome === 'winter' ? 1.05 : 0.85);
    this.scene.add(hemi);

    const sunColor: Record<MapBiome, number> = {
      industrial: 0xffdfbe,
      desert: 0xffe4ad,
      autumn_village: 0xffc994,
      valley: 0xfff0d4,
      winter: 0xeff8ff,
      river: 0xfff5de,
    };
    const sun = new THREE.DirectionalLight(sunColor[biome], biome === 'desert' ? 2.3 : 2.0);
    sun.position.set(78, 92, 54);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.0005;
    sun.shadow.camera.left = -95;
    sun.shadow.camera.right = 95;
    sun.shadow.camera.top = 95;
    sun.shadow.camera.bottom = -95;
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0x94a3b8, 0.42);
    rim.position.set(-70, 32, -62);
    this.scene.add(rim);

    this.buildArena();
    this.bindEvents();

    this.inputIntervalId = window.setInterval(() => this.emitInput(), 50);
    this.animate();
  }

  public setBalanceConfig(cfg: GameBalanceConfig): void {
    this.balanceConfig = cfg;
  }

  public setPreferences(prefs: PlayerPreferences): void {
    this.aimSensitivity = clamp(prefs.aimSensitivity, 0.5, 2.0);
    this.tankCamo = prefs.tankCamo;
    const selfVis = this.tanks.get(this.playerId);
    if (selfVis) {
      const camo = TANK_CAMOS[this.tankCamo] ?? TANK_CAMOS.standard;
      selfVis.primaryMaterial.color.setHex(camo.tintHex ?? 0xffffff);
      selfVis.primaryMaterial.emissive.setHex(camo.emissiveHex ?? 0x000000);
      selfVis.primaryMaterial.emissiveIntensity = camo.emissiveHex ? 0.36 : 0;
    }
  }

  public setPingMs(ms: number): void {
    if (Number.isFinite(ms) && ms >= 0) {
      this.rttMs = clamp(ms, 0, 500);
    }
  }

  public setTouchDrive(throttle: number, turn: number): void {
    this.sound.unlock();
    this.touchThrottle = clamp(throttle, -1, 1);
    this.touchTurn = clamp(turn, -1, 1);
  }

  public setTouchFire(firing: boolean): void {
    this.sound.unlock();
    this.touchFire = firing;
    if (firing) this.fireQueued = true;
  }

  public triggerTouchRockets(): void {
    this.sound.unlock();
    this.rocketsQueued = true;
  }

  public triggerTouchRepair(): void {
    this.sound.unlock();
    this.repairQueued = true;
    this.sound.playRepair();
  }

  public toggleSniperMode(): void {
    if (!this.interactiveMode) return;
    this.sound.unlock();
    this.sniperMode = !this.sniperMode;
    this.sound.playZoomToggle(this.sniperMode);
    this.camera.fov = this.sniperMode ? 24 : 54;
    this.camera.updateProjectionMatrix();
  }

  public setInteractiveMode(active: boolean): void {
    this.interactiveMode = active;
    // Always clear buffered trigger state on mode/respawn transitions so spawning NEVER fires accidentally!
    this.mouseDown = false;
    this.fireQueued = false;
    this.touchFire = false;
    if (!active) {
      this.keys.clear();
      this.rightDragging = false;
      this.touchThrottle = 0;
      this.touchTurn = 0;
      this.aimTouchId = null;
      if (this.sniperMode) {
        this.sniperMode = false;
        this.camera.fov = 54;
        this.camera.updateProjectionMatrix();
      }
      if (document.pointerLockElement === this.renderer.domElement) {
        document.exitPointerLock();
      }
      this.pointerLocked = false;
    }
  }

  private buildArena(): void {
    const biome = this.map.biome;
    const isValley = biome === 'valley' || biome === 'winter' || biome === 'river';
    const half = this.map.arenaHalf;
    const size = this.map.arenaSize;

    // High-resolution 96x96 PBR terrain mesh so hill crests match server math tightly (zero invisible lips!)
    const groundPbr = getBattlefieldGroundPbr(this.map.id);
    const floorGeo = new THREE.PlaneGeometry(size, size, 96, 96);
    floorGeo.rotateX(-Math.PI / 2);
    const posAttr = floorGeo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vz = posAttr.getZ(i);
      posAttr.setY(i, getTerrainHeight(this.map, vx, vz));
    }
    floorGeo.computeVertexNormals();
    const floor = new THREE.Mesh(
      floorGeo,
      new THREE.MeshStandardMaterial({
        map: groundPbr.map,
        bumpMap: groundPbr.bumpMap,
        bumpScale: 0.16,
        roughnessMap: groundPbr.roughnessMap,
        roughness: biome === 'winter' ? 0.78 : 0.96,
        metalness: 0.08,
      })
    );
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.worldColliders.push(floor);

    // River Crossing: shimmering shallow blue water along the sunken diagonal riverbed!
    if (biome === 'river') {
      const water = new THREE.Mesh(
        new THREE.PlaneGeometry(size * 0.98, size * 0.98),
        new THREE.MeshStandardMaterial({
          color: 0x2a6f8f,
          roughness: 0.16,
          metalness: 0.42,
          transparent: true,
          opacity: 0.72,
        })
      );
      water.rotation.x = -Math.PI / 2;
      water.position.y = -0.82;
      water.receiveShadow = true;
      this.scene.add(water);
    }

    const outerColorByBiome: Record<MapBiome, number> = {
      industrial: 0x3b3935,
      desert: 0xb68d57,
      autumn_village: 0x4c3f30,
      valley: 0x4b4936,
      winter: 0xc0cedb,
      river: 0x3f4e34,
    };
    const outerGround = new THREE.Mesh(
      new THREE.PlaneGeometry(size * 3.8, size * 3.8),
      new THREE.MeshStandardMaterial({
        color: outerColorByBiome[biome],
        roughness: 0.98,
      })
    );
    outerGround.rotation.x = -Math.PI / 2;
    outerGround.position.y = -2.2;
    this.scene.add(outerGround);

    // Subtle tactical spawn markers placed on local terrain elevation
    const alliesPad = new THREE.Mesh(
      new THREE.PlaneGeometry(54, 12),
      new THREE.MeshBasicMaterial({ color: 0x84cc16, transparent: true, opacity: 0.1 })
    );
    alliesPad.rotation.x = -Math.PI / 2;
    alliesPad.position.set(0, getTerrainHeight(this.map, 0, this.map.alliesSpawnZ) + 0.08, this.map.alliesSpawnZ);
    this.scene.add(alliesPad);

    const axisPad = new THREE.Mesh(
      new THREE.PlaneGeometry(54, 12),
      new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.1 })
    );
    axisPad.rotation.x = -Math.PI / 2;
    axisPad.position.set(0, getTerrainHeight(this.map, 0, this.map.axisSpawnZ) + 0.08, this.map.axisSpawnZ);
    this.scene.add(axisPad);

    // Rich PBR materials for ruined buildings, concrete, timber rafters, sandbags & rusted hedgehogs
    const brickPbr = getBrickRuinPbr();
    const concretePbr = getConcretePbr();

    const brickMat = new THREE.MeshStandardMaterial({
      map: brickPbr.map,
      bumpMap: brickPbr.bumpMap,
      bumpScale: 0.12,
      roughnessMap: brickPbr.roughnessMap,
      color: biome === 'desert' ? 0xd9b382 : biome === 'winter' ? 0xcbd5e1 : 0xffffff,
      roughness: 0.92,
      metalness: 0.05,
    });
    const concreteMat = new THREE.MeshStandardMaterial({
      map: concretePbr.map,
      bumpMap: concretePbr.bumpMap,
      bumpScale: 0.1,
      roughnessMap: concretePbr.roughnessMap,
      color:
        biome === 'desert'
          ? 0xd6b180
          : biome === 'winter'
            ? 0xdbe5ef
            : biome === 'autumn_village'
              ? 0xc7bba8
              : 0xffffff,
      roughness: 0.9,
      metalness: 0.06,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: biome === 'desert' ? 0x8a6a47 : biome === 'winter' ? 0xe2ebf4 : 0x3a3733,
      roughness: 0.85,
      metalness: 0.15,
    });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x4a3423, roughness: 0.92 });
    const roofTileMat = new THREE.MeshStandardMaterial({
      color: biome === 'winter' ? 0xe2edf5 : biome === 'desert' ? 0xb58d5b : 0x5c3629,
      roughness: 0.88,
    });
    const sandbagMat = new THREE.MeshStandardMaterial({
      color: biome === 'winter' ? 0xdbe6f0 : biome === 'desert' ? 0xc29e69 : 0x9c8b6d,
      roughness: 0.96,
    });
    const rustSteelMat = new THREE.MeshStandardMaterial({ color: 0x45352c, roughness: 0.72, metalness: 0.6 });
    const darkInteriorMat = new THREE.MeshBasicMaterial({ color: 0x0b0c0e });

    // Fortified low perimeter concrete & rubble walls
    const wallSpecs: Array<[number, number, number, number]> = [
      [0, -half - 0.8, size + 3.2, 1.6],
      [0, half + 0.8, size + 3.2, 1.6],
      [-half - 0.8, 0, 1.6, size],
      [half + 0.8, 0, 1.6, size],
    ];
    for (const [wx, wz, ww, wd] of wallSpecs) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(ww, 3.0, wd), concreteMat);
      wall.position.set(wx, 1.5, wz);
      wall.receiveShadow = true;
      wall.castShadow = true;
      this.scene.add(wall);
      this.worldColliders.push(wall);
      this.obstacleColliders.push(wall);
    }

    // Detailed War-Torn European Ruins, Bunkers & Sandbag Emplacements (100% aligned with server bounds!)
    const arenaDetailGroup = new THREE.Group();
    for (let idx = 0; idx < this.map.obstacles.length; idx++) {
      const obs = this.map.obstacles[idx];
      const w = obs.halfW * 2;
      const d = obs.halfD * 2;
      const h = obs.height;
      const group = new THREE.Group();
      // Seat obstacle base firmly into sloped terrain so ruins NEVER float on hills!
      const obsGroundY = getTerrainHeight(this.map, obs.x, obs.z);
      group.position.set(obs.x, obsGroundY - 0.45, obs.z);

      const isRuinedHouse =
        (obs.kind === 'bunker' || obs.kind === 'wall') && (isValley || idx % 2 === 0);

      if (isRuinedHouse) {
        // Bombed-out European brick house with dark window cutouts, exposed wooden roof rafters & rubble!
        const visualH = Math.max(h, 4.8);
        const core = new THREE.Mesh(new THREE.BoxGeometry(w, visualH, d), brickMat);
        core.position.y = visualH / 2;
        core.castShadow = true;
        core.receiveShadow = true;
        group.add(core);
        this.worldColliders.push(core);
        this.obstacleColliders.push(core);

        // Stone foundation plinth
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.25, 0.7, d + 0.25), concreteMat);
        plinth.position.y = 0.35;
        group.add(plinth);

        // Recessed dark windows along front/back & sides
        const winCountX = Math.max(1, Math.floor(w / 3.4));
        for (let wx = 0; wx < winCountX; wx++) {
          const ox = ((wx + 0.5) / winCountX - 0.5) * (w - 1.4);
          for (const sz of [-d / 2 - 0.02, d / 2 + 0.02]) {
            const win = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.45, 0.08), darkInteriorMat);
            win.position.set(ox, visualH * 0.58, sz);
            group.add(win);
            const sill = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.14, 0.2), concreteMat);
            sill.position.set(ox, visualH * 0.58 - 0.78, sz);
            group.add(sill);
          }
        }

        // Exposed burnt wooden roof rafters & shattered ridge beam (signature look from reference photo!)
        const ridgeH = 2.1;
        const ridge = new THREE.Mesh(new THREE.BoxGeometry(w * 0.92, 0.22, 0.22), woodMat);
        ridge.position.y = visualH + ridgeH;
        ridge.castShadow = true;
        group.add(ridge);

        const rafterCount = Math.max(3, Math.floor(w / 2.2));
        const rafterLen = Math.hypot(d / 2, ridgeH);
        const rafterAngle = Math.atan2(ridgeH, d / 2);
        for (let r = 0; r < rafterCount; r++) {
          const rx = ((r + 0.5) / rafterCount - 0.5) * (w - 0.6);
          for (const side of [-1, 1]) {
            const beam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, rafterLen), woodMat);
            beam.position.set(rx, visualH + ridgeH / 2, (side * d) / 4);
            beam.rotation.x = side * rafterAngle;
            beam.castShadow = true;
            group.add(beam);
          }
        }

        // Partial intact roof tiles on one side (looks bombed-out!)
        const halfRoof = new THREE.Mesh(new THREE.BoxGeometry(w * 0.45, 0.14, rafterLen * 0.95), roofTileMat);
        halfRoof.position.set(-w * 0.24, visualH + ridgeH * 0.52, -d / 4);
        halfRoof.rotation.x = -rafterAngle;
        halfRoof.castShadow = true;
        group.add(halfRoof);

        // Smoke gently rising from one ruined house on each flank
        if (idx % 3 === 0) {
          this.smokeStacks.push({ x: obs.x, y: visualH + 1.2, z: obs.z });
        }

        // Decorative Czech Hedgehog & Dragon's Tooth tucked tightly beside building corners
        const hh = createCzechHedgehog(rustSteelMat, 0.85);
        hh.position.set(w / 2 - 0.35, 0, d / 2 + 0.42);
        group.add(hh);
        const dt = createDragonsTooth(concreteMat, 0.9);
        dt.position.set(-w / 2 + 0.5, 0.45, -d / 2 - 0.42);
        group.add(dt);
      } else if (obs.kind === 'low-cover') {
        // Layered military sandbag hull-down parapet + ammo crates
        const core = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), concreteMat);
        core.position.y = h / 2;
        core.castShadow = true;
        core.receiveShadow = true;
        group.add(core);
        this.worldColliders.push(core);

        const bags = Math.max(4, Math.floor(w / 1.4));
        for (let b = 0; b < bags; b++) {
          const bx = ((b + 0.5) / bags - 0.5) * (w - 0.5);
          const bag = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.34, d * 0.85), sandbagMat);
          bag.position.set(bx, h + 0.14, (b % 2 === 0 ? 0.05 : -0.05));
          bag.castShadow = true;
          group.add(bag);
        }
        // Anti-tank hedgehogs flanking the sandbag berm ends
        for (const end of [-1, 1]) {
          const hh = createCzechHedgehog(rustSteelMat, 0.8);
          hh.position.set(end * (w / 2 - 0.2), 0, 0);
          group.add(hh);
        }
      } else if (obs.kind === 'pillar') {
        // Shattered stone/brick watch-pillar ruin with stepped concrete cap
        const core = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), brickMat);
        core.position.y = h / 2;
        core.castShadow = true;
        core.receiveShadow = true;
        group.add(core);
        this.worldColliders.push(core);
        this.obstacleColliders.push(core);

        const cap = new THREE.Mesh(new THREE.BoxGeometry(w * 0.88, 0.55, d * 0.88), concreteMat);
        cap.position.y = h + 0.24;
        cap.castShadow = true;
        group.add(cap);
      } else {
        // Reinforced concrete military bunker with firing embrasures & parapet
        const core = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), concreteMat);
        core.position.y = h / 2;
        core.castShadow = true;
        core.receiveShadow = true;
        group.add(core);
        this.worldColliders.push(core);
        this.obstacleColliders.push(core);

        const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.35, 0.42, d + 0.35), trimMat);
        cap.position.y = h + 0.18;
        cap.castShadow = true;
        group.add(cap);

        for (const sz of [-d / 2 - 0.02, d / 2 + 0.02]) {
          const slit = new THREE.Mesh(new THREE.BoxGeometry(w * 0.58, 0.42, 0.08), darkInteriorMat);
          slit.position.set(0, h * 0.66, sz);
          group.add(slit);
        }
      }

      arenaDetailGroup.add(group);
    }
    this.scene.add(arenaDetailGroup);
    // Batch all decorative ruin details (windows, rafters, sandbags, hedgehogs) -> drops ~550 meshes to ~6!
    mergeStaticGroupByMaterial(arenaDetailGroup, new Set(this.worldColliders), true, true);

    this.buildOuterScenery(isValley, half, brickMat, concreteMat, woodMat, rustSteelMat);

    // 3D Capture Flags anchored on local hill/valley elevation!
    for (const f of this.map.flags) {
      const fy = getTerrainHeight(this.map, f.x, f.z);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(f.radius - 0.65, f.radius, 48),
        new THREE.MeshBasicMaterial({
          color: 0xe2e8f0,
          transparent: true,
          opacity: 0.72,
          side: THREE.DoubleSide,
        })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(f.x, fy + 0.12, f.z);
      this.scene.add(ring);

      const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.5, 0.9, 12), trimMat);
      pedestal.position.set(f.x, fy + 0.1, f.z);
      this.scene.add(pedestal);

      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.22, 10.5, 10),
        new THREE.MeshStandardMaterial({ color: 0xd6d3d1, metalness: 0.68, roughness: 0.3 })
      );
      pole.position.set(f.x, fy + 5.25, f.z);
      pole.castShadow = true;
      this.scene.add(pole);

      const banner = new THREE.Mesh(
        new THREE.BoxGeometry(3.6, 1.85, 0.14),
        new THREE.MeshBasicMaterial({ color: 0xe2e8f0 })
      );
      banner.position.set(f.x + 1.85, fy + 2.5, f.z);
      this.scene.add(banner);

      const badge = createTextSprite(`BANDERA ${f.label}`, '#ffffff', 'rgba(15,23,42,0.88)', 4.5, 0.95);
      badge.position.set(f.x, fy + 11.6, f.z);
      this.scene.add(badge);

      this.flagVisuals.set(f.id, { banner, ring, prevOwner: null });
    }
  }

  private buildOuterScenery(
    isValley: boolean,
    half: number,
    brickMat: THREE.Material,
    concreteMat: THREE.Material,
    woodMat: THREE.Material,
    rustMat: THREE.Material
  ): void {
    const biome = this.map.biome;
    const outerGroup = new THREE.Group();

    // Horizon terrain silhouettes tailored per biome (sandstone mesas, snowy Alps, autumn hills, etc.)
    const hillColorByBiome: Record<MapBiome, number> = {
      industrial: 0x3b4046,
      desert: 0xb68650,
      autumn_village: 0x6b5239,
      valley: 0x454f38,
      winter: 0xcbd7e3,
      river: 0x3d4d38,
    };
    const hillMat = new THREE.MeshStandardMaterial({
      color: hillColorByBiome[biome],
      roughness: 1,
    });
    for (let i = 0; i < 20; i++) {
      const ang = (i / 20) * Math.PI * 2;
      const dist = half + 72 + (i % 3) * 20;
      const hill =
        biome === 'desert'
          ? new THREE.Mesh(
              new THREE.CylinderGeometry(16 + (i % 4) * 6, 36 + (i % 4) * 10, 20 + (i % 3) * 8, 7),
              hillMat
            )
          : new THREE.Mesh(
              new THREE.ConeGeometry(34 + (i % 4) * 11, 22 + (i % 3) * 9, 9),
              hillMat
            );
      hill.position.set(Math.cos(ang) * dist, 8, Math.sin(ang) * dist);
      outerGroup.add(hill);
    }

    // Landmark silhouette on the horizon (factory stacks on industrial, desert radar/outpost on desert, church on European)
    if (biome !== 'desert') {
      const church = new THREE.Group();
      church.position.set(half + 26, 0, -half * 0.55);
      const nave = new THREE.Mesh(new THREE.BoxGeometry(14, 11, 22), concreteMat);
      nave.position.y = 5.5;
      church.add(nave);
      const steepleBase = new THREE.Mesh(new THREE.BoxGeometry(7.5, 22, 7.5), concreteMat);
      steepleBase.position.set(0, 11, 8);
      church.add(steepleBase);
      const spire = new THREE.Mesh(new THREE.ConeGeometry(4.8, 12, 4), brickMat);
      spire.position.set(0, 27.5, 8);
      spire.rotation.y = Math.PI / 4;
      church.add(spire);
      outerGroup.add(church);
      this.smokeStacks.push({ x: half + 24, y: 12, z: -half * 0.55 });
    }

    // Biome-specific perimeter vegetation / rock outcrops
    if (biome === 'desert') {
      const rockMat = new THREE.MeshStandardMaterial({ color: 0xa67744, roughness: 0.96 });
      for (let i = 0; i < 48; i++) {
        const side = i % 4;
        const along = ((i * 37) % (half * 2 + 24)) - (half + 12);
        const out = half + 8 + ((i * 13) % 28);
        const tx = side === 0 ? along : side === 1 ? along : side === 2 ? -out : out;
        const tz = side === 0 ? -out : side === 1 ? out : along;
        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(2.8 + (i % 4) * 1.1, 0), rockMat);
        rock.scale.set(1.4, 0.85, 1.2);
        rock.position.set(tx, 1.4, tz);
        outerGroup.add(rock);
      }
    } else {
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3525, roughness: 0.96 });
      const foliageMat = new THREE.MeshStandardMaterial({
        color:
          biome === 'winter'
            ? 0xcbd9e6
            : biome === 'autumn_village'
              ? 0xa85726
              : isValley
                ? 0x2f4729
                : 0x293b25,
        roughness: 0.9,
      });
      const foliageDarkMat = new THREE.MeshStandardMaterial({
        color:
          biome === 'winter'
            ? 0x455c52
            : biome === 'autumn_village'
              ? 0x7c341d
              : 0x22361f,
        roughness: 0.94,
      });

      for (let i = 0; i < 64; i++) {
        const side = i % 4;
        const along = ((i * 37) % (half * 2 + 28)) - (half + 14);
        const out = half + 6 + ((i * 13) % 30);
        const tx = side === 0 ? along : side === 1 ? along : side === 2 ? -out : out;
        const tz = side === 0 ? -out : side === 1 ? out : along;

        const s = 0.85 + (i % 5) * 0.16;
        const tree = createSpruceTree(trunkMat, foliageMat, foliageDarkMat, s);
        tree.position.set(tx, 0, tz);
        outerGroup.add(tree);
      }
    }

    // Perimeter ruined village houses outside the walls
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + 0.3;
      const d = half + 18 + (i % 2) * 8;
      const house = new THREE.Group();
      house.position.set(Math.cos(ang) * d, 0, Math.sin(ang) * d);
      house.rotation.y = ang;
      const body = new THREE.Mesh(new THREE.BoxGeometry(10, 7.5, 8), brickMat);
      body.position.y = 3.75;
      house.add(body);
      const rafter = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.25, 0.25), woodMat);
      rafter.position.y = 9.5;
      house.add(rafter);
      outerGroup.add(house);
    }

    // Scatter anti-tank hedgehogs right outside perimeter walls
    for (let i = 0; i < 16; i++) {
      const pos = ((i / 15) - 0.5) * (half * 1.8);
      const hh = createCzechHedgehog(rustMat, 1.0);
      hh.position.set(pos, 0, i % 2 === 0 ? -half - 3.2 : half + 3.2);
      outerGroup.add(hh);
    }

    // Batch ALL ~400 outer trees/hills/houses/hedgehogs into ~6 draw calls (zero shadow pass overhead)!
    this.scene.add(outerGroup);
    mergeStaticGroupByMaterial(outerGroup, new Set(), false, false);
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
      const fy = getTerrainHeight(this.map, f.x, f.z);
      fv.banner.position.y = fy + 2.3 + progress * 6.8;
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

      if (vis.alive && !ts.alive) {
        vis.wreckTimer = 4.4;
        vis.primaryMaterial.color.setHex(0x27272a);
        vis.primaryMaterial.emissive.setHex(0x451a03);
      } else if (!vis.alive && ts.alive) {
        vis.wreckTimer = 0;
        vis.primaryMaterial.color.setHex(0xffffff);
        vis.primaryMaterial.emissive.setHex(0x000000);
      }

      vis.alive = ts.alive;
      vis.root.visible =
        isSelf && this.sniperMode && this.interactiveMode ? false : ts.alive || vis.wreckTimer > 0;
      vis.shieldMesh.visible = ts.alive && ts.spawnProtection > 0;
      if (vis.shieldMesh.visible) {
        const mat = vis.shieldMesh.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.22 + 0.14 * Math.sin(performance.now() * 0.015);
      }
      if (vis.hpBillboard) vis.hpBillboard.visible = ts.alive;
      vis.modules = { ...ts.modules };

      const speedDelta = (ts.speed ?? 0) - vis.prevSpeed;
      if (Math.abs(speedDelta) > 0.25 && ts.alive) {
        vis.pitchRockVel += clamp(-speedDelta * 0.055, -0.32, 0.32);
      }
      vis.prevSpeed = ts.speed ?? 0;
      vis.targetSpeed = ts.speed ?? 0;

      vis.targetPos.set(ts.x, 0, ts.z);
      vis.targetBodyYaw = ts.bodyYaw;
      vis.targetTurretYaw = ts.turretYaw;
      vis.targetBarrelPitch = ts.barrelPitch;
      vis.extrapAge = 0;

      if (isSelf) {
        const snapDist = Math.hypot(ts.x - this.selfPred.x, ts.z - this.selfPred.z);
        if (!this.selfPred.initialized || (!vis.alive && ts.alive) || snapDist > 6.5) {
          this.selfPred.initialized = true;
          this.selfPred.x = ts.x;
          this.selfPred.z = ts.z;
          this.selfPred.speed = ts.speed;
          this.selfPred.bodyYaw = ts.bodyYaw;
          this.selfPred.turretYaw = ts.turretYaw;
          this.selfPred.barrelPitch = ts.barrelPitch;
          if (!vis.alive && ts.alive) {
            this.cameraYaw = ts.bodyYaw;
          }
        }
      }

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

    // Projectiles + fiery muzzle flash + thick rocket smoke trails!
    const activeProjIds = new Set<string>();
    for (const p of projStates) {
      activeProjIds.add(p.id);
      let pv = this.projectiles.get(p.id);
      if (!pv) {
        const isRocket = p.kind === 'rocket';
        const mesh = new THREE.Mesh(
          isRocket ? this.rocketGeo : this.shellGeo,
          new THREE.MeshBasicMaterial({
            color: p.bounced
              ? 0xffffff
              : isRocket
                ? 0xffedd5
                : p.team === 'allies'
                  ? 0xfef08a
                  : 0xfdba74,
          })
        );
        mesh.position.set(p.x, p.y, p.z);
        this.scene.add(mesh);
        pv = { mesh, vx: p.vx, vy: p.vy, vz: p.vz, gravity: p.gravity };
        this.projectiles.set(p.id, pv);

        if (!this.seenProjectileIds.has(p.id)) {
          this.seenProjectileIds.add(p.id);
          const shooterVis = this.tanks.get(p.ownerId);
          const shooterClass = shooterVis?.tankClass ?? 'medium';
          if (isRocket) {
            this.sound.playRocketLaunch(p.ownerId === this.playerId ? 0.28 : 0.12);
          } else {
            this.sound.playCannonFire(p.ownerId === this.playerId ? 0.42 : 0.16, shooterClass);
            if (shooterVis) {
              shooterVis.recoilOffset =
                shooterClass === 'heavy' ? 0.95 : shooterClass === 'td' ? 0.85 : shooterClass === 'light' ? 0.24 : 0.65;
              shooterVis.muzzleFlashTimer = shooterClass === 'light' ? 0.065 : 0.1;
              const relTurret = shooterVis.turretPivot.rotation.y;
              const kick =
                shooterClass === 'heavy' ? 0.92 : shooterClass === 'td' ? 0.8 : shooterClass === 'light' ? 0.14 : 0.56;
              shooterVis.pitchRockVel -= Math.cos(relTurret) * kick;
              shooterVis.rollRock += Math.sin(relTurret) * kick * 0.18;
            }
            if (p.ownerId === this.playerId) {
              this.cameraShake = Math.max(
                this.cameraShake,
                shooterClass === 'heavy' ? 0.48 : shooterClass === 'td' ? 0.42 : shooterClass === 'light' ? 0.09 : 0.28
              );
            }
          }
          // Dramatic muzzle blast flash + lingering cordite smoke cloud!
          this.spawnBurst(p.x, p.y, p.z, 0xf97316, 0.7, 0.16, 4, 2);
          this.spawnBurst(p.x, p.y, p.z, 0xd6d3d1, 0.8, 0.72, 5, -1.6);
        }
      } else {
        // Reconcile smoothly toward authoritative shell position while keeping 60 FPS motion
        pv.mesh.position.lerp(new THREE.Vector3(p.x, p.y, p.z), 0.55);
        pv.vx = p.vx;
        pv.vy = p.vy;
        pv.vz = p.vz;
        pv.gravity = p.gravity;
      }

      const vel = new THREE.Vector3(p.vx, p.vy, p.vz);
      if (vel.lengthSq() > 0.01) {
        pv.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vel.normalize());
      }
      // Thick white smoke trail behind rockets (signature look from reference photo!)
      if (p.kind === 'rocket') {
        this.spawnBurst(p.x, p.y, p.z, 0xe7e5e4, 0.42, 0.55, 1, -0.8);
      }
      if (p.bounced) {
        (pv.mesh.material as THREE.MeshBasicMaterial).color.setHex(0xffffff);
      }
    }

    for (const [id, pv] of this.projectiles.entries()) {
      if (!activeProjIds.has(id)) {
        this.scene.remove(pv.mesh);
        (pv.mesh.material as THREE.Material).dispose();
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
        this.spawnBurst(ev.x, ev.y + 0.6, ev.z, 0xef4444, 2.7, 0.9, 12, 5);
        this.spawnBurst(ev.x, ev.y + 0.9, ev.z, 0xf97316, 1.9, 0.62, 8, 3);
        this.spawnBurst(ev.x, ev.y + 1.2, ev.z, 0x1c1917, 1.6, 1.5, 8, -3.5);
      } else if (ev.outcome === 'ricochet') {
        this.sound.playRicochet();
        this.spawnBurst(ev.x, ev.y, ev.z, 0xfef3c7, 0.65, 0.34, 9, 12);
      } else if (ev.outcome === 'non_pen' || ev.outcome === 'absorbed') {
        this.sound.playNonPen();
        this.spawnBurst(
          ev.x,
          ev.y,
          ev.z,
          ev.outcome === 'absorbed' ? 0xf59e0b : 0xcbd5e1,
          0.6,
          0.3,
          5,
          10
        );
      } else if (ev.kind === 'tank') {
        this.sound.playPenetration(ev.outcome === 'critical');
        this.spawnBurst(
          ev.x,
          ev.y,
          ev.z,
          ev.outcome === 'critical' ? 0xf97316 : 0xfacc15,
          1.05,
          0.38,
          8,
          8
        );
      } else {
        this.spawnBurst(
          ev.x,
          ev.y,
          ev.z,
          ev.projectileKind === 'rocket' ? 0xf97316 : 0x786c5a,
          0.85,
          0.52,
          5,
          9
        );
      }
    }
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    clearInterval(this.inputIntervalId);
    this.sound.stopEngine();
    if (this.envMap) {
      this.envMap.dispose();
      this.envMap = null;
    }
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
    this.renderer.domElement.removeEventListener('touchstart', this.handleTouchStart);
    this.renderer.domElement.removeEventListener('touchmove', this.handleTouchMove);
    this.renderer.domElement.removeEventListener('touchend', this.handleTouchEnd);
    this.renderer.domElement.removeEventListener('touchcancel', this.handleTouchEnd);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleWebglLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleWebglRestored);
    for (const p of this.particles) {
      this.scene.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    }
    this.particles.length = 0;
    this.particleGeo.dispose();
    this.shellGeo.dispose();
    this.rocketGeo.dispose();
    for (const pv of this.projectiles.values()) {
      (pv.mesh.material as THREE.Material).dispose();
    }
    this.projectiles.clear();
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
      // Cap total active particles to keep GPU/GC silky smooth during 7v7 brawls
      if (this.particles.length >= 180) {
        const oldest = this.particles.shift();
        if (oldest) {
          this.scene.remove(oldest.mesh);
          (oldest.mesh.material as THREE.Material).dispose();
        }
      }
      const baseScale = radius * (0.4 + Math.random() * 0.55);
      const mesh = new THREE.Mesh(
        this.particleGeo,
        new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.78 })
      );
      mesh.scale.setScalar(baseScale);
      mesh.userData.baseScale = baseScale;
      mesh.position.set(x, Math.max(0.2, y), z);
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vx: (Math.random() - 0.5) * (gravity < 0 ? 3.2 : 8.5),
        vy: (gravity < 0 ? 1.5 : 2.2) + Math.random() * (gravity < 0 ? 2.4 : 5.0),
        vz: (Math.random() - 0.5) * (gravity < 0 ? 3.2 : 8.5),
        gravity,
        age: 0,
        maxAge,
        grow: gravity < 0 ? 2.3 : 1.25,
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
    if (isSelf) {
      const camo = TANK_CAMOS[this.tankCamo] ?? TANK_CAMOS.standard;
      if (camo.tintHex !== null) {
        rig.primaryMaterial.color.setHex(camo.tintHex);
      }
      if (camo.emissiveHex) {
        rig.primaryMaterial.emissive.setHex(camo.emissiveHex);
        rig.primaryMaterial.emissiveIntensity = 0.36;
      }
    }

    // Translucent 2-second Spawn Protection energy dome!
    const shieldR = TANK_CLASSES[tankClass].radius * 1.48;
    const shieldMesh = new THREE.Mesh(
      new THREE.SphereGeometry(shieldR, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.55),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.28,
        wireframe: true,
        depthWrite: false,
      })
    );
    shieldMesh.position.y = 0.05;
    shieldMesh.visible = false;
    rig.root.add(shieldMesh);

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

      const unitName =
        team === 'axis' ? TANK_CLASSES[tankClass].axisName : TANK_CLASSES[tankClass].alliesName;
      const tagSprite = createTextSprite(
        `${name} · ${unitName}`,
        team === 'allies' ? '#bef264' : '#fca5a5',
        'rgba(2, 6, 23, 0.82)',
        4.6,
        0.74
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
      shieldMesh,
      exhaustLocalZ: rig.exhaustLocalZ,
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
      extrapAge: 0,
      modules: createHealthyModules(tankClass),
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
    this.renderer.domElement.style.touchAction = 'none';
    this.renderer.domElement.addEventListener('touchstart', this.handleTouchStart, { passive: false });
    this.renderer.domElement.addEventListener('touchmove', this.handleTouchMove, { passive: false });
    this.renderer.domElement.addEventListener('touchend', this.handleTouchEnd, { passive: true });
    this.renderer.domElement.addEventListener('touchcancel', this.handleTouchEnd, { passive: true });
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleWebglLost, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleWebglRestored, false);
  }

  private readonly handleWebglLost = (e: Event): void => {
    e.preventDefault();
    cancelAnimationFrame(this.rafId);
    reportClientError('webgl_lost', 'WebGL rendering context lost on battlefield canvas');
    this.onWebglContextChange?.(true);
  };

  private readonly handleWebglRestored = (): void => {
    this.onWebglContextChange?.(false);
    this.lastFrameTime = performance.now();
    this.animate();
  };

  private readonly handleTouchStart = (e: TouchEvent): void => {
    this.sound.unlock();
    if (!this.interactiveMode) return;
    if (this.aimTouchId === null && e.changedTouches.length > 0) {
      const t = e.changedTouches[0];
      this.aimTouchId = t.identifier;
      this.lastTouchX = t.clientX;
      this.lastTouchY = t.clientY;
    }
    e.preventDefault();
  };

  private readonly handleTouchMove = (e: TouchEvent): void => {
    if (!this.interactiveMode || this.aimTouchId === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === this.aimTouchId) {
        const dx = t.clientX - this.lastTouchX;
        const dy = t.clientY - this.lastTouchY;
        this.lastTouchX = t.clientX;
        this.lastTouchY = t.clientY;
        const sens = this.sniperMode ? 0.0024 : 0.0052;
        this.cameraYaw -= dx * sens;
        const minPitch = this.sniperMode ? -0.34 : -0.10;
        const maxPitch = this.sniperMode ? 0.18 : 0.46;
        this.cameraPitch = clamp(this.cameraPitch + dy * sens, minPitch, maxPitch);
        break;
      }
    }
    e.preventDefault();
  };

  private readonly handleTouchEnd = (e: TouchEvent): void => {
    if (this.aimTouchId === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === this.aimTouchId) {
        this.aimTouchId = null;
        break;
      }
    }
  };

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
    const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
    this.sound.unlock();
    if (!this.interactiveMode) return;
    this.keys.add(e.code);
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      this.sniperMode = !this.sniperMode;
      this.sound.playZoomToggle(this.sniperMode);
      this.camera.fov = this.sniperMode ? 24 : 54;
      this.camera.updateProjectionMatrix();
    } else if (e.code === 'KeyR') {
      this.repairQueued = true;
      this.sound.playRepair();
    } else if (e.code === 'KeyF') {
      this.rocketsQueued = true;
    } else if (e.code === 'Space') {
      this.fireQueued = true;
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly handleMouseMove = (e: MouseEvent): void => {
    if (!this.interactiveMode) return;
    if (!this.pointerLocked && !this.rightDragging) return;
    const sensitivity = (this.sniperMode ? 0.0012 : 0.0024) * this.aimSensitivity;
    this.cameraYaw -= e.movementX * sensitivity;
    const minPitch = this.sniperMode ? -0.34 : -0.14;
    const maxPitch = this.sniperMode ? 0.22 : 0.48;
    this.cameraPitch = clamp(this.cameraPitch + e.movementY * sensitivity, minPitch, maxPitch);
  };

  private readonly handleMouseDown = (e: MouseEvent): void => {
    this.sound.unlock();
    if (!this.interactiveMode) return;
    if (e.button === 0) {
      if (!this.pointerLocked) {
        // Click-to-start / regain control after respawn ONLY locks pointer — NEVER wastes a shot!
        this.renderer.domElement.requestPointerLock?.();
        return;
      }
      this.mouseDown = true;
      this.fireQueued = true;
    } else if (e.button === 2) {
      // Rockets fire ONLY with [F] (never right-click!); right-drag orbits camera when unlocked
      if (!this.pointerLocked) {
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
      if (this.cameraDistance <= 8.2) {
        if (!this.sniperMode) {
          this.sniperMode = true;
          this.sound.playZoomToggle(true);
          this.camera.fov = 24;
          this.camera.updateProjectionMatrix();
        }
      } else {
        this.cameraDistance = Math.max(7.8, this.cameraDistance - 1.8);
      }
    } else {
      if (this.sniperMode) {
        this.sniperMode = false;
        this.sound.playZoomToggle(false);
        this.camera.fov = 54;
        this.camera.updateProjectionMatrix();
      } else {
        this.cameraDistance = Math.min(22, this.cameraDistance + 1.8);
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

  private hasTankLineOfSight(
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    height: number
  ): boolean {
    const dist = Math.hypot(x2 - x1, z2 - z1);
    const steps = Math.max(8, Math.min(34, Math.ceil(dist / 2.8)));
    const y1 = getTerrainHeight(this.map, x1, z1) + height;
    const y2 = getTerrainHeight(this.map, x2, z2) + height;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const px = x1 + (x2 - x1) * t;
      const pz = z1 + (z2 - z1) * t;
      const py = y1 + (y2 - y1) * t;
      if (py < getTerrainHeight(this.map, px, pz) + 0.3) {
        return false;
      }
      if (pointInsideObstacle(px, py, pz, this.map.obstacles, this.map)) {
        return false;
      }
    }
    return true;
  }

  private estimateArmorPreview(
    selfVis: TankVisual,
    rayOrigin: THREE.Vector3,
    rayDir: THREE.Vector3
  ): { status: AimPenStatus; distanceM: number; targetName: string; targetClass: string } {
    const mySpec = getEffectiveTankSpec(selfVis.tankClass, this.balanceConfig);

    // First find nearest solid obstacle along the aim ray so buildings block armor info!
    let obstacleDist = Infinity;
    if (this.obstacleColliders.length > 0) {
      this.raycaster.set(rayOrigin, rayDir);
      this.raycaster.far = 145;
      const wallHits = this.raycaster.intersectObjects(this.obstacleColliders, false);
      const firstWall = wallHits.find((h) => h.distance > (this.sniperMode ? 1.5 : 3.5));
      if (firstWall) obstacleDist = firstWall.distance;
      this.raycaster.far = Infinity;
    }

    let bestEnemy: TankVisual | null = null;
    let bestDist = Infinity;

    for (const other of this.tanks.values()) {
      if (!other.alive || other.team === selfVis.team) continue;
      const otherY = other.root.position.y + 1.35;
      const center = new THREE.Vector3(other.root.position.x, otherY, other.root.position.z);
      const toCenter = center.clone().sub(rayOrigin);
      const proj = toCenter.dot(rayDir);
      if (proj < 3 || proj > 140) continue;
      // Enemy hidden behind a building/wall along camera ray -> NEVER show armor readout!
      if (proj > obstacleDist - 0.5) continue;
      const closest = rayOrigin.clone().addScaledVector(rayDir, proj);
      const r = TANK_CLASSES[other.tankClass].radius + 0.55;
      if (closest.distanceTo(center) <= r && proj < bestDist) {
        // Also verify actual turret-to-enemy Line of Sight so 3rd-person camera peaking over walls doesn't x-ray!
        if (
          !this.hasTankLineOfSight(
            selfVis.root.position.x,
            selfVis.root.position.z,
            other.root.position.x,
            other.root.position.z,
            Math.max(1.3, mySpec.muzzleHeight)
          )
        ) {
          continue;
        }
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

  private updateCameraAndAim(selfVis: TankVisual, dt: number): void {
    const tx = selfVis.root.position.x;
    const ty = selfVis.root.position.y;
    const tz = selfVis.root.position.z;
    const muzzleH = TANK_CLASSES[selfVis.tankClass].muzzleHeight;
    const muzzleWorldY = ty + muzzleH;

    const shakeX = this.cameraShake > 0 ? (Math.random() - 0.5) * this.cameraShake : 0;
    const shakeY = this.cameraShake > 0 ? (Math.random() - 0.5) * this.cameraShake : 0;

    if (this.sniperMode && this.interactiveMode) {
      // Hide player's own tank completely in Sniper optic so Heavy roofs/barrels NEVER block sight!
      selfVis.root.visible = false;
      const lookPitch = -this.cameraPitch;
      const cosP = Math.cos(lookPitch);
      const dirX = Math.sin(this.cameraYaw) * cosP;
      const dirY = Math.sin(lookPitch);
      const dirZ = Math.cos(this.cameraYaw) * cosP;

      this.camera.position.set(
        tx + dirX * 1.9 + shakeX * 0.3,
        muzzleWorldY + 0.35 + shakeY * 0.3,
        tz + dirZ * 1.9
      );
      this.camera.lookAt(
        this.camera.position.x + dirX * 60,
        this.camera.position.y + dirY * 60,
        this.camera.position.z + dirZ * 60
      );
    } else {
      selfVis.root.visible = selfVis.alive || selfVis.wreckTimer > 0;
      // Elevated WoTB-style 3rd-person camera cleanly above the turret so the tank never blocks sight!
      const desiredDist = selfVis.tankClass === 'heavy' ? this.cameraDistance + 2.4 : this.cameraDistance + 0.6;
      const pivotY = muzzleWorldY + (selfVis.tankClass === 'heavy' ? 2.15 : 1.75);
      const horizFull = Math.cos(this.cameraPitch) * desiredDist;
      const fullX = tx - Math.sin(this.cameraYaw) * horizFull;
      const fullZ = tz - Math.cos(this.cameraYaw) * horizFull;
      const camGroundY = getTerrainHeight(this.map, fullX, fullZ);
      const fullY = Math.max(camGroundY + 2.4, pivotY + Math.sin(this.cameraPitch) * desiredDist);

      // Smooth camera pull-in ONLY against solid walls/bunkers (never the ground floor!)
      let targetDist = desiredDist;
      const pivotPos = new THREE.Vector3(tx, pivotY, tz);
      const camVec = new THREE.Vector3(fullX - tx, fullY - pivotY, fullZ - tz);
      const camLen = camVec.length();
      if (camLen > 0.5 && this.obstacleColliders.length > 0) {
        this.raycaster.set(pivotPos, camVec.clone().divideScalar(camLen));
        this.raycaster.far = camLen;
        const camBlockHits = this.raycaster.intersectObjects(this.obstacleColliders, false);
        const blocker = camBlockHits.find((h) => h.distance > 1.2 && h.distance < camLen);
        if (blocker) {
          targetDist = Math.max(3.6, blocker.distance - 0.7);
        }
        this.raycaster.far = Infinity;
      }

      const camSmooth = 1 - Math.exp(-(targetDist < this.currentCamDist ? 18 : 10) * dt);
      this.currentCamDist += (targetDist - this.currentCamDist) * camSmooth;

      const scale = camLen > 0.01 ? this.currentCamDist / camLen : 1;
      const camX = tx + camVec.x * scale + shakeX;
      const camZ = tz + camVec.z * scale;
      const finalGroundY = getTerrainHeight(this.map, camX, camZ);
      const camY = Math.max(finalGroundY + 2.2, pivotY + camVec.y * scale + shakeY);

      this.camera.position.set(camX, camY, camZ);
      const lookAheadDist = 42;
      const lookY = clamp(muzzleWorldY + 0.95 - Math.sin(this.cameraPitch) * 30, ty - 5, ty + 18);
      this.camera.lookAt(
        tx + Math.sin(this.cameraYaw) * lookAheadDist,
        lookY,
        tz + Math.cos(this.cameraYaw) * lookAheadDist
      );
    }

    // Anti-wall-snap aim raycast: never yank barrel upward onto nearby walls or ally tanks!
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const rayOrigin = this.raycaster.ray.origin;
    const rayDir = this.raycaster.ray.direction;
    const camFwdX = Math.sin(this.cameraYaw);
    const camFwdZ = Math.cos(this.cameraYaw);

    // Default clean combat point along camera line (intersecting horizontal turret plane or 95m ahead)
    let aimPoint: THREE.Vector3;
    if (rayDir.y < -0.025) {
      const tPlane = clamp((muzzleWorldY - rayOrigin.y) / rayDir.y, 14, 125);
      aimPoint = rayOrigin.clone().addScaledVector(rayDir, tPlane);
    } else {
      aimPoint = rayOrigin.clone().addScaledVector(rayDir, 95);
    }

    const hits = this.raycaster.intersectObjects(this.worldColliders, false);
    if (this.sniperMode) {
      const sniperHit = hits.find((h) => h.distance > 2.2);
      if (sniperHit) aimPoint = sniperHit.point.clone();
    } else {
      const validHit = hits.find((h) => {
        const rx = h.point.x - tx;
        const rz = h.point.z - tz;
        const fwdDot = rx * camFwdX + rz * camFwdZ;
        const tankDist = Math.hypot(rx, rz);
        if (fwdDot < 6.5 || tankDist < 9.0) return false;
        const localGround = getTerrainHeight(this.map, h.point.x, h.point.z);
        if (tankDist < 24 && h.point.y > localGround + muzzleH + 1.2) return false;
        return true;
      });
      if (validHit) {
        aimPoint = validHit.point.clone();
      }
      const aimGround = getTerrainHeight(this.map, aimPoint.x, aimPoint.z);
      const aimDistFromTank = Math.hypot(aimPoint.x - tx, aimPoint.z - tz);
      if (aimDistFromTank < 20) {
        aimPoint.y = clamp(aimPoint.y, aimGround + 0.3, aimGround + muzzleH + 0.55);
      } else {
        aimPoint.y = clamp(aimPoint.y, aimGround + 0.15, aimGround + muzzleH + 3.2);
      }
    }

    const dx = aimPoint.x - tx;
    const dy = aimPoint.y - muzzleWorldY;
    const dz = aimPoint.z - tz;
    const horiz = Math.hypot(dx, dz) || 1;

    // WoTB-style ballistic gravity-drop compensation so aiming over hills lands ON the reticle instead of clipping ridges!
    const mySpec = getEffectiveTankSpec(selfVis.tankClass, this.balanceConfig);
    const tFlight = clamp(horiz / Math.max(25, mySpec.shellSpeed), 0, 1.8);
    const gravCompY = 0.5 * mySpec.shellGravity * tFlight * tFlight;

    this.desiredTurretYaw = Math.atan2(dx, dz);
    this.desiredBarrelPitch = clamp(
      Math.atan2(dy + gravCompY, horiz),
      BARREL_MIN_PITCH,
      BARREL_MAX_PITCH
    );

    const actualYaw = selfVis.root.rotation.y + selfVis.turretPivot.rotation.y;
    const actualPitch = -selfVis.barrelPivot.rotation.x;
    const cosActual = Math.cos(actualPitch);
    const projDist = clamp(horiz, 10, 130);
    const tActual = clamp(projDist / Math.max(25, mySpec.shellSpeed), 0, 1.8);
    const dropActualY = 0.5 * mySpec.shellGravity * tActual * tActual;
    // Project the TRUE ballistic impact point (gravity drop applied!) so the gun reticle
    // aligns EXACTLY on the crosshair & terrain instead of floating above hill crests!
    const gunWorldTarget = new THREE.Vector3(
      tx + Math.sin(actualYaw) * cosActual * projDist,
      muzzleWorldY + Math.sin(actualPitch) * projDist - dropActualY,
      tz + Math.cos(actualYaw) * cosActual * projDist
    );
    const projected = gunWorldTarget.clone().project(this.camera);
    const gunVisible = projected.z < 1 && projected.z > -1;
    const screenX = (projected.x * 0.5 + 0.5) * 100;
    const screenY = (-projected.y * 0.5 + 0.5) * 100;

    // Direct 60 FPS DOM positioning for gun reticle (zero React re-renders!)
    this.onReticleMove?.(screenX, screenY, gunVisible);

    const nowMs = performance.now();
    if (nowMs - this.lastTelemetryAt >= 100) {
      this.lastTelemetryAt = nowMs;
      const pen = this.estimateArmorPreview(
        selfVis,
        this.raycaster.ray.origin,
        this.raycaster.ray.direction
      );

      this.onTelemetry({
        gunScreenX: screenX,
        gunScreenY: screenY,
        gunVisible,
        sniperMode: this.sniperMode,
        pointerLocked: this.pointerLocked,
        cameraYaw: this.cameraYaw,
        speedKmh: Math.round(Math.abs(selfVis.targetSpeed) * 4.2),
        aimPenStatus: pen.status,
        aimDistanceM: pen.distanceM,
        aimTargetName: pen.targetName,
        aimTargetClass: pen.targetClass,
      });
    }
  }

  private emitInput(): void {
    const selfVis = this.tanks.get(this.playerId);
    if (!this.interactiveMode) {
      this.sound.updateEngine(0, false, selfVis?.tankClass ?? 'medium', false);
      return;
    }

    const kbThrottle =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const kbTurn =
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) -
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0);
    const throttle = Math.abs(this.touchThrottle) > 0.05 ? this.touchThrottle : kbThrottle;
    const turn = Math.abs(this.touchTurn) > 0.05 ? this.touchTurn : kbTurn;
    const fire = this.mouseDown || this.touchFire || this.fireQueued || this.keys.has('Space');
    this.fireQueued = false;
    const repair = this.repairQueued;
    const fireRockets = this.rocketsQueued;
    this.repairQueued = false;
    this.rocketsQueued = false;

    const spec = getEffectiveTankSpec(selfVis?.tankClass ?? 'medium', this.balanceConfig);
    const speedRatio = selfVis ? Math.abs(selfVis.targetSpeed) / Math.max(1, spec.forwardSpeed) : 0;
    const immobilized =
      selfVis?.modules.tracks === 'broken' || selfVis?.modules.engine === 'broken';
    this.sound.updateEngine(
      speedRatio,
      turn !== 0,
      selfVis?.tankClass ?? 'medium',
      immobilized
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

    const remoteSmooth = 1 - Math.exp(-10.5 * dt);
    const spawnFxTick = this.fxTimer > 0.16;

    // Live local controls for zero-latency 60 FPS client-side prediction on own tank!
    const kbThrottle =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const kbTurn =
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) -
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0);
    const liveThrottle = Math.abs(this.touchThrottle) > 0.05 ? this.touchThrottle : kbThrottle;
    const liveTurn = Math.abs(this.touchTurn) > 0.05 ? this.touchTurn : kbTurn;
    const halfRttSec = clamp(this.rttMs / 2000, 0, 0.14);

    // Gentle distant smoke columns rising from bombed-out ruins
    if (spawnFxTick && Math.random() < 0.35 && this.smokeStacks.length > 0) {
      const s = this.smokeStacks[Math.floor(Math.random() * this.smokeStacks.length)];
      this.spawnBurst(s.x, s.y, s.z, 0x57534e, 1.35, 2.2, 1, -1.6);
    }

    for (const vis of this.tanks.values()) {
      if (!vis.alive) {
        if (vis.wreckTimer > 0) {
          vis.wreckTimer = Math.max(0, vis.wreckTimer - dt);
          if (vis.wreckTimer <= 0) vis.root.visible = false;
          if (spawnFxTick && vis.wreckTimer > 0.4) {
            this.spawnBurst(vis.root.position.x, 1.4, vis.root.position.z, 0x1c1917, 0.65, 1.1, 1, -2.8);
            if (Math.random() < 0.55) {
              this.spawnBurst(vis.root.position.x, 1.1, vis.root.position.z, 0xf97316, 0.45, 0.38, 1, -2);
            }
          }
        }
        continue;
      }

      if (vis.id === this.playerId && this.interactiveMode && this.selfPred.initialized) {
        // TRUE 60 FPS Client-Side Prediction using shared physics -> silky smooth even at 200ms ping!
        const predTank = {
          tankClass: vis.tankClass,
          x: this.selfPred.x,
          z: this.selfPred.z,
          speed: this.selfPred.speed,
          bodyYaw: this.selfPred.bodyYaw,
          turretYaw: this.selfPred.turretYaw,
          barrelPitch: this.selfPred.barrelPitch,
          modules: vis.modules,
        };
        stepTankMotion(
          predTank,
          {
            throttle: liveThrottle,
            turn: liveTurn,
            turretYaw: this.desiredTurretYaw,
            barrelPitch: this.desiredBarrelPitch,
          },
          dt,
          this.map,
          this.balanceConfig
        );
        // Immediate solid tank-to-tank collision in 60 FPS prediction (zero ghosting into allies/enemies!)
        const otherAlive: Array<{ x: number; z: number; bodyYaw: number; tankClass: TankClass }> = [];
        for (const o of this.tanks.values()) {
          if (o.alive && o.id !== this.playerId) {
            otherAlive.push({
              x: o.root.position.x,
              z: o.root.position.z,
              bodyYaw: o.root.rotation.y,
              tankClass: o.tankClass,
            });
          }
        }
        clampPredictedTankAgainstOthers(predTank, otherAlive, this.map);
        this.selfPred.x = predTank.x;
        this.selfPred.z = predTank.z;
        this.selfPred.speed = predTank.speed;
        this.selfPred.bodyYaw = predTank.bodyYaw;
        this.selfPred.turretYaw = predTank.turretYaw;
        this.selfPred.barrelPitch = predTank.barrelPitch;

        // Soft latency-compensated server reconciliation (zero rubberband stutter!)
        vis.extrapAge = Math.min(0.16, vis.extrapAge + dt);
        const leadT = Math.min(0.22, vis.extrapAge + halfRttSec);
        const authX = vis.targetPos.x + Math.sin(vis.targetBodyYaw) * vis.targetSpeed * leadT;
        const authZ = vis.targetPos.z + Math.cos(vis.targetBodyYaw) * vis.targetSpeed * leadT;
        const errDist = Math.hypot(authX - this.selfPred.x, authZ - this.selfPred.z);
        if (errDist > 0.28) {
          const pull = 1 - Math.exp(-(errDist > 2.2 ? 9.5 : 4.2) * dt);
          this.selfPred.x += (authX - this.selfPred.x) * pull;
          this.selfPred.z += (authZ - this.selfPred.z) * pull;
        }
        const yawErr = Math.abs(normalizeAngle(vis.targetBodyYaw - this.selfPred.bodyYaw));
        if (Math.abs(liveTurn) < 0.05 || yawErr > 0.32) {
          this.selfPred.bodyYaw = this.lerpAngle(
            this.selfPred.bodyYaw,
            vis.targetBodyYaw,
            1 - Math.exp(-4.5 * dt)
          );
        }

        const selfGroundY = getTerrainHeight(this.map, this.selfPred.x, this.selfPred.z);
        vis.root.position.set(this.selfPred.x, selfGroundY, this.selfPred.z);
        vis.root.rotation.y = this.selfPred.bodyYaw;
        vis.turretPivot.rotation.y = normalizeAngle(this.selfPred.turretYaw - this.selfPred.bodyYaw);
        vis.barrelPivot.rotation.x = -this.selfPred.barrelPitch;
      } else {
        // Remote tanks (and pre-match): velocity dead-reckoning + buttery smooth damping!
        vis.extrapAge = Math.min(0.16, vis.extrapAge + dt);
        const predX = vis.targetPos.x + Math.sin(vis.targetBodyYaw) * vis.targetSpeed * vis.extrapAge;
        const predZ = vis.targetPos.z + Math.cos(vis.targetBodyYaw) * vis.targetSpeed * vis.extrapAge;
        vis.root.position.x += (predX - vis.root.position.x) * remoteSmooth;
        vis.root.position.z += (predZ - vis.root.position.z) * remoteSmooth;
        vis.root.position.y = getTerrainHeight(this.map, vis.root.position.x, vis.root.position.z);
        vis.root.rotation.y = this.lerpAngle(vis.root.rotation.y, vis.targetBodyYaw, remoteSmooth);
        const localTurretTarget = vis.targetTurretYaw - vis.root.rotation.y;
        vis.turretPivot.rotation.y = this.lerpAngle(
          vis.turretPivot.rotation.y,
          localTurretTarget,
          remoteSmooth
        );
        vis.barrelPivot.rotation.x += (-vis.targetBarrelPitch - vis.barrelPivot.rotation.x) * remoteSmooth;
      }

      // Authentic hillside hull tilt + spring suspension recoil rocking!
      const { dhdx, dhdz } = getTerrainSlope(this.map, vis.root.position.x, vis.root.position.z);
      const sinB = Math.sin(vis.root.rotation.y);
      const cosB = Math.cos(vis.root.rotation.y);
      const fwdSlope = dhdx * sinB + dhdz * cosB;
      const rightSlope = dhdx * cosB - dhdz * sinB;
      const terrainPitch = clamp(-Math.atan(fwdSlope), -0.26, 0.26);
      const terrainRoll = clamp(Math.atan(rightSlope), -0.22, 0.22);

      const springK = 34;
      const damp = 7.2;
      vis.pitchRockVel += (-springK * vis.pitchRock - damp * vis.pitchRockVel) * dt;
      vis.pitchRock = clamp(vis.pitchRock + vis.pitchRockVel * dt, -0.09, 0.09);
      vis.rollRock *= Math.exp(-6.5 * dt);
      vis.chassisGroup.rotation.x = terrainPitch + vis.pitchRock;
      vis.chassisGroup.rotation.z = terrainRoll + vis.rollRock;

      if (Math.abs(vis.targetSpeed) > 0.2) {
        const wheelSpin = vis.targetSpeed * dt * 2.2;
        for (const w of vis.wheels) {
          w.rotation.x += wheelSpin;
        }
      }

      if (vis.recoilOffset > 0.002) {
        vis.recoilOffset = Math.max(0, vis.recoilOffset - dt * 1.9);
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

      if (spawnFxTick) {
        const sinY = Math.sin(vis.root.rotation.y);
        const cosY = Math.cos(vis.root.rotation.y);

        // Moving tank track dust + subtle diesel exhaust wisps!
        if (Math.abs(vis.targetSpeed) > 1.4) {
          this.spawnBurst(
            vis.root.position.x + sinY * vis.exhaustLocalZ,
            0.28,
            vis.root.position.z + cosY * vis.exhaustLocalZ,
            0x8c7b62,
            0.46,
            0.55,
            1,
            -1.0
          );
        }
        if (Math.random() < 0.35) {
          this.spawnBurst(
            vis.root.position.x + sinY * vis.exhaustLocalZ,
            1.45,
            vis.root.position.z + cosY * vis.exhaustLocalZ,
            0xd6d3d1,
            0.26,
            0.52,
            1,
            -1.5
          );
        }

        if (vis.modules.engine !== 'ok') {
          this.spawnBurst(
            vis.root.position.x - sinY * 1.5,
            1.65,
            vis.root.position.z - cosY * 1.5,
            vis.modules.engine === 'broken' ? 0x1c1917 : 0x44403c,
            vis.modules.engine === 'broken' ? 0.56 : 0.38,
            0.85,
            1,
            -2.8
          );
        }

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

        if (vis.modules.gun === 'broken' || vis.modules.turret === 'broken') {
          this.spawnBurst(vis.root.position.x, 1.95, vis.root.position.z, 0xfacc15, 0.2, 0.25, 1, 8);
        }
      }
    }
    if (spawnFxTick) this.fxTimer = 0;

    // Advance projectiles smoothly at 60 FPS between 20 Hz server ticks!
    for (const pv of this.projectiles.values()) {
      pv.vy -= pv.gravity * dt;
      pv.mesh.position.x += pv.vx * dt;
      pv.mesh.position.y = Math.max(0.05, pv.mesh.position.y + pv.vy * dt);
      pv.mesh.position.z += pv.vz * dt;
    }

    const selfVis = this.tanks.get(this.playerId);
    if (selfVis) {
      this.updateCameraAndAim(selfVis, dt);
    }

    for (const vis of this.tanks.values()) {
      if (vis.hpBillboard && vis.alive) {
        const barHeight = vis.tankClass === 'heavy' ? 4.35 : vis.tankClass === 'light' ? 3.1 : 3.6;
        vis.hpBillboard.position.set(
          vis.root.position.x,
          vis.root.position.y + barHeight,
          vis.root.position.z
        );
        vis.hpBillboard.lookAt(this.camera.position);
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      const ratio = p.age / p.maxAge;
      if (ratio >= 1) {
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.particles.splice(i, 1);
      } else {
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        p.vy -= p.gravity * dt;
        const baseScale = (p.mesh.userData.baseScale as number) || 0.5;
        p.mesh.scale.setScalar(baseScale * (1 + ratio * p.grow));
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (1 - ratio) * 0.78);
      }
    }

    this.renderer.render(this.scene, this.camera);
  };
}
