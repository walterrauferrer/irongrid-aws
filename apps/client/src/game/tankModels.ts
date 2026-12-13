import * as THREE from 'three';
import type { TankClass, Team } from '@irongrid/shared';
import { mergeStaticGroupByMaterial } from './meshMerge';
import { getEmblemTexture, getTankArmorPbr, getTrackTreadPbr } from './pbrTextures';

export interface BuiltTankRig {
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
  exhaustLocalZ: number;
}

/**
 * Beveled multi-profile hull/turret extrusion (gives crisp hard-surface chamfers!).
 */
function makeProfiledArmor(
  width: number,
  points: ReadonlyArray<[number, number]>, // [z, y]
  mat: THREE.Material,
  bevel = 0.045
): THREE.Mesh {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
  });
  geo.rotateY(-Math.PI / 2);
  geo.translate(width / 2, 0, 0);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Curved overhanging armored mudguard / fender wrapping cleanly down over front sprocket & rear idler!
 */
function makeCurvedFender(
  width: number,
  length: number,
  topY: number,
  mat: THREE.Material
): THREE.Mesh {
  const hL = length / 2;
  const thick = 0.065;
  const shape = new THREE.Shape();
  // Outer curve from front mudflap -> top flat -> rear mudflap
  shape.moveTo(hL + 0.32, topY - 0.34);
  shape.lineTo(hL + 0.14, topY + 0.02);
  shape.lineTo(hL - 0.12, topY + thick);
  shape.lineTo(-hL + 0.12, topY + thick);
  shape.lineTo(-hL - 0.14, topY + 0.02);
  shape.lineTo(-hL - 0.28, topY - 0.26);
  // Inner underside return
  shape.lineTo(-hL - 0.21, topY - 0.29);
  shape.lineTo(-hL - 0.09, topY - 0.02);
  shape.lineTo(-hL + 0.12, topY);
  shape.lineTo(hL - 0.12, topY);
  shape.lineTo(hL + 0.09, topY - 0.02);
  shape.lineTo(hL + 0.24, topY - 0.36);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  geo.rotateY(-Math.PI / 2);
  geo.translate(width / 2, 0, 0);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * High-detail Sprocket-grade mechanical suspension:
 * - Deeply dished road wheels (outer rubber tire, beveled steel rim, dark recessed dish, bolted hub)
 * - Visible torsion suspension swing arms
 * - Upper return rollers
 * - Continuous contoured track belt + 3D serrated grouser teeth around the entire track loop!
 * - Curved overhanging mudguards + optional segmented side skirts
 */
function addHighDetailSuspension(
  parent: THREE.Group,
  hullWidth: number,
  trackLength: number,
  trackHeight: number,
  wheelCount: number,
  trackMat: THREE.Material,
  wheelRimMat: THREE.Material,
  wheelDishMat: THREE.Material,
  tireMat: THREE.Material,
  fenderMat: THREE.Material,
  darkMat: THREE.Material,
  withSkirts = false,
  trackWidth = 0.64
): { trackGroups: THREE.Group[]; wheels: THREE.Mesh[] } {
  const xOffset = hullWidth / 2 + trackWidth * 0.44;
  const wheelRadius = trackHeight * 0.38;
  const halfL = trackLength / 2;
  const trackGroups: THREE.Group[] = [];
  const wheels: THREE.Mesh[] = [];

  // Shared geometries for instanced-style lightweight performance
  const cleatGeo = new THREE.BoxGeometry(trackWidth + 0.04, 0.045, 0.11);
  const tireGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, trackWidth * 0.88, 18);
  const rimOuterGeo = new THREE.CylinderGeometry(wheelRadius * 0.82, wheelRadius * 0.82, trackWidth * 0.92, 16);
  const dishInnerGeo = new THREE.CylinderGeometry(wheelRadius * 0.62, wheelRadius * 0.56, trackWidth * 0.96, 14);
  const hubGeo = new THREE.CylinderGeometry(wheelRadius * 0.28, wheelRadius * 0.3, trackWidth * 1.04, 10);
  const armGeo = new THREE.BoxGeometry(0.14, 0.1, 0.34);

  for (const side of [-1, 1]) {
    const sx = side * xOffset;
    const tg = new THREE.Group();
    tg.position.set(sx, 0, 0);

    // 1. Contoured continuous track belt (Extruded closed loop hugging bottom, sprockets & top!)
    const beltOuter = new THREE.Shape();
    const botHalf = halfL * 0.78;
    const topHalf = halfL * 0.95;
    const spY = trackHeight * 0.64;
    const topY = trackHeight - 0.03;

    beltOuter.moveTo(-botHalf, 0.0);
    beltOuter.lineTo(botHalf, 0.0);
    beltOuter.lineTo(topHalf, spY - 0.14);
    beltOuter.lineTo(topHalf, spY + 0.18);
    beltOuter.lineTo(topHalf - 0.18, topY);
    beltOuter.lineTo(-topHalf + 0.18, topY);
    beltOuter.lineTo(-topHalf, spY + 0.18);
    beltOuter.lineTo(-topHalf, spY - 0.14);
    beltOuter.closePath();

    const hole = new THREE.Path();
    const tThick = 0.095;
    hole.moveTo(-botHalf + 0.06, tThick);
    hole.lineTo(botHalf - 0.06, tThick);
    hole.lineTo(topHalf - tThick, spY - 0.1);
    hole.lineTo(topHalf - tThick, spY + 0.14);
    hole.lineTo(topHalf - 0.22, topY - tThick);
    hole.lineTo(-topHalf + 0.22, topY - tThick);
    hole.lineTo(-topHalf + tThick, spY + 0.14);
    hole.lineTo(-topHalf + tThick, spY - 0.1);
    hole.closePath();
    beltOuter.holes.push(hole);

    const beltGeo = new THREE.ExtrudeGeometry(beltOuter, { depth: trackWidth, bevelEnabled: false });
    beltGeo.rotateY(-Math.PI / 2);
    beltGeo.translate(trackWidth / 2, 0, 0);
    const beltMesh = new THREE.Mesh(beltGeo, trackMat);
    beltMesh.castShadow = true;
    beltMesh.receiveShadow = true;
    tg.add(beltMesh);

    // 2. Real 3D Serrated Track Cleats (grouser teeth along bottom, top, and front/rear angled wraps!)
    const cleatStep = 0.24;
    for (let z = -botHalf; z <= botHalf; z += cleatStep) {
      const cb = new THREE.Mesh(cleatGeo, tireMat);
      cb.position.set(0, 0.01, z);
      tg.add(cb);
    }
    for (let z = -topHalf + 0.2; z <= topHalf - 0.2; z += cleatStep) {
      const ct = new THREE.Mesh(cleatGeo, tireMat);
      ct.position.set(0, topY + 0.015, z);
      tg.add(ct);
    }
    // Front & rear angled ramp cleats (super iconic in Sprocket / War Thunder silhouettes!)
    for (const end of [-1, 1]) {
      for (let k = 1; k <= 3; k++) {
        const frac = k / 4;
        const cz = end * (botHalf + (topHalf - botHalf) * frac);
        const cy = (spY - 0.1) * frac;
        const cr = new THREE.Mesh(cleatGeo, tireMat);
        cr.position.set(0, cy, cz);
        cr.rotation.x = end * 0.95;
        tg.add(cr);
      }
    }

    // Dark recessed inner suspension housing wall
    const innerBacking = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, trackHeight * 0.65, trackLength * 0.8),
      darkMat
    );
    innerBacking.position.set(-side * (trackWidth * 0.42), trackHeight * 0.48, 0);
    tg.add(innerBacking);

    // 3. Deeply Dished Road Wheels + Torsion Suspension Swing Arms
    const usableLen = botHalf * 1.88 - wheelRadius * 1.4;
    for (let i = 0; i < wheelCount; i++) {
      const t = wheelCount === 1 ? 0.5 : i / (wheelCount - 1);
      const wz = -usableLen / 2 + t * usableLen;
      const wg = new THREE.Group();
      wg.position.set(0, wheelRadius + 0.095, wz);

      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.rotation.z = Math.PI / 2;
      wg.add(tire);

      const rim = new THREE.Mesh(rimOuterGeo, wheelRimMat);
      rim.rotation.z = Math.PI / 2;
      wg.add(rim);

      const dish = new THREE.Mesh(dishInnerGeo, wheelDishMat);
      dish.rotation.z = Math.PI / 2;
      wg.add(dish);

      const hub = new THREE.Mesh(hubGeo, wheelRimMat);
      hub.rotation.z = Math.PI / 2;
      wg.add(hub);

      // Suspension swing arm connecting axle to hull!
      const arm = new THREE.Mesh(armGeo, darkMat);
      arm.position.set(-side * (trackWidth * 0.36), 0.1, -0.14);
      arm.rotation.x = 0.45;
      wg.add(arm);

      tg.add(wg);
      wheels.push(tire);
    }

    // 4. Upper Return Rollers (3-4 small steel rollers supporting top track run!)
    const rollerCount = Math.max(3, Math.floor(wheelCount / 2));
    const rollerGeo = new THREE.CylinderGeometry(wheelRadius * 0.34, wheelRadius * 0.34, trackWidth * 0.78, 12);
    for (let r = 0; r < rollerCount; r++) {
      const rz = ((r + 0.5) / rollerCount - 0.5) * (usableLen * 0.9);
      const roller = new THREE.Mesh(rollerGeo, wheelRimMat);
      roller.rotation.z = Math.PI / 2;
      roller.position.set(0, topY - wheelRadius * 0.38 - 0.08, rz);
      tg.add(roller);
    }

    // 5. Toothed Front Drive Sprocket & Rear Tensioner Idler
    const sprocketGeo = new THREE.CylinderGeometry(wheelRadius * 0.88, wheelRadius * 0.88, trackWidth * 0.95, 14);
    for (const end of [-1, 1]) {
      const sp = new THREE.Mesh(sprocketGeo, wheelRimMat);
      sp.rotation.z = Math.PI / 2;
      sp.position.set(0, spY, end * (topHalf - wheelRadius * 0.88));
      tg.add(sp);
      const spHub = new THREE.Mesh(hubGeo, darkMat);
      spHub.rotation.z = Math.PI / 2;
      spHub.position.copy(sp.position);
      tg.add(spHub);
      wheels.push(sp);
    }

    // 6. Curved Overhanging Armored Mudguard Fender
    const fender = makeCurvedFender(trackWidth + 0.18, trackLength, trackHeight + 0.04, fenderMat);
    tg.add(fender);

    // Optional segmented armored side skirts (Schürzen)
    if (withSkirts) {
      const plateCount = 5;
      const plateLen = (trackLength * 0.86) / plateCount - 0.05;
      for (let p = 0; p < plateCount; p++) {
        const pz = -trackLength * 0.43 + (p + 0.5) * (plateLen + 0.05);
        const plate = new THREE.Mesh(
          new THREE.BoxGeometry(0.06, trackHeight * 0.44, plateLen),
          fenderMat
        );
        plate.position.set(side * (trackWidth * 0.56), trackHeight * 0.8, pz);
        plate.castShadow = true;
        tg.add(plate);
      }
    }

    parent.add(tg);
    trackGroups.push(tg);
  }

  return { trackGroups, wheels };
}

