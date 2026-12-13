import * as THREE from 'three';
import { MAPS, type MapBiome, type MapId, type Team } from '@irongrid/shared';

export interface PbrMaterialMaps {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

const pbrCache = new Map<string, PbrMaterialMaps>();
const texCache = new Map<string, THREE.CanvasTexture>();

function finalizeTex(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  return tex;
}

/**
 * Generates a procedural PMREM environment texture (overcast European sky + sunlit horizon + muddy earth bounce)
 * so all MeshStandardMaterial tank steel, gun barrels, and wet puddles reflect realistic soft lighting!
 */
export function createBattlefieldEnvMap(
  renderer: THREE.WebGLRenderer,
  biome: MapBiome | boolean
): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const resolvedBiome: MapBiome =
    typeof biome === 'boolean' ? (biome ? 'valley' : 'industrial') : biome;

  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  if (resolvedBiome === 'desert') {
    grad.addColorStop(0.0, '#4674a6');
    grad.addColorStop(0.32, '#9ec2d4');
    grad.addColorStop(0.49, '#f6d69d');
    grad.addColorStop(0.52, '#a37b4b');
    grad.addColorStop(1.0, '#5a3f22');
  } else if (resolvedBiome === 'winter') {
    grad.addColorStop(0.0, '#55708a');
    grad.addColorStop(0.34, '#a6bccf');
    grad.addColorStop(0.49, '#e5eff7');
    grad.addColorStop(0.52, '#b9cad8');
    grad.addColorStop(1.0, '#4c5c6b');
  } else if (resolvedBiome === 'autumn_village') {
    grad.addColorStop(0.0, '#4c5362');
    grad.addColorStop(0.32, '#8b8378');
    grad.addColorStop(0.49, '#e0b382');
    grad.addColorStop(0.52, '#644a34');
    grad.addColorStop(1.0, '#2c221b');
  } else if (resolvedBiome === 'river') {
    grad.addColorStop(0.0, '#456f96');
    grad.addColorStop(0.32, '#8bb3c9');
    grad.addColorStop(0.49, '#e6dfc7');
    grad.addColorStop(0.52, '#4f6246');
    grad.addColorStop(1.0, '#213029');
  } else if (resolvedBiome === 'valley') {
    grad.addColorStop(0.0, '#627c96');
    grad.addColorStop(0.32, '#9db1bd');
    grad.addColorStop(0.49, '#e7d7bc');
    grad.addColorStop(0.52, '#6b5f4a');
    grad.addColorStop(1.0, '#2e2920');
  } else {
    grad.addColorStop(0.0, '#3a4f69');
    grad.addColorStop(0.35, '#728395');
    grad.addColorStop(0.49, '#d6b692');
    grad.addColorStop(0.52, '#4a463f');
    grad.addColorStop(1.0, '#1e2228');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Soft bright sun reflection hotspot
  const sun = ctx.createRadialGradient(340, 82, 4, 340, 82, 70);
  sun.addColorStop(0, 'rgba(255, 248, 224, 1)');
  sun.addColorStop(0.4, 'rgba(255, 232, 180, 0.5)');
  sun.addColorStop(1, 'rgba(255, 232, 180, 0)');
  ctx.fillStyle = sun;
  ctx.fillRect(260, 12, 160, 140);

  const srcTex = new THREE.CanvasTexture(canvas);
  srcTex.mapping = THREE.EquirectangularReflectionMapping;
  srcTex.colorSpace = THREE.SRGBColorSpace;

  const rt = pmrem.fromEquirectangular(srcTex);
  srcTex.dispose();
  pmrem.dispose();
  return rt.texture;
}

/**
 * 512x512 Weathered Rolled-Homogeneous-Armor PBR set (Albedo + Bump + Roughness).
 */
export function getTankArmorPbr(team: Team): PbrMaterialMaps {
  const key = `tank-armor-pbr-${team}`;
  const cached = pbrCache.get(key);
  if (cached) return cached;

  const S = 512;
  const albedoC = document.createElement('canvas');
  const bumpC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  albedoC.width = bumpC.width = roughC.width = S;
  albedoC.height = bumpC.height = roughC.height = S;

  const a = albedoC.getContext('2d')!;
  const b = bumpC.getContext('2d')!;
  const r = roughC.getContext('2d')!;

  const isAxis = team === 'axis';
  // Authentic Dunkelgrau Panzer steel vs US/Soviet Olive Drab
  a.fillStyle = isAxis ? '#51585f' : '#586441';
  a.fillRect(0, 0, S, S);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, S, S);
  r.fillStyle = '#a8a8a8'; // base ~0.66 roughness
  r.fillRect(0, 0, S, S);

