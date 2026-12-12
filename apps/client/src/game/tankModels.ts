import * as THREE from 'three';
import type { TankClass, Team } from '@irongrid/shared';

export interface BuiltTankRig {
  root: THREE.Group;
  chassisGroup: THREE.Group; // Rocks with acceleration/braking/recoil suspension!
  turretPivot: THREE.Group;
  barrelPivot: THREE.Group;
  recoilGroup: THREE.Group;
  trackGroups: THREE.Group[];
  trackMaterial: THREE.MeshStandardMaterial;
  primaryMaterial: THREE.MeshStandardMaterial;
  wheels: THREE.Mesh[];
  muzzleFlash: THREE.Mesh;
}

const textureCache = new Map<string, THREE.CanvasTexture>();

function getArmorTexture(team: Team): THREE.CanvasTexture {
  const key = `armor-v2-${team}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Authentic WoTB rolled-homogeneous-steel paint with subtle camo streaks
  const base = team === 'axis' ? '#5c646d' : '#58693f';
  const camo = team === 'axis' ? '#495059' : '#4a5934';
  const dark = team === 'axis' ? '#363c44' : '#394627';
  const light = team === 'axis' ? '#7b8590' : '#768959';

  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle diagonal military camo bands
  ctx.fillStyle = camo;
  ctx.globalAlpha = 0.42;
  ctx.beginPath();
  ctx.moveTo(0, 40);
  ctx.lineTo(140, 0);
  ctx.lineTo(220, 0);
  ctx.lineTo(0, 120);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(256, 110);
  ctx.lineTo(110, 256);
  ctx.lineTo(190, 256);
  ctx.lineTo(256, 180);
  ctx.closePath();
  ctx.fill();

  // Rolled steel scratches & weathering grain
  for (let i = 0; i < 1100; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const w = 2 + Math.random() * 8;
    const h = 1 + Math.random() * 3;
    ctx.fillStyle = Math.random() > 0.5 ? dark : light;
    ctx.globalAlpha = 0.09 + Math.random() * 0.08;
    ctx.fillRect(x, y, w, h);
  }
  ctx.globalAlpha = 1;

  // Welded armor seams with bevel highlight
  ctx.strokeStyle = dark;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(4, 4, 248, 248);
  ctx.beginPath();
  ctx.moveTo(0, 128);
  ctx.lineTo(256, 128);
  ctx.moveTo(128, 0);
  ctx.lineTo(128, 256);
  ctx.stroke();

  ctx.strokeStyle = light;
  ctx.globalAlpha = 0.3;
  ctx.lineWidth = 1;
  ctx.strokeRect(7, 7, 242, 242);
  ctx.globalAlpha = 1;

  // Rivets along seams
  for (let p = 18; p < 248; p += 26) {
    for (const edge of [11, 121, 135, 245]) {
      ctx.fillStyle = dark;
      ctx.beginPath();
      ctx.arc(p + 1, edge + 1, 2.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = light;
      ctx.beginPath();
      ctx.arc(p, edge, 2.0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  textureCache.set(key, tex);
  return tex;
}

function getEmblemTexture(team: Team): THREE.CanvasTexture {
  const key = `emblem-${team}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);

  if (team === 'axis') {
    // Balkenkreuz-style tactical iron cross
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(46, 12, 36, 104);
    ctx.fillRect(12, 46, 104, 36);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(52, 18, 24, 92);
    ctx.fillRect(18, 52, 92, 24);
  } else {
    // Allied White Tactical Star inside circle
    ctx.strokeStyle = 'rgba(248,250,252,0.85)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(64, 64, 48, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = ((i * 72 - 90) * Math.PI) / 180;
      const b = (((i * 72 + 36) - 90) * Math.PI) / 180;
      const rx = 64 + Math.cos(a) * 38;
      const ry = 64 + Math.sin(a) * 38;
      const ix = 64 + Math.cos(b) * 16;
      const iy = 64 + Math.sin(b) * 16;
      if (i === 0) ctx.moveTo(rx, ry);
      else ctx.lineTo(rx, ry);
      ctx.lineTo(ix, iy);
    }
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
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
  parent: THREE.Group,
  hullWidth: number,
  trackLength: number,
  trackHeight: number,
  wheelCount: number,
  trackMat: THREE.Material,
  wheelMat: THREE.Material,
  fenderMat: THREE.Material,
  withSkirts = false
): { trackGroups: THREE.Group[]; wheels: THREE.Mesh[] } {
  const trackWidth = 0.58;
  const xOffset = hullWidth / 2 + trackWidth * 0.42;
  const wheelRadius = trackHeight * 0.44;
  const trackGroups: THREE.Group[] = [];
  const wheels: THREE.Mesh[] = [];

  for (const side of [-1, 1]) {
    const sx = side * xOffset;
    const tg = new THREE.Group();
    tg.position.set(sx, 0, 0);

    // Armored tread belt
    const belt = new THREE.Mesh(
      new THREE.BoxGeometry(trackWidth, trackHeight * 0.85, trackLength),
      trackMat
    );
    belt.position.set(0, trackHeight * 0.48, 0);
    belt.castShadow = true;
    belt.receiveShadow = true;
    tg.add(belt);

    // Individual spinning road wheels + lug hub!
    const usableLen = trackLength - wheelRadius * 2.1;
    for (let i = 0; i < wheelCount; i++) {
      const t = wheelCount === 1 ? 0.5 : i / (wheelCount - 1);
      const wz = -usableLen / 2 + t * usableLen;
      const wheel = new THREE.Mesh(
        new THREE.CylinderGeometry(wheelRadius, wheelRadius, trackWidth + 0.1, 10),
        wheelMat
      );
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(0, wheelRadius + 0.04, wz);
      tg.add(wheel);
      wheels.push(wheel);
    }

    // Overhanging mudguard / fender
    const fender = new THREE.Mesh(
      new THREE.BoxGeometry(trackWidth + 0.16, 0.1, trackLength + 0.28),
      fenderMat
    );
    fender.position.set(0, trackHeight + 0.04, 0);
    fender.castShadow = true;
    tg.add(fender);

    if (withSkirts) {
      const skirt = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, trackHeight * 0.58, trackLength * 0.88),
        fenderMat
      );
      skirt.position.set(side * (trackWidth * 0.56), trackHeight * 0.72, 0);
      skirt.castShadow = true;
      tg.add(skirt);
    }

    parent.add(tg);
    trackGroups.push(tg);
  }

  return { trackGroups, wheels };
}

