import * as THREE from 'three';
import { TimeOfDay, TrackDef, WeatherMode } from './types';
import {
  TERRAIN_EXTENT,
  TrackCurveData,
  groundHeightAt,
  isWaterAt,
  queryNearestRoad,
  sampleAtDistance,
} from './trackMath';
import { ProceduralTextureSet } from './textures';
import { buildLakeBoatMesh, buildLandmarkMesh } from './models';

export interface BuiltWorld {
  root: THREE.Group;
  skyMaterial: THREE.ShaderMaterial;
  waterMaterial: THREE.ShaderMaterial | null;
  roadMat: THREE.MeshStandardMaterial;
  houseWallMat: THREE.MeshStandardMaterial;
  skylineMat: THREE.MeshStandardMaterial | null;
  landmarkGlows: THREE.Mesh[];
  lampLights: THREE.Mesh[];
  lampPoolMeshes: THREE.Mesh[];
  cloudBands: THREE.Mesh[];
  boats: Array<{ mesh: THREE.Group; radius: number; angle: number; speed: number; cx: number; cz: number }>;
  pedestrians: Array<{ mesh: THREE.Group; baseX: number; baseZ: number; angle: number; radius: number; speed: number }>;
  windUniforms: Array<{ value: number }>;
  dispose: () => void;
}

/** Merge plain BufferGeometries sharing position/normal/uv for fast instanced trunks & leaf clusters. */
function mergeSimpleGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const g of geos) {
    totalVerts += g.attributes.position.count;
    totalIdx += g.index ? g.index.count : g.attributes.position.count;
  }
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(totalIdx);

  let vOffset = 0;
  let iOffset = 0;
  for (const g of geos) {
    const nonIdx = g;
    const p = nonIdx.attributes.position as THREE.BufferAttribute;
    const n = nonIdx.attributes.normal as THREE.BufferAttribute;
    const u = nonIdx.attributes.uv as THREE.BufferAttribute;
    positions.set(p.array as Float32Array, vOffset * 3);
    if (n) normals.set(n.array as Float32Array, vOffset * 3);
    if (u) uvs.set(u.array as Float32Array, vOffset * 2);
    if (nonIdx.index) {
      const idxArr = nonIdx.index.array;
      for (let i = 0; i < idxArr.length; i++) {
        indices[iOffset + i] = idxArr[i] + vOffset;
      }
      iOffset += idxArr.length;
    } else {
      for (let i = 0; i < p.count; i++) {
        indices[iOffset + i] = vOffset + i;
      }
      iOffset += p.count;
    }
    vOffset += p.count;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

/** Realistic organic tapered tree trunk splitting into 4 upward spreading limbs. */
function buildBranchingTrunkGeo(isSavannah: boolean, isPine: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const mainH = isPine ? 8.2 : isSavannah ? 5.2 : 4.8;
  const topR = isPine ? 0.08 : 0.19;
  const botR = isPine ? 0.36 : 0.44;
  const trunk = new THREE.CylinderGeometry(topR, botR, mainH, 7, 2);
  trunk.translate(0, mainH * 0.5 - 0.35, 0);
  parts.push(trunk);

  if (!isPine) {
    const branchCount = 4;
    for (let i = 0; i < branchCount; i++) {
      const a = (i / branchCount) * Math.PI * 2 + 0.35;
      const bLen = isSavannah ? 3.5 : 2.6;
      const tilt = isSavannah ? 0.88 : 0.58;
      const b = new THREE.CylinderGeometry(0.06, 0.14, bLen, 5, 1);
      b.translate(0, bLen * 0.5, 0);
      b.rotateZ(tilt);
      b.rotateY(a);
      b.translate(0, mainH * 0.62, 0);
      parts.push(b);
    }
  }
  return mergeSimpleGeos(parts);
}

/** Airy volumetric crossed alpha-cutout leaf crown (multiple curved cards, zero spheres/blobs). */
function buildLeafCrownGeo(isSavannah: boolean, isPine: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  if (isPine) {
    // 5 stacked tiered pine bough whorls tapering naturally to the crown tip
    const tiers = 5;
    for (let t = 0; t < tiers; t++) {
      const frac = t / (tiers - 1);
      const yBase = 2.6 + frac * 5.6;
      const rad = (1 - frac * 0.66) * 3.8;
      const count = 4;
      for (let k = 0; k < count; k++) {
        const a = (k / count) * Math.PI * 2 + t * 0.72;
        const p = new THREE.PlaneGeometry(rad * 1.15, rad * 1.35, 1, 2);
        p.translate(0, rad * 0.45, 0);
        p.rotateX(-1.12 + frac * 0.25);
        p.rotateY(a);
        p.translate(0, yBase, 0);
        parts.push(p);
      }
    }
    return mergeSimpleGeos(parts);
  }

  // Broadleaf / Jacaranda / Umbrella Acacia: 7 intersecting angled leafy cards forming organic canopy
  const width = isSavannah ? 6.8 : 4.8;
  const height = isSavannah ? 3.2 : 4.5;
  const angles = [0, 1.05, 2.09, 0.52, 1.57, 2.62];
  for (let i = 0; i < angles.length; i++) {
    const p = new THREE.PlaneGeometry(width, height, 2, 1);
    // Subtle arch across card so it catches sunlight from multiple directions
    const pa = p.attributes.position as THREE.BufferAttribute;
    for (let vi = 0; vi < pa.count; vi++) {
      const px = pa.getX(vi);
      pa.setZ(vi, -Math.pow(px / (width * 0.5), 2) * (isSavannah ? 0.5 : 0.75));
    }
    p.computeVertexNormals();
    p.rotateX(isSavannah ? -0.58 : -0.18 + (i % 2) * 0.24);
    p.rotateY(angles[i]);
    const ox = Math.cos(angles[i]) * (isSavannah ? 1.45 : 0.55);
    const oz = Math.sin(angles[i]) * (isSavannah ? 1.45 : 0.55);
    p.translate(ox, (i % 2) * (isSavannah ? 0.45 : 0.65), oz);
    parts.push(p);
  }
  // Top crown cap card catching zenith sunlight
  const cap = new THREE.PlaneGeometry(width * 1.12, width * 1.12, 1, 1);
  cap.rotateX(-Math.PI / 2);
  cap.translate(0, isSavannah ? 0.9 : 1.7, 0);
  parts.push(cap);
  return mergeSimpleGeos(parts);
}

/** 3 crossed curving grass tuft blades for lush natural ground cover. */
function buildGrassTuftGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const p = new THREE.PlaneGeometry(1.35, 1.05, 1, 1);
    p.translate(0, 0.48, 0);
    p.rotateY((i / 3) * Math.PI);
    parts.push(p);
  }
  return mergeSimpleGeos(parts);
}