  // Subtle sprayed weathering mottling & oil stains
  for (let i = 0; i < 1800; i++) {
    const x = Math.random() * S;
    const y = Math.random() * S;
    const w = 3 + Math.random() * 18;
    const h = 2 + Math.random() * 12;
    const bright = Math.random() > 0.5;
    a.fillStyle = isAxis
      ? bright
        ? '#677078'
        : '#373d44'
      : bright
        ? '#6e7b52'
        : '#3d472c';
    a.globalAlpha = 0.08 + Math.random() * 0.09;
    a.fillRect(x, y, w, h);

    b.fillStyle = bright ? '#969696' : '#686868';
    b.globalAlpha = 0.14;
    b.fillRect(x, y, w * 0.7, h * 0.7);

    r.fillStyle = bright ? '#848484' : '#c8c8c8';
    r.globalAlpha = 0.14;
    r.fillRect(x, y, w, h);
  }

  // Mud / dried earth dust splatter along edges
  a.globalAlpha = 0.22;
  r.globalAlpha = 0.35;
  for (let i = 0; i < 240; i++) {
    const x = Math.random() * S;
    const y = S - Math.random() * 110;
    const rad = 2 + Math.random() * 9;
    a.fillStyle = '#5c4e3a';
    a.beginPath();
    a.arc(x, y, rad, 0, Math.PI * 2);
    a.fill();
    r.fillStyle = '#ececec'; // dried mud is very matte
    r.beginPath();
    r.arc(x, y, rad, 0, Math.PI * 2);
    r.fill();
  }

  // Fine metallic battle scratches (shinier in roughnessMap!)
  a.globalAlpha = 0.28;
  r.globalAlpha = 0.55;
  b.globalAlpha = 0.4;
  for (let i = 0; i < 65; i++) {
    const sx = Math.random() * S;
    const sy = Math.random() * S;
    const len = 10 + Math.random() * 44;
    const ang = (Math.random() - 0.5) * 0.8;
    const ex = sx + Math.cos(ang) * len;
    const ey = sy + Math.sin(ang) * len;
    a.strokeStyle = '#9aa3ad';
    a.lineWidth = 1.2;
    a.beginPath();
    a.moveTo(sx, sy);
    a.lineTo(ex, ey);
    a.stroke();

    r.strokeStyle = '#404040'; // exposed steel shines
    r.lineWidth = 1.6;
    r.beginPath();
    r.moveTo(sx, sy);
    r.lineTo(ex, ey);
    r.stroke();

    b.strokeStyle = '#484848';
    b.lineWidth = 1.2;
    b.beginPath();
    b.moveTo(sx, sy);
    b.lineTo(ex, ey);
    b.stroke();
  }
  a.globalAlpha = b.globalAlpha = r.globalAlpha = 1;

  // Clean smooth satin steel finish (real 3D geometry handles seams, rivets & louvers!)
  const maps: PbrMaterialMaps = {
    map: finalizeTex(albedoC, true, 1, 1),
    bumpMap: finalizeTex(bumpC, false, 1, 1),
    roughnessMap: finalizeTex(roughC, false, 1, 1),
  };
  pbrCache.set(key, maps);
  return maps;
}

/**
 * Steel segmented tank track tread links texture + bump map.
 */
