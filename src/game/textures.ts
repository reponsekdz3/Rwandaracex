import * as THREE from 'three';

export interface ProceduralTextureSet {
  roadColor: THREE.CanvasTexture;
  roadNormal: THREE.CanvasTexture;
  roadRoughness: THREE.CanvasTexture;
  terrainDetail: THREE.CanvasTexture;
  terrainNormal: THREE.CanvasTexture;
  facadeColor: THREE.CanvasTexture;
  facadeEmissive: THREE.CanvasTexture;
  facadeNormal: THREE.CanvasTexture;
  houseWall: THREE.CanvasTexture;
  houseEmissive: THREE.CanvasTexture;
  roofColor: THREE.CanvasTexture;
  roofNormal: THREE.CanvasTexture;
  sidewalkColor: THREE.CanvasTexture;
  sidewalkNormal: THREE.CanvasTexture;
  carbonFiber: THREE.CanvasTexture;
  volcanoRock: THREE.CanvasTexture;
  barkColor: THREE.CanvasTexture;
  barkNormal: THREE.CanvasTexture;
  leafCluster: THREE.CanvasTexture;
  jacarandaCluster: THREE.CanvasTexture;
  pineBough: THREE.CanvasTexture;
  grassTuft: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  lightPool: THREE.CanvasTexture;
  glowSprite: THREE.CanvasTexture;
  licensePlate: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

// Fast deterministic pseudo-random for crisp repeatable PBR maps
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Convert a grayscale height canvas into a tangent-space normal map CanvasTexture.
 */
function heightToNormalMap(
  heightCanvas: HTMLCanvasElement,
  strength: number,
  wrapS: THREE.Wrapping,
  wrapT: THREE.Wrapping,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const [outCanvas, outCtx] = makeCanvas(w, h);
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const sample = (x: number, y: number): number => {
    const cx = ((x % w) + w) % w;
    const cy = ((y % h) + h) % h;
    return src[(cy * w + cx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const t = sample(x, y - 1);
      const b = sample(x, y + 1);
      const dx = (l - r) * strength;
      const dy = (t - b) * strength;
      const dz = 1;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);
      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);
  const tex = new THREE.CanvasTexture(outCanvas);
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextureSet {
  const rand = mulberry32(2502026);
  const toDispose: THREE.CanvasTexture[] = [];
  const reg = (t: THREE.CanvasTexture) => {
    toDispose.push(t);
    return t;
  };

  // =========================================================================
  // 1. High-resolution 1024px Road Asphalt (albedo + normal + roughness)
  // =========================================================================
  const [rc, rctx] = makeCanvas(512, 1024);
  const [rh, rhctx] = makeCanvas(256, 512);
  const [rr, rrctx] = makeCanvas(256, 512);

  rctx.fillStyle = '#242830';
  rctx.fillRect(0, 0, 512, 1024);
  rhctx.fillStyle = '#808080';
  rhctx.fillRect(0, 0, 256, 512);
  rrctx.fillStyle = '#c4c4c4';
  rrctx.fillRect(0, 0, 256, 512);

  // Multi-scale mineral aggregate grain
  for (let i = 0; i < 42000; i++) {
    const x = rand() * 512;
    const y = rand() * 1024;
    const sz = rand() < 0.8 ? 1.5 : 2.8;
    const v = 24 + Math.floor(rand() * 44);
    const warm = rand() < 0.14 ? 6 : 0; // slight Kigali red-dust speckle
    rctx.fillStyle = `rgb(${v + warm},${v + 1},${v + 3})`;
    rctx.fillRect(x, y, sz, sz);
  }
  for (let i = 0; i < 20000; i++) {
    const x = rand() * 256;
    const y = rand() * 512;
    const hVal = 92 + Math.floor(rand() * 76);
    rhctx.fillStyle = `rgb(${hVal},${hVal},${hVal})`;
    rhctx.fillRect(x, y, 2, 2);
    const rVal = 155 + Math.floor(rand() * 75);
    rrctx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
    rrctx.fillRect(x, y, 2, 2);
  }

  // Polished tire wear channels + subtle oil/puddle dark patches (look awesome when wet!)
  for (const laneCenter of [145, 367]) {
    for (const offset of [-26, 26]) {
      const cx = laneCenter + offset;
      const g = rctx.createLinearGradient(cx - 22, 0, cx + 22, 0);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.5, 'rgba(10,12,16,0.34)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      rctx.fillStyle = g;
      rctx.fillRect(cx - 22, 0, 44, 1024);

      const rg = rrctx.createLinearGradient(cx * 0.5 - 12, 0, cx * 0.5 + 12, 0);
      rg.addColorStop(0, 'rgba(85,85,85,0)');
      rg.addColorStop(0.5, 'rgba(72,72,72,0.75)');
      rg.addColorStop(1, 'rgba(85,85,85,0)');
      rrctx.fillStyle = rg;
      rrctx.fillRect(cx * 0.5 - 12, 0, 24, 512);
    }
  }

  // Subtle asphalt cracks
  rctx.strokeStyle = 'rgba(14,16,20,0.45)';
  rctx.lineWidth = 1.2;
  for (let i = 0; i < 6; i++) {
    let cx = 60 + rand() * 390;
    let cy = rand() * 1024;
    rctx.beginPath();
    rctx.moveTo(cx, cy);
    for (let s = 0; s < 10; s++) {
      cx += (rand() - 0.5) * 26;
      cy += 12 + rand() * 24;
      rctx.lineTo(cx, cy);
    }
    rctx.stroke();
  }

  // Concrete gutters + subtle red/white Rwanda racing curb rumble strips
  rctx.fillStyle = '#475569';
  rctx.fillRect(0, 0, 22, 1024);
  rctx.fillRect(490, 0, 22, 1024);
  for (let y = 0; y < 1024; y += 64) {
    const isRed = (y / 64) % 2 === 0;
    rctx.fillStyle = isRed ? '#c82d2d' : '#e8ecf0';
    rctx.fillRect(0, y, 16, 64);
    rctx.fillRect(496, y, 16, 64);
    // Rumble grooves in height map
    rhctx.fillStyle = isRed ? '#a8a8a8' : '#d0d0d0';
    rhctx.fillRect(0, y * 0.5, 9, 32);
    rhctx.fillRect(247, y * 0.5, 9, 32);
  }

  // Crisp outer white lines + warm double-dashed center highway divider
  rctx.fillStyle = 'rgba(241,245,249,0.92)';
  rctx.fillRect(26, 0, 8, 1024);
  rctx.fillRect(478, 0, 8, 1024);
  rctx.fillStyle = 'rgba(250,204,21,0.94)';
  for (let y = 20; y < 1024; y += 128) {
    rctx.fillRect(248, y, 6, 74);
    rctx.fillRect(258, y, 6, 74);
  }

  const roadColor = reg(new THREE.CanvasTexture(rc));
  roadColor.colorSpace = THREE.SRGBColorSpace;
  roadColor.wrapS = THREE.ClampToEdgeWrapping;
  roadColor.wrapT = THREE.RepeatWrapping;
  roadColor.anisotropy = maxAnisotropy;

  const roadNormal = reg(
    heightToNormalMap(rh, 2.2, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, maxAnisotropy)
  );
  const roadRoughness = reg(new THREE.CanvasTexture(rr));
  roadRoughness.wrapS = THREE.ClampToEdgeWrapping;
  roadRoughness.wrapT = THREE.RepeatWrapping;
  roadRoughness.anisotropy = maxAnisotropy;

  // =========================================================================
  // 2. Terrain micro-albedo detail (multiplied over vertex colors) + normal
  // =========================================================================
  const [td, tdctx] = makeCanvas(512, 512);
  const [th, thctx] = makeCanvas(256, 256);
  tdctx.fillStyle = '#efefef';
  tdctx.fillRect(0, 0, 512, 512);
  thctx.fillStyle = '#808080';
  thctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 36000; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const v = 195 + Math.floor(rand() * 60);
    tdctx.fillStyle = `rgb(${v},${v + Math.floor((rand() - 0.5) * 14)},${v - Math.floor(rand() * 14)})`;
    const sz = 1.5 + rand() * 3.5;
    tdctx.fillRect(x, y, sz, sz);
  }
  // Subtle organic soil/grass mottling patches
  for (let i = 0; i < 160; i++) {
    const cx = rand() * 512;
    const cy = rand() * 512;
    const rad = 14 + rand() * 44;
    const grad = tdctx.createRadialGradient(cx, cy, 2, cx, cy, rad);
    const bright = rand() > 0.5;
    grad.addColorStop(0, bright ? 'rgba(255,255,240,0.16)' : 'rgba(130,115,95,0.2)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    tdctx.fillStyle = grad;
    tdctx.beginPath();
    tdctx.arc(cx, cy, rad, 0, Math.PI * 2);
    tdctx.fill();
  }
  for (let i = 0; i < 18000; i++) {
    const v = 65 + Math.floor(rand() * 125);
    thctx.fillStyle = `rgba(${v},${v},${v},0.65)`;
    const s = 1 + rand() * 4;
    thctx.fillRect(rand() * 256, rand() * 256, s, s);
  }

  const terrainDetail = reg(new THREE.CanvasTexture(td));
  terrainDetail.colorSpace = THREE.SRGBColorSpace;
  terrainDetail.wrapS = THREE.RepeatWrapping;
  terrainDetail.wrapT = THREE.RepeatWrapping;
  terrainDetail.repeat.set(36, 36);
  terrainDetail.anisotropy = maxAnisotropy;

  const terrainNormal = reg(
    heightToNormalMap(th, 2.4, THREE.RepeatWrapping, THREE.RepeatWrapping, maxAnisotropy)
  );
  terrainNormal.repeat.set(36, 36);

  // =========================================================================
  // 3. Modern Kigali Glass Skyscraper Facade (albedo + emissive + normal)
  // =========================================================================
  const [fc, fctx] = makeCanvas(512, 512);
  const [fe, fectx] = makeCanvas(512, 512);
  const [fh, fhctx] = makeCanvas(256, 256);

  fctx.fillStyle = '#314152';
  fctx.fillRect(0, 0, 512, 512);
  fectx.fillStyle = '#000000';
  fectx.fillRect(0, 0, 512, 512);
  fhctx.fillStyle = '#c8c8c8'; // mullions raised
  fhctx.fillRect(0, 0, 256, 256);

  const rows = 16;
  const cols = 8;
  const cw = 512 / cols;
  const rhH = 512 / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rhH;
    // Architectural aluminum slab spandrel
    fctx.fillStyle = r % 4 === 0 ? '#64748b' : '#263342';
    fctx.fillRect(0, y, 512, 7);
    for (let c = 0; c < cols; c++) {
      const x = c * cw;
      const lit = rand();
      // Sky-tinted reflective curtain-wall glass pane
      const glassGrad = fctx.createLinearGradient(x + 4, y + 8, x + cw - 4, y + rhH - 2);
      if (lit > 0.72) {
        glassGrad.addColorStop(0, '#c8e4f5');
        glassGrad.addColorStop(1, '#5d8dad');
        fectx.fillStyle = lit > 0.86 ? '#ffe6a3' : lit > 0.78 ? '#ffd38a' : '#8ed2f7';
        fectx.fillRect(x + 5, y + 9, cw - 10, rhH - 12);
        // Subtle interior ceiling band for realism
        fectx.fillStyle = 'rgba(0,0,0,0.3)';
        fectx.fillRect(x + 5, y + rhH - 11, cw - 10, 6);
      } else {
        glassGrad.addColorStop(0, lit > 0.35 ? '#4c7596' : '#223548');
        glassGrad.addColorStop(1, lit > 0.35 ? '#264159' : '#131f2b');
      }
      fctx.fillStyle = glassGrad;
      fctx.fillRect(x + 4, y + 8, cw - 8, rhH - 10);
      // Recessed glass in normal map
      fhctx.fillStyle = '#404040';
      fhctx.fillRect((x + 4) * 0.5, (y + 8) * 0.5, (cw - 8) * 0.5, (rhH - 10) * 0.5);
    }
  }
  const facadeColor = reg(new THREE.CanvasTexture(fc));
  facadeColor.colorSpace = THREE.SRGBColorSpace;
  facadeColor.wrapS = THREE.RepeatWrapping;
  facadeColor.wrapT = THREE.RepeatWrapping;
  facadeColor.anisotropy = maxAnisotropy;

  const facadeEmissive = reg(new THREE.CanvasTexture(fe));
  facadeEmissive.colorSpace = THREE.SRGBColorSpace;
  facadeEmissive.wrapS = THREE.RepeatWrapping;
  facadeEmissive.wrapT = THREE.RepeatWrapping;

  const facadeNormal = reg(
    heightToNormalMap(fh, 3.0, THREE.RepeatWrapping, THREE.RepeatWrapping, maxAnisotropy)
  );

  // =========================================================================
  // 4. Rwandan Hillside Residential House Plaster + Windows + Corrugated Roof
  // =========================================================================
  const [hw, hwctx] = makeCanvas(256, 256);
  const [hwe, hwectx] = makeCanvas(256, 256);
  hwctx.fillStyle = '#e8dfd1';
  hwctx.fillRect(0, 0, 256, 256);
  hwectx.fillStyle = '#000000';
  hwectx.fillRect(0, 0, 256, 256);
  // Subtle stucco grain
  for (let i = 0; i < 4000; i++) {
    const v = 212 + Math.floor(rand() * 34);
    hwctx.fillStyle = `rgb(${v},${v - 7},${v - 16})`;
    hwctx.fillRect(rand() * 256, rand() * 256, 3, 3);
  }
  // Darker stone foundation plinth band
  hwctx.fillStyle = '#736d65';
  hwctx.fillRect(0, 214, 256, 42);
  // Windows & timber door
  for (const wx of [34, 174]) {
    hwctx.fillStyle = '#334155';
    hwctx.fillRect(wx, 82, 48, 52);
    hwctx.fillStyle = '#93c5fd';
    hwctx.fillRect(wx + 5, 87, 17, 42);
    hwctx.fillRect(wx + 26, 87, 17, 42);
    hwectx.fillStyle = rand() > 0.35 ? '#ffd285' : '#000000';
    hwectx.fillRect(wx + 5, 87, 38, 42);
  }
  // Center arched/panel timber front door
  hwctx.fillStyle = '#5c341d';
  hwctx.fillRect(106, 128, 44, 86);
  hwctx.fillStyle = '#472816';
  hwctx.fillRect(114, 138, 28, 30);

  const houseWall = reg(new THREE.CanvasTexture(hw));
  houseWall.colorSpace = THREE.SRGBColorSpace;
  houseWall.anisotropy = maxAnisotropy;

  const houseEmissive = reg(new THREE.CanvasTexture(hwe));
  houseEmissive.colorSpace = THREE.SRGBColorSpace;

  // Corrugated terracotta / metal roof texture + normal map
  const [rf, rfctx] = makeCanvas(256, 256);
  const [rfh, rfhctx] = makeCanvas(128, 128);
  rfctx.fillStyle = '#ffffff';
  rfctx.fillRect(0, 0, 256, 256);
  rfhctx.fillStyle = '#808080';
  rfhctx.fillRect(0, 0, 128, 128);
  for (let x = 0; x < 256; x += 12) {
    rfctx.fillStyle = 'rgba(0,0,0,0.2)';
    rfctx.fillRect(x, 0, 4, 256);
    rfctx.fillStyle = 'rgba(255,255,255,0.18)';
    rfctx.fillRect(x + 6, 0, 4, 256);
  }
  for (let y = 0; y < 256; y += 32) {
    rfctx.fillStyle = 'rgba(0,0,0,0.12)';
    rfctx.fillRect(0, y, 256, 2);
  }
  for (let x = 0; x < 128; x += 6) {
    rfhctx.fillStyle = '#383838';
    rfhctx.fillRect(x, 0, 2, 128);
    rfhctx.fillStyle = '#d8d8d8';
    rfhctx.fillRect(x + 3, 0, 2, 128);
  }
  const roofColor = reg(new THREE.CanvasTexture(rf));
  roofColor.colorSpace = THREE.SRGBColorSpace;
  roofColor.wrapS = THREE.RepeatWrapping;
  roofColor.wrapT = THREE.RepeatWrapping;
  const roofNormal = reg(
    heightToNormalMap(rfh, 3.2, THREE.RepeatWrapping, THREE.RepeatWrapping, maxAnisotropy)
  );

  // =========================================================================
  // 5. Kigali Interlocking Stone Sidewalk Pavers
  // =========================================================================
  const [sw, swctx] = makeCanvas(256, 256);
  const [swh, swhctx] = makeCanvas(128, 128);
  swctx.fillStyle = '#8b8f94';
  swctx.fillRect(0, 0, 256, 256);
  swhctx.fillStyle = '#404040';
  swhctx.fillRect(0, 0, 128, 128);
  for (let row = 0; row < 8; row++) {
    const off = (row % 2) * 32;
    for (let col = -1; col < 5; col++) {
      const x = col * 64 + off;
      const y = row * 32;
      const shade = 152 + Math.floor(rand() * 28);
      swctx.fillStyle = `rgb(${shade},${shade - 3},${shade - 8})`;
      swctx.fillRect(x + 2, y + 2, 60, 28);
      swhctx.fillStyle = '#cfcfcf';
      swhctx.fillRect(x * 0.5 + 1, y * 0.5 + 1, 30, 14);
    }
  }
  const sidewalkColor = reg(new THREE.CanvasTexture(sw));
  sidewalkColor.colorSpace = THREE.SRGBColorSpace;
  sidewalkColor.wrapS = THREE.RepeatWrapping;
  sidewalkColor.wrapT = THREE.RepeatWrapping;
  sidewalkColor.anisotropy = maxAnisotropy;
  const sidewalkNormal = reg(
    heightToNormalMap(swh, 2.5, THREE.RepeatWrapping, THREE.RepeatWrapping, maxAnisotropy)
  );

  // =========================================================================
  // 6. Carbon Fiber Twill Weave (supercar splitters, diffusers, aero wings)
  // =========================================================================
  const [cf, cfctx] = makeCanvas(64, 64);
  cfctx.fillStyle = '#111419';
  cfctx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      const phase = ((x + y) / 8) % 2 === 0;
      cfctx.fillStyle = phase ? '#2b313a' : '#151920';
      cfctx.fillRect(x, y, 7, 4);
      cfctx.fillStyle = phase ? '#181c24' : '#252b34';
      cfctx.fillRect(x, y + 4, 7, 4);
    }
  }
  const carbonFiber = reg(new THREE.CanvasTexture(cf));
  carbonFiber.colorSpace = THREE.SRGBColorSpace;
  carbonFiber.wrapS = THREE.RepeatWrapping;
  carbonFiber.wrapT = THREE.RepeatWrapping;
  carbonFiber.repeat.set(8, 8);