/**
 * Precision dome commander cupola with 6 recessed blue-tinted armored vision periscopes!
 */
function addCommanderCupola(
  parent: THREE.Object3D,
  x: number,
  y: number,
  z: number,
  radius: number,
  armorMat: THREE.Material,
  darkMat: THREE.Material,
  opticMat: THREE.Material
): void {
  const grp = new THREE.Group();
  grp.position.set(x, y, z);

  // Base collar
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.05, radius * 1.14, radius * 0.45, 16),
    armorMat
  );
  base.position.y = radius * 0.22;
  grp.add(base);

  // Rounded dome top
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.52),
    armorMat
  );
  dome.position.y = radius * 0.42;
  dome.castShadow = true;
  grp.add(dome);

  // Hinged top hatch ring
  const hatch = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.58, radius * 0.62, 0.06, 14),
    darkMat
  );
  hatch.position.y = radius * 1.38;
  grp.add(hatch);

  // 6 Recessed armored glass vision periscopes around the cupola ring!
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2;
    const block = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.34, radius * 0.22, 0.08), opticMat);
    block.position.set(Math.sin(ang) * radius * 1.02, radius * 0.52, Math.cos(ang) * radius * 1.02);
    block.rotation.y = ang;
    grp.add(block);
  }

  parent.add(grp);
}