export function getTrackTreadPbr(): PbrMaterialMaps {
  const key = 'track-tread-pbr';
  const cached = pbrCache.get(key);
  if (cached) return cached;

  const S = 256;
  const albedoC = document.createElement('canvas');
  const bumpC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  albedoC.width = bumpC.width = roughC.width = S;
  albedoC.height = bumpC.height = roughC.height = S;

  const a = albedoC.getContext('2d')!;
  const b = bumpC.getContext('2d')!;
  const r = roughC.getContext('2d')!;

  a.fillStyle = '#242220';
  a.fillRect(0, 0, S, S);
  b.fillStyle = '#303030';
  b.fillRect(0, 0, S, S);
  r.fillStyle = '#d4d4d4';
  r.fillRect(0, 0, S, S);

  // Repeating steel grouser links with worn bright metal ridge + mud crevices
  for (let y = 0; y < S; y += 24) {
    a.fillStyle = '#3b3936';
    a.fillRect(6, y + 3, S - 12, 14);
    a.fillStyle = '#6c6f73'; // shiny worn steel tread bar
    a.fillRect(16, y + 7, S - 32, 5);
    a.fillStyle = '#4e4132'; // mud between track links
    a.fillRect(0, y + 18, S, 6);

    b.fillStyle = '#d8d8d8';
    b.fillRect(6, y + 3, S - 12, 14);
    b.fillStyle = '#ffffff';
    b.fillRect(16, y + 7, S - 32, 5);

    r.fillStyle = '#5e5e5e';
    r.fillRect(16, y + 7, S - 32, 5);
  }

  const maps: PbrMaterialMaps = {
    map: finalizeTex(albedoC, true, 1, 6),
    bumpMap: finalizeTex(bumpC, false, 1, 6),
    roughnessMap: finalizeTex(roughC, false, 1, 6),
  };
  pbrCache.set(key, maps);
  return maps;
}

/**
 * 1024x1024 Realistic War-Torn Muddy European Battlefield Ground (Albedo + Bump + Wet Puddle Roughness!).
 */