/** Inject gentle GPU wind sway into alpha-cutout foliage & grass MeshStandardMaterials. */
function attachWindSway(
  mat: THREE.MeshStandardMaterial,
  windUniforms: Array<{ value: number }>,
  strength: number,
  heightStart: number
): void {
  const uTime = { value: 0 };
  windUniforms.push(uTime);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = uTime;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>\nuniform float uWindTime;`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       float wFactor = smoothstep(${heightStart.toFixed(2)}, ${(heightStart + 1.4).toFixed(2)}, position.y);
       #ifdef USE_INSTANCING
         float wPhase = instanceMatrix[3].x * 0.17 + instanceMatrix[3].z * 0.13;
       #else
         float wPhase = position.x * 0.25;
       #endif
       transformed.x += sin(uWindTime * 1.45 + wPhase) * ${strength.toFixed(3)} * wFactor;
       transformed.z += cos(uWindTime * 1.15 + wPhase * 1.3) * ${(strength * 0.65).toFixed(3)} * wFactor;`
    );
  };
  mat.customProgramCacheKey = () => `rwanda_wind_${strength.toFixed(3)}_${heightStart.toFixed(2)}`;
}

function seededRand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function timeOfDayToHours(tod: TimeOfDay): number {
  if (tod === 'dawn') return 6.4;
  if (tod === 'midday') return 12.6;
  if (tod === 'golden') return 17.2;
  if (tod === 'dusk') return 18.6;
  return 22.5;
}

export function hoursToTimeOfDay(hours: number): TimeOfDay {
  const h = ((hours % 24) + 24) % 24;
  if (h >= 5.5 && h < 8.5) return 'dawn';
  if (h >= 8.5 && h < 15.8) return 'midday';
  if (h >= 15.8 && h < 18.1) return 'golden';
  if (h >= 18.1 && h < 19.6) return 'dusk';
  return 'night';
}

/**
 * Build a complete lush AAA-styled Rwanda biome world:
 * atmospheric scattering sky w/ FBM clouds & moon/stars, high-detail sculpted terrain,
 * textured PBR asphalt highway w/ raised sidewalks, cross-streets & guardrails,
 * Fresnel reflective Lake Kivu w/ boats, Virunga volcanoes w/ cloud bands,
 * Kigali skyline + hundreds of hillside Rwandan houses, streetlights w/ ground pools, and foliage.
 */