  // =========================================================================
  // 7. Volcanic Basalt Rock & Tree Bark
  // =========================================================================
  const [vr, vrctx] = makeCanvas(256, 256);
  vrctx.fillStyle = '#383838';
  vrctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 6500; i++) {
    const v = 36 + Math.floor(rand() * 48);
    vrctx.fillStyle = `rgb(${v},${v + (rand() < 0.2 ? 6 : 0)},${v - 2})`;
    vrctx.fillRect(rand() * 256, rand() * 256, 3 + rand() * 4, 2 + rand() * 3);
  }
  const volcanoRock = reg(new THREE.CanvasTexture(vr));
  volcanoRock.colorSpace = THREE.SRGBColorSpace;
  volcanoRock.wrapS = THREE.RepeatWrapping;
  volcanoRock.wrapT = THREE.RepeatWrapping;
  volcanoRock.repeat.set(4, 4);

  const [bk, bkctx] = makeCanvas(64, 128);
  bkctx.fillStyle = '#4e3524';
  bkctx.fillRect(0, 0, 64, 128);
  for (let i = 0; i < 400; i++) {
    const v = rand() > 0.5 ? '#3b2619' : '#63432d';
    bkctx.fillStyle = v;
    bkctx.fillRect(rand() * 64, rand() * 128, 2 + rand() * 3, 12 + rand() * 24);
  }
  const barkColor = reg(new THREE.CanvasTexture(bk));
  barkColor.colorSpace = THREE.SRGBColorSpace;
  barkColor.wrapS = THREE.RepeatWrapping;
  barkColor.wrapT = THREE.RepeatWrapping;

  const barkNormal = reg(
    heightToNormalMap(bk, 2.2, THREE.RepeatWrapping, THREE.RepeatWrapping, maxAnisotropy)
  );

  // =========================================================================
  // 7b. Botanical Alpha-Cutout Leaf Clusters, Jacaranda Blooms, Pine Boughs & Grass Tufts
  // =========================================================================
  const drawLeafShape = (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    len: number,
    wid: number,
    angle: number,
    fill: string,
    vein: string
  ) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(len * 0.28, -wid, len * 0.72, -wid * 0.88, len, 0);
    ctx.bezierCurveTo(len * 0.72, wid * 0.88, len * 0.28, wid, 0, 0);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = vein;
    ctx.lineWidth = Math.max(0.8, wid * 0.1);
    ctx.beginPath();
    ctx.moveTo(len * 0.08, 0);
    ctx.lineTo(len * 0.86, 0);
    ctx.stroke();
    ctx.restore();
  };

  // Broadleaf tropical / acacia canopy cluster (transparent alpha cutout)
  const [lc, lcctx] = makeCanvas(512, 512);
  lcctx.clearRect(0, 0, 512, 512);
  // Subtle dark woody twigs radiating from center
  lcctx.strokeStyle = '#3d2817';
  for (let b = 0; b < 7; b++) {
    const ba = (b / 7) * Math.PI * 2 + (rand() - 0.5) * 0.4;
    lcctx.lineWidth = 4 + rand() * 3;
    lcctx.beginPath();
    lcctx.moveTo(256, 286);
    lcctx.quadraticCurveTo(
      256 + Math.cos(ba) * 90,
      256 + Math.sin(ba) * 85,
      256 + Math.cos(ba) * 165,
      256 + Math.sin(ba) * 155
    );
    lcctx.stroke();
  }
  const leafPalette = ['#204a1e', '#2a5f24', '#38752c', '#4c8e33', '#5fa43a', '#75b543'];
  // Dense inner shaded leaves first, brighter sunlit leaves on outer crown
  for (let i = 0; i < 165; i++) {
    const layer = i / 165;
    const rad = Math.pow(rand(), 0.62) * (150 + layer * 68);
    const a = rand() * Math.PI * 2;
    const lx = 256 + Math.cos(a) * rad;
    const ly = 258 + Math.sin(a) * rad * 0.92;
    const len = 34 + rand() * 38;
    const wid = 14 + rand() * 14;
    const shadeIdx = Math.min(leafPalette.length - 1, Math.floor(layer * 4.5 + rand() * 1.8));
    const fill = leafPalette[shadeIdx];
    const vein = layer > 0.6 ? 'rgba(195,235,120,0.38)' : 'rgba(15,38,14,0.35)';
    drawLeafShape(lcctx, lx, ly, len, wid, a + (rand() - 0.5) * 1.25, fill, vein);
  }
  const leafCluster = reg(new THREE.CanvasTexture(lc));
  leafCluster.colorSpace = THREE.SRGBColorSpace;
  leafCluster.anisotropy = maxAnisotropy;

  // Kigali purple Jacaranda blossom & feathery compound leaf cluster
  const [jc, jcctx] = makeCanvas(512, 512);
  jcctx.clearRect(0, 0, 512, 512);
  const jacPalette = ['#5b21b6', '#6d28d9', '#7c3aed', '#8b5cf6', '#a78bfa', '#c4b5fd'];
  for (let i = 0; i < 55; i++) {
    const rad = rand() * 185;
    const a = rand() * Math.PI * 2;
    drawLeafShape(
      jcctx,
      256 + Math.cos(a) * rad,
      256 + Math.sin(a) * rad,
      28 + rand() * 20,
      7 + rand() * 5,
      a + (rand() - 0.5) * 1.1,
      rand() > 0.5 ? '#2d6328' : '#3d7d33',
      'rgba(20,40,18,0.3)'
    );
  }
  for (let i = 0; i < 185; i++) {
    const layer = i / 185;
    const rad = Math.pow(rand(), 0.65) * 212;
    const a = rand() * Math.PI * 2;
    const fx = 256 + Math.cos(a) * rad;
    const fy = 256 + Math.sin(a) * rad * 0.94;
    const fill = jacPalette[Math.min(jacPalette.length - 1, Math.floor(layer * 4.5 + rand() * 1.8))];
    // Trumpet floret petals
    jcctx.fillStyle = fill;
    for (let p = 0; p < 5; p++) {
      const pa = (p / 5) * Math.PI * 2 + rand() * 0.5;
      jcctx.beginPath();
      jcctx.ellipse(
        fx + Math.cos(pa) * 11,
        fy + Math.sin(pa) * 11,
        10 + rand() * 6,
        6 + rand() * 4,
        pa,
        0,
        Math.PI * 2
      );
      jcctx.fill();
    }
  }
  const jacarandaCluster = reg(new THREE.CanvasTexture(jc));
  jacarandaCluster.colorSpace = THREE.SRGBColorSpace;
  jacarandaCluster.anisotropy = maxAnisotropy;

  // Virunga montane pine needle spray bough
  const [pb, pbctx] = makeCanvas(512, 512);
  pbctx.clearRect(0, 0, 512, 512);
  const pinePalette = ['#13331e', '#194225', '#21552e', '#2c6b39', '#398043'];
  // Woody central shoot
  pbctx.strokeStyle = '#3b2619';
  pbctx.lineWidth = 7;
  pbctx.beginPath();
  pbctx.moveTo(256, 480);
  pbctx.quadraticCurveTo(250, 260, 256, 36);
  pbctx.stroke();
  for (let row = 0; row < 28; row++) {
    const t = row / 27;
    const cy = 460 - t * 400;
    const spread = (1 - t * 0.68) * 195;
    for (const side of [-1, 1]) {
      const tx = 256 + side * spread * (0.75 + rand() * 0.35);
      const ty = cy - (26 + rand() * 32);
      // Side branchlet
      pbctx.strokeStyle = '#3b2619';
      pbctx.lineWidth = 2.5 * (1 - t * 0.5);
      pbctx.beginPath();
      pbctx.moveTo(256, cy);
      pbctx.lineTo(tx, ty);
      pbctx.stroke();
      // Dense pine needles fanning along branchlet
      const needleCount = 24;
      for (let n = 0; n < needleCount; n++) {
        const nt = n / needleCount;
        const nx = 256 + (tx - 256) * nt;
        const ny = cy + (ty - cy) * nt;
        const col = pinePalette[Math.min(pinePalette.length - 1, Math.floor((t * 0.5 + nt * 0.5) * 4.5 + rand() * 0.9))];
        pbctx.strokeStyle = col;
        pbctx.lineWidth = 3.2;
        const na = Math.atan2(ty - cy, tx - 256) + (rand() > 0.5 ? 1 : -1) * (0.35 + rand() * 0.45);
        const nl = 24 + rand() * 24;
        pbctx.beginPath();
        pbctx.moveTo(nx, ny);
        pbctx.lineTo(nx + Math.cos(na) * nl, ny + Math.sin(na) * nl);
        pbctx.stroke();
      }
    }
  }
  const pineBough = reg(new THREE.CanvasTexture(pb));
  pineBough.colorSpace = THREE.SRGBColorSpace;
  pineBough.anisotropy = maxAnisotropy;

  // Tropical highland grass tuft blades
  const [gt, gtctx] = makeCanvas(256, 256);
  gtctx.clearRect(0, 0, 256, 256);
  for (let i = 0; i < 36; i++) {
    const bx = 28 + rand() * 200;
    const h = 110 + rand() * 130;
    const lean = (rand() - 0.5) * 95;
    const w = 5 + rand() * 7;
    const ggrad = gtctx.createLinearGradient(bx, 256, bx + lean, 256 - h);
    ggrad.addColorStop(0, '#1a3816');
    ggrad.addColorStop(0.55, rand() > 0.4 ? '#3c7a2a' : '#4a882d');
    ggrad.addColorStop(1, rand() > 0.35 ? '#7fb43b' : '#b2bd4a');
    gtctx.fillStyle = ggrad;
    gtctx.beginPath();
    gtctx.moveTo(bx - w * 0.5, 256);
    gtctx.quadraticCurveTo(bx + lean * 0.35 - w * 0.2, 256 - h * 0.55, bx + lean, 256 - h);
    gtctx.quadraticCurveTo(bx + lean * 0.35 + w * 0.2, 256 - h * 0.55, bx + w * 0.5, 256);
    gtctx.closePath();
    gtctx.fill();
  }
  const grassTuft = reg(new THREE.CanvasTexture(gt));
  grassTuft.colorSpace = THREE.SRGBColorSpace;
  grassTuft.anisotropy = maxAnisotropy;

  // =========================================================================
  // 8. Soft Radial Contact Shadow, Night Light Pool, Glow Sprite, Rwanda Plate
  // =========================================================================
  const [cs, csctx] = makeCanvas(128, 128);
  const cgrad = csctx.createRadialGradient(64, 64, 10, 64, 64, 62);
  cgrad.addColorStop(0, 'rgba(0,0,0,0.78)');
  cgrad.addColorStop(0.55, 'rgba(0,0,0,0.38)');
  cgrad.addColorStop(1, 'rgba(0,0,0,0)');
  csctx.fillStyle = cgrad;
  csctx.fillRect(0, 0, 128, 128);
  const contactShadow = reg(new THREE.CanvasTexture(cs));

  const [lp, lpctx] = makeCanvas(128, 128);
  const lgrad = lpctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  lgrad.addColorStop(0, 'rgba(255,232,175,0.65)');
  lgrad.addColorStop(0.42, 'rgba(255,212,130,0.22)');
  lgrad.addColorStop(1, 'rgba(255,200,100,0)');
  lpctx.fillStyle = lgrad;
  lpctx.fillRect(0, 0, 128, 128);
  const lightPool = reg(new THREE.CanvasTexture(lp));

  const [gs, gsctx] = makeCanvas(64, 64);
  const ggrad = gsctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  ggrad.addColorStop(0, 'rgba(255,255,255,1)');
  ggrad.addColorStop(0.35, 'rgba(255,255,255,0.6)');
  ggrad.addColorStop(1, 'rgba(255,255,255,0)');
  gsctx.fillStyle = ggrad;
  gsctx.fillRect(0, 0, 64, 64);
  const glowSprite = reg(new THREE.CanvasTexture(gs));

  const [pl, plctx] = makeCanvas(256, 64);
  plctx.fillStyle = '#facc15';
  plctx.fillRect(0, 0, 256, 64);
  plctx.strokeStyle = '#0f172a';
  plctx.lineWidth = 6;
  plctx.strokeRect(3, 3, 250, 58);
  plctx.fillStyle = '#00a1de';
  plctx.fillRect(6, 6, 36, 52);
  plctx.fillStyle = '#0f172a';
  plctx.font = 'bold 34px sans-serif';
  plctx.textAlign = 'center';
  plctx.textBaseline = 'middle';
  plctx.fillText('RAD 001X', 146, 34);
  const licensePlate = reg(new THREE.CanvasTexture(pl));
  licensePlate.colorSpace = THREE.SRGBColorSpace;

  return {
    roadColor,
    roadNormal,
    roadRoughness,
    terrainDetail,
    terrainNormal,
    facadeColor,
    facadeEmissive,
    facadeNormal,
    houseWall,
    houseEmissive,
    roofColor,
    roofNormal,
    sidewalkColor,
    sidewalkNormal,
    carbonFiber,
    volcanoRock,
    barkColor,
    barkNormal,
    leafCluster,
    jacarandaCluster,
    pineBough,
    grassTuft,
    contactShadow,
    lightPool,
    glowSprite,
    licensePlate,
    dispose: () => {
      toDispose.forEach((t) => t.dispose());
    },
  };
}