export function getBattlefieldGroundPbr(mapId: MapId): PbrMaterialMaps {
  const key = `ground-pbr-${mapId}`;
  const cached = pbrCache.get(key);
  if (cached) return cached;

  const S = 1024;
  const albedoC = document.createElement('canvas');
  const bumpC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  albedoC.width = bumpC.width = roughC.width = S;
  albedoC.height = bumpC.height = roughC.height = S;

  const a = albedoC.getContext('2d')!;
  const b = bumpC.getContext('2d')!;
  const r = roughC.getContext('2d')!;

  const biome: MapBiome = MAPS[mapId]?.biome ?? 'valley';

  // Biome-specific base palette (6 genuinely distinct war theaters!)
  const baseFill: Record<MapBiome, string> = {
    industrial: '#484643',
    desert: '#c69e66',
    autumn_village: '#5b4b38',
    valley: '#585838',
    winter: '#cfd9e3',
    river: '#4f5e3b',
  };
  a.fillStyle = baseFill[biome];
  a.fillRect(0, 0, S, S);
  b.fillStyle = '#7e7e7e';
  b.fillRect(0, 0, S, S);
  r.fillStyle = biome === 'winter' ? '#b8b8b8' : '#e0e0e0';
  r.fillRect(0, 0, S, S);

  // Organic terrain blotches tuned per biome
  for (let i = 0; i < 6200; i++) {
    const x = Math.random() * S;
    const y = Math.random() * S;
    const rad = 3 + Math.random() * (biome === 'industrial' ? 15 : 22);
    const pick = Math.random();
    if (biome === 'desert') {
      a.fillStyle = pick < 0.42 ? '#d7b37a' : pick < 0.76 ? '#ae814b' : '#8a6236';
    } else if (biome === 'winter') {
      a.fillStyle = pick < 0.5 ? '#e4edf5' : pick < 0.78 ? '#b3c2d1' : '#5f5b56';
    } else if (biome === 'autumn_village') {
      a.fillStyle = pick < 0.36 ? '#7a5434' : pick < 0.68 ? '#4b4338' : '#8d6436';
    } else if (biome === 'river') {
      a.fillStyle = pick < 0.45 ? '#42592f' : pick < 0.75 ? '#5e6b3d' : '#4a4231';
    } else if (biome === 'valley') {
      a.fillStyle = pick < 0.42 ? '#4c5b31' : pick < 0.74 ? '#6b5a42' : '#3d3325';
    } else {
      a.fillStyle = pick < 0.38 ? '#5d5850' : pick < 0.72 ? '#3b3936' : '#484d3a';
    }
    a.globalAlpha = biome === 'winter' ? 0.22 : 0.19;
    a.beginPath();
    a.arc(x, y, rad, 0, Math.PI * 2);
    a.fill();

    b.fillStyle = pick > 0.5 ? '#9c9c9c' : '#5e5e5e';
    b.globalAlpha = 0.22;
    b.beginPath();
    b.arc(x, y, rad * 0.65, 0, Math.PI * 2);
    b.fill();
  }
  a.globalAlpha = b.globalAlpha = 1;

  // Biome-specific surface patterns: concrete grid (industrial), cobblestones (autumn village),
  // wind-blown sand ripples (desert), diagonal riverbed silt (river)!
  if (biome === 'industrial') {
    a.strokeStyle = 'rgba(28, 26, 24, 0.42)';
    b.strokeStyle = '#383838';
    a.lineWidth = 2;
    b.lineWidth = 3;
    for (let p = 0; p <= S; p += 48) {
      a.beginPath();
      a.moveTo(p, 0);
      a.lineTo(p, S);
      a.moveTo(0, p);
      a.lineTo(S, p);
      a.stroke();

      b.beginPath();
      b.moveTo(p, 0);
      b.lineTo(p, S);
      b.moveTo(0, p);
      b.lineTo(S, p);
      b.stroke();
    }
  } else if (biome === 'autumn_village') {
    // Central sunken village cobblestone plaza
    a.fillStyle = 'rgba(84, 78, 72, 0.72)';
    a.beginPath();
    a.arc(512, 512, 230, 0, Math.PI * 2);
    a.fill();
    a.strokeStyle = 'rgba(34, 30, 26, 0.48)';
    a.lineWidth = 1.6;
    for (let py = 290; py <= 734; py += 16) {
      for (let px = 290; px <= 734; px += 22) {
        if (Math.hypot(px - 512, py - 512) > 222) continue;
        const off = ((py / 16) % 2) * 10;
        a.strokeRect(px + off, py, 20, 14);
      }
    }
  } else if (biome === 'desert') {
    // Wind-carved desert sand dunes / ripples
    a.strokeStyle = 'rgba(244, 219, 173, 0.24)';
    a.lineWidth = 5;
    for (let y = 18; y < S; y += 26) {
      a.beginPath();
      for (let x = 0; x <= S; x += 48) {
        const wy = y + Math.sin(x * 0.015 + y * 0.03) * 10;
        if (x === 0) a.moveTo(x, wy);
        else a.lineTo(x, wy);
      }
      a.stroke();
    }
  } else if (biome === 'river') {
    // Sunken diagonal muddy/sandy riverbed running SW -> NE matching river_crossing hills!
    a.strokeStyle = 'rgba(56, 72, 62, 0.85)';
    a.lineWidth = 155;
    a.lineCap = 'round';
    a.beginPath();
    a.moveTo(140, 680);
    a.lineTo(884, 344);
    a.stroke();
    r.strokeStyle = '#222222'; // wet glossy riverbed banks
    r.lineWidth = 175;
    r.beginPath();
    r.moveTo(140, 680);
    r.lineTo(884, 344);
    r.stroke();
  }

  // Muddy / snowy / sandy tank-churned roads connecting spawns & objectives
  const roadColor =
    biome === 'desert'
      ? 'rgba(138, 98, 52, 0.55)'
      : biome === 'winter'
        ? 'rgba(92, 84, 76, 0.65)'
        : 'rgba(84, 67, 46, 0.72)';
  const rutColor =
    biome === 'desert'
      ? 'rgba(104, 72, 36, 0.55)'
      : biome === 'winter'
        ? 'rgba(54, 48, 44, 0.7)'
        : 'rgba(46, 36, 25, 0.58)';

  const drawMudRoad = (x1: number, y1: number, x2: number, y2: number, w: number): void => {
    a.strokeStyle = roadColor;
    a.lineWidth = w;
    a.lineCap = 'round';
    a.beginPath();
    a.moveTo(x1, y1);
    a.lineTo(x2, y2);
    a.stroke();

    // Twin dark tank tread ruts
    for (const off of [-w * 0.24, w * 0.24]) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * off;
      const ny = (dx / len) * off;

      a.strokeStyle = rutColor;
      a.lineWidth = 7;
      a.setLineDash([12, 8]);
      a.beginPath();
      a.moveTo(x1 + nx, y1 + ny);
      a.lineTo(x2 + nx, y2 + ny);
      a.stroke();

      b.strokeStyle = '#343434';
      b.lineWidth = 9;
      b.beginPath();
      b.moveTo(x1 + nx, y1 + ny);
      b.lineTo(x2 + nx, y2 + ny);
      b.stroke();
    }
    a.setLineDash([]);
  };

  drawMudRoad(512, 50, 512, 974, 66);
  drawMudRoad(110, 512, 914, 512, 62);
  drawMudRoad(200, 120, 190, 904, 48);
  drawMudRoad(824, 120, 834, 904, 48);

  // Artillery blast craters + shiny wet mud puddles (low roughness = specular sky glare!)
  for (let i = 0; i < 34; i++) {
    const cx = 80 + Math.random() * 864;
    const cy = 80 + Math.random() * 864;
    const rad = 12 + Math.random() * 24;

    const cg = a.createRadialGradient(cx, cy, 2, cx, cy, rad);
    cg.addColorStop(0, 'rgba(24, 20, 16, 0.72)');
    cg.addColorStop(0.65, 'rgba(54, 45, 34, 0.42)');
    cg.addColorStop(1, 'rgba(54, 45, 34, 0)');
    a.fillStyle = cg;
    a.beginPath();
    a.arc(cx, cy, rad, 0, Math.PI * 2);
    a.fill();

    // Recessed crater in bump map
    const bg = b.createRadialGradient(cx, cy, 2, cx, cy, rad);
    bg.addColorStop(0, '#181818');
    bg.addColorStop(0.75, '#b8b8b8');
    bg.addColorStop(1, '#7e7e7e');
    b.fillStyle = bg;
    b.beginPath();
    b.arc(cx, cy, rad, 0, Math.PI * 2);
    b.fill();

    // Half of craters hold shallow reflective rainwater puddles!
    if (i % 2 === 0) {
      r.fillStyle = '#242424'; // glossy wet puddle!
      r.beginPath();
      r.ellipse(cx, cy, rad * 0.52, rad * 0.36, Math.random() * Math.PI, 0, Math.PI * 2);
      r.fill();
    }
  }

  const maps: PbrMaterialMaps = {
    map: finalizeTex(albedoC, true, 1, 1),
    bumpMap: finalizeTex(bumpC, false, 1, 1),
    roughnessMap: finalizeTex(roughC, false, 1, 1),
  };
  pbrCache.set(key, maps);
  return maps;
}