export function buildRwandaWorld(
  curve: TrackCurveData,
  textures: ProceduralTextureSet,
  castShadow: boolean
): BuiltWorld {
  const track = curve.track;
  const rand = seededRand(track.id.length * 9176 + 1337);
  const root = new THREE.Group();
  const landmarkGlows: THREE.Mesh[] = [];
  const lampLights: THREE.Mesh[] = [];
  const lampPoolMeshes: THREE.Mesh[] = [];
  const cloudBands: THREE.Mesh[] = [];
  const boats: BuiltWorld['boats'] = [];
  const pedestrians: BuiltWorld['pedestrians'] = [];
  const windUniforms: Array<{ value: number }> = [];

  // 1. Atmospheric Sky Dome Shader (Rayleigh/Mie gradient + Sun + Moon + Stars + Animated FBM Clouds)
  const skyGeo = new THREE.SphereGeometry(980, 32, 20);
  const skyMaterial = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      topColor: { value: new THREE.Color(track.palette.skyTop) },
      horizonColor: { value: new THREE.Color(track.palette.skyHorizon) },
      sunDir: { value: new THREE.Vector3(0.55, 0.36, -0.75).normalize() },
      sunColor: { value: new THREE.Color(track.palette.sunColor) },
      cloudColor: { value: new THREE.Color('#fff5e6') },
      cloudCover: { value: 0.42 },
      starStrength: { value: 0.0 },
      stormFlash: { value: 0.0 },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      uniform vec3 cloudColor;
      uniform float cloudCover;
      uniform float starStrength;
      uniform float stormFlash;
      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * vnoise(p);
          p *= 2.04;
          a *= 0.5;
        }
        return v;
      }
      float hash31(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);
        // 3-stop atmospheric Rayleigh ramp avoids muddy purple-brown sunset mid-tones
        vec3 midSky = mix(horizonColor, topColor, 0.36) * 1.08;
        vec3 col = h < 0.28
          ? mix(horizonColor, midSky, smoothstep(0.0, 0.28, h))
          : mix(midSky, topColor, smoothstep(0.28, 0.92, h));

        // Sun halo + radiant crisp disc + warm Mie horizon scatter
        vec3 sDir = normalize(sunDir);
        float sunAmt = max(dot(dir, sDir), 0.0);
        col += sunColor * (pow(sunAmt, 4.0) * 0.24 + pow(sunAmt, 36.0) * 0.48 + pow(sunAmt, 320.0) * 1.9);

        // Soft moon disc opposite sun at night
        if (starStrength > 0.15) {
          vec3 moonDir = normalize(-sDir);
          float mAmt = max(dot(dir, moonDir), 0.0);
          col += vec3(0.84, 0.9, 1.0) * smoothstep(0.9982, 0.9994, mAmt) * starStrength * 1.2;
          col += vec3(0.32, 0.48, 0.78) * pow(mAmt, 24.0) * starStrength * 0.28;
        }

        // Volumetric-feeling sunlit drifting cumulus / storm cloud deck
        if (dir.y > 0.03) {
          vec2 cuv = dir.xz / (dir.y + 0.18) * 1.6 + vec2(uTime * 0.008, uTime * 0.003);
          float n = fbm(cuv);
          float n2 = fbm(cuv * 2.15 + vec2(3.1, -1.7));
          float density = smoothstep(0.61 - cloudCover * 0.32, 0.87 - cloudCover * 0.18, n * 0.74 + n2 * 0.26);
          float horizonFade = smoothstep(0.03, 0.2, dir.y);
          float lit = clamp(0.4 + 0.6 * smoothstep(0.32, 0.85, n2 + sunAmt * 0.45), 0.0, 1.0);
          vec3 cShadow = mix(cloudColor * 0.56, horizonColor * 0.72, 0.32);
          vec3 cLit = cloudColor * 1.12 + sunColor * 0.28 * pow(sunAmt, 3.0);
          vec3 cFinal = mix(cShadow, cLit, lit);
          col = mix(col, cFinal, density * horizonFade * (0.72 + cloudCover * 0.2));
        }

        // Crisp starfield twinkling at night
        if (starStrength > 0.02 && h > 0.07) {
          vec3 cell = floor(dir * 165.0);
          float s = step(0.9968, hash31(cell));
          float twinkle = 0.68 + 0.32 * sin(uTime * 2.4 + hash31(cell + 1.0) * 6.28);
          col += vec3(0.88, 0.93, 1.0) * s * twinkle * starStrength * smoothstep(0.07, 0.4, h);
        }

        // Storm lightning sky illumination flash
        col += vec3(0.75, 0.86, 1.0) * stormFlash;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  root.add(new THREE.Mesh(skyGeo, skyMaterial));

  // 2. Sculpted high-detail Rwanda terrain (1080m x 1080m) with PBR normal/detail + biome vertex color
  const terrainSize = TERRAIN_EXTENT * 2;
  const segs = 136;
  const terrainGeo = new THREE.PlaneGeometry(terrainSize, terrainSize, segs, segs);
  terrainGeo.rotateX(-Math.PI / 2);
  const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(posAttr.count * 3);

  const cGrass = new THREE.Color(track.palette.grassBase);
  const cEarth = new THREE.Color(track.palette.earthBase);
  const cHill = new THREE.Color(track.palette.hillAccent);
  const cBasalt = new THREE.Color('#393c40');
  const cTeaBright = new THREE.Color('#5a9838');
  const cTmp = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const y = groundHeightAt(curve, x, z);
    posAttr.setY(i, y);

    const q = queryNearestRoad(curve, x, z);
    const distFromRoad = q.distance;
    const n = (Math.sin(x * 0.036) * Math.cos(z * 0.036) + 1) * 0.5;

    if (track.hasWater && y < track.waterLevel + 1.35) {
      cTmp.set(track.biome === 'savannah' ? '#9e7c4d' : '#c9b38c');
    } else if (distFromRoad > curve.halfWidth + 2.5 && distFromRoad < curve.halfWidth + 11.5) {
      // Signature Rwanda red-earth roadside cutbanks
      const t = Math.max(0, (distFromRoad - (curve.halfWidth + 2.5)) / 9);
      cTmp.copy(cEarth).lerp(cGrass, t * 0.65);
    } else if (track.biome === 'volcano' && y > 18) {
      cTmp.copy(cHill).lerp(cBasalt, Math.min(0.75, (y - 18) / 30));
    } else if (track.biome === 'highland') {
      // Alternating emerald tea plantation contour rows hugging Huye slopes
      const rowWave = Math.sin(y * 2.2) * 0.5 + 0.5;
      cTmp.copy(cHill).lerp(cTeaBright, rowWave * 0.72);
    } else if (y > 16) {
      cTmp.copy(cHill).lerp(cEarth, Math.min(0.42, (y - 16) / 38));
    } else {
      cTmp.copy(cGrass).lerp(cHill, n * 0.45);
    }
    colors[i * 3] = cTmp.r;
    colors[i * 3 + 1] = cTmp.g;
    colors[i * 3 + 2] = cTmp.b;
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: textures.terrainDetail,
    normalMap: textures.terrainNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.9,
    metalness: 0.02,
  });
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  root.add(terrainMesh);

  // 3. Textured PBR Asphalt Highway Ribbon + Raised Interlocking Stone Sidewalks
  const samples = curve.samples;
  const nS = samples.length;
  const hw = curve.halfWidth;
  const swW = 2.8;

  const roadVerts: number[] = [];
  const roadUvs: number[] = [];
  const roadIndices: number[] = [];

  const swVerts: number[] = [];
  const swUvs: number[] = [];
  const swIndices: number[] = [];

  for (let i = 0; i <= nS; i++) {
    const s = samples[i % nS];
    const vCoord = i === nS ? curve.totalLength / 18 : s.s / 18;
    const lx = s.x - s.nx * hw;
    const lz = s.z - s.nz * hw;
    const rx = s.x + s.nx * hw;
    const rz = s.z + s.nz * hw;
    roadVerts.push(lx, s.y + 0.04, lz, rx, s.y + 0.04, rz);
    roadUvs.push(0, vCoord, 1, vCoord);
    if (i < nS) {
      const b = i * 2;
      roadIndices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }

    // Left & right raised concrete paver sidewalks
    const swLx = s.x - s.nx * (hw + swW);
    const swLz = s.z - s.nz * (hw + swW);
    const swRx = s.x + s.nx * (hw + swW);
    const swRz = s.z + s.nz * (hw + swW);
    swVerts.push(
      swLx, s.y + 0.22, swLz,
      lx, s.y + 0.22, lz,
      rx, s.y + 0.22, rz,
      swRx, s.y + 0.22, swRz
    );
    const vSw = vCoord * 3.0;
    swUvs.push(0, vSw, 1, vSw, 0, vSw, 1, vSw);
    if (i < nS) {
      const b = i * 4;
      swIndices.push(
        b, b + 1, b + 4, b + 1, b + 5, b + 4,
        b + 2, b + 3, b + 6, b + 3, b + 7, b + 6
      );
    }
  }
  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadVerts, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUvs, 2));
  roadGeo.setIndex(roadIndices);
  roadGeo.computeVertexNormals();

  const roadMat = new THREE.MeshStandardMaterial({
    map: textures.roadColor,
    normalMap: textures.roadNormal,
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughnessMap: textures.roadRoughness,
    roughness: 0.86,
    metalness: 0.08,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  root.add(roadMesh);

  const swGeo = new THREE.BufferGeometry();
  swGeo.setAttribute('position', new THREE.Float32BufferAttribute(swVerts, 3));
  swGeo.setAttribute('uv', new THREE.Float32BufferAttribute(swUvs, 2));
  swGeo.setIndex(swIndices);
  swGeo.computeVertexNormals();
  const swMat = new THREE.MeshStandardMaterial({
    map: textures.sidewalkColor,
    normalMap: textures.sidewalkNormal,
    roughness: 0.86,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  const swMesh = new THREE.Mesh(swGeo, swMat);
  swMesh.receiveShadow = true;
  root.add(swMesh);

  // Branching neighborhood cross-streets connecting main loop to central civic plaza
  const branchMat = new THREE.MeshStandardMaterial({
    map: textures.roadColor,
    normalMap: textures.roadNormal,
    normalScale: new THREE.Vector2(0.18, 0.18),
    roughness: 0.88,
    metalness: 0.06,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  if (track.biome === 'city' || track.biome === 'highland' || track.biome === 'volcano') {
    for (let k = 0; k < 4; k++) {
      const idx = Math.floor(((k + 0.5) / 4) * nS);
      const sp = samples[idx];
      const radDist = Math.hypot(sp.x, sp.z);
      const startOff = hw + swW + 1.6;
      const len = radDist - 54 - startOff;
      if (len < 28) continue;
      const dx = -sp.x / radDist;
      const dz = -sp.z / radDist;
      const segsB = 10;
      const bv: number[] = [];
      const bu: number[] = [];
      const bi: number[] = [];
      const bhw = 3.8;
      const bnx = -dz;
      const bnz = dx;
      for (let j = 0; j <= segsB; j++) {
        const frac = j / segsB;
        const distFromMain = startOff + frac * len;
        const bx = sp.x + dx * distFromMain;
        const bz = sp.z + dz * distFromMain;
        const by = groundHeightAt(curve, bx, bz) + 0.08;
        bv.push(bx - bnx * bhw, by, bz - bnz * bhw, bx + bnx * bhw, by, bz + bnz * bhw);
        bu.push(0, frac * 6, 1, frac * 6);
        if (j < segsB) {
          const b = j * 2;
          bi.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
        }
      }
      const bGeo = new THREE.BufferGeometry();
      bGeo.setAttribute('position', new THREE.Float32BufferAttribute(bv, 3));
      bGeo.setAttribute('uv', new THREE.Float32BufferAttribute(bu, 2));
      bGeo.setIndex(bi);
      bGeo.computeVertexNormals();
      const bMesh = new THREE.Mesh(bGeo, branchMat);
      bMesh.receiveShadow = true;
      root.add(bMesh);
    }
  }

  // Continuous steel highway safety guardrails along the inner scenic edge
  const railMat = new THREE.MeshStandardMaterial({ color: 0xdbe4ee, metalness: 0.68, roughness: 0.36 });
  const railPostGeo = new THREE.BoxGeometry(0.16, 1.05, 0.16);
  const railBeamGeo = new THREE.BoxGeometry(0.12, 0.34, 1.0);
  const railPosts = new THREE.InstancedMesh(railPostGeo, railMat, nS);
  const railBeams = new THREE.InstancedMesh(railBeamGeo, railMat, nS);
  const rDummy = new THREE.Object3D();
  const rBeamDummy = new THREE.Object3D();
  const railStep = track.biome === 'city' ? 2 : 1;
  let rpIdx = 0;
  for (let i = 0; i < nS; i += railStep) {
    const s = samples[i];
    const sNext = samples[(i + railStep) % nS];
    const side = -1;
    const off = hw + swW + 0.18;
    const gx = s.x + s.nx * off * side;
    const gz = s.z + s.nz * off * side;
    const gy = s.y + 0.22;

    const nx = sNext.x + sNext.nx * off * side;
    const nz = sNext.z + sNext.nz * off * side;
    const ny = sNext.y + 0.22;

    const segDx = nx - gx;
    const segDy = ny - gy;
    const segDz = nz - gz;
    const segHoriz = Math.hypot(segDx, segDz);
    const segLen = Math.hypot(segHoriz, segDy);
    const yaw = Math.atan2(segDx, segDz);
    const pitch = -Math.atan2(segDy, Math.max(0.01, segHoriz));

    rDummy.position.set(gx, gy + 0.45, gz);
    rDummy.rotation.set(0, yaw, 0);
    rDummy.scale.set(1, 1, 1);
    rDummy.updateMatrix();
    railPosts.setMatrixAt(rpIdx, rDummy.matrix);

    rBeamDummy.position.set((gx + nx) * 0.5, (gy + ny) * 0.5 + 0.78, (gz + nz) * 0.5);
    rBeamDummy.rotation.set(pitch, yaw, 0, 'YXZ');
    rBeamDummy.scale.set(1, 1, segLen + 0.14);
    rBeamDummy.updateMatrix();
    railBeams.setMatrixAt(rpIdx, rBeamDummy.matrix);
    rpIdx++;
  }
  railPosts.count = rpIdx;
  railBeams.count = rpIdx;
  railPosts.instanceMatrix.needsUpdate = true;
  railBeams.instanceMatrix.needsUpdate = true;
  railPosts.computeBoundingSphere();
  railBeams.computeBoundingSphere();
  root.add(railPosts, railBeams);

  // 4. Fresnel Reflective Animated Lake Kivu / Lake Ihema Water Shader + Boats
  let waterMaterial: THREE.ShaderMaterial | null = null;
  if (track.hasWater) {
    const wRadius = track.biome === 'savannah' ? 78 : 175;
    const waterGeo = new THREE.CircleGeometry(wRadius, 64);
    waterGeo.rotateX(-Math.PI / 2);
    waterMaterial = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: {
        uTime: { value: 0 },
        uDeepColor: { value: new THREE.Color(track.biome === 'savannah' ? '#125961' : '#014f86') },
        uShallowColor: { value: new THREE.Color(track.biome === 'savannah' ? '#2da59d' : '#06b6d4') },
        uSkyColor: { value: new THREE.Color(track.palette.skyHorizon) },
        uSunColor: { value: new THREE.Color(track.palette.sunColor) },
        uSunDir: { value: new THREE.Vector3(0.55, 0.36, -0.75).normalize() },
      },
      vertexShader: `
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        void main() {
          vUv = uv;
          vec3 p = position;
          float wx = cos(p.x * 0.08 + uTime * 1.4) * 0.09;
          float wz = sin(p.z * 0.09 - uTime * 1.2) * 0.09;
          p.y += sin(p.x * 0.08 + uTime * 1.4) * 0.16 + cos(p.z * 0.09 - uTime * 1.2) * 0.14;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(vec3(-wx, 1.0, -wz));
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uDeepColor;
        uniform vec3 uShallowColor;
        uniform vec3 uSkyColor;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        void main() {
          vec3 V = normalize(cameraPosition - vWorldPos);
          float rx = sin(vWorldPos.x * 0.45 + uTime * 2.2) * 0.07;
          float rz = cos(vWorldPos.z * 0.48 - uTime * 1.9) * 0.07;
          vec3 N = normalize(vNormalW + vec3(rx, 0.0, rz));
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.6);
          float dist = length(vUv - 0.5) * 2.0;
          float ripple = sin(vWorldPos.x * 0.25 + uTime * 1.5) * cos(vWorldPos.z * 0.22 - uTime * 1.3) * 0.12;
          vec3 base = mix(uDeepColor, uShallowColor, clamp(smoothstep(0.18, 0.9, dist) + ripple * 0.5, 0.0, 1.0));
          vec3 col = mix(base, uSkyColor * 0.95, clamp(fresnel * 0.42, 0.0, 0.46));
          vec3 H = normalize(normalize(uSunDir) + V);
          float spec = pow(max(dot(N, H), 0.0), 96.0);
          col += uSunColor * spec * 1.65;
          float foam = smoothstep(0.84, 0.96, dist + sin(uTime * 2.0 + vWorldPos.x * 0.1) * 0.03);
          col = mix(col, vec3(0.92, 0.98, 1.0), foam * 0.45);
          gl_FragColor = vec4(col, 0.95);
        }
      `,
    });
    const waterMesh = new THREE.Mesh(waterGeo, waterMaterial);
    if (track.biome === 'savannah') {
      waterMesh.position.set(105, track.waterLevel, 15);
    } else {
      waterMesh.position.set(0, track.waterLevel, 0);
      // Add live wooden Lake Kivu boats cruising around Napoleon Island!
      for (let b = 0; b < 4; b++) {
        const boat = buildLakeBoatMesh();
        const radius = 56 + b * 14;
        const angle = (b / 4) * Math.PI * 2;
        boat.position.set(Math.cos(angle) * radius, track.waterLevel - 0.1, Math.sin(angle) * radius);
        root.add(boat);
        boats.push({ mesh: boat, radius, angle, speed: 0.055 + b * 0.012, cx: -6, cz: -4 });
      }
    }
    root.add(waterMesh);
  }

  // 5. Start / Finish Gantry Archway with Rwanda Tricolor LED Ribbon & Checkered Line
  const startPt = sampleAtDistance(curve, 0);
  const archGroup = new THREE.Group();
  archGroup.position.set(startPt.x, startPt.y, startPt.z);
  archGroup.rotation.y = Math.atan2(startPt.tx, startPt.tz);
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.78 });
  for (const side of [-hw - 1.5, hw + 1.5]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(1.15, 9.2, 1.5), pillarMat);
    p.position.set(side, 4.6, 0);
    p.castShadow = castShadow;
    archGroup.add(p);
  }
  const crossbar = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 + 4.4, 1.7, 1.75), pillarMat);
  crossbar.position.set(0, 9.0, 0);
  archGroup.add(crossbar);

  const triColors = [0x00a1de, 0xfad201, 0x20603d];
  for (let i = 0; i < 3; i++) {
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry((hw * 2 + 3.4) / 3, 0.4, 1.88),
      new THREE.MeshStandardMaterial({
        color: triColors[i],
        emissive: triColors[i],
        emissiveIntensity: 1.25,
      })
    );
    strip.position.set(-hw - 1.7 + ((hw * 2 + 3.4) / 3) * (i + 0.5), 9.0, 0);
    archGroup.add(strip);
    landmarkGlows.push(strip);
  }

  const lineCanvas = document.createElement('canvas');
  lineCanvas.width = 256;
  lineCanvas.height = 32;
  const lctx = lineCanvas.getContext('2d')!;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 16; c++) {
      lctx.fillStyle = (r + c) % 2 === 0 ? '#f8fafc' : '#0f172a';
      lctx.fillRect(c * 16, r * 16, 16, 16);
    }
  }
  const checkerTex = new THREE.CanvasTexture(lineCanvas);
  checkerTex.colorSpace = THREE.SRGBColorSpace;
  const startLine = new THREE.Mesh(
    new THREE.PlaneGeometry(hw * 1.92, 2.8),
    new THREE.MeshBasicMaterial({
      map: checkerTex,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  startLine.rotation.x = -Math.PI / 2;
  startLine.position.y = 0.08;
  archGroup.add(startLine);
  root.add(archGroup);

  // 6. Iconic Layered Virunga Volcano Massif (Musanze) with swirling summit mist cloud bands
  if (track.biome === 'volcano') {
    const peakMat = new THREE.MeshStandardMaterial({
      map: textures.volcanoRock,
      color: 0x3b4d3f,
      roughness: 0.94,
    });
    const summitMat = new THREE.MeshStandardMaterial({
      map: textures.volcanoRock,
      color: 0x6c757d,
      roughness: 0.88,
    });
    const peaks = [
      { x: -245, z: -420, r: 190, h: 255 }, // Karisimbi silhouette
      { x: 110, z: -460, r: 210, h: 280 }, // Muhabura / Bisoke silhouette
      { x: 400, z: -265, r: 175, h: 220 },
      { x: -410, z: -225, r: 170, h: 205 },
      { x: 20, z: -505, r: 155, h: 235 },
    ];
    for (const pk of peaks) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(pk.r, pk.h, 18), peakMat);
      cone.position.set(pk.x, pk.h * 0.42, pk.z);
      const ridge = new THREE.Mesh(new THREE.ConeGeometry(pk.r * 0.35, pk.h * 0.32, 14), summitMat);
      ridge.position.set(pk.x, pk.h * 0.76, pk.z);
      root.add(cone, ridge);

      // Swirling misty cloud ring floating around volcanic peak
      const mistBand = new THREE.Mesh(
        new THREE.TorusGeometry(pk.r * 0.48, 12, 8, 28),
        new THREE.MeshBasicMaterial({
          color: 0xe2eef2,
          transparent: true,
          opacity: 0.24,
          depthWrite: false,
        })
      );
      mistBand.rotation.x = Math.PI / 2;
      mistBand.position.set(pk.x, pk.h * 0.62, pk.z);
      root.add(mistBand);
      cloudBands.push(mistBand);
    }
  }

  // 7. Landmark Monuments
  for (const lm of track.landmarks) {
    const { group, glowMeshes } = buildLandmarkMesh(lm, textures, castShadow);
    const ly = groundHeightAt(curve, lm.x, lm.z);
    group.position.set(
      lm.x,
      track.hasWater && lm.kind === 'lake_pier' ? track.waterLevel - 0.5 : ly,
      lm.z
    );
    root.add(group);
    landmarkGlows.push(...glowMeshes);
  }

  // 8. Kigali Skyline Glass Towers (InstancedMesh)
  let skylineMat: THREE.MeshStandardMaterial | null = null;
  if (track.biome === 'city') {
    skylineMat = new THREE.MeshStandardMaterial({
      map: textures.facadeColor,
      normalMap: textures.facadeNormal,
      emissiveMap: textures.facadeEmissive,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.65,
      roughness: 0.22,
      metalness: 0.72,
    });
    const bCount = 46;
    const bGeo = new THREE.BoxGeometry(1, 1, 1);
    const buildings = new THREE.InstancedMesh(bGeo, skylineMat, bCount);
    const dummy = new THREE.Object3D();
    let placedB = 0;
    for (let i = 0; i < bCount; i++) {
      const angle = (i / bCount) * Math.PI * 2 + 0.11;
      const dist = i % 3 === 0 ? 78 + (i % 5) * 12 : 275 + (i % 4) * 20;
      const bx = Math.cos(angle) * dist;
      const bz = Math.sin(angle) * dist;
      const q = queryNearestRoad(curve, bx, bz);
      if (q.distance < hw + 16) continue;
      if (track.landmarks.some((lm) => Math.hypot(bx - lm.x, bz - lm.z) < 42)) continue;
      const bw = 11 + (i % 4) * 4.2;
      const bd = 11 + ((i + 1) % 3) * 4.2;
      const bh = i % 3 === 0 ? 18 + (i % 4) * 8 : 26 + (i % 5) * 13;
      const by = groundHeightAt(curve, bx, bz);
      dummy.position.set(bx, by + bh * 0.5 - 1.5, bz);
      dummy.rotation.set(0, angle + rand() * 0.2, 0);
      dummy.scale.set(bw, bh, bd);
      dummy.updateMatrix();
      buildings.setMatrixAt(placedB++, dummy.matrix);
    }
    buildings.count = placedB;
    buildings.instanceMatrix.needsUpdate = true;
    buildings.computeBoundingSphere();
    root.add(buildings);
  }

  // 9. Authentic Rwandan Hillside Residential Neighborhoods (hundreds of tiled-roof houses!)
  const houseCount =
    track.biome === 'city'
      ? 230
      : track.biome === 'highland' || track.biome === 'lake'
      ? 125
      : track.biome === 'volcano' || track.biome === 'cliff'
      ? 95
      : 28; // sparse savannah lodges in Akagera

  const houseWallMat = new THREE.MeshStandardMaterial({
    map: textures.houseWall,
    emissiveMap: textures.houseEmissive,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.28,
    roughness: 0.85,
    metalness: 0.04,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    map: textures.roofColor,
    normalMap: textures.roofNormal,
    color: 0xffffff,
    roughness: 0.62,
    metalness: 0.25,
  });

  const houseBodyGeo = new THREE.BoxGeometry(1, 1, 1);
  const houseRoofGeo = new THREE.ConeGeometry(0.84, 0.55, 4);
  houseRoofGeo.rotateY(Math.PI / 4);

  const houseBodies = new THREE.InstancedMesh(houseBodyGeo, houseWallMat, houseCount);
  const houseRoofs = new THREE.InstancedMesh(houseRoofGeo, roofMat, houseCount);
  const hDummy = new THREE.Object3D();
  const hWallColor = new THREE.Color();
  const hRoofColor = new THREE.Color();

  const wallPalette = [0xf5ebd8, 0xe8d4b4, 0xf2dfc4, 0xdcc5a4, 0xe7e5e4, 0xdba888];
  const roofPalette = [0xb34329, 0x993520, 0x2c5282, 0x708090, 0x2d6a4f, 0xc24e2d];

  let placedH = 0;
  let triesH = 0;
  while (placedH < houseCount && triesH < houseCount * 8) {
    triesH++;
    const angle = rand() * Math.PI * 2;
    const minRad = track.hasWater ? 155 : 70;
    const maxRad = 445;
    const rad = minRad + Math.pow(rand(), 0.72) * (maxRad - minRad);
    const hx = Math.cos(angle) * rad;
    const hz = Math.sin(angle) * rad;
    const q = queryNearestRoad(curve, hx, hz);
    if (q.distance < hw + 13) continue;
    if (isWaterAt(curve, hx, hz)) continue;
    if (track.landmarks.some((lm) => Math.hypot(hx - lm.x, hz - lm.z) < 42)) continue;

    const hy = groundHeightAt(curve, hx, hz);
    if (track.hasWater && hy < track.waterLevel + 1.8) continue;

    const w = 5.4 + rand() * 5.8;
    const d = 5.2 + rand() * 4.8;
    const h = 3.2 + rand() * 2.8;
    const foundation = 3.6;
    const totalH = h + foundation;
    const rotY = Math.atan2(q.sample.x - hx, q.sample.z - hz) + (rand() - 0.5) * 0.45;

    // Deeply embedded lower wall foundation prevents floating on steep Rwandan hillsides
    hDummy.position.set(hx, hy + totalH * 0.5 - foundation, hz);
    hDummy.rotation.set(0, rotY, 0);
    hDummy.scale.set(w, totalH, d);
    hDummy.updateMatrix();
    houseBodies.setMatrixAt(placedH, hDummy.matrix);
    hWallColor.setHex(wallPalette[placedH % wallPalette.length]);
    houseBodies.setColorAt(placedH, hWallColor);

    hDummy.position.set(hx, hy + h + h * 0.34, hz);
    hDummy.scale.set(w * 1.12, h * 0.78, d * 1.12);
    hDummy.updateMatrix();
    houseRoofs.setMatrixAt(placedH, hDummy.matrix);
    // Iconic Kigali terracotta red roofs dominate with blue/silver/green accents
    const rPick = rand() < 0.58 ? roofPalette[0] : roofPalette[1 + Math.floor(rand() * (roofPalette.length - 1))];
    hRoofColor.setHex(rPick);
    houseRoofs.setColorAt(placedH, hRoofColor);
    placedH++;
  }
  houseBodies.count = placedH;
  houseRoofs.count = placedH;
  houseBodies.instanceMatrix.needsUpdate = true;
  houseRoofs.instanceMatrix.needsUpdate = true;
  if (houseBodies.instanceColor) houseBodies.instanceColor.needsUpdate = true;
  if (houseRoofs.instanceColor) houseRoofs.instanceColor.needsUpdate = true;
  houseBodies.computeBoundingSphere();
  houseRoofs.computeBoundingSphere();
  root.add(houseBodies, houseRoofs);

  // 10. Boulevard Streetlights + Soft Warm Ground Light Pools
  const poleGeo = new THREE.CylinderGeometry(0.11, 0.16, 7.6, 6);
  const armGeo = new THREE.BoxGeometry(1.1, 0.14, 0.14);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.78 });
  const poolGeo = new THREE.PlaneGeometry(13, 13);
  const lampInterval = track.biome === 'city' ? 9 : track.biome === 'lake' ? 12 : 18;
  for (let i = 0; i < nS; i += lampInterval) {
    const s = samples[i];
    const side = i % (lampInterval * 2) === 0 ? 1 : -1;
    const lx = s.x + s.nx * (hw + 2.65) * side;
    const lz = s.z + s.nz * (hw + 2.65) * side;
    const ly = s.y + 0.2;
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.set(lx, ly + 3.8, lz);
    const arm = new THREE.Mesh(armGeo, poleMat);
    arm.position.set(lx - s.nx * side * 0.5, ly + 7.55, lz - s.nz * side * 0.5);
    arm.rotation.y = Math.atan2(s.tx, s.tz) + Math.PI / 2;
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff8dc,
      emissive: 0xffcf70,
      emissiveIntensity: 0.5,
    });
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.22, 0.45), bulbMat);
    bulb.position.set(lx - s.nx * side * 0.85, ly + 7.45, lz - s.nz * side * 0.85);
    root.add(pole, arm, bulb);
    lampLights.push(bulb);

    // Ground light pool decal (visible at dusk & night)
    const poolMat = new THREE.MeshBasicMaterial({
      map: textures.lightPool,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const pool = new THREE.Mesh(poolGeo, poolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(lx - s.nx * side * 2.2, s.y + 0.14, lz - s.nz * side * 2.2);
    root.add(pool);
    lampPoolMeshes.push(pool);
  }

  // 11. Realistic Organic Branching Trees w/ Alpha-Cutout Leaf/Blossom/Pine Crowns + Wind Sway
  const isSavannah = track.biome === 'savannah';
  const isPineBiome = track.biome === 'volcano' || track.biome === 'cliff';
  const treeCount = 290;

  const trunkGeo = buildBranchingTrunkGeo(isSavannah, isPineBiome);
  const trunkMat = new THREE.MeshStandardMaterial({
    map: textures.barkColor,
    normalMap: textures.barkNormal,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughness: 0.94,
    metalness: 0.02,
  });

  const leafCrownGeo = buildLeafCrownGeo(isSavannah, isPineBiome);
  const mainLeafMat = new THREE.MeshStandardMaterial({
    map: isPineBiome ? textures.pineBough : textures.leafCluster,
    alphaTest: 0.38,
    side: THREE.DoubleSide,
    roughness: 0.78,
    metalness: 0.02,
    color: 0xffffff,
  });
  attachWindSway(mainLeafMat, windUniforms, isPineBiome ? 0.24 : 0.34, -0.5);

  const jacMat = new THREE.MeshStandardMaterial({
    map: textures.jacarandaCluster,
    alphaTest: 0.34,
    side: THREE.DoubleSide,
    roughness: 0.76,
    metalness: 0.02,
    color: 0xffffff,
  });
  attachWindSway(jacMat, windUniforms, 0.34, -0.5);

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
  trunks.castShadow = true;
  trunks.receiveShadow = true;
  const leafCrowns = new THREE.InstancedMesh(leafCrownGeo, mainLeafMat, treeCount);
  leafCrowns.castShadow = true;
  leafCrowns.receiveShadow = true;
  const jacCrowns = new THREE.InstancedMesh(leafCrownGeo, jacMat, treeCount);
  jacCrowns.castShadow = true;
  jacCrowns.receiveShadow = true;

  // Soft ground contact shadow under every tree for realistic dappled anchorage
  const treeShadowGeo = new THREE.PlaneGeometry(isSavannah ? 13 : 9.5, isSavannah ? 13 : 9.5);
  treeShadowGeo.rotateX(-Math.PI / 2);
  const treeShadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadow,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const treeShadows = new THREE.InstancedMesh(treeShadowGeo, treeShadowMat, treeCount);

  const tDummy = new THREE.Object3D();
  const cTree = new THREE.Color();
  let placedT = 0;
  let placedLeaf = 0;
  let placedJac = 0;
  let triesT = 0;

  while (placedT < treeCount && triesT < 1800) {
    triesT++;
    const angle = rand() * Math.PI * 2;
    const rad = 28 + rand() * 430;
    const tx = Math.cos(angle) * rad;
    const tz = Math.sin(angle) * rad;
    const q = queryNearestRoad(curve, tx, tz);
    if (q.distance < hw + 7.0) continue;
    if (isWaterAt(curve, tx, tz)) continue;
    if (track.landmarks.some((lm) => Math.hypot(tx - lm.x, tz - lm.z) < (lm.kind === 'convention_center' ? 54 : 34))) continue;

    const ty = groundHeightAt(curve, tx, tz);
    const scale = 0.78 + rand() * 0.78;
    const rotY = rand() * Math.PI * 2;

    tDummy.position.set(tx, ty, tz);
    tDummy.rotation.set(0, rotY, 0);
    tDummy.scale.set(scale, scale, scale);
    tDummy.updateMatrix();
    trunks.setMatrixAt(placedT, tDummy.matrix);

    // Dappled tree canopy ground shadow
    tDummy.position.set(tx, ty + 0.08, tz);
    tDummy.scale.set(scale, 1, scale);
    tDummy.updateMatrix();
    treeShadows.setMatrixAt(placedT, tDummy.matrix);

    // Crown placement matched precisely onto upper branching limbs
    const crownY = isPineBiome ? ty : ty + (isSavannah ? 5.1 : 4.95) * scale;
    tDummy.position.set(tx, crownY, tz);
    tDummy.rotation.set((rand() - 0.5) * 0.08, rotY, (rand() - 0.5) * 0.08);
    tDummy.scale.set(scale, scale, scale);
    tDummy.updateMatrix();

    const isJacaranda = track.biome === 'city' && rand() < 0.28;
    if (isJacaranda) {
      jacCrowns.setMatrixAt(placedJac, tDummy.matrix);
      cTree.setHex(0xffffff).offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.08, (rand() - 0.5) * 0.08);
      jacCrowns.setColorAt(placedJac, cTree);
      placedJac++;
    } else {
      leafCrowns.setMatrixAt(placedLeaf, tDummy.matrix);
      if (isSavannah) {
        cTree.setHex(0xc8cf7e).offsetHSL(0, 0, (rand() - 0.5) * 0.1);
      } else if (isPineBiome) {
        cTree.setHex(0xb8dec0).offsetHSL(0, 0, (rand() - 0.5) * 0.12);
      } else {
        cTree.setHex(0xd6edd0).offsetHSL(0, 0, (rand() - 0.5) * 0.12);
      }
      leafCrowns.setColorAt(placedLeaf, cTree);
      placedLeaf++;
    }
    placedT++;
  }

  trunks.count = placedT;
  treeShadows.count = placedT;
  leafCrowns.count = placedLeaf;
  jacCrowns.count = placedJac;
  trunks.instanceMatrix.needsUpdate = true;
  treeShadows.instanceMatrix.needsUpdate = true;
  leafCrowns.instanceMatrix.needsUpdate = true;
  jacCrowns.instanceMatrix.needsUpdate = true;
  if (leafCrowns.instanceColor) leafCrowns.instanceColor.needsUpdate = true;
  if (jacCrowns.instanceColor) jacCrowns.instanceColor.needsUpdate = true;
  trunks.computeBoundingSphere();
  treeShadows.computeBoundingSphere();
  leafCrowns.computeBoundingSphere();
  jacCrowns.computeBoundingSphere();
  root.add(trunks, treeShadows, leafCrowns);
  if (placedJac > 0) root.add(jacCrowns);

  // 11b. Lush Roadside & Hillside Swaying Grass Tufts (1,050 instanced alpha-cutout tufts)
  const grassCount = 1050;
  const grassGeo = buildGrassTuftGeo();
  const grassMat = new THREE.MeshStandardMaterial({
    map: textures.grassTuft,
    alphaTest: 0.34,
    side: THREE.DoubleSide,
    roughness: 0.85,
    metalness: 0.0,
    color: track.biome === 'savannah' ? 0xd9c57a : 0xcbe8b5,
  });
  attachWindSway(grassMat, windUniforms, 0.22, 0.15);
  const grassMesh = new THREE.InstancedMesh(grassGeo, grassMat, grassCount);
  const gDummy = new THREE.Object3D();
  const cTuft = new THREE.Color();
  let placedG = 0;

  // Concentrate 60% lush tufts tightly along road shoulders & cutbanks for immediate realism
  for (let i = 0; i < grassCount; i++) {
    let gx = 0;
    let gz = 0;
    if (i < grassCount * 0.62) {
      const s = samples[Math.floor(rand() * nS)];
      const side = rand() > 0.5 ? 1 : -1;
      const dist = hw + swW + 0.65 + Math.pow(rand(), 0.7) * 16;
      gx = s.x + s.nx * side * dist + (rand() - 0.5) * 2.5;
      gz = s.z + s.nz * side * dist + (rand() - 0.5) * 2.5;
    } else {
      const ang = rand() * Math.PI * 2;
      const rad = 32 + rand() * 320;
      gx = Math.cos(ang) * rad;
      gz = Math.sin(ang) * rad;
    }
    const q = queryNearestRoad(curve, gx, gz);
    if (q.distance < hw + swW + 0.4) continue;
    if (isWaterAt(curve, gx, gz)) continue;
    const gy = groundHeightAt(curve, gx, gz);
    if (track.hasWater && gy < track.waterLevel + 0.55) continue;

    const gs = 0.65 + rand() * 0.95;
    gDummy.position.set(gx, gy - 0.04, gz);
    gDummy.rotation.set(0, rand() * Math.PI, 0);
    gDummy.scale.set(gs * (0.9 + rand() * 0.5), gs, gs * (0.9 + rand() * 0.5));
    gDummy.updateMatrix();
    grassMesh.setMatrixAt(placedG, gDummy.matrix);
    cTuft.setHex(track.biome === 'savannah' ? 0xd8c373 : 0xd2edb8).offsetHSL(
      (rand() - 0.5) * 0.04,
      (rand() - 0.5) * 0.1,
      (rand() - 0.5) * 0.12
    );
    grassMesh.setColorAt(placedG, cTuft);
    placedG++;
  }
  grassMesh.count = placedG;
  grassMesh.instanceMatrix.needsUpdate = true;
  if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
  grassMesh.computeBoundingSphere();
  root.add(grassMesh);

  // 12. Living Pedestrians strolling along civic plazas & landmarks
  const pedPalette = [0xeab308, 0x0284c7, 0xef4444, 0x16a34a, 0xf97316, 0x8b5cf6];
  const primaryLm = track.landmarks[0];
  if (primaryLm) {
    for (let i = 0; i < 12; i++) {
      const pg = new THREE.Group();
      const shirt = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.2, 0.44, 4, 8),
        new THREE.MeshStandardMaterial({ color: pedPalette[i % pedPalette.length], roughness: 0.72 })
      );
      shirt.position.y = 1.05;
      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.17, 10, 10),
        new THREE.MeshStandardMaterial({ color: 0x6b442a, roughness: 0.68 })
      );
      head.position.y = 1.56;
      const legs = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.7, 0.2),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 })
      );
      legs.position.y = 0.35;
      pg.add(shirt, head, legs);
      const radius = 33 + (i % 3) * 5;
      const angle = (i / 12) * Math.PI * 2;
      const px = primaryLm.x + Math.cos(angle) * radius;
      const pz = primaryLm.z + Math.sin(angle) * radius;
      pg.position.set(px, groundHeightAt(curve, px, pz), pz);
      root.add(pg);
      pedestrians.push({
        mesh: pg,
        baseX: primaryLm.x,
        baseZ: primaryLm.z,
        angle,
        radius,
        speed: 0.08 + (i % 3) * 0.025,
      });
    }
  }

  return {
    root,
    skyMaterial,
    waterMaterial,
    roadMat,
    houseWallMat,
    skylineMat,
    landmarkGlows,
    lampLights,
    lampPoolMeshes,
    cloudBands,
    boats,
    pedestrians,
    windUniforms,
    dispose: () => {
      checkerTex.dispose();
      root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
          if (Array.isArray(m.material)) {
            m.material.forEach((mat) => mat.dispose());
          } else {
            m.material.dispose();
          }
        }
      });
    },
  };
}

