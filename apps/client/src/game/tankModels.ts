import * as THREE from 'three';
import type { TankClass, Team } from '@irongrid/shared';

export interface BuiltTankRig {
  root: THREE.Group;
  turretPivot: THREE.Group;
  barrelPivot: THREE.Group;
}

function makeSlopedHull(width: number, height: number, length: number, frontSlope: number, mat: THREE.Material): THREE.Mesh {
  // Custom extruded side-profile polygon for authentic sloped glacis armor!
  const halfL = length / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-halfL, 0);
  shape.lineTo(halfL, 0);
  shape.lineTo(halfL - frontSlope, height);
  shape.lineTo(-halfL + 0.25, height);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: false,
  });
  // Extrude runs along +Z; rotate so profile X becomes +Z (forward) and depth becomes X (width)
  geo.rotateY(-Math.PI / 2);
  geo.translate(width / 2, 0, 0);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function addTracks(root: THREE.Group, width: number, length: number, height: number, mat: THREE.Material): void {
  const halfW = width / 2;
  for (const side of [-1, 1]) {
    const track = new THREE.Mesh(new THREE.BoxGeometry(0.58, height, length), mat);
    track.position.set(side * (halfW + 0.22), height / 2 + 0.02, 0);
    track.castShadow = true;
    track.receiveShadow = true;
    root.add(track);
  }
}

function addStripe(parent: THREE.Object3D, width: number, y: number, z: number, length: number, mat: THREE.Material): void {
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(width, 0.08, length), mat);
  stripe.position.set(0, y, z);
  parent.add(stripe);
}

function addAntenna(parent: THREE.Object3D, x: number, y: number, z: number, height: number): void {
  const ant = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.035, height, 5),
    new THREE.MeshBasicMaterial({ color: 0x1e293b })
  );
  ant.position.set(x, y + height / 2, z);
  parent.add(ant);
}

/**
 * Builds 8 distinct procedural low-poly Wunderwaffe 3D tank silhouettes (4 classes x 2 factions).
 * Forward direction is +Z.
 */