/**
 * 512x512 Weathered European Brick & Damaged Plaster PBR for war-torn village houses.
 */
export function getBrickRuinPbr(): PbrMaterialMaps {
  const key = 'brick-ruin-pbr';
  const cached = pbrCache.get(key);
  if (cached) return cached;

  const S = 512;
  const albedoC = document.createElement('canvas');
  const bumpC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  albedoC.width = bumpC.width = roughC.width = S;
  albedoC.height = bumpC.height = roughC.height = S;

  const a = albedoC.getContext('2d')!;
  const b = bumpC.getContext('2d')!;
  const r = roughC.getContext('2d')!;

  // Mortar base
  a.fillStyle = '#6c655c';
  a.fillRect(0, 0, S, S);
  b.fillStyle = '#383838';
  b.fillRect(0, 0, S, S);
  r.fillStyle = '#e5e5e5';
  r.fillRect(0, 0, S, S);

  const brickH = 18;
  const brickW = 42;
  const palette = ['#7f4432', '#6e3b2b', '#8d4f3a', '#63372b', '#7b4d3c'];

  for (let row = 0; row < S / brickH; row++) {
    const offset = (row % 2) * (brickW / 2);
    for (let col = -1; col < S / brickW + 1; col++) {
      const bx = col * brickW + offset;
      const by = row * brickH;
      a.fillStyle = palette[(row * 7 + col * 13 + 100) % palette.length];
      a.fillRect(bx + 2, by + 2, brickW - 4, brickH - 3);
      b.fillStyle = '#c8c8c8';
      b.fillRect(bx + 2, by + 2, brickW - 4, brickH - 3);
    }
  }

  // Cracked tan European stucco plaster patches & battle soot!
  for (let i = 0; i < 18; i++) {
    const px = Math.random() * S;
    const py = Math.random() * S;
    const pw = 45 + Math.random() * 110;
    const ph = 35 + Math.random() * 90;
    a.fillStyle = i % 3 === 0 ? 'rgba(26, 24, 22, 0.42)' : 'rgba(154, 144, 126, 0.58)';
    a.fillRect(px, py, pw, ph);
    if (i % 3 !== 0) {
      b.fillStyle = '#e2e2e2';
      b.globalAlpha = 0.65;
      b.fillRect(px, py, pw, ph);
      b.globalAlpha = 1;
    }
  }

  // Heavy dark smoke scorch near top/bottom
  const soot = a.createLinearGradient(0, 0, 0, S);
  soot.addColorStop(0, 'rgba(15, 14, 12, 0.45)');
  soot.addColorStop(0.3, 'rgba(15, 14, 12, 0)');
  soot.addColorStop(0.78, 'rgba(15, 14, 12, 0)');
  soot.addColorStop(1, 'rgba(25, 22, 18, 0.55)');
  a.fillStyle = soot;
  a.fillRect(0, 0, S, S);

  const maps: PbrMaterialMaps = {
    map: finalizeTex(albedoC, true, 2, 1.5),
    bumpMap: finalizeTex(bumpC, false, 2, 1.5),
    roughnessMap: finalizeTex(roughC, false, 2, 1.5),
  };
  pbrCache.set(key, maps);
  return maps;
}

