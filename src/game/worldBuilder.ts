import * as THREE from 'three';
import { TimeOfDay, TrackDef } from './types';
import {
  TrackCurveData,
  groundHeightAt,
  isWaterAt,
  queryNearestRoad,
  sampleAtDistance,
} from './trackMath';
import { ProceduralTextureSet } from './textures';
import { buildLandmarkMesh } from './models';

export interface BuiltWorld {
  root: THREE.Group;
  skyMaterial: THREE.ShaderMaterial;
  waterMaterial: THREE.ShaderMaterial | null;
  landmarkGlows: THREE.Mesh[];
  lampLights: THREE.Mesh[];
  pedestrians: Array<{ mesh: THREE.Group; baseX: number; baseZ: number; angle: number; radius: number; speed: number }>;
  dispose: () => void;
}

/**
 * Build a complete lush Rwanda biome world with sky dome, rolling terrain,
 * textured curved asphalt highway, lakes/water shaders, distant volcanic/hill
 * silhouettes, Kigali skyline towers, instanced foliage, streetlights, and landmarks.
 */
export function buildRwandaWorld(
  curve: TrackCurveData,
  textures: ProceduralTextureSet,
  castShadow: boolean
): BuiltWorld {
  const track = curve.track;
  const root = new THREE.Group();
  const landmarkGlows: THREE.Mesh[] = [];
  const lampLights: THREE.Mesh[] = [];
  const pedestrians: BuiltWorld['pedestrians'] = [];

  // 1. Atmospheric Sky Dome Shader (day -> golden -> dusk -> starry night)
  const skyGeo = new THREE.SphereGeometry(920, 24, 16);
  const skyMaterial = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(track.palette.skyTop) },
      horizonColor: { value: new THREE.Color(track.palette.skyHorizon) },
      sunDir: { value: new THREE.Vector3(0.45, 0.42, -0.78).normalize() },
      sunColor: { value: new THREE.Color(track.palette.sunColor) },
      starStrength: { value: 0.0 },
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
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      uniform float starStrength;
      varying vec3 vWorldDir;
      float hash(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      void main() {
        float h = clamp(vWorldDir.y, 0.0, 1.0);
        vec3 col = mix(horizonColor, topColor, pow(h, 0.62));
        float sunAmt = max(dot(normalize(vWorldDir), normalize(sunDir)), 0.0);
        col += sunColor * (pow(sunAmt, 8.0) * 0.28 + pow(sunAmt, 96.0) * 0.85);
        if (starStrength > 0.01 && h > 0.08) {
          float s = step(0.9965, hash(floor(vWorldDir * 140.0)));
          col += vec3(s * starStrength * smoothstep(0.08, 0.45, h));
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  root.add(new THREE.Mesh(skyGeo, skyMaterial));

  // 2. Sculpted Rwanda terrain mesh with biome vertex coloring
  const terrainSize = 980;
  const segs = 112;
  const terrainGeo = new THREE.PlaneGeometry(terrainSize, terrainSize, segs, segs);
  terrainGeo.rotateX(-Math.PI / 2);
  const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(posAttr.count * 3);

  const cGrass = new THREE.Color(track.palette.grassBase);
  const cEarth = new THREE.Color(track.palette.earthBase);
  const cHill = new THREE.Color(track.palette.hillAccent);
  const cTmp = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const y = groundHeightAt(curve, x, z);
    posAttr.setY(i, y);

    const q = queryNearestRoad(curve, x, z);
    const distFromRoad = q.distance;
    const n = (Math.sin(x * 0.04) * Math.cos(z * 0.04) + 1) * 0.5;

    if (track.hasWater && y < track.waterLevel + 1.0) {
      cTmp.set(track.biome === 'savannah' ? '#9a7b4f' : '#c8b38a');
    } else if (distFromRoad > curve.halfWidth && distFromRoad < curve.halfWidth + 8.5) {
      // Signature Rwanda red-earth roadside cutbanks
      cTmp.copy(cEarth).lerp(cGrass, Math.max(0, (distFromRoad - curve.halfWidth) / 8.5) * 0.55);
    } else if (y > 14) {
      cTmp.copy(cHill).lerp(cEarth, Math.min(0.45, (y - 14) / 36));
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
    roughness: 0.92,
    metalness: 0.02,
    bumpMap: textures.terrainBump,
    bumpScale: 0.35,
  });
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  root.add(terrainMesh);

  // 3. Textured ribbon road geometry along closed Catmull-Rom spline
  const samples = curve.samples;
  const nS = samples.length;
  const roadVerts: number[] = [];
  const roadUvs: number[] = [];
  const roadIndices: number[] = [];
  const hw = curve.halfWidth;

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
  }
  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadVerts, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUvs, 2));
  roadGeo.setIndex(roadIndices);
  roadGeo.computeVertexNormals();

  const roadMat = new THREE.MeshStandardMaterial({
    map: textures.roadColor,
    roughnessMap: textures.roadRoughness,
    roughness: 0.88,
    metalness: 0.08,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  root.add(roadMesh);

  // 4. Shimmering animated water shader for Lake Kivu, Kivu Belt & Akagera waterhole
  let waterMaterial: THREE.ShaderMaterial | null = null;
  if (track.hasWater) {
    const waterGeo = new THREE.CircleGeometry(track.biome === 'savannah' ? 72 : 160, 48);
    waterGeo.rotateX(-Math.PI / 2);
    waterMaterial = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: {
        uTime: { value: 0 },
        uDeepColor: { value: new THREE.Color(track.biome === 'savannah' ? '#2e6f73' : '#0369a1') },
        uShallowColor: { value: new THREE.Color(track.biome === 'savannah' ? '#4fa39b' : '#22d3ee') },
        uSunColor: { value: new THREE.Color(track.palette.sunColor) },
      },
      vertexShader: `
        uniform float uTime;
        varying vec2 vUv;
        varying float vWave;
        void main() {
          vUv = uv;
          vec3 p = position;
          float w = sin(p.x * 0.08 + uTime * 1.3) * 0.16 + cos(p.z * 0.09 - uTime * 1.1) * 0.14;
          p.y += w;
          vWave = w;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uDeepColor;
        uniform vec3 uShallowColor;
        uniform vec3 uSunColor;
        varying vec2 vUv;
        varying float vWave;
        void main() {
          float dist = length(vUv - 0.5) * 2.0;
          vec3 base = mix(uDeepColor, uShallowColor, smoothstep(0.25, 0.95, dist));
          base += uSunColor * smoothstep(0.08, 0.28, vWave) * 0.22;
          gl_FragColor = vec4(base, 0.88);
        }
      `,
    });
    const waterMesh = new THREE.Mesh(waterGeo, waterMaterial);
    if (track.biome === 'savannah') {
      waterMesh.position.set(105, track.waterLevel, 15);
    } else {
      waterMesh.position.set(0, track.waterLevel, 0);
    }
    root.add(waterMesh);
  }

  // 5. Start / Finish Gantry Archway with Rwanda Tricolor Ribbon
  const startPt = sampleAtDistance(curve, 0);
  const archGroup = new THREE.Group();
  archGroup.position.set(startPt.x, startPt.y, startPt.z);
  archGroup.rotation.y = Math.atan2(startPt.tx, startPt.tz);
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.7 });
  for (const side of [-hw - 1.2, hw + 1.2]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(1.1, 8.8, 1.4), pillarMat);
    p.position.set(side, 4.4, 0);
    p.castShadow = castShadow;
    archGroup.add(p);
  }
  const crossbar = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 + 3.8, 1.6, 1.6), pillarMat);
  crossbar.position.set(0, 8.6, 0);
  archGroup.add(crossbar);

  const triColors = [0x00a1de, 0xfad201, 0x20603d];
  for (let i = 0; i < 3; i++) {
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry((hw * 2 + 2.8) / 3, 0.36, 1.72),
      new THREE.MeshStandardMaterial({
        color: triColors[i],
        emissive: triColors[i],
        emissiveIntensity: 0.85,
      })
    );
    strip.position.set((-hw - 1.4) + ((hw * 2 + 2.8) / 3) * (i + 0.5), 8.6, 0);
    archGroup.add(strip);
    landmarkGlows.push(strip);
  }
  // Checkered start line strip slightly above road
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

  // 6. Iconic Virunga volcano peaks (Musanze) & Kigali distant skyline silhouette
  if (track.biome === 'volcano') {
    const peakMat = new THREE.MeshStandardMaterial({ color: 0x384a40, roughness: 0.94 });
    const peakSnowMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.88 });
    const peaks = [
      { x: -240, z: -410, r: 170, h: 210 },
      { x: 140, z: -440, r: 195, h: 245 },
      { x: 390, z: -260, r: 160, h: 190 },
      { x: -390, z: -210, r: 155, h: 185 },
    ];
    for (const pk of peaks) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(pk.r, pk.h, 14), peakMat);
      cone.position.set(pk.x, pk.h * 0.42, pk.z);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(pk.r * 0.28, pk.h * 0.28, 12), peakSnowMat);
      cap.position.set(pk.x, pk.h * 0.78, pk.z);
      root.add(cone, cap);
    }
  }

  // 7. Landmark monuments
  for (const lm of track.landmarks) {
    const { group, glowMeshes } = buildLandmarkMesh(lm, textures, castShadow);
    const ly = groundHeightAt(curve, lm.x, lm.z);
    group.position.set(lm.x, track.hasWater && lm.kind === 'lake_pier' ? track.waterLevel - 0.5 : ly, lm.z);
    root.add(group);
    landmarkGlows.push(...glowMeshes);
  }

  // 8. Kigali City skyline towers ring + boulevard streetlights
  if (track.biome === 'city') {
    const bMat = new THREE.MeshStandardMaterial({
      map: textures.facadeColor,
      emissiveMap: textures.facadeEmissive,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.6,
      roughness: 0.32,
      metalness: 0.62,
    });
    const bCount = 34;
    const bGeo = new THREE.BoxGeometry(1, 1, 1);
    const buildings = new THREE.InstancedMesh(bGeo, bMat, bCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < bCount; i++) {
      const angle = (i / bCount) * Math.PI * 2 + 0.14;
      const dist = i % 3 === 0 ? 78 + (i % 5) * 9 : 275 + (i % 4) * 18;
      const bx = Math.cos(angle) * dist;
      const bz = Math.sin(angle) * dist;
      const q = queryNearestRoad(curve, bx, bz);
      if (q.distance < curve.halfWidth + 14) {
        dummy.scale.set(0.01, 0.01, 0.01);
        dummy.position.set(0, -50, 0);
      } else {
        const bw = 12 + (i % 4) * 4;
        const bd = 12 + ((i + 1) % 3) * 4;
        const bh = i % 3 === 0 ? 14 + (i % 4) * 7 : 22 + (i % 5) * 10;
        const by = groundHeightAt(curve, bx, bz);
        dummy.position.set(bx, by + bh * 0.5 - 1, bz);
        dummy.rotation.set(0, angle, 0);
        dummy.scale.set(bw, bh, bd);
      }
      dummy.updateMatrix();
      buildings.setMatrixAt(i, dummy.matrix);
    }
    buildings.instanceMatrix.needsUpdate = true;
    buildings.computeBoundingSphere();
    root.add(buildings);
  }

  // Roadside streetlights (on Kigali, Lake Kivu & start straight everywhere)
  const poleGeo = new THREE.CylinderGeometry(0.11, 0.16, 7.2, 6);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.75 });
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0xfff8dc,
    emissive: 0xffd580,
    emissiveIntensity: 1.0,
  });
  const lampInterval = track.biome === 'city' ? 10 : track.biome === 'lake' ? 14 : 20;
  for (let i = 0; i < nS; i += lampInterval) {
    const s = samples[i];
    const side = i % (lampInterval * 2) === 0 ? 1 : -1;
    const lx = s.x + s.nx * (hw + 2.1) * side;
    const lz = s.z + s.nz * (hw + 2.1) * side;
    const ly = s.y;
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.set(lx, ly + 3.6, lz);
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.24, 0.42), lampMat);
    bulb.position.set(lx - s.nx * side * 0.65, ly + 7.2, lz - s.nz * side * 0.65);
    root.add(pole, bulb);
    lampLights.push(bulb);
  }

  // 9. InstancedMesh Rwanda foliage (acacias, palms, jacarandas, montane pines)
  const treeCount = 150;
  const trunkGeo = new THREE.CylinderGeometry(0.28, 0.42, 4.8, 6);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c3d28, roughness: 0.92 });
  const canopyGeo =
    track.biome === 'savannah'
      ? new THREE.CylinderGeometry(4.6, 2.2, 1.35, 9) // Iconic flat-topped Acacia!
      : track.biome === 'volcano' || track.biome === 'cliff'
      ? new THREE.ConeGeometry(2.8, 7.6, 7)
      : new THREE.DodecahedronGeometry(3.1, 0);
  const canopyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
  const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, treeCount);
  const dummy = new THREE.Object3D();
  const cTree = new THREE.Color();

  let placed = 0;
  let attempts = 0;
  while (placed < treeCount && attempts < 900) {
    attempts++;
    const angle = Math.random() * Math.PI * 2;
    const rad = 28 + Math.random() * 345;
    const tx = Math.cos(angle) * rad;
    const tz = Math.sin(angle) * rad;
    const q = queryNearestRoad(curve, tx, tz);
    if (q.distance < hw + 8.5) continue;
    if (isWaterAt(curve, tx, tz)) continue;
    if (track.landmarks.some((lm) => Math.hypot(tx - lm.x, tz - lm.z) < 28)) continue;

    const ty = groundHeightAt(curve, tx, tz);
    const scale = 0.78 + Math.random() * 0.55;

    dummy.position.set(tx, ty + 2.2 * scale, tz);
    dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
    dummy.scale.set(scale, scale, scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(placed, dummy.matrix);

    const canopyY = track.biome === 'savannah' ? 4.9 : track.biome === 'volcano' ? 5.6 : 5.2;
    dummy.position.set(tx, ty + canopyY * scale, tz);
    dummy.scale.set(scale * (track.biome === 'savannah' ? 1.15 : 1), scale, scale);
    dummy.updateMatrix();
    canopies.setMatrixAt(placed, dummy.matrix);

    if (track.biome === 'city' && Math.random() < 0.22) {
      // Purple Jacaranda accent trees in Kigali!
      cTree.setHex(0x7e57c2).offsetHSL(0, (Math.random() - 0.5) * 0.08, (Math.random() - 0.5) * 0.1);
    } else if (track.biome === 'savannah') {
      cTree.setHex(0x6b7c32).offsetHSL(0, 0, (Math.random() - 0.5) * 0.12);
    } else if (track.biome === 'volcano') {
      cTree.setHex(0x1f4e2e).offsetHSL(0, 0, (Math.random() - 0.5) * 0.09);
    } else {
      cTree.setHex(0x2d6a32).offsetHSL(0, 0, (Math.random() - 0.5) * 0.11);
    }
    canopies.setColorAt(placed, cTree);
    placed++;
  }
  trunks.count = placed;
  canopies.count = placed;
  trunks.instanceMatrix.needsUpdate = true;
  canopies.instanceMatrix.needsUpdate = true;
  if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
  trunks.computeBoundingSphere();
  canopies.computeBoundingSphere();
  root.add(trunks, canopies);

  // 10. Living world pedestrians strolling near landmarks
  const pedPalette = [0xeab308, 0x0284c7, 0xef4444, 0x16a34a, 0xf97316, 0x8b5cf6];
  const primaryLm = track.landmarks[0];
  if (primaryLm) {
    for (let i = 0; i < 8; i++) {
      const pg = new THREE.Group();
      const shirt = new THREE.Mesh(
        new THREE.BoxGeometry(0.45, 0.72, 0.28),
        new THREE.MeshStandardMaterial({ color: pedPalette[i % pedPalette.length], roughness: 0.75 })
      );
      shirt.position.y = 1.05;
      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.17, 8, 8),
        new THREE.MeshStandardMaterial({ color: 0x6b442a, roughness: 0.72 })
      );
      head.position.y = 1.56;
      const legs = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 0.7, 0.22),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 })
      );
      legs.position.y = 0.35;
      pg.add(shirt, head, legs);
      const radius = 24 + (i % 3) * 6;
      const angle = (i / 8) * Math.PI * 2;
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
    landmarkGlows,
    lampLights,
    pedestrians,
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