function addHullDetails(
  parent: THREE.Group,
  width: number,
  topY: number,
  length: number,
  darkMat: THREE.Material,
  metalMat: THREE.Material,
  accentMat: THREE.Material,
  emblemMat: THREE.Material
): void {
  // Rear engine radiator grilles
  for (const gx of [-width * 0.22, width * 0.22]) {
    const grille = new THREE.Mesh(
      new THREE.BoxGeometry(width * 0.34, 0.08, length * 0.22),
      darkMat
    );
    grille.position.set(gx, topY + 0.02, -length * 0.32);
    parent.add(grille);
  }

  // Twin rear exhaust mufflers
  for (const ex of [-width * 0.28, width * 0.28]) {
    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.58, 8), metalMat);
    exhaust.rotation.x = Math.PI / 2.6;
    exhaust.position.set(ex, topY - 0.12, -length * 0.52);
    parent.add(exhaust);
  }

  // Front driver visor, twin armored headlights & hull MG
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.14), darkMat);
  visor.position.set(-width * 0.2, topY - 0.18, length * 0.42);
  parent.add(visor);

  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 });
  for (const lx of [-width * 0.38, width * 0.38]) {
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.16, 8), lampMat);
    lamp.rotation.x = Math.PI / 2;
    lamp.position.set(lx, topY - 0.04, length * 0.46);
    parent.add(lamp);
  }

  const mg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.58, 6), metalMat);
  mg.rotation.x = Math.PI / 2;
  mg.position.set(width * 0.22, topY - 0.22, length * 0.46);
  parent.add(mg);

  // Subtle tactical faction stripe + side decals
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, length * 0.34), accentMat);
  stripe.position.set(0, topY + 0.03, length * 0.14);
  parent.add(stripe);

  const topDecal = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.7), emblemMat);
  topDecal.rotation.x = -Math.PI / 2;
  topDecal.position.set(0, topY + 0.04, -length * 0.06);
  parent.add(topDecal);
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
    new THREE.BoxGeometry(0.38 * scale, 0.3 * scale, 0.54 * scale),
    mat
  );
  body.position.z = zPos;
  parent.add(body);
}

/**
 * Builds 8 detailed pseudo-WoTB Wunderwaffe 3D tank silhouettes:
 * Light: Kugelblitz / Gyro-Strike
 * Medium: Panzer-Wurf / T64-Calliope
 * Heavy: Koloss / Leviathan
 * TD: Viper / Molot
 */