/**
 * Weathered reinforced bunker concrete PBR.
 */
export function getConcretePbr(): PbrMaterialMaps {
  const key = 'concrete-pbr';
  const cached = pbrCache.get(key);
  if (cached) return cached;

  const S = 256;
  const albedoC = document.createElement('canvas');
  const bumpC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  albedoC.width = bumpC.width = roughC.width = S;
  albedoC.height = bumpC.height = roughC.height = S;

  const a = albedoC.getContext('2d')!;
  const b = bumpC.getContext('2d')!;
  const r = roughC.getContext('2d')!;

  a.fillStyle = '#6c6962';
  a.fillRect(0, 0, S, S);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, S, S);
  r.fillStyle = '#dcdcdc';
  r.fillRect(0, 0, S, S);

  for (let i = 0; i < 950; i++) {
    const x = Math.random() * S;
    const y = Math.random() * S;
    a.fillStyle = Math.random() > 0.5 ? '#827e75' : '#4a4741';
    a.globalAlpha = 0.2;
    a.fillRect(x, y, 5, 4);
    b.fillStyle = Math.random() > 0.5 ? '#a4a4a4' : '#585858';
    b.globalAlpha = 0.24;
    b.fillRect(x, y, 4, 4);
  }
  a.globalAlpha = b.globalAlpha = 1;

  // Concrete formwork panel seams & tie holes
  a.strokeStyle = 'rgba(28, 26, 24, 0.45)';
  a.lineWidth = 2;
  b.strokeStyle = '#303030';
  b.lineWidth = 3;
  for (let y = 0; y <= S; y += 64) {
    a.beginPath();
    a.moveTo(0, y);
    a.lineTo(S, y);
    a.stroke();
    b.beginPath();
    b.moveTo(0, y);
    b.lineTo(S, y);
    b.stroke();
  }

  const maps: PbrMaterialMaps = {
    map: finalizeTex(albedoC, true, 2, 1.5),
    bumpMap: finalizeTex(bumpC, false, 2, 1.5),
    roughnessMap: finalizeTex(roughC, false, 2, 1.5),
  };
  pbrCache.set(key, maps);
  return maps;
}

/**
 * Crisp faction insignia decal texture (Axis Balkenkreuz / Allied White Star).
 */
export function getEmblemTexture(team: Team): THREE.CanvasTexture {
  const key = `emblem-v3-${team}`;
  const cached = texCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);

  if (team === 'axis') {
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(46, 12, 36, 104);
    ctx.fillRect(12, 46, 104, 36);
    ctx.fillStyle = '#111827';
    ctx.fillRect(52, 18, 24, 92);
    ctx.fillRect(18, 52, 92, 24);
  } else {
    ctx.fillStyle = '#f1f5f9';
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = ((i * 72 - 90) * Math.PI) / 180;
      const b = ((i * 72 + 36 - 90) * Math.PI) / 180;
      const rx = 64 + Math.cos(a) * 44;
      const ry = 64 + Math.sin(a) * 44;
      const ix = 64 + Math.cos(b) * 18;
      const iy = 64 + Math.sin(b) * 18;
      if (i === 0) ctx.moveTo(rx, ry);
      else ctx.lineTo(rx, ry);
      ctx.lineTo(ix, iy);
    }
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, tex);
  return tex;
}