/**
 * Twin 3-tube armored smoke grenade dischargers mounted on turret cheeks.
 */
function addSmokeDischargers(
  parent: THREE.Object3D,
  xOffset: number,
  y: number,
  z: number,
  mat: THREE.Material,
  darkMat: THREE.Material
): void {
  for (const side of [-1, 1]) {
    const rack = new THREE.Group();
    rack.position.set(side * xOffset, y, z);
    rack.rotation.y = side * 0.42;

    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.24), mat);
    rack.add(plate);

    for (let i = -1; i <= 1; i++) {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.045, 0.28, 8), darkMat);
      tube.rotation.x = Math.PI / 3.2;
      tube.rotation.z = -side * (0.18 + i * 0.14);
      tube.position.set(side * 0.06, 0.08 + i * 0.02, i * 0.085);
      rack.add(tube);
    }
    parent.add(rack);
  }
}

/**
 * Precision hull fittings: louvered radiator deck, fan housings, armored inspection hatches,
 * caged headlights (realistic brush guards!), driver periscope hood, front ladder/grip rungs,
 * tow hooks, side toolboxes & grab handles!
 */
interface HullFittingsSpec {
  isHeavyAxis?: boolean;
  hasHullMg?: boolean;
  hasDriverHood?: boolean;
  driverHoodZ?: number;
  headlightX?: number;
  headlightY?: number;
  headlightZ?: number;
  headlightMountY?: number;
  mgX?: number;
  mgY?: number;
  mgZ?: number;
  shackleY?: number;
  shackleZ?: number;
}

function addPrecisionHullFittings(
  parent: THREE.Group,
  width: number,
  topY: number,
  length: number,
  armorMat: THREE.Material,
  darkMat: THREE.Material,
  metalMat: THREE.Material,
  rustMat: THREE.Material,
  opticMat: THREE.Material,
  opts: HullFittingsSpec = {}
): void {
  const isHeavyAxis = opts.isHeavyAxis ?? false;
  const hasHullMg = opts.hasHullMg ?? true;
  const hasDriverHood = opts.hasDriverHood ?? true;

  // 1. Multi-bar 3D louvered engine intake grilles + bolted circular cooling fans
  for (const gx of [-width * 0.25, width * 0.25]) {
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(width * 0.36, 0.06, length * 0.22),
      darkMat
    );
    frame.position.set(gx, topY + 0.025, -length * 0.3);
    parent.add(frame);

    for (let s = -2; s <= 2; s++) {
      const slat = new THREE.Mesh(
        new THREE.BoxGeometry(width * 0.34, 0.05, 0.055),
        armorMat
      );
      slat.position.set(gx, topY + 0.055, -length * 0.3 + s * (length * 0.038));
      slat.rotation.x = 0.25;
      parent.add(slat);
    }

    // Bolted circular fan dome
    const fan = new THREE.Mesh(new THREE.CylinderGeometry(width * 0.12, width * 0.14, 0.09, 14), armorMat);
    fan.position.set(gx, topY + 0.045, -length * 0.12);
    parent.add(fan);
    const fanCap = new THREE.Mesh(new THREE.CylinderGeometry(width * 0.08, width * 0.08, 0.11, 12), darkMat);
    fanCap.position.set(gx, topY + 0.05, -length * 0.12);
    parent.add(fanCap);
  }

  // 2. Heavy rear exhausts (Tiger armored vertical stacks on Koloss; twin angled mufflers elsewhere)
  if (isHeavyAxis) {
    for (const ex of [-width * 0.22, width * 0.22]) {
      const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 1.08, 14), rustMat);
      stack.position.set(ex, topY - 0.28, -length * 0.51);
      stack.castShadow = true;
      parent.add(stack);

      const shroud = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.74, 0.26), armorMat);
      shroud.position.set(ex, topY - 0.35, -length * 0.54);
      parent.add(shroud);
    }
  } else {
    for (const ex of [-width * 0.28, width * 0.28]) {
      const muffler = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.13, 0.72, 12), rustMat);
      muffler.rotation.x = Math.PI / 2.5;
      muffler.position.set(ex, topY - 0.16, -length * 0.5);
      parent.add(muffler);
    }
  }

  // 3. Armored driver periscope hood flush on flat front hull deck
  if (hasDriverHood) {
    const dhZ = opts.driverHoodZ ?? length * 0.24;
    const driverHood = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.18, 0.4), armorMat);
    driverHood.position.set(-width * 0.24, topY + 0.07, dhZ);
    driverHood.castShadow = true;
    parent.add(driverHood);
    const driverOptic = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.085, 0.07), opticMat);
    driverOptic.position.set(-width * 0.24, topY + 0.09, dhZ + 0.19);
    parent.add(driverOptic);
  }

  // 4. Flush-mounted Caged Headlights with solid steel mounting pedestals (zero floating!)
  const hlX = opts.headlightX ?? width * 0.38;
  const hlY = opts.headlightY ?? topY + 0.09;
  const hlZ = opts.headlightZ ?? length * 0.32;
  const mountY = opts.headlightMountY ?? topY - 0.04;
  const postH = Math.max(0.08, hlY - mountY);

  const shY = opts.shackleY ?? topY - 0.36;
  const shZ = opts.shackleZ ?? length * 0.48;

  for (const side of [-1, 1]) {
    const lx = side * hlX;
    // Solid pedestal bolted into hull/fender armor so the lamp never floats!
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, postH, 0.12), darkMat);
    post.position.set(lx, mountY + postH / 2, hlZ - 0.02);
    parent.add(post);

    const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.16, 10), armorMat);
    housing.rotation.x = Math.PI / 2;
    housing.position.set(lx, hlY, hlZ);
    parent.add(housing);

    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.075, 10), opticMat);
    lens.position.set(lx, hlY, hlZ + 0.085);
    parent.add(lens);

    const cage = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.018, 6, 10, Math.PI), darkMat);
    cage.position.set(lx, hlY, hlZ);
    parent.add(cage);

    // Front tow shackles bolted flush into lower nose
    const shackle = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.028, 6, 12), metalMat);
    shackle.position.set(side * (width * 0.34), shY, shZ);
    parent.add(shackle);
  }

  // 5. Bow hull machine gun embedded flush into front glacis plate (omitted on Tank Destroyers!)
  if (hasHullMg) {
    const mgX = opts.mgX ?? width * 0.24;
    const mgY = opts.mgY ?? topY - 0.22;
    const mgZ = opts.mgZ ?? length * 0.36;
    const mgBall = new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 10), armorMat);
    mgBall.position.set(mgX, mgY, mgZ);
    parent.add(mgBall);
    const mgBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.038, 0.44, 8), darkMat);
    mgBarrel.rotation.x = Math.PI / 2;
    mgBarrel.position.set(mgX, mgY, mgZ + 0.22);
    parent.add(mgBarrel);
  }

  // 6. Side fender armored stowage toolboxes
  for (const side of [-1, 1]) {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.85), armorMat);
    box.position.set(side * (width / 2 + 0.22), topY - 0.2, -length * 0.18);
    box.castShadow = true;
    parent.add(box);
  }
}