export function buildWunderwaffeTank(
  tankClass: TankClass,
  team: Team,
  isSelf: boolean
): BuiltTankRig {
  const root = new THREE.Group();
  const chassisGroup = new THREE.Group();
  root.add(chassisGroup);

  const isAxis = team === 'axis';
  const armorTex = getArmorTexture(team);
  const emblemTex = getEmblemTexture(team);

  const primaryMaterial = new THREE.MeshStandardMaterial({
    map: armorTex,
    roughness: 0.62,
    metalness: isAxis ? 0.38 : 0.26,
  });
  const secondaryMat = new THREE.MeshStandardMaterial({
    color: isAxis ? 0x3b434d : 0x43512f,
    roughness: 0.74,
    metalness: 0.28,
  });
  const trackMaterial = new THREE.MeshStandardMaterial({
    color: 0x181c22,
    roughness: 0.92,
    metalness: 0.2,
  });
  const wheelMat = new THREE.MeshStandardMaterial({
    color: isAxis ? 0x2f3741 : 0x39442c,
    roughness: 0.82,
    metalness: 0.32,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: isAxis ? 0x9aa6b4 : 0x7e8a75,
    metalness: 0.66,
    roughness: 0.32,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f141b, roughness: 0.9 });
  const accentMat = new THREE.MeshBasicMaterial({
    color: isAxis ? 0xdc2626 : 0xf1f5f9,
  });
  const emblemMat = new THREE.MeshBasicMaterial({
    map: emblemTex,
    transparent: true,
    depthWrite: false,
  });

  const turretPivot = new THREE.Group();
  const barrelPivot = new THREE.Group();
  const recoilGroup = new THREE.Group();
  barrelPivot.add(recoilGroup);

  let trackGroups: THREE.Group[] = [];
  let wheels: THREE.Mesh[] = [];
  let muzzleZ = 2.0;

  if (tankClass === 'light') {
    // LIGHT (Compact ~0.82x): Kugelblitz / Gyro-Strike
    const hullW = 2.05;
    const hullL = 3.15;
    const hull = makeSlopedBox(hullW, 0.76, hullL, isAxis ? 0.62 : 0.82, 0.32, primaryMaterial);
    hull.position.y = 0.26;
    chassisGroup.add(hull);
    const tracks = addDetailedTracks(
      chassisGroup,
      hullW,
      3.25,
      0.56,
      5,
      trackMaterial,
      wheelMat,
      secondaryMat,
      isAxis
    );
    trackGroups = tracks.trackGroups;
    wheels = tracks.wheels;
    addHullDetails(chassisGroup, hullW, 1.02, hullL, darkMat, metalMat, accentMat, emblemMat);
    addWhipAntenna(chassisGroup, -0.68, 1.02, -1.1, 1.55);

    turretPivot.position.set(0, 1.04, 0.05);
    chassisGroup.add(turretPivot);

    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.88, 0.24, 14), secondaryMat);
    collar.position.y = 0.1;
    turretPivot.add(collar);

    const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.76, 18, 14), primaryMaterial);
    sphere.position.y = 0.46;
    sphere.scale.set(1.0, 0.9, 1.06);
    sphere.castShadow = true;
    turretPivot.add(sphere);

    const hatch = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.12, 10), secondaryMat);
    hatch.position.set(0, 1.14, -0.1);
    turretPivot.add(hatch);

    if (isAxis) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.06, 8, 16), secondaryMat);
      band.rotation.x = Math.PI / 2;
      band.position.y = 0.46;
      turretPivot.add(band);
    } else {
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

    const flash = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.1, 0.24, 8), darkMat);
    flash.rotation.x = Math.PI / 2;
    flash.position.z = 1.88;
    recoilGroup.add(flash);
    muzzleZ = 2.05;
  } else if (tankClass === 'medium') {
    // MEDIUM (Standard 1.0x): Panzer-Wurf / T64-Calliope
    const hullW = 2.6;
    const hullL = 4.1;
    const hull = makeSlopedBox(hullW, 0.94, hullL, 1.12, 0.45, primaryMaterial);
    hull.position.y = 0.32;
    chassisGroup.add(hull);
    const tracks = addDetailedTracks(
      chassisGroup,
      hullW,
      4.25,
      0.68,
      6,
      trackMaterial,
      wheelMat,
      secondaryMat,
      isAxis
    );
    trackGroups = tracks.trackGroups;
    wheels = tracks.wheels;
    addHullDetails(chassisGroup, hullW, 1.26, hullL, darkMat, metalMat, accentMat, emblemMat);
    addWhipAntenna(chassisGroup, -0.92, 1.26, -1.5, 1.65);

    turretPivot.position.set(0, 1.26, -0.2);
    chassisGroup.add(turretPivot);

    const turret = makeSlopedBox(1.85, 0.78, 2.25, isAxis ? 0.52 : 0.72, 0.35, primaryMaterial);
    turretPivot.add(turret);

    // Side turret decals
    for (const s of [-1, 1]) {
      const dec = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.54), emblemMat);
      dec.rotation.y = (s * Math.PI) / 2;
      dec.position.set(s * 0.95, 0.4, -0.15);
      turretPivot.add(dec);
    }

    const cupola = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.24, 10), secondaryMat);
    cupola.position.set(-0.4, 0.88, -0.4);
    turretPivot.add(cupola);

    const mantlet = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.46, 0.36), secondaryMat);
    mantlet.position.set(0, 0.4, 0.95);
    turretPivot.add(mantlet);

    const tubeMat = new THREE.MeshStandardMaterial({ color: 0x2b3440, metalness: 0.58, roughness: 0.38 });
    const warheadMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });

    if (isAxis) {
      // Panzer-Wurf: twin 6-tube Nebelwerfer rocket pods
      for (const side of [-1, 1]) {
        const podGroup = new THREE.Group();
        podGroup.position.set(side * 1.24, 0.52, -0.1);
        podGroup.rotation.x = -0.14;

        const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.55), secondaryMat);
        bracket.position.set(-side * 0.22, -0.14, 0);
        podGroup.add(bracket);

        const frame = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.46, 1.18), secondaryMat);
        podGroup.add(frame);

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
      // T64-Calliope: overhead 12-tube Calliope launcher rack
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
    muzzleZ = 3.15;
  } else if (tankClass === 'heavy') {
    // HEAVY (Massive ~1.34x): Koloss / Leviathan
    const hullW = isAxis ? 3.55 : 3.35;
    const hullL = isAxis ? 5.35 : 6.15;
    const hullH = 1.36;

    const hull = new THREE.Mesh(new THREE.BoxGeometry(hullW, hullH, hullL), primaryMaterial);
    hull.position.y = 1.06;
    hull.castShadow = true;
    hull.receiveShadow = true;
    chassisGroup.add(hull);

    const frontStep = new THREE.Mesh(new THREE.BoxGeometry(hullW - 0.1, 0.55, 0.6), secondaryMat);
    frontStep.position.set(0, 0.72, hullL / 2 + 0.22);
    frontStep.rotation.x = 0.35;
    chassisGroup.add(frontStep);

    const tracks = addDetailedTracks(
      chassisGroup,
      hullW,
      hullL + 0.35,
      0.92,
      isAxis ? 7 : 8,
      trackMaterial,
      wheelMat,
      secondaryMat,
      true
    );
    trackGroups = tracks.trackGroups;
    wheels = tracks.wheels;
    addHullDetails(chassisGroup, hullW, 1.74, hullL, darkMat, metalMat, accentMat, emblemMat);
    addWhipAntenna(chassisGroup, 1.35, 1.74, -hullL * 0.35, 2.1);

    if (!isAxis) {
      for (const side of [-1, 1]) {
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.95, 10), secondaryMat);
        drum.rotation.z = Math.PI / 2;
        drum.position.set(side * 0.85, 1.55, -hullL / 2 - 0.32);
        chassisGroup.add(drum);
      }
    }

    turretPivot.position.set(0, 1.74, isAxis ? 0.85 : 1.15);
    chassisGroup.add(turretPivot);

    const turretW = isAxis ? 2.6 : 2.45;
    const turretL = isAxis ? 2.75 : 2.65;
    const turret = new THREE.Mesh(new THREE.BoxGeometry(turretW, 1.14, turretL), primaryMaterial);
    turret.position.y = 0.57;
    turret.castShadow = true;
    turretPivot.add(turret);

    for (const s of [-1, 1]) {
      const dec = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 0.75), emblemMat);
      dec.rotation.y = (s * Math.PI) / 2;
      dec.position.set(s * (turretW / 2 + 0.02), 0.6, 0);
      turretPivot.add(dec);
    }

    const bustle = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.65, 0.62), secondaryMat);
    bustle.position.set(0, 0.64, -turretL / 2 - 0.26);
    turretPivot.add(bustle);

    const cupola = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.32, 12), secondaryMat);
    cupola.position.set(-0.62, 1.24, -0.45);
    turretPivot.add(cupola);

    const mantlet = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.68, 0.48), secondaryMat);
    mantlet.position.set(0, 0.58, turretL / 2 + 0.16);
    turretPivot.add(mantlet);

    barrelPivot.position.set(0, 0.58, turretL / 2 + 0.32);
    turretPivot.add(barrelPivot);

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
    muzzleZ = 4.3;
  } else {
    // TD (Low, sloped, turretless): Viper / Molot
    const hullW = 2.85;
    const hullL = 4.35;
    const lowerHull = makeSlopedBox(hullW, 0.7, hullL, 0.95, 0.45, secondaryMat);
    lowerHull.position.y = 0.28;
    chassisGroup.add(lowerHull);

    const tracks = addDetailedTracks(
      chassisGroup,
      hullW,
      4.45,
      0.68,
      6,
      trackMaterial,
      wheelMat,
      secondaryMat,
      isAxis
    );
    trackGroups = tracks.trackGroups;
    wheels = tracks.wheels;
    addHullDetails(chassisGroup, hullW, 0.98, hullL, darkMat, metalMat, accentMat, emblemMat);

    const casemateW = isAxis ? 2.52 : 2.62;
    const casemateL = isAxis ? 2.75 : 3.05;
    const casemate = makeSlopedBox(
      casemateW,
      0.86,
      casemateL,
      isAxis ? 0.95 : 1.32,
      0.42,
      primaryMaterial
    );
    casemate.position.set(0, 0.96, isAxis ? -0.15 : 0.1);
    chassisGroup.add(casemate);

    for (const s of [-1, 1]) {
      const dec = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), emblemMat);
      dec.rotation.y = (s * Math.PI) / 2;
      dec.position.set(s * (casemateW / 2 + 0.03), 1.38, -0.1);
      chassisGroup.add(dec);
    }

    const cupola = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.35, 0.22, 10), secondaryMat);
    cupola.position.set(isAxis ? -0.58 : 0.58, 1.9, -0.55);
    chassisGroup.add(cupola);
    addWhipAntenna(chassisGroup, 0.95, 1.82, -1.05, 1.65);

    if (isAxis) {
      const spareTracks = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.14, 0.42), trackMaterial);
      spareTracks.position.set(0, 0.95, 1.72);
      spareTracks.rotation.x = 0.52;
      chassisGroup.add(spareTracks);
    } else {
      for (const side of [-1, 1]) {
        const tankDrum = new THREE.Mesh(
          new THREE.CylinderGeometry(0.22, 0.22, 1.25, 10),
          secondaryMat
        );
        tankDrum.rotation.x = Math.PI / 2;
        tankDrum.position.set(side * (hullW / 2 + 0.08), 1.18, -0.75);
        chassisGroup.add(tankDrum);
      }
    }

    turretPivot.position.set(0, 1.4, 1.15);
    chassisGroup.add(turretPivot);

    const mantlet = new THREE.Mesh(
      isAxis ? new THREE.BoxGeometry(1.05, 0.62, 0.52) : new THREE.SphereGeometry(0.48, 14, 10),
      secondaryMat
    );
    turretPivot.add(mantlet);

    barrelPivot.position.set(0, 0, 0.28);
    turretPivot.add(barrelPivot);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 4.05, 14), metalMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.z = 2.02;
    barrel.castShadow = true;
    recoilGroup.add(barrel);
    addMuzzleBrake(recoilGroup, 4.04, 1.05, secondaryMat);
    muzzleZ = 4.35;
  }

  // Brief bright muzzle flash cone at gun tip
  const muzzleFlash = new THREE.Mesh(
    new THREE.SphereGeometry(tankClass === 'heavy' ? 0.72 : tankClass === 'light' ? 0.35 : 0.52, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.95 })
  );
  muzzleFlash.position.z = muzzleZ;
  muzzleFlash.visible = false;
  recoilGroup.add(muzzleFlash);

  if (isSelf) {
    const zFront = tankClass === 'heavy' ? 2.85 : tankClass === 'light' ? 1.6 : 2.15;
    const marker = new THREE.Mesh(
      new THREE.BoxGeometry(0.85, 0.07, 0.08),
      new THREE.MeshBasicMaterial({ color: 0xfef08a })
    );
    marker.position.set(0, 0.96, zFront);
    chassisGroup.add(marker);
  }

  return {
    root,
    chassisGroup,
    turretPivot,
    barrelPivot,
    recoilGroup,
    trackGroups,
    trackMaterial,
    primaryMaterial,
    wheels,
    muzzleFlash,
  };
}