export function buildWunderwaffeTank(
  tankClass: TankClass,
  team: Team,
  isSelf: boolean
): BuiltTankRig {
  const root = new THREE.Group();

  const isAxis = team === 'axis';
  const primaryMat = new THREE.MeshStandardMaterial({
    color: isAxis ? 0x5c6672 : 0x627347, // Panzer Steel Gray vs Military Olive Drab
    roughness: 0.62,
    metalness: isAxis ? 0.35 : 0.22,
  });
  const secondaryMat = new THREE.MeshStandardMaterial({
    color: isAxis ? 0x434b56 : 0x4c5c36,
    roughness: 0.72,
    metalness: 0.28,
  });
  const trackMat = new THREE.MeshStandardMaterial({ color: 0x181c22, roughness: 0.92 });
  const accentMat = new THREE.MeshBasicMaterial({
    color: isAxis ? 0xdc2626 : 0xf1f5f9, // Axis Crimson stripe vs Allies White insignia
  });
  const barrelMat = new THREE.MeshStandardMaterial({
    color: isAxis ? 0xb8c4d0 : 0x8e9b82,
    metalness: 0.55,
    roughness: 0.35,
  });

  const turretPivot = new THREE.Group();
  const barrelPivot = new THREE.Group();

  if (tankClass === 'light') {
    // =========================================================================
    // LIGHT: Kugelblitz (Axis) / Gyro-Strike (Allies) — Spherical oscillating turret!
    // =========================================================================
    const hull = makeSlopedHull(2.25, 0.85, 3.3, isAxis ? 0.65 : 0.85, primaryMat);
    hull.position.y = 0.28;
    root.add(hull);
    addTracks(root, 2.25, 3.5, 0.64, trackMat);
    addStripe(root, 0.32, 1.15, 0.6, 1.4, accentMat);
    addAntenna(root, -0.75, 1.1, -1.1, 1.6);

    // Turret collar + iconic sphere turret
    turretPivot.position.set(0, 1.18, isAxis ? 0.05 : -0.05);
    root.add(turretPivot);

    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.88, 0.96, 0.25, 12), secondaryMat);
    collar.position.y = 0.1;
    turretPivot.add(collar);

    const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.86, 16, 12), primaryMat);
    sphere.position.y = 0.52;
    sphere.scale.set(1, isAxis ? 0.92 : 0.88, 1.05);
    sphere.castShadow = true;
    turretPivot.add(sphere);

    if (!isAxis) {
      // Allies Gyro-Strike side gyro sensor blisters
      for (const s of [-0.82, 0.82]) {
        const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.3, 10), secondaryMat);
        pod.rotation.z = Math.PI / 2;
        pod.position.set(s, 0.55, 0.05);
        turretPivot.add(pod);
      }
    }

    barrelPivot.position.set(0, 0.54, 0.78);
    turretPivot.add(barrelPivot);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 2.1, 10), barrelMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.z = 1.0;
    barrel.castShadow = true;
    barrelPivot.add(barrel);
  } else if (tankClass === 'medium') {
    // =========================================================================
    // MEDIUM: Panzer-Wurf E-45 (Axis) / T69-Calliope (Allies) — Sloped + Rocket Pods!
    // =========================================================================
    const hull = makeSlopedHull(2.6, 0.95, 3.9, 1.05, primaryMat);
    hull.position.y = 0.3;
    root.add(hull);
    addTracks(root, 2.6, 4.1, 0.7, trackMat);
    addStripe(root, 0.36, 1.27, 0.35, 2.2, accentMat);
    addAntenna(root, -0.9, 1.25, -1.45, 1.4);

    // Slightly rear-mounted turret
    turretPivot.position.set(0, 1.26, -0.22);
    root.add(turretPivot);

    const turret = makeSlopedHull(1.75, 0.78, 2.05, isAxis ? 0.45 : 0.65, primaryMat);
    turret.position.y = 0;
    turretPivot.add(turret);

    const cupola = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.24, 10), secondaryMat);
    cupola.position.set(-0.35, 0.86, -0.35);
    turretPivot.add(cupola);

    // Rocket Pods! Axis: side Nebelwerfer pods | Allies: top Calliope rocket rack!
    const podMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.5, roughness: 0.45 });
    const tipMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });
    if (isAxis) {
      for (const side of [-1.15, 1.15]) {
        const pod = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.45, 1.1), podMat);
        pod.position.set(side, 0.48, -0.15);
        pod.castShadow = true;
        turretPivot.add(pod);
        const glow = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.32, 0.08), tipMat);
        glow.position.set(side, 0.48, 0.42);
        turretPivot.add(glow);
      }
    } else {
      // Allies T69-Calliope overhead rocket launcher rack
      for (const side of [-0.62, 0.62]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.55, 0.14), secondaryMat);
        strut.position.set(side, 0.9, -0.1);
        turretPivot.add(strut);
      }
      const rack = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.46, 1.15), podMat);
      rack.position.set(0, 1.22, -0.1);
      rack.castShadow = true;
      turretPivot.add(rack);
      const tips = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.34, 0.08), tipMat);
      tips.position.set(0, 1.22, 0.5);
      turretPivot.add(tips);
    }

    barrelPivot.position.set(0, 0.42, 0.9);
    turretPivot.add(barrelPivot);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.17, 2.75, 10), barrelMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.z = 1.35;
    barrel.castShadow = true;
    barrelPivot.add(barrel);
  } else if (tankClass === 'heavy') {
    // =========================================================================
    // HEAVY: VK-45P Koloss (Axis) / TOG-W Leviathan (Allies) — Boxy flat hull, forward turret!
    // =========================================================================
    const hullLength = isAxis ? 4.4 : 4.95; // TOG-W extra-long rectangular hull!
    const hullWidth = isAxis ? 3.05 : 2.95;
    const hull = new THREE.Mesh(new THREE.BoxGeometry(hullWidth, 1.15, hullLength), primaryMat);
    hull.position.y = 0.88;
    hull.castShadow = true;
    hull.receiveShadow = true;
    root.add(hull);

    // Armored side skirts / sponson plates
    for (const side of [-1, 1]) {
      const skirt = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.52, hullLength + 0.1),
        secondaryMat
      );
      skirt.position.set(side * (hullWidth / 2 + 0.25), 0.72, 0);
      root.add(skirt);
    }
    addTracks(root, hullWidth, hullLength + 0.25, 0.78, trackMat);

    // Rear engine vents
    const engineDeck = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.16, 1.35), secondaryMat);
    engineDeck.position.set(0, 1.48, -hullLength * 0.3);
    root.add(engineDeck);

    addStripe(root, 0.42, 1.47, 0.85, 1.8, accentMat);

    // Forward-mounted thick turret!
    turretPivot.position.set(0, 1.45, isAxis ? 0.6 : 0.78);
    root.add(turretPivot);

    const turret = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.96, 2.25), primaryMat);
    turret.position.y = 0.48;
    turret.castShadow = true;
    turretPivot.add(turret);

    const mantlet = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.58, 0.4), secondaryMat);
    mantlet.position.set(0, 0.48, 1.18);
    turretPivot.add(mantlet);

    barrelPivot.position.set(0, 0.48, 1.25);
    turretPivot.add(barrelPivot);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.23, 3.25, 12), barrelMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.z = 1.6;
    barrel.castShadow = true;
    barrelPivot.add(barrel);

    // Heavy muzzle brake
    const brake = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.34, 0.44), secondaryMat);
    brake.position.z = 3.2;
    barrelPivot.add(brake);
  } else {
    // =========================================================================
    // TD (TANK DESTROYER): StuG-X Viper (Axis) / SU-85X Molot (Allies) — Sloped, NO TURRET!
    // =========================================================================
    const lowerHull = makeSlopedHull(2.75, 0.72, 4.1, 0.85, secondaryMat);
    lowerHull.position.y = 0.28;
    root.add(lowerHull);
    addTracks(root, 2.75, 4.2, 0.68, trackMat);

    // Fixed sloped casemate superstructure (no turret!)
    const casemate = makeSlopedHull(
      isAxis ? 2.45 : 2.55,
      0.86,
      isAxis ? 2.55 : 2.85,
      isAxis ? 0.9 : 1.2,
      primaryMat
    );
    casemate.position.set(0, 0.98, isAxis ? -0.15 : 0.05);
    root.add(casemate);

    addStripe(root, 0.36, 1.86, -0.35, 1.4, accentMat);
    addAntenna(root, 0.85, 1.82, -0.95, 1.4);

    // Fixed front gun mount pivot (only traverses +/- 14 deg horizontally!)
    turretPivot.position.set(0, 1.38, 1.05);
    root.add(turretPivot);

    const mantlet = new THREE.Mesh(
      isAxis
        ? new THREE.BoxGeometry(0.95, 0.56, 0.45)
        : new THREE.SphereGeometry(0.44, 12, 10),
      secondaryMat
    );
    turretPivot.add(mantlet);

    barrelPivot.position.set(0, 0, 0.25);
    turretPivot.add(barrelPivot);

    // Extra-long high-velocity 105mm/122mm sniper gun!
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.19, 3.65, 12), barrelMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.z = 1.8;
    barrel.castShadow = true;
    barrelPivot.add(barrel);

    const brake = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.28, 0.38), secondaryMat);
    brake.position.z = 3.6;
    barrelPivot.add(brake);
  }

  // Subtle front marker LED on self tank so you always know hull orientation instantly
  if (isSelf) {
    const marker = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.14, 0.14),
      new THREE.MeshBasicMaterial({ color: 0xfef08a })
    );
    marker.position.set(0, 0.95, 1.95);
    root.add(marker);
  }

  return { root, turretPivot, barrelPivot };
}