/**
 * Smooth continuous 24-hour dynamic lighting, sky scattering, clouds, wet road reflections,
 * night streetlamps, glowing Kigali windows, and weather/lightning flash.
 */
export function applyEnvironmentLighting(
  world: BuiltWorld,
  track: TrackDef,
  timeHours: number,
  weather: WeatherMode,
  sunLight: THREE.DirectionalLight,
  hemiLight: THREE.HemisphereLight,
  scene: THREE.Scene,
  stormFlash = 0
): void {
  const sky = world.skyMaterial.uniforms;
  const fog = scene.fog as THREE.FogExp2;

  const h = ((timeHours % 24) + 24) % 24;
  // Solar elevation curve: sunrise ~6:00, zenith ~12:30, sunset ~18:30
  const sunPhase = ((h - 6.0) / 12.5) * Math.PI;
  const sunElev = Math.sin(sunPhase); // -1 midnight .. +1 noon
  const sunAz = Math.cos(sunPhase);
  const daylight = Math.max(0, Math.min(1, (sunElev + 0.14) / 0.55));
  const goldenFactor = Math.exp(-Math.pow((sunElev - 0.14) / 0.24, 2));
  const nightFactor = Math.max(0, Math.min(1, (-sunElev + 0.05) / 0.35));

  const cTop = new THREE.Color('#040a1e').lerp(
    new THREE.Color(track.palette.skyTop),
    daylight
  );
  if (goldenFactor > 0.05) {
    cTop.lerp(new THREE.Color('#1d56a5'), goldenFactor * 0.62);
  }
  const cHoriz = new THREE.Color('#122444')
    .lerp(new THREE.Color('#d2ecff'), daylight)
    .lerp(new THREE.Color('#ffbc75'), goldenFactor * 0.85);

  const isRain = weather === 'rain' || weather === 'storm';
  const isStorm = weather === 'storm';
  const isMist = weather === 'mist';

  if (isRain) {
    const rainTop = nightFactor > 0.5 ? '#060c18' : isStorm ? '#1b2430' : '#3a4a5c';
    const rainHoriz = nightFactor > 0.5 ? '#122038' : isStorm ? '#2f3d4d' : '#64768a';
    cTop.lerp(new THREE.Color(rainTop), isStorm ? 0.82 : 0.65);
    cHoriz.lerp(new THREE.Color(rainHoriz), isStorm ? 0.78 : 0.6);
  } else if (isMist) {
    cHoriz.lerp(new THREE.Color('#cbd8dc'), 0.52);
  }

  const sunCol = new THREE.Color('#80b3ff')
    .lerp(new THREE.Color('#fff9ea'), Math.max(0.15, daylight))
    .lerp(new THREE.Color('#ffba70'), goldenFactor * 0.78);

  sky.topColor.value.copy(cTop);
  sky.horizonColor.value.copy(cHoriz);
  sky.sunColor.value.copy(sunCol);
  sky.sunDir.value.set(sunAz * 0.82, Math.max(0.05, sunElev), -0.62).normalize();
  sky.starStrength.value = isRain ? 0 : nightFactor;
  sky.cloudCover.value = isStorm ? 0.92 : weather === 'rain' ? 0.78 : isMist ? 0.58 : 0.34;
  sky.cloudColor.value
    .set(isStorm ? '#2b3545' : weather === 'rain' ? '#526277' : '#fff6ea')
    .lerp(new THREE.Color('#132138'), nightFactor * 0.78);
  sky.stormFlash.value = stormFlash;

  // Main directional sun/moon light + ambient hemisphere fill
  sunLight.color.copy(sunCol);
  const baseSunInt = nightFactor > 0.65 ? 0.32 : (1.15 + daylight * 1.9) * (isRain ? 0.55 : 1);
  sunLight.intensity = baseSunInt + stormFlash * 4.2;
  hemiLight.color
    .set('#1e3a5f')
    .lerp(new THREE.Color(track.palette.ambientSky), daylight);
  hemiLight.groundColor
    .set('#0a111e')
    .lerp(new THREE.Color(track.palette.ambientGround), daylight);
  hemiLight.intensity = (0.24 + daylight * 0.82) * (isRain ? 0.85 : 1) + stormFlash * 2.0;

  // Atmospheric fog
  const fogMult = isStorm ? 2.4 : weather === 'rain' ? 1.9 : isMist ? 2.2 : 0.92;
  fog.color.copy(cHoriz);
  fog.density = track.palette.fogDensity * fogMult * (nightFactor > 0.7 ? 1.15 : 1);
  scene.background = fog.color.clone();

  // Sync water shader sky & sun reflections
  if (world.waterMaterial) {
    world.waterMaterial.uniforms.uSkyColor.value.copy(cHoriz);
    world.waterMaterial.uniforms.uSunColor.value.copy(sunCol);
    world.waterMaterial.uniforms.uSunDir.value.copy(sky.sunDir.value);
  }

  // Realistic damp asphalt sheen during rain & storm without foil-like normal distortion
  world.roadMat.roughness = isRain ? 0.34 : isMist ? 0.62 : 0.86;
  world.roadMat.metalness = isRain ? 0.18 : 0.08;
  world.roadMat.normalScale.set(isRain ? 0.07 : 0.22, isRain ? 0.07 : 0.22);

  // Dynamic glowing windows on Kigali skyscrapers & hillside houses at dusk/night!
  const windowGlow = Math.max(0.2, nightFactor * 1.95 + goldenFactor * 0.52 + (isRain ? 0.35 : 0));
  world.houseWallMat.emissiveIntensity = windowGlow * 0.95;
  if (world.skylineMat) {
    world.skylineMat.emissiveIntensity = windowGlow * 1.25;
  }

  // Boulevard streetlights & soft ground pools
  const lampOn = Math.max(0, nightFactor + goldenFactor * 0.45 + (isStorm ? 0.6 : weather === 'rain' ? 0.35 : 0));
  const lampIntensity = 0.4 + lampOn * 2.8;
  for (const l of world.lampLights) {
    (l.material as THREE.MeshStandardMaterial).emissiveIntensity = lampIntensity;
  }
  const poolOpacity = Math.min(0.55, lampOn * 0.42);
  for (const p of world.lampPoolMeshes) {
    (p.material as THREE.MeshBasicMaterial).opacity = poolOpacity;
  }
}