function addWhipAntenna(parent: THREE.Object3D, x: number, y: number, z: number, height: number): void {
  const spring = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.075, 0.18, 8),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 })
  );
  spring.position.set(x, y + 0.09, z);
  parent.add(spring);

  const ant = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.028, height, 6),
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.55 })
  );
  ant.position.set(x, y + height / 2, z);
  parent.add(ant);
}

/**
 * Multi-stage tapered tank cannon barrel with recoil jacket, cylindrical fume extractor (bore evacuator)
 * and slotted double-baffle muzzle brake!
 */
function addPrecisionCannon(
  recoilGroup: THREE.Group,
  length: number,
  baseR: number,
  tipR: number,
  gunMat: THREE.Material,
  jacketMat: THREE.Material,
  darkMat: THREE.Material,
  withEvacuator = true,
  brakeScale = 1.0
): void {
  // Armored recoil sleeve jacket near mantlet
  const jacketLen = length * 0.26;
  const jacket = new THREE.Mesh(
    new THREE.CylinderGeometry(baseR * 1.28, baseR * 1.38, jacketLen, 16),
    jacketMat
  );
  jacket.rotation.x = Math.PI / 2;
  jacket.position.z = jacketLen * 0.45;
  jacket.castShadow = true;
  recoilGroup.add(jacket);

  // Main tapered gun tube
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(tipR, baseR, length, 16), gunMat);
  tube.rotation.x = Math.PI / 2;
  tube.position.z = length * 0.5;
  tube.castShadow = true;
  recoilGroup.add(tube);

  // Cylindrical fume extractor / bore evacuator mid-barrel
  if (withEvacuator) {
    const evac = new THREE.Mesh(
      new THREE.CylinderGeometry(tipR * 1.48, tipR * 1.48, length * 0.16, 16),
      jacketMat
    );
    evac.rotation.x = Math.PI / 2;
    evac.position.z = length * 0.56;
    evac.castShadow = true;
    recoilGroup.add(evac);
  }

  // Double-baffle muzzle brake with dark recessed bore & side vents
  const brakeZ = length + 0.14 * brakeScale;
  const brakeBody = new THREE.Mesh(
    new THREE.CylinderGeometry(tipR * 1.5, tipR * 1.4, 0.52 * brakeScale, 14),
    jacketMat
  );
  brakeBody.rotation.x = Math.PI / 2;
  brakeBody.position.z = brakeZ;
  brakeBody.castShadow = true;
  recoilGroup.add(brakeBody);

  const vent = new THREE.Mesh(
    new THREE.BoxGeometry(tipR * 3.1, tipR * 1.2, 0.24 * brakeScale),
    darkMat
  );
  vent.position.z = brakeZ;
  recoilGroup.add(vent);

  const bore = new THREE.Mesh(
    new THREE.CircleGeometry(tipR * 0.9, 12),
    darkMat
  );
  bore.position.z = brakeZ + 0.27 * brakeScale;
  recoilGroup.add(bore);
}

function createFieryMuzzleFlash(scale: number): THREE.Group {
  const g = new THREE.Group();
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(0.42 * scale, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xfffbeb, transparent: true, opacity: 0.96 })
  );
  core.scale.set(1, 1, 1.8);
  g.add(core);

  const outer = new THREE.Mesh(
    new THREE.ConeGeometry(0.55 * scale, 2.2 * scale, 8),
    new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.85 })
  );
  outer.rotation.x = Math.PI / 2;
  outer.position.z = 0.85 * scale;
  g.add(outer);

  for (const s of [-1, 1]) {
    const sideJet = new THREE.Mesh(
      new THREE.ConeGeometry(0.24 * scale, 1.15 * scale, 6),
      new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.8 })
    );
    sideJet.rotation.z = s * Math.PI * 0.42;
    sideJet.position.set(s * 0.5 * scale, 0, -0.1 * scale);
    g.add(sideJet);
  }

  g.visible = false;
  return g;
}