export function applyTimeOfDay(
  world: BuiltWorld,
  track: TrackDef,
  tod: TimeOfDay,
  sunLight: THREE.DirectionalLight,
  hemiLight: THREE.HemisphereLight,
  scene: THREE.Scene,
  weatherMist: boolean
): void {
  const sky = world.skyMaterial.uniforms;
  const fog = scene.fog as THREE.FogExp2;

  if (tod === 'golden') {
    sky.topColor.value.set(track.palette.skyTop);
    sky.horizonColor.value.set(track.palette.skyHorizon);
    sky.sunColor.value.set(track.palette.sunColor);
    sky.sunDir.value.set(0.55, 0.36, -0.75).normalize();
    sky.starStrength.value = 0.0;
    sunLight.color.set(track.palette.sunColor);
    sunLight.intensity = 2.4;
    sunLight.position.set(140, 110, -160);
    hemiLight.color.set(track.palette.ambientSky);
    hemiLight.groundColor.set(track.palette.ambientGround);
    hemiLight.intensity = 0.95;
    fog.color.set(track.palette.fogColor);
    fog.density = track.palette.fogDensity * (weatherMist ? 2.1 : 1);
  } else if (tod === 'midday') {
    sky.topColor.value.set('#1d6fb8');
    sky.horizonColor.value.set('#cce6f7');
    sky.sunColor.value.set('#fffbe8');
    sky.sunDir.value.set(0.2, 0.88, -0.35).normalize();
    sky.starStrength.value = 0.0;
    sunLight.color.set('#fff9ea');
    sunLight.intensity = 2.85;
    sunLight.position.set(60, 220, -90);
    hemiLight.color.set('#bae6fd');
    hemiLight.groundColor.set('#5e6b4f');
    hemiLight.intensity = 1.1;
    fog.color.set('#c6e0f0');
    fog.density = track.palette.fogDensity * 0.85 * (weatherMist ? 2.2 : 1);
  } else if (tod === 'dusk') {
    sky.topColor.value.set('#28214f');
    sky.horizonColor.value.set('#ec8b5e');
    sky.sunColor.value.set('#ffb067');
    sky.sunDir.value.set(-0.75, 0.16, -0.62).normalize();
    sky.starStrength.value = 0.25;
    sunLight.color.set('#ff9b61');
    sunLight.intensity = 1.65;
    sunLight.position.set(-180, 55, -130);
    hemiLight.color.set('#c084fc');
    hemiLight.groundColor.set('#4c3024');
    hemiLight.intensity = 0.72;
    fog.color.set('#c97f5c');
    fog.density = track.palette.fogDensity * 1.15 * (weatherMist ? 1.8 : 1);
  } else {
    // Night in Kigali — glowing Convention Centre & boulevard lights!
    sky.topColor.value.set('#030812');
    sky.horizonColor.value.set('#132238');
    sky.sunColor.value.set('#64748b');
    sky.sunDir.value.set(0.3, 0.65, -0.7).normalize();
    sky.starStrength.value = 1.0;
    sunLight.color.set('#93c5fd');
    sunLight.intensity = 0.55;
    sunLight.position.set(100, 140, -100);
    hemiLight.color.set('#1e3a5f');
    hemiLight.groundColor.set('#0f172a');
    hemiLight.intensity = 0.52;
    fog.color.set('#101c2e');
    fog.density = track.palette.fogDensity * 1.25 * (weatherMist ? 1.8 : 1);
  }

  scene.background = fog.color.clone();

  const lampIntensity = tod === 'night' ? 2.8 : tod === 'dusk' ? 1.8 : 0.4;
  for (const l of world.lampLights) {
    (l.material as THREE.MeshStandardMaterial).emissiveIntensity = lampIntensity;
  }
}
