import * as THREE from 'three';
import type { TankClass, Team } from '@irongrid/shared';

export interface BuiltTankRig {
  root: THREE.Group;
  turretPivot: THREE.Group;
  barrelPivot: THREE.Group;
  recoilGroup: THREE.Group;
}

const textureCache = new Map<string, THREE.CanvasTexture>();

function getArmorTexture(team: Team): THREE.CanvasTexture {
  const key = `armor-${team}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Base rolled-steel military paint
  const base = team === 'axis' ? '#58626e' : '#5b6c42';
  const dark = team === 'axis' ? '#3d4550' : '#43522f';
  const light = team === 'axis' ? '#707b88' : '#718455';

  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle metallic wear grain & weathering patches
  for (let i = 0; i < 900; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const w = 2 + Math.random() * 6;
    const h = 1 + Math.random() * 4;
    ctx.fillStyle = Math.random() > 0.5 ? dark : light;
    ctx.globalAlpha = 0.08 + Math.random() * 0.08;
    ctx.fillRect(x, y, w, h);
  }
  ctx.globalAlpha = 1;

  // Welded armor panel seams
  ctx.strokeStyle = dark;
  ctx.lineWidth = 2;
  ctx.strokeRect(4, 4, 248, 248);
  ctx.beginPath();
  ctx.moveTo(0, 128);
  ctx.lineTo(256, 128);
  ctx.moveTo(128, 0);
  ctx.lineTo(128, 256);
  ctx.stroke();

  // Rivets along panel edges
  ctx.fillStyle = light;
  for (let p = 16; p < 250; p += 24) {
    for (const edge of [10, 122, 134, 246]) {
      ctx.beginPath();
      ctx.arc(p, edge, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  textureCache.set(key, tex);
  return tex;
}

function makeSlopedBox(
  width: number,
  height: number,
  length: number,
  frontSlope: number,
  rearSlope: number,
  mat: THREE.Material
): THREE.Mesh {
  const halfL = length / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-halfL, 0);
  shape.lineTo(halfL, 0);
  shape.lineTo(halfL - frontSlope, height);
  shape.lineTo(-halfL + rearSlope, height);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
  geo.rotateY(-Math.PI / 2);
  geo.translate(width / 2, 0, 0);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function addDetailedTracks(
  root: THREE.Group,
  hullWidth: number,
  trackLength: number,
  trackHeight: number,
  wheelCount: number,
  trackMat: THREE.Material,
  wheelMat: THREE.Material,
  fenderMat: THREE.Material,
  withSkirts = false
): void {
  const trackWidth = 0.56;
  const xOffset = hullWidth / 2 + trackWidth * 0.42;
  const wheelRadius = trackHeight * 0.44;

  for (const side of [-1, 1]) {
    const sx = side * xOffset;

    // Upper & lower track belt
    const belt = new THREE.Mesh(
      new THREE.BoxGeometry(trackWidth, trackHeight * 0.85, trackLength),
      trackMat
    );
    belt.position.set(sx, trackHeight * 0.48, 0);
    belt.castShadow = true;
    belt.receiveShadow = true;
    root.add(belt);

    // Individual road wheels + drive sprockets (gives real mechanical tank silhouette!)
    const usableLen = trackLength - wheelRadius * 2.2;
    for (let i = 0; i < wheelCount; i++) {
      const t = wheelCount === 1 ? 0.5 : i / (wheelCount - 1);
      const wz = -usableLen / 2 + t * usableLen;
      const wheel = new THREE.Mesh(
        new THREE.CylinderGeometry(wheelRadius, wheelRadius, trackWidth + 0.08, 10),
        wheelMat
      );
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(sx, wheelRadius + 0.04, wz);
      root.add(wheel);
    }

    // Overhanging armored mudguard / fender
    const fender = new THREE.Mesh(
      new THREE.BoxGeometry(trackWidth + 0.14, 0.1, trackLength + 0.25),
      fenderMat
    );
    fender.position.set(sx, trackHeight + 0.04, 0);
    fender.castShadow = true;
    root.add(fender);

    // Optional German Schürzen spaced side skirts!
    if (withSkirts) {
      const skirt = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, trackHeight * 0.58, trackLength * 0.86),
        fenderMat
      );
      skirt.position.set(sx + side * (trackWidth * 0.56), trackHeight * 0.72, 0);
      skirt.castShadow = true;
      root.add(skirt);
    }
  }
}

function addHullDetails(
  root: THREE.Group,
  width: number,
  topY: number,
  length: number,
  darkMat: THREE.Material,
  metalMat: THREE.Material,
  accentMat: THREE.Material
): void {
  // Rear engine radiator grilles
  for (const gx of [-width * 0.22, width * 0.22]) {
    const grille = new THREE.Mesh(
      new THREE.BoxGeometry(width * 0.34, 0.08, length * 0.22),
      darkMat
    );
    grille.position.set(gx, topY + 0.02, -length * 0.32);
    root.add(grille);
  }

  // Twin rear exhaust mufflers
  for (const ex of [-width * 0.28, width * 0.28]) {
    const exhaust = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.12, 0.55, 8),
      metalMat
    );
    exhaust.rotation.x = Math.PI / 2.6;
    exhaust.position.set(ex, topY - 0.12, -length * 0.52);
    root.add(exhaust);
  }

  // Front driver visor slit & hull MG barrel
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.12, 0.14), darkMat);
  visor.position.set(-width * 0.2, topY - 0.18, length * 0.42);
  root.add(visor);

  const mg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.55, 6), metalMat);
  mg.rotation.x = Math.PI / 2;
  mg.position.set(width * 0.22, topY - 0.22, length * 0.46);
  root.add(mg);

  // Subtle tactical faction stripe along hull deck
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, length * 0.38), accentMat);
  stripe.position.set(0, topY + 0.03, length * 0.12);
  root.add(stripe);
}

function addWhipAntenna(parent: THREE.Object3D, x: number, y: number, z: number, height: number): void {
  const ant = new THREE.Mesh(
    new THREE.CylinderGeometry(0.02, 0.035, height, 5),
    new THREE.MeshBasicMaterial({ color: 0x1e293b })
  );
  ant.position.set(x, y + height / 2, z);
  parent.add(ant);
}

function addMuzzleBrake(parent: THREE.Object3D, zPos: number, scale: number, mat: THREE.Material): void {
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.38 * scale, 0.3 * scale, 0.52 * scale),
    mat
  );
  body.position.z = zPos;
  parent.add(body);
}

/**
 * Builds 8 detailed low-poly Wunderwaffe 3D tank silhouettes (4 classes x 2 factions)
 * with authentic military proportions (compact Lights, massive Heavies, sloped Mediums/TDs).
 */
export function buildWunderwaffeTank(
  tankClass: TankClass,
  team: Team,
  isSelf: boolean
): BuiltTankRig {
  const root = new THREE.Group();
  const isAxis = team === 'axis';
  const armorTex = getArmorTexture(team);

  const primaryMat = new THREE.MeshStandardMaterial({
    map: armorTex,
    roughness: 0.68,
    metalness: isAxis ? 0.34 : 0.22,
  });
  const secondaryMat = new THREE.MeshStandardMaterial({
    color: isAxis ? 0x3b434d : 0x455331,
    roughness: 0.78,
    metalness: 0.25,
  });
  const trackMat = new THREE.MeshStandardMaterial({ color: 0x171a20, roughness: 0.94 });
  const wheelMat = new THREE.MeshStandardMaterial({
    color: isAxis ? 0x2e353e : 0x38422b,
    roughness: 0.85,
    metalness: 0.3,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: isAxis ? 0x9aa6b4 : 0x7e8a75,
    metalness: 0.62,
    roughness: 0.36,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f141b, roughness: 0.9 });
  const accentMat = new THREE.MeshBasicMaterial({
    color: isAxis ? 0xdc2626 : 0xf1f5f9,
  });

  const turretPivot = new THREE.Group();
  const barrelPivot = new THREE.Group();
  const recoilGroup = new THREE.Group();
  barrelPivot.add(recoilGroup);

  if (tankClass === 'light') {
    // =========================================================================
    // LIGHT (Compact ~0.82x scale): Kugelblitz (Axis) / Gyro-Strike (Allies)
    // =========================================================================
    const hullW = 2.05;
    const hullL = 3.15;
    const hull = makeSlopedBox(hullW, 0.76, hullL, isAxis ? 0.62 : 0.82, 0.32, primaryMat);
    hull.position.y = 0.26;
    root.add(hull);
    addDetailedTracks(root, hullW, 3.25, 0.56, 5, trackMat, wheelMat, secondaryMat, isAxis);
    addHullDetails(root, hullW, 1.02, hullL, darkMat, metalMat, accentMat);
    addWhipAntenna(root, -0.68, 1.02, -1.1, 1.55);

    turretPivot.position.set(0, 1.04, 0.05);
    root.add(turretPivot);

    // Armored turret ring collar
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.88, 0.24, 14), secondaryMat);
    collar.position.y = 0.1;
    turretPivot.add(collar);

    // Iconic spherical oscillating turret!
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.76, 18, 14), primaryMat);
    sphere.position.y = 0.46;
    sphere.scale.set(1.0, 0.9, 1.06);
    sphere.castShadow = true;
    turretPivot.add(sphere);

    // Top hatch & periscope
    const hatch = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.12, 10), secondaryMat);
    hatch.position.set(0, 1.14, -0.1);
    turretPivot.add(hatch);

    if (isAxis) {
      // Kugelblitz armored cheek bands
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.06, 8, 16), secondaryMat);
      band.rotation.x = Math.PI / 2;
      band.position.y = 0.46;
      turretPivot.add(band);
    } else {
      // Allies Gyro-Strike twin side gyro rangefinder pods
      for (const s of [-0.75, 0.75]) {
        const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.32, 10), secondaryMat);
        pod.rotation.z = Math.PI / 2;
        pod.position.set(s, 0.48, 0.06);
        turretPivot.add(pod);
      }
    }

    barrelPivot.position.set(0, 0.46, 0.68);
    turretPivot.add(barrelPivot);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.12, 1.85, 10), metalMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.z = 0.92;
    barrel.castShadow = true;
    recoilGroup.add(barrel);

    // Flash hider
    const flash = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.1, 0.24, 8), darkMat);
    flash.rotation.x = Math.PI / 2;
    flash.position.z = 1.88;
    recoilGroup.add(flash);
  } else if (tankClass === 'medium') {
    // =========================================================================
    // MEDIUM (Standard 1.0x): Panzer-Wurf E-45 (Axis) / T69-Calliope (Allies)
    // Sloped hull + unmistakable multi-tube rocket pods!
    // =========================================================================
    const hullW = 2.6;
    const hullL = 4.1;
    const hull = makeSlopedBox(hullW, 0.94, hullL, 1.12, 0.45, primaryMat);
    hull.position.y = 0.32;
    root.add(hull);
    addDetailedTracks(root, hullW, 4.25, 0.68, 6, trackMat, wheelMat, secondaryMat, isAxis);
    addHullDetails(root, hullW, 1.26, hullL, darkMat, metalMat, accentMat);
    addWhipAntenna(root, -0.92, 1.26, -1.5, 1.65);

    turretPivot.position.set(0, 1.26, -0.2);
    root.add(turretPivot);

    // Sloped faceted turret
    const turret = makeSlopedBox(1.85, 0.78, 2.25, isAxis ? 0.52 : 0.72, 0.35, primaryMat);
    turret.position.y = 0;
    turretPivot.add(turret);

    // Commander cupola + turret cheek mantlet
    const cupola = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.24, 10), secondaryMat);
    cupola.position.set(-0.4, 0.88, -0.4);
    turretPivot.add(cupola);

    const mantlet = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.46, 0.36), secondaryMat);
    mantlet.position.set(0, 0.4, 0.95);
    turretPivot.add(mantlet);

    // Detailed Multi-Tube Rocket Pods!
    const tubeMat = new THREE.MeshStandardMaterial({ color: 0x2b3440, metalness: 0.55, roughness: 0.4 });
    const warheadMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });

    if (isAxis) {
      // Panzer-Wurf E-45: twin 6-tube Nebelwerfer rocket pods flanking the turret!
      for (const side of [-1, 1]) {
        const podGroup = new THREE.Group();
        podGroup.position.set(side * 1.24, 0.52, -0.1);
        podGroup.rotation.x = -0.14; // slight upward launch angle

        const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.55), secondaryMat);
        bracket.position.set(-side * 0.22, -0.14, 0);
        podGroup.add(bracket);

        const frame = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.46, 1.18), secondaryMat);
        podGroup.add(frame);

        // 6 individual rocket tubes (3x2 grid)
        for (const r of [-0.11, 0.11]) {
          for (const c of [-0.16, 0, 0.16]) {
            const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 1.32, 8), tubeMat);
            tube.rotation.x = Math.PI / 2;
            tube.position.set(c, r, 0.04);
            podGroup.add(tube);

            const tip = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.14, 6), warheadMat);
            tip.rotation.x = Math.PI / 2;
            tip.position.set(c, r, 0.72);
            podGroup.add(tip);
          }
        }
        turretPivot.add(podGroup);
      }
    } else {
      // T69-Calliope: iconic overhead multi-row Calliope launcher rack above the turret!
      for (const side of [-0.72, 0.72]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.68, 0.14), secondaryMat);
        strut.position.set(side, 0.96, -0.05);
        turretPivot.add(strut);
      }
      const rack = new THREE.Group();
      rack.position.set(0, 1.32, -0.05);
      rack.rotation.x = -0.12;
      const housing = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.52, 1.22), secondaryMat);
      housing.castShadow = true;
      rack.add(housing);

      // 12 visible rocket tubes (6 across x 2 rows)
      for (const row of [-0.12, 0.12]) {
        for (let i = 0; i < 6; i++) {
          const cx = -0.7 + i * 0.28;
          const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.38, 7), tubeMat);
          tube.rotation.x = Math.PI / 2;
          tube.position.set(cx, row, 0.05);
          rack.add(tube);
          const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.12, 6), warheadMat);
          tip.rotation.x = Math.PI / 2;
          tip.position.set(cx, row, 0.76);
          rack.add(tip);
        }
      }
      turretPivot.add(rack);
    }

    barrelPivot.position.set(0, 0.42, 1.05);
    turretPivot.add(barrelPivot);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.165, 2.9, 12), metalMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.z = 1.42;
    barrel.castShadow = true;
    recoilGroup.add(barrel);
    addMuzzleBrake(recoilGroup, 2.86, 0.85, secondaryMat);
  } else if (tankClass === 'heavy') {
    // =========================================================================
    // HEAVY (MASSIVE ~1.34x scale!): VK-45P Koloss (Axis) / TOG-W Leviathan (Allies)
    // Flat boxy vertical steel armor + forward-mounted turret + huge cannon!
    // =========================================================================
    const hullW = isAxis ? 3.55 : 3.35;
    const hullL = isAxis ? 5.35 : 6.15; // TOG-W Leviathan massive landship length!
    const hullH = 1.36;

    // Boxy vertical steel hull (authentic Tiger P / TOG II silhouette!)
    const hull = new THREE.Mesh(new THREE.BoxGeometry(hullW, hullH, hullL), primaryMat);
    hull.position.y = 1.06;
    hull.castShadow = true;
    hull.receiveShadow = true;
    root.add(hull);

    // Lower front glacis step plate
    const frontStep = new THREE.Mesh(
      new THREE.BoxGeometry(hullW - 0.1, 0.55, 0.6),
      secondaryMat
    );
    frontStep.position.set(0, 0.72, hullL / 2 + 0.22);
    frontStep.rotation.x = 0.35;
    root.add(frontStep);

    addDetailedTracks(
      root,
      hullW,
      hullL + 0.35,
      0.92,
      isAxis ? 7 : 8,
      trackMat,
      wheelMat,
      secondaryMat,
      true
    );
    addHullDetails(root, hullW, 1.74, hullL, darkMat, metalMat, accentMat);
    addWhipAntenna(root, 1.35, 1.74, -hullL * 0.35, 2.1);

    if (!isAxis) {
      // TOG-W Leviathan external rear fuel drums & side hatches
      for (const side of [-1, 1]) {
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.95, 10), secondaryMat);
        drum.rotation.z = Math.PI / 2;
        drum.position.set(side * 0.85, 1.55, -hullL / 2 - 0.32);
        root.add(drum);
      }
    }

    // Forward-mounted massive turret!
    turretPivot.position.set(0, 1.74, isAxis ? 0.85 : 1.15);
    root.add(turretPivot);

    const turretW = isAxis ? 2.6 : 2.45;
    const turretL = isAxis ? 2.75 : 2.65;
    const turret = new THREE.Mesh(new THREE.BoxGeometry(turretW, 1.14, turretL), primaryMat);
    turret.position.y = 0.57;
    turret.castShadow = true;
    turretPivot.add(turret);

    // Rear turret bustle stowage bin
    const bustle = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.65, 0.62), secondaryMat);
    bustle.position.set(0, 0.64, -turretL / 2 - 0.26);
    turretPivot.add(bustle);

    // Heavy commander cupola + thick gun mantlet
    const cupola = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.32, 12), secondaryMat);
    cupola.position.set(-0.62, 1.24, -0.45);
    turretPivot.add(cupola);

    const mantlet = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.68, 0.48), secondaryMat);
    mantlet.position.set(0, 0.58, turretL / 2 + 0.16);
    turretPivot.add(mantlet);

    barrelPivot.position.set(0, 0.58, turretL / 2 + 0.32);
    turretPivot.add(barrelPivot);

    // Towering 128mm / 120mm heavy cannon!
    const barrelBase = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 1.0, 12), secondaryMat);
    barrelBase.rotation.x = Math.PI / 2;
    barrelBase.position.z = 0.45;
    recoilGroup.add(barrelBase);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.24, 3.85, 14), metalMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.z = 2.0;
    barrel.castShadow = true;
    recoilGroup.add(barrel);
    addMuzzleBrake(recoilGroup, 3.92, 1.35, secondaryMat);
  } else {
    // =========================================================================
    // TD (Low, wide, sloped, NO TURRET!): StuG-X Viper (Axis) / SU-85X Molot (Allies)
    // =========================================================================
    const hullW = 2.85;
    const hullL = 4.35;
    const lowerHull = makeSlopedBox(hullW, 0.7, hullL, 0.95, 0.45, secondaryMat);
    lowerHull.position.y = 0.28;
    root.add(lowerHull);

    addDetailedTracks(root, hullW, 4.45, 0.68, 6, trackMat, wheelMat, secondaryMat, isAxis);
    addHullDetails(root, hullW, 0.98, hullL, darkMat, metalMat, accentMat);

    // Fixed sloped armored casemate superstructure (zero turret!)
    const casemateW = isAxis ? 2.52 : 2.62;
    const casemateL = isAxis ? 2.75 : 3.05;
    const casemate = makeSlopedBox(
      casemateW,
      0.86,
      casemateL,
      isAxis ? 0.95 : 1.32,
      0.42,
      primaryMat
    );
    casemate.position.set(0, 0.96, isAxis ? -0.15 : 0.1);
    root.add(casemate);

    // Commander periscope cupola on roof
    const cupola = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.35, 0.22, 10), secondaryMat);
    cupola.position.set(isAxis ? -0.58 : 0.58, 1.9, -0.55);
    root.add(cupola);
    addWhipAntenna(root, 0.95, 1.82, -1.05, 1.65);

    if (isAxis) {
      // StuG-X spare track links bolted across front glacis!
      const spareTracks = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.14, 0.42), trackMat);
      spareTracks.position.set(0, 0.95, 1.72);
      spareTracks.rotation.x = 0.52;
      root.add(spareTracks);
    } else {
      // SU-85X cylindrical Soviet side fuel drums!
      for (const side of [-1, 1]) {
        const tankDrum = new THREE.Mesh(
          new THREE.CylinderGeometry(0.22, 0.22, 1.25, 10),
          secondaryMat
        );
        tankDrum.rotation.x = Math.PI / 2;
        tankDrum.position.set(side * (hullW / 2 + 0.08), 1.18, -0.75);
        root.add(tankDrum);
      }
    }

    // Fixed front gun mount pivot (traverses +/- 14 deg horizontally!)
    turretPivot.position.set(0, 1.4, 1.15);
    root.add(turretPivot);

    const mantlet = new THREE.Mesh(
      isAxis
        ? new THREE.BoxGeometry(1.05, 0.62, 0.52)
        : new THREE.SphereGeometry(0.48, 14, 10),
      secondaryMat
    );
    turretPivot.add(mantlet);

    barrelPivot.position.set(0, 0, 0.28);
    turretPivot.add(barrelPivot);

    // Ultra-long high-velocity 105mm/122mm sniper cannon!
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 4.05, 14), metalMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.z = 2.02;
    barrel.castShadow = true;
    recoilGroup.add(barrel);
    addMuzzleBrake(recoilGroup, 4.04, 1.05, secondaryMat);
  }

  // Subtle front marker indicator on self tank
  if (isSelf) {
    const zFront = tankClass === 'heavy' ? 2.85 : tankClass === 'light' ? 1.6 : 2.15;
    const marker = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 0.1, 0.1),
      new THREE.MeshBasicMaterial({ color: 0xfef08a })
    );
    marker.position.set(0, 0.95, zFront);
    root.add(marker);
  }

  return { root, turretPivot, barrelPivot, recoilGroup };
}
