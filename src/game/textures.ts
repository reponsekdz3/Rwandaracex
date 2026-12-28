import * as THREE from 'three';

export interface ProceduralTextureSet {
  roadColor: THREE.CanvasTexture;
  roadRoughness: THREE.CanvasTexture;
  terrainBump: THREE.CanvasTexture;
  facadeColor: THREE.CanvasTexture;
  facadeEmissive: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  glowSprite: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextureSet {
  // 1. Road asphalt albedo + lane markings (tiled along V)
  const [rc, rctx] = makeCanvas(512, 512);
  rctx.fillStyle = '#252930';
  rctx.fillRect(0, 0, 512, 512);

  // Fine asphalt grain
  for (let i = 0; i < 16000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 28 + Math.floor(Math.random() * 34);
    rctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    rctx.fillRect(x, y, 2, 2);
  }
  // Subtle darker tire tracks in both lanes
  const gradL = rctx.createLinearGradient(110, 0, 210, 0);
  gradL.addColorStop(0, 'rgba(0,0,0,0)');
  gradL.addColorStop(0.5, 'rgba(0,0,0,0.28)');
  gradL.addColorStop(1, 'rgba(0,0,0,0)');
  rctx.fillStyle = gradL;
  rctx.fillRect(110, 0, 100, 512);

  const gradR = rctx.createLinearGradient(302, 0, 402, 0);
  gradR.addColorStop(0, 'rgba(0,0,0,0)');
  gradR.addColorStop(0.5, 'rgba(0,0,0,0.28)');
  gradR.addColorStop(1, 'rgba(0,0,0,0)');
  rctx.fillStyle = gradR;
  rctx.fillRect(302, 0, 100, 512);

  // Red & white / Rwanda-accented curb shoulders
  for (let y = 0; y < 512; y += 64) {
    rctx.fillStyle = (y / 64) % 2 === 0 ? '#dc2626' : '#f1f5f9';
    rctx.fillRect(0, y, 18, 64);
    rctx.fillRect(494, y, 18, 64);
  }
  // Crisp white outer edge lines
  rctx.fillStyle = 'rgba(241,245,249,0.92)';
  rctx.fillRect(28, 0, 9, 512);
  rctx.fillRect(475, 0, 9, 512);
  // Warm golden dashed center line
  rctx.fillStyle = '#facc15';
  for (let y = 24; y < 512; y += 128) {
    rctx.fillRect(250, y, 12, 72);
  }

  const roadColor = new THREE.CanvasTexture(rc);
  roadColor.colorSpace = THREE.SRGBColorSpace;
  roadColor.wrapS = THREE.ClampToEdgeWrapping;
  roadColor.wrapT = THREE.RepeatWrapping;
  roadColor.anisotropy = maxAnisotropy;

  // 2. Road roughness map (linear)
  const [rr, rrctx] = makeCanvas(256, 256);
  rrctx.fillStyle = '#c8c8c8';
  rrctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 6000; i++) {
    const v = 165 + Math.floor(Math.random() * 65);
    rrctx.fillStyle = `rgb(${v},${v},${v})`;
    rrctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  // Slightly glossier polished tire lines
  rrctx.fillStyle = 'rgba(130,130,130,0.45)';
  rrctx.fillRect(65, 0, 35, 256);
  rrctx.fillRect(156, 0, 35, 256);
  const roadRoughness = new THREE.CanvasTexture(rr);
  roadRoughness.wrapS = THREE.ClampToEdgeWrapping;
  roadRoughness.wrapT = THREE.RepeatWrapping;
  roadRoughness.anisotropy = maxAnisotropy;

  // 3. Terrain bump micro-relief (linear)
  const [tb, tbctx] = makeCanvas(256, 256);
  tbctx.fillStyle = '#808080';
  tbctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 9000; i++) {
    const v = 90 + Math.floor(Math.random() * 80);
    tbctx.fillStyle = `rgba(${v},${v},${v},0.45)`;
    const s = 1 + Math.random() * 3;
    tbctx.fillRect(Math.random() * 256, Math.random() * 256, s, s);
  }
  const terrainBump = new THREE.CanvasTexture(tb);
  terrainBump.wrapS = THREE.RepeatWrapping;
  terrainBump.wrapT = THREE.RepeatWrapping;
  terrainBump.repeat.set(42, 42);

  // 4. Modern Kigali skyscraper facade & emissive night windows
  const [fc, fctx] = makeCanvas(256, 512);
  const [fe, fectx] = makeCanvas(256, 512);
  fctx.fillStyle = '#334155';
  fctx.fillRect(0, 0, 256, 512);
  fectx.fillStyle = '#000000';
  fectx.fillRect(0, 0, 256, 512);

  for (let row = 0; row < 20; row++) {
    const y = 12 + row * 25;
    for (let col = 0; col < 8; col++) {
      const x = 10 + col * 30;
      const lit = Math.random();
      if (lit > 0.72) {
        fctx.fillStyle = '#a5d8f3';
        fectx.fillStyle = lit > 0.88 ? '#ffe7a3' : '#7dd3fc';
        fectx.fillRect(x, y, 20, 15);
      } else {
        fctx.fillStyle = lit > 0.35 ? '#476985' : '#1e293b';
      }
      fctx.fillRect(x, y, 20, 15);
    }
    // Horizontal architectural spandrel line
    fctx.fillStyle = '#1e293b';
    fctx.fillRect(0, y + 17, 256, 4);
  }
  const facadeColor = new THREE.CanvasTexture(fc);
  facadeColor.colorSpace = THREE.SRGBColorSpace;
  facadeColor.wrapS = THREE.RepeatWrapping;
  facadeColor.wrapT = THREE.RepeatWrapping;
  facadeColor.anisotropy = maxAnisotropy;

  const facadeEmissive = new THREE.CanvasTexture(fe);
  facadeEmissive.colorSpace = THREE.SRGBColorSpace;
  facadeEmissive.wrapS = THREE.RepeatWrapping;
  facadeEmissive.wrapT = THREE.RepeatWrapping;

  // 5. Soft radial contact shadow disc
  const [cs, csctx] = makeCanvas(128, 128);
  const cgrad = csctx.createRadialGradient(64, 64, 12, 64, 64, 62);
  cgrad.addColorStop(0, 'rgba(0,0,0,0.68)');
  cgrad.addColorStop(0.55, 'rgba(0,0,0,0.34)');
  cgrad.addColorStop(1, 'rgba(0,0,0,0)');
  csctx.fillStyle = cgrad;
  csctx.fillRect(0, 0, 128, 128);
  const contactShadow = new THREE.CanvasTexture(cs);

  // 6. Soft radial glow sprite (nitro / beacon / lamp)
  const [gs, gsctx] = makeCanvas(64, 64);
  const ggrad = gsctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  ggrad.addColorStop(0, 'rgba(255,255,255,1)');
  ggrad.addColorStop(0.35, 'rgba(255,255,255,0.6)');
  ggrad.addColorStop(1, 'rgba(255,255,255,0)');
  gsctx.fillStyle = ggrad;
  gsctx.fillRect(0, 0, 64, 64);
  const glowSprite = new THREE.CanvasTexture(gs);

  return {
    roadColor,
    roadRoughness,
    terrainBump,
    facadeColor,
    facadeEmissive,
    contactShadow,
    glowSprite,
    dispose: () => {
      roadColor.dispose();
      roadRoughness.dispose();
      terrainBump.dispose();
      facadeColor.dispose();
      facadeEmissive.dispose();
      contactShadow.dispose();
      glowSprite.dispose();
    },
  };
}