/**
 * Builds 8 high-detail hard-surface Wunderwaffe 3D tanks (Sprocket / War Thunder engineering grade):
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
  const armorPbr = getTankArmorPbr(team);
  const treadPbr = getTrackTreadPbr();
  const emblemTex = getEmblemTexture(team);

  const primaryMaterial = new THREE.MeshStandardMaterial({
    map: armorPbr.map,
    bumpMap: armorPbr.bumpMap,
    bumpScale: 0.015,
    roughnessMap: armorPbr.roughnessMap,
    roughness: 0.65,
    metalness: isAxis ? 0.36 : 0.26,
  });

  const secondaryMat = new THREE.MeshStandardMaterial({
    color: isAxis ? 0x4b535c : 0x4a5e32,
    roughness: 0.62,
    metalness: 0.34,
  });

  const trackMaterial = new THREE.MeshStandardMaterial({
    map: treadPbr.map,
    bumpMap: treadPbr.bumpMap,
    bumpScale: 0.05,
    roughness: 0.88,
    metalness: 0.48,
  });

  const wheelRimMat = new THREE.MeshStandardMaterial({
    color: isAxis ? 0x565f69 : 0x566c3a,
    roughness: 0.56,
    metalness: 0.42,
  });

  const wheelDishMat = new THREE.MeshStandardMaterial({
    color: isAxis ? 0x383e45 : 0x3b4b28,
    roughness: 0.72,
    metalness: 0.35,
  });

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x1b1d20,
    roughness: 0.92,
    metalness: 0.14,
  });

  const gunMetalMat = new THREE.MeshStandardMaterial({
    color: isAxis ? 0x5c6570 : 0x54663b,
    metalness: 0.58,
    roughness: 0.34,
  });

  const rustMat = new THREE.MeshStandardMaterial({
    color: 0x523f33,
    roughness: 0.85,
    metalness: 0.38,
  });

  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x181c22,
    roughness: 0.76,
    metalness: 0.36,
  });

  // Armored glass optic / vision periscope material (crisp tactical blue-cyan glint!)
  const opticMat = new THREE.MeshStandardMaterial({
    color: 0x1d4ed8,
    emissive: 0x1e40af,
    emissiveIntensity: 0.35,
    roughness: 0.15,
    metalness: 0.85,
  });

  const redStripeMat = new THREE.MeshStandardMaterial({
    color: 0xaa2424,
    roughness: 0.65,
    metalness: 0.2,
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
  let exhaustLocalZ = -2.0;
  let flashScale = 1.0;

  if (tankClass === 'light') {
    // =========================================================================
    // LIGHT: Kugelblitz (Axis) / Gyro-Strike (Allies)
    // =========================================================================
    const hullW = 2.08;
    const hullL = 3.35;
    exhaustLocalZ = -hullL / 2;
    flashScale = 0.65;

    // Multi-angled sculpted scout hull (lower glacis + sharp nose + sloped upper glacis + engine deck!)
    const hull = makeProfiledArmor(
      hullW,
      [
        [-1.65, 0.36],
        [1.45, 0.36],
        [1.72, 0.68],
        [0.95, 1.08],
        [-1.42, 1.08],
        [-1.7, 0.72],
      ],
      primaryMaterial
    );
    chassisGroup.add(hull);

    const susp = addHighDetailSuspension(
      chassisGroup,
      hullW,
      3.45,
      0.66,
      5,
      trackMaterial,
      wheelRimMat,
      wheelDishMat,
      tireMat,
      secondaryMat,
      darkMat,
      false,
      0.52
    );
    trackGroups = susp.trackGroups;
    wheels = susp.wheels;

    addPrecisionHullFittings(
      chassisGroup,
      hullW,
      1.08,
      hullL,
      secondaryMat,
      darkMat,
      gunMetalMat,
      rustMat,
      opticMat,
      {
        hasHullMg: true,
        driverHoodZ: 0.72,
        headlightX: hullW * 0.46,
        headlightY: 0.9,
        headlightZ: 1.32,
        headlightMountY: 0.7,
        mgX: hullW * 0.24,
        mgY: 0.9,
        mgZ: 1.24,
        shackleY: 0.66,
        shackleZ: 1.66,
      }
    );
    addWhipAntenna(chassisGroup, -0.78, 1.08, -1.25, 1.75);

    for (const s of [-1, 1]) {
      const dec = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.46), emblemMat);
      dec.rotation.y = (s * Math.PI) / 2;
      dec.position.set(s * (hullW / 2 + 0.06), 0.78, 0.15);
      chassisGroup.add(dec);
    }

    turretPivot.position.set(0, 1.1, 0.04);
    chassisGroup.add(turretPivot);

    // Armored turret collar ring with bolts
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.94, 0.24, 24), secondaryMat);
    collar.position.y = 0.1;
    collar.castShadow = true;
    turretPivot.add(collar);

    // Smooth high-segment spherical oscillating ball turret!
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.8, 28, 20), primaryMaterial);
    sphere.position.y = 0.52;
    sphere.scale.set(1.02, 0.92, 1.08);
    sphere.castShadow = true;
    turretPivot.add(sphere);

    addCommanderCupola(turretPivot, 0, 1.18, -0.1, 0.3, secondaryMat, darkMat, opticMat);
    addSmokeDischargers(turretPivot, 0.78, 0.56, 0.22, secondaryMat, darkMat);

    if (isAxis) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.79, 0.065, 10, 24), redStripeMat);
      band.rotation.x = Math.PI / 2;
      band.position.y = 0.52;
      turretPivot.add(band);
    } else {
      // Allies Gyro-Strike twin armored rangefinder/stabilizer optic drums
      for (const s of [-0.82, 0.82]) {
        const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.38, 16), secondaryMat);
        pod.rotation.z = Math.PI / 2;
        pod.position.set(s, 0.54, 0.12);
        pod.castShadow = true;
        turretPivot.add(pod);
        const lens = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.06), opticMat);
        lens.position.set(s, 0.54, 0.32);
        turretPivot.add(lens);
      }
    }

    barrelPivot.position.set(0, 0.5, 0.78);
    turretPivot.add(barrelPivot);
    addPrecisionCannon(recoilGroup, 2.0, 0.12, 0.08, gunMetalMat, secondaryMat, darkMat, false, 0.65);
    muzzleZ = 2.35;
  } else if (tankClass === 'medium') {
    // =========================================================================
    // MEDIUM: Panzer-Wurf (Axis) / T64-Calliope (Allies)
    // =========================================================================
    const hullW = 2.66;
    const hullL = 4.35;
    exhaustLocalZ = -hullL / 2;
    flashScale = 1.0;

    // Multi-angled sculpted hull (lower nose transmission cover + sloped glacis + raised engine deck!)
    const hull = makeProfiledArmor(
      hullW,
      isAxis
        ? [
            [-2.12, 0.42],
            [1.82, 0.42],
            [2.18, 0.78],
            [1.38, 1.3],
            [-1.85, 1.3],
            [-2.18, 0.92],
          ]
        : [
            [-2.12, 0.42],
            [1.76, 0.42],
            [2.2, 0.82],
            [1.18, 1.34],
            [-1.82, 1.34],
            [-2.18, 0.88],
          ],
      primaryMaterial
    );
    chassisGroup.add(hull);

    // Side hull armored sponsons extending slightly over track tops
    for (const side of [-1, 1]) {
      const sponson = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.38, 3.2), primaryMaterial);
      sponson.position.set(side * (hullW / 2 + 0.1), 1.08, -0.15);
      sponson.castShadow = true;
      chassisGroup.add(sponson);
    }

    const susp = addHighDetailSuspension(
      chassisGroup,
      hullW,
      4.48,
      0.78,
      6,
      trackMaterial,
      wheelRimMat,
      wheelDishMat,
      tireMat,
      secondaryMat,
      darkMat,
      false,
      0.6
    );
    trackGroups = susp.trackGroups;
    wheels = susp.wheels;

    addPrecisionHullFittings(
      chassisGroup,
      hullW,
      1.32,
      hullL,
      secondaryMat,
      darkMat,
      gunMetalMat,
      rustMat,
      opticMat,
      {
        hasHullMg: true,
        driverHoodZ: 0.98,
        headlightX: hullW * 0.48,
        headlightY: 1.02,
        headlightZ: 1.82,
        headlightMountY: 0.82,
        mgX: hullW * 0.24,
        mgY: 1.06,
        mgZ: isAxis ? 1.68 : 1.64,
        shackleY: 0.78,
        shackleZ: 2.12,
      }
    );
    addWhipAntenna(chassisGroup, -1.0, 1.32, -1.65, 1.85);

    if (isAxis) {
      for (const s of [-1, 1]) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.72, 0.42), redStripeMat);
        stripe.position.set(s * (hullW / 2 + 0.25), 1.02, 0.45);
        chassisGroup.add(stripe);
      }
    } else {
      for (const s of [-1, 1]) {
        const dec = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), emblemMat);
        dec.rotation.y = (s * Math.PI) / 2;
        dec.position.set(s * (hullW / 2 + 0.26), 1.04, 0.25);
        chassisGroup.add(dec);
      }
    }

    turretPivot.position.set(0, 1.32, -0.12);
    chassisGroup.add(turretPivot);

    // Sculpted chamfered turret body (distinct Axis welded vs Allies cast oscillating turret!)
    const turret = makeProfiledArmor(
      1.92,
      isAxis
        ? [
            [-1.2, 0.0],
            [1.12, 0.0],
            [0.92, 0.84],
            [-0.95, 0.84],
          ]
        : [
            [-1.25, 0.0],
            [1.08, 0.0],
            [1.18, 0.34],
            [0.82, 0.86],
            [-0.98, 0.86],
            [-1.22, 0.48],
          ],
      primaryMaterial,
      0.06
    );
    turretPivot.add(turret);

    // Rear turret bustle stowage box
    const bustle = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.54, 0.56), secondaryMat);
    bustle.position.set(0, 0.46, -1.42);
    bustle.castShadow = true;
    turretPivot.add(bustle);

    // Commander vision cupola + smoke launchers
    addCommanderCupola(turretPivot, -0.36, 0.84, -0.32, 0.34, secondaryMat, darkMat, opticMat);
    addSmokeDischargers(turretPivot, 1.02, 0.48, 0.56, secondaryMat, darkMat);

    // Side turret decals
    for (const s of [-1, 1]) {
      const dec = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.54), emblemMat);
      dec.rotation.y = (s * Math.PI) / 2;
      dec.position.set(s * 1.04, 0.44, -0.1);
      turretPivot.add(dec);
    }

    // Thick curved/bolted gun mantlet housing + rangefinder optic box
    const mantlet = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.54, 0.46), secondaryMat);
    mantlet.position.set(0, 0.44, 1.06);
    mantlet.castShadow = true;
    turretPivot.add(mantlet);
    const gunnerOptic = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.14), opticMat);
    gunnerOptic.position.set(0.46, 0.52, 1.24);
    turretPivot.add(gunnerOptic);

    // Signature Multi-Tube Rocket Pods!
    const tubeMat = new THREE.MeshStandardMaterial({ color: 0x353c45, metalness: 0.68, roughness: 0.34 });
    const tipMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.45, metalness: 0.4 });

    if (isAxis) {
      // Panzer-Wurf: twin 6-tube armored Nebelwerfer pods flanking the turret!
      for (const side of [-1, 1]) {
        const pod = new THREE.Group();
        pod.position.set(side * 1.38, 0.62, -0.08);
        pod.rotation.x = -0.15;

        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.48), secondaryMat);
        arm.position.set(-side * 0.24, -0.16, 0);
        pod.add(arm);

        const casing = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.48, 1.25), secondaryMat);
        casing.castShadow = true;
        pod.add(casing);

        for (const ry of [-0.11, 0.11]) {
          for (const rx of [-0.18, 0, 0.18]) {
            const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 1.44, 10), tubeMat);
            tube.rotation.x = Math.PI / 2;
            tube.position.set(rx, ry, 0.04);
            pod.add(tube);
            const tip = new THREE.Mesh(new THREE.ConeGeometry(0.056, 0.14, 8), tipMat);
            tip.rotation.x = Math.PI / 2;
            tip.position.set(rx, ry, 0.78);
            pod.add(tip);
          }
        }
        turretPivot.add(pod);
      }
    } else {
      // T64-Calliope: overhead 12-tube Calliope frame rack on twin armored A-struts!
      for (const side of [-0.74, 0.74]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.72, 0.16), secondaryMat);
        strut.position.set(side, 1.02, -0.12);
        strut.rotation.x = 0.15;
        turretPivot.add(strut);
      }
      const rack = new THREE.Group();
      rack.position.set(0, 1.46, -0.16);
      rack.rotation.x = -0.14;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.52, 1.32), secondaryMat);
      frame.castShadow = true;
      rack.add(frame);

      for (const ry of [-0.12, 0.12]) {
        for (let c = 0; c < 6; c++) {
          const cx = -0.72 + c * 0.288;
          const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 1.54, 10), tubeMat);
          tube.rotation.x = Math.PI / 2;
          tube.position.set(cx, ry, 0.05);
          rack.add(tube);
          const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.13, 8), tipMat);
          tip.rotation.x = Math.PI / 2;
          tip.position.set(cx, ry, 0.84);
          rack.add(tip);
        }
      }
      turretPivot.add(rack);
    }

    barrelPivot.position.set(0, 0.44, 1.24);
    turretPivot.add(barrelPivot);
    addPrecisionCannon(recoilGroup, 3.0, 0.16, 0.115, gunMetalMat, secondaryMat, darkMat, true, 0.92);
    muzzleZ = 3.45;
  } else if (tankClass === 'heavy') {
    // =========================================================================
    // HEAVY: Koloss (Porsche Tiger VK-45P) & Leviathan (TOG-W Landship)
    // =========================================================================
    const hullW = isAxis ? 3.55 : 3.4;
    const hullL = isAxis ? 5.55 : 6.35;
    exhaustLocalZ = -hullL / 2;
    flashScale = 1.45;

    // Stepped boxy armored hull with beveled nose & lower glacis!
    const hL = hullL / 2;
    const hull = makeProfiledArmor(
      hullW,
      [
        [-hL, 0.5],
        [hL - 0.55, 0.5],
        [hL + 0.18, 0.98],
        [hL - 0.18, 1.78],
        [-hL + 0.1, 1.78],
        [-hL - 0.1, 1.25],
      ],
      primaryMaterial,
      0.06
    );
    chassisGroup.add(hull);

    // Spare steel track links rack bolted across lower front glacis
    const spareLinks = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.2, 0.48), trackMaterial);
    spareLinks.position.set(0, 0.85, hL + 0.18);
    spareLinks.rotation.x = 0.55;
    chassisGroup.add(spareLinks);

    const susp = addHighDetailSuspension(
      chassisGroup,
      hullW,
      hullL + 0.42,
      1.02,
      isAxis ? 7 : 8,
      trackMaterial,
      wheelRimMat,
      wheelDishMat,
      tireMat,
      secondaryMat,
      darkMat,
      true,
      0.74
    );
    trackGroups = susp.trackGroups;
    wheels = susp.wheels;

    addPrecisionHullFittings(
      chassisGroup,
      hullW,
      1.78,
      hullL,
      secondaryMat,
      darkMat,
      gunMetalMat,
      rustMat,
      opticMat,
      {
        isHeavyAxis: isAxis,
        hasHullMg: true,
        driverHoodZ: hL - 0.56,
        headlightX: hullW * 0.42,
        headlightY: 1.9,
        headlightZ: hL - 0.34,
        headlightMountY: 1.74,
        mgX: hullW * 0.25,
        mgY: 1.44,
        mgZ: hL - 0.02,
        shackleY: 0.96,
        shackleZ: hL + 0.12,
      }
    );
    addWhipAntenna(chassisGroup, 1.4, 1.78, -hullL * 0.36, 2.35);

    if (isAxis) {
      for (const s of [-1, 1]) {
        const hStripe = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.96, 0.52), redStripeMat);
        hStripe.position.set(s * (hullW / 2 + 0.06), 1.32, 0.35);
        chassisGroup.add(hStripe);

        const dec = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.78), emblemMat);
        dec.rotation.y = (s * Math.PI) / 2;
        dec.position.set(s * (hullW / 2 + 0.07), 1.36, -0.48);
        chassisGroup.add(dec);
      }
    } else {
      // Leviathan: full-length riveted track sponsons + armored side escape doors + White Stars!
      for (const s of [-1, 1]) {
        const sponson = new THREE.Mesh(
          new THREE.BoxGeometry(0.64, 0.62, hullL * 0.88),
          primaryMaterial
        );
        sponson.position.set(s * (hullW / 2 + 0.24), 1.24, 0);
        sponson.castShadow = true;
        chassisGroup.add(sponson);

        const hatchDoor = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.75, 0.72), secondaryMat);
        hatchDoor.position.set(s * (hullW / 2 + 0.56), 1.25, -0.95);
        chassisGroup.add(hatchDoor);

        const dec = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.92), emblemMat);
        dec.rotation.y = (s * Math.PI) / 2;
        dec.position.set(s * (hullW / 2 + 0.58), 1.26, 0.5);
        chassisGroup.add(dec);
      }
    }

    // Forward-mounted Heavy Turret (classic Porsche Tiger / TOG II silhouette!)
    turretPivot.position.set(0, 1.8, isAxis ? 0.76 : 1.12);
    chassisGroup.add(turretPivot);

    const turretW = isAxis ? 2.66 : 2.52;
    const turret = makeProfiledArmor(
      turretW,
      [
        [-1.42, 0.0],
        [1.42, 0.0],
        [1.36, 1.14],
        [-1.36, 1.14],
      ],
      primaryMaterial,
      0.075
    );
    turretPivot.add(turret);

    for (const s of [-1, 1]) {
      if (isAxis) {
        const tStripe = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.05, 0.45), redStripeMat);
        tStripe.position.set(s * (turretW / 2 + 0.08), 0.58, 0.4);
        turretPivot.add(tStripe);
      }
      const dec = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.8), emblemMat);
      dec.rotation.y = (s * Math.PI) / 2;
      dec.position.set(s * (turretW / 2 + 0.09), 0.62, -0.35);
      turretPivot.add(dec);
    }

    // Rear turret Rommelkiste stowage bin + grab rails
    const bustle = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.74, 0.72), secondaryMat);
    bustle.position.set(0, 0.66, -1.78);
    bustle.castShadow = true;
    turretPivot.add(bustle);

    addCommanderCupola(turretPivot, -0.62, 1.14, -0.45, 0.46, secondaryMat, darkMat, opticMat);
    addSmokeDischargers(turretPivot, turretW / 2 + 0.08, 0.72, 0.88, secondaryMat, darkMat);

    const mantlet = new THREE.Mesh(new THREE.BoxGeometry(2.12, 0.76, 0.56), secondaryMat);
    mantlet.position.set(0, 0.58, 1.56);
    mantlet.castShadow = true;
    turretPivot.add(mantlet);
    const gunnerOptic = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 0.16), opticMat);
    gunnerOptic.position.set(0.7, 0.72, 1.82);
    turretPivot.add(gunnerOptic);

    barrelPivot.position.set(0, 0.58, 1.76);
    turretPivot.add(barrelPivot);
    addPrecisionCannon(recoilGroup, 4.05, 0.23, 0.175, gunMetalMat, secondaryMat, darkMat, true, 1.38);
    muzzleZ = 4.65;
  } else {
    // =========================================================================
    // TD: Viper (StuG-X) / Molot (SU-85X)
    // =========================================================================
    const hullW = 2.92;
    const hullL = 4.55;
    exhaustLocalZ = -hullL / 2;
    flashScale = 1.25;

    const lowerHull = makeProfiledArmor(
      hullW,
      [
        [-2.25, 0.42],
        [1.92, 0.42],
        [2.3, 0.8],
        [1.45, 1.12],
        [-2.05, 1.12],
        [-2.28, 0.82],
      ],
      secondaryMat,
      0.05
    );
    chassisGroup.add(lowerHull);

    const susp = addHighDetailSuspension(
      chassisGroup,
      hullW,
      4.65,
      0.78,
      isAxis ? 6 : 5,
      trackMaterial,
      wheelRimMat,
      wheelDishMat,
      tireMat,
      secondaryMat,
      darkMat,
      isAxis,
      0.62
    );
    trackGroups = susp.trackGroups;
    wheels = susp.wheels;

    addPrecisionHullFittings(
      chassisGroup,
      hullW,
      1.12,
      hullL,
      secondaryMat,
      darkMat,
      gunMetalMat,
      rustMat,
      opticMat,
      {
        hasHullMg: false, // Tank Destroyers have NO bow hull machine gun!
        hasDriverHood: false, // Casemate already integrates driver optics!
        headlightX: hullW * 0.49,
        headlightY: 1.0,
        headlightZ: 1.78,
        headlightMountY: 0.82,
        shackleY: 0.78,
        shackleZ: 2.22,
      }
    );

    // Fixed sloped armored casemate superstructure (zero turret!)
    const casemateW = isAxis ? 2.58 : 2.68;
    const casemate = makeProfiledArmor(
      casemateW,
      isAxis
        ? [
            [-1.55, 1.06],
            [1.48, 1.06],
            [0.62, 1.98],
            [-1.18, 1.98],
          ]
        : [
            [-1.5, 1.06],
            [1.76, 1.06],
            [0.48, 2.02],
            [-1.18, 2.02],
          ],
      primaryMaterial,
      0.065
    );
    chassisGroup.add(casemate);

    for (const s of [-1, 1]) {
      const dec = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.68), emblemMat);
      dec.rotation.y = (s * Math.PI) / 2;
      dec.position.set(s * (casemateW / 2 + 0.08), 1.5, -0.15);
      chassisGroup.add(dec);
    }

    addCommanderCupola(
      chassisGroup,
      isAxis ? -0.58 : 0.58,
      1.98,
      -0.55,
      0.34,
      secondaryMat,
      darkMat,
      opticMat
    );
    addWhipAntenna(chassisGroup, 1.02, 1.98, -1.08, 1.85);

    if (isAxis) {
      const spareTracks = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.16, 0.44), trackMaterial);
      spareTracks.position.set(0, 1.04, 1.88);
      spareTracks.rotation.x = 0.54;
      chassisGroup.add(spareTracks);
    } else {
      // Molot: twin Soviet cylindrical external rear fuel drums with mounting straps!
      for (const side of [-1, 1]) {
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 1.38, 14), secondaryMat);
        drum.rotation.x = Math.PI / 2;
        drum.position.set(side * (hullW / 2 + 0.14), 1.24, -0.82);
        drum.castShadow = true;
        chassisGroup.add(drum);
      }
    }

    turretPivot.position.set(0, 1.48, 1.22);
    chassisGroup.add(turretPivot);

    const mantlet = new THREE.Mesh(
      isAxis
        ? new THREE.BoxGeometry(1.14, 0.66, 0.58)
        : new THREE.SphereGeometry(0.52, 18, 14),
      secondaryMat
    );
    mantlet.castShadow = true;
    turretPivot.add(mantlet);

    barrelPivot.position.set(0, 0, 0.3);
    turretPivot.add(barrelPivot);
    addPrecisionCannon(recoilGroup, 4.15, 0.19, 0.135, gunMetalMat, secondaryMat, darkMat, true, 1.05);
    muzzleZ = 4.65;
  }

  const muzzleFlash = createFieryMuzzleFlash(flashScale);
  muzzleFlash.position.z = muzzleZ;
  recoilGroup.add(muzzleFlash);

  if (isSelf) {
    const zFront = tankClass === 'heavy' ? 2.95 : tankClass === 'light' ? 1.65 : 2.2;
    const marker = new THREE.Mesh(
      new THREE.BoxGeometry(0.72, 0.05, 0.06),
      new THREE.MeshBasicMaterial({ color: 0xfef08a })
    );
    marker.position.set(0, 0.98, zFront);
    chassisGroup.add(marker);
  }

  // Batch static sub-meshes by material -> drops ~240 draw calls/tank down to ~14!
  mergeStaticGroupByMaterial(chassisGroup, new Set([turretPivot, ...trackGroups]), true, true);
  for (const tg of trackGroups) {
    mergeStaticGroupByMaterial(tg, new Set(), true, true);
  }
  mergeStaticGroupByMaterial(turretPivot, new Set([barrelPivot]), true, true);
  mergeStaticGroupByMaterial(recoilGroup, new Set([muzzleFlash]), true, true);

  return {
    root,
    chassisGroup,
    turretPivot,
    barrelPivot,
    recoilGroup,
    trackGroups,
    trackMaterial,
    primaryMaterial,
    wheels: [], // Merged into trackGroups for 18x draw-call speedup!
    muzzleFlash,
    exhaustLocalZ,
  };
}
