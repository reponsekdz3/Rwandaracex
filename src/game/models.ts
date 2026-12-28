import * as THREE from 'three';
import { CarSpec, LandmarkDef } from './types';
import { ProceduralTextureSet } from './textures';

export interface SupercarRig {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  paintMaterials: THREE.MeshPhysicalMaterial[];
  wheels: THREE.Object3D[];
  frontSteerPivots: THREE.Object3D[];
  headlightMat: THREE.MeshStandardMaterial;
  taillightMat: THREE.MeshStandardMaterial;
  nitroFlames: THREE.Mesh[];
  shadowDisc: THREE.Mesh;
}

/**
 * Composite 12+ part procedural supercar with beveled sculpted silhouette,
 * clearcoat metallic paint, tinted cockpit glass, spinning alloy wheels,
 * calipers, rear spoiler, diffuser, dual exhausts, LED lights & contact shadow.
 */
export function buildSupercarMesh(
  spec: CarSpec,
  paintHex: string,
  textures: ProceduralTextureSet,
  castShadow: boolean
): SupercarRig {
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  group.add(bodyGroup);

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(paintHex),
    metalness: 0.72,
    roughness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
  });

  const accentMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(spec.accentColor),
    metalness: 0.6,
    roughness: 0.3,
  });

  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x16191f,
    metalness: 0.35,
    roughness: 0.68,
  });

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b1724,
    metalness: 0.1,
    roughness: 0.08,
    transparent: true,
    opacity: 0.82,
    clearcoat: 1.0,
  });

  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xd1d5db,
    metalness: 0.9,
    roughness: 0.2,
  });

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x18181b,
    metalness: 0.05,
    roughness: 0.88,
  });

  const caliperMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    metalness: 0.4,
    roughness: 0.35,
  });

  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfff4d6,
    emissiveIntensity: 1.8,
    roughness: 0.15,
  });

  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 1.4,
    roughness: 0.2,
  });

  // 1. Sculpted side profile extruded along X (car faces +Z)
  const profile = new THREE.Shape();
  if (spec.bodyStyle === 'wedge' || spec.bodyStyle === 'hyper') {
    profile.moveTo(-2.22, 0.28);
    profile.lineTo(-2.15, 0.78);
    profile.lineTo(-1.35, 0.98);
    profile.lineTo(-0.45, 1.15);
    profile.lineTo(0.45, 1.08);
    profile.lineTo(1.25, 0.68);
    profile.lineTo(2.26, 0.42);
    profile.lineTo(2.24, 0.24);
    profile.lineTo(-2.22, 0.24);
  } else if (spec.bodyStyle === 'rally') {
    profile.moveTo(-2.15, 0.34);
    profile.lineTo(-2.08, 0.92);
    profile.lineTo(-1.1, 1.08);
    profile.lineTo(-0.35, 1.38);
    profile.lineTo(0.65, 1.32);
    profile.lineTo(1.3, 0.88);
    profile.lineTo(2.18, 0.68);
    profile.lineTo(2.18, 0.3);
    profile.lineTo(-2.15, 0.3);
  } else {
    profile.moveTo(-2.18, 0.28);
    profile.lineTo(-2.1, 0.82);
    profile.lineTo(-1.25, 0.96);
    profile.lineTo(-0.4, 1.24);
    profile.lineTo(0.55, 1.2);
    profile.lineTo(1.28, 0.78);
    profile.lineTo(2.22, 0.48);
    profile.lineTo(2.2, 0.26);
    profile.lineTo(-2.18, 0.26);
  }
  profile.closePath();

  const bodyWidth = spec.bodyStyle === 'hyper' ? 1.88 : 1.76;
  const extrudeGeo = new THREE.ExtrudeGeometry(profile, {
    depth: bodyWidth,
    bevelEnabled: true,
    bevelThickness: 0.1,
    bevelSize: 0.06,
    bevelSegments: 2,
    curveSegments: 8,
  });
  // Rotate so shape X maps to +Z (forward), centered on X
  extrudeGeo.translate(0, 0, -bodyWidth / 2);
  extrudeGeo.rotateY(-Math.PI / 2);
  const chassis = new THREE.Mesh(extrudeGeo, paintMat);
  chassis.castShadow = castShadow;
  chassis.receiveShadow = true;
  bodyGroup.add(chassis);

  // 2. Sculpted carbon lower skirt & front splitter
  const splitter = new THREE.Mesh(new THREE.BoxGeometry(bodyWidth + 0.18, 0.09, 4.56), carbonMat);
  splitter.position.set(0, 0.26, 0.04);
  splitter.castShadow = castShadow;
  bodyGroup.add(splitter);

  // 3. Tinted cockpit canopy (separate sleek curved read)
  const canopyLen = spec.bodyStyle === 'spider' ? 1.35 : 1.75;
  const canopyY = spec.bodyStyle === 'rally' ? 1.2 : spec.bodyStyle === 'wedge' || spec.bodyStyle === 'hyper' ? 1.01 : 1.09;
  const canopy = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth - 0.34, 0.36, canopyLen),
    glassMat
  );
  canopy.position.set(0, canopyY, 0.05);
  canopy.scale.set(1, 1, 1);
  bodyGroup.add(canopy);

  // Center racing accent stripe across hood & roof
  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.04, 1.55),
    accentMat
  );
  stripe.position.set(0, spec.bodyStyle === 'rally' ? 0.88 : 0.72, 1.36);
  stripe.rotation.x = 0.26;
  bodyGroup.add(stripe);

  // 4. Side air intakes / mirrors
  for (const side of [-1, 1]) {
    const intake = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.28, 0.78), carbonMat);
    intake.position.set(side * (bodyWidth / 2 + 0.05), 0.56, -0.35);
    bodyGroup.add(intake);

    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.09, 0.16), paintMat);
    mirror.position.set(side * (bodyWidth / 2 + 0.08), 0.96, 0.72);
    bodyGroup.add(mirror);
  }

  // 5. Rear wing / spoiler
  if (spec.bodyStyle !== 'spider') {
    const wingY = spec.bodyStyle === 'hyper' ? 1.26 : spec.bodyStyle === 'rally' ? 1.3 : 1.14;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(bodyWidth + 0.12, 0.06, 0.38), carbonMat);
    wing.position.set(0, wingY, -1.96);
    wing.rotation.x = 0.08;
    wing.castShadow = castShadow;
    bodyGroup.add(wing);

    for (const side of [-0.55, 0.55]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.36, 0.22), accentMat);
      pylon.position.set(side, wingY - 0.18, -1.94);
      bodyGroup.add(pylon);
    }
  }

  // 6. Headlights & rear taillight bar
  for (const side of [-0.62, 0.62]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.09, 0.12), headlightMat);
    hl.position.set(side, 0.56, 2.24);
    bodyGroup.add(hl);
  }
  const tailBar = new THREE.Mesh(new THREE.BoxGeometry(bodyWidth - 0.22, 0.1, 0.08), taillightMat);
  tailBar.position.set(0, 0.68, -2.23);
  bodyGroup.add(tailBar);

  // 7. Rear diffuser & dual exhaust tips + nitro flame cones
  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(bodyWidth - 0.28, 0.2, 0.18), carbonMat);
  diffuser.position.set(0, 0.32, -2.22);
  bodyGroup.add(diffuser);

  const nitroFlames: THREE.Mesh[] = [];
  const exhaustGeo = new THREE.CylinderGeometry(0.07, 0.085, 0.18, 10);
  exhaustGeo.rotateX(Math.PI / 2);
  const flameGeo = new THREE.ConeGeometry(0.11, 1.35, 8);
  flameGeo.rotateX(-Math.PI / 2);
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  for (const side of [-0.34, 0.34]) {
    const pipe = new THREE.Mesh(exhaustGeo, rimMat);
    pipe.position.set(side, 0.34, -2.28);
    bodyGroup.add(pipe);

    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(side, 0.34, -2.95);
    flame.visible = false;
    bodyGroup.add(flame);
    nitroFlames.push(flame);
  }

  // 8. Four composite wheels (tire + rim + spokes + brake caliper)
  const wheelPositions: Array<{ x: number; z: number; front: boolean }> = [
    { x: bodyWidth / 2 + 0.08, z: 1.38, front: true },
    { x: -bodyWidth / 2 - 0.08, z: 1.38, front: true },
    { x: bodyWidth / 2 + 0.08, z: -1.36, front: false },
    { x: -bodyWidth / 2 - 0.08, z: -1.36, front: false },
  ];

  const wheels: THREE.Object3D[] = [];
  const frontSteerPivots: THREE.Object3D[] = [];

  const tireGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.28, 18);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.3, 12);
  rimGeo.rotateZ(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.31, 0.05, 0.44);
  const caliperGeo = new THREE.BoxGeometry(0.16, 0.16, 0.12);

  for (const wp of wheelPositions) {
    const pivot = new THREE.Group();
    pivot.position.set(wp.x, 0.38, wp.z);
    group.add(pivot);

    const caliper = new THREE.Mesh(caliperGeo, caliperMat);
    caliper.position.set(wp.x > 0 ? -0.04 : 0.04, 0.06, -0.14);
    pivot.add(caliper);

    const spinGroup = new THREE.Group();
    pivot.add(spinGroup);
    spinGroup.add(new THREE.Mesh(tireGeo, tireMat));
    spinGroup.add(new THREE.Mesh(rimGeo, rimMat));
    const spokeA = new THREE.Mesh(spokeGeo, carbonMat);
    const spokeB = new THREE.Mesh(spokeGeo, carbonMat);
    spokeB.rotation.x = Math.PI / 2;
    spinGroup.add(spokeA, spokeB);

    wheels.push(spinGroup);
    if (wp.front) frontSteerPivots.push(pivot);
  }

  // 9. Grounded contact shadow disc
  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadow,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const shadowDisc = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 5.6), shadowMat);
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.03;
  group.add(shadowDisc);

  return {
    group,
    bodyGroup,
    paintMaterials: [paintMat],
    wheels,
    frontSteerPivots,
    headlightMat,
    taillightMat,
    nitroFlames,
    shadowDisc,
  };
}

export interface CharacterRig {
  group: THREE.Group;
  bodyPivot: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
}

/**
 * Articulated third-person Rwanda explorer character (9+ parts).
 */
export function buildHumanCharacter(textures: ProceduralTextureSet, castShadow: boolean): CharacterRig {
  const group = new THREE.Group();
  const bodyPivot = new THREE.Group();
  group.add(bodyPivot);

  const skinMat = new THREE.MeshStandardMaterial({ color: 0x6b442a, roughness: 0.72 });
  const jacketMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.62 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.55 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.6 });
  const packMat = new THREE.MeshStandardMaterial({ color: 0x059669, roughness: 0.75 });

  // Torso
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.58, 0.28), jacketMat);
  torso.position.y = 1.18;
  torso.castShadow = castShadow;
  bodyPivot.add(torso);

  // Explorer backpack
  const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 0.16), packMat);
  backpack.position.set(0, 1.2, -0.2);
  backpack.castShadow = castShadow;
  bodyPivot.add(backpack);

  // Head + cap + sunglasses
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 12), skinMat);
  head.position.set(0, 1.66, 0);
  head.castShadow = castShadow;
  bodyPivot.add(head);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.12), trimMat);
  visor.position.set(0, 1.68, 0.14);
  bodyPivot.add(visor);

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.09, 12), trimMat);
  cap.position.set(0, 1.78, 0);
  bodyPivot.add(cap);

  // Limbs pivoted at hips/shoulders
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.13, 0.9, 0);
  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.13, 0.9, 0);

  const legGeo = new THREE.BoxGeometry(0.16, 0.76, 0.18);
  const shoeGeo = new THREE.BoxGeometry(0.17, 0.12, 0.26);

  for (const leg of [leftLeg, rightLeg]) {
    const lMesh = new THREE.Mesh(legGeo, pantsMat);
    lMesh.position.y = -0.38;
    lMesh.castShadow = castShadow;
    const sMesh = new THREE.Mesh(shoeGeo, shoeMat);
    sMesh.position.set(0, -0.82, 0.04);
    leg.add(lMesh, sMesh);
    bodyPivot.add(leg);
  }

  const leftArm = new THREE.Group();
  leftArm.position.set(-0.31, 1.42, 0);
  const rightArm = new THREE.Group();
  rightArm.position.set(0.31, 1.42, 0);

  const armGeo = new THREE.BoxGeometry(0.13, 0.56, 0.14);
  const handGeo = new THREE.SphereGeometry(0.065, 8, 8);
  for (const arm of [leftArm, rightArm]) {
    const aMesh = new THREE.Mesh(armGeo, jacketMat);
    aMesh.position.y = -0.26;
    aMesh.castShadow = castShadow;
    const hMesh = new THREE.Mesh(handGeo, skinMat);
    hMesh.position.y = -0.56;
    arm.add(aMesh, hMesh);
    bodyPivot.add(arm);
  }

  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadow,
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
  });
  const disc = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4), shadowMat);
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.03;
  group.add(disc);

  return { group, bodyPivot, leftLeg, rightLeg, leftArm, rightArm };
}

/**
 * Living Rwanda road traffic: transit buses, sedans, and moto-taxis.
 */
export function buildTrafficMesh(
  kind: 'bus' | 'sedan' | 'moto',
  colorHex: string,
  textures: ProceduralTextureSet
): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex),
    roughness: 0.42,
    metalness: 0.3,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.15,
    metalness: 0.4,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.9 });
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xfff5d6 });

  if (kind === 'bus') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.35, 2.4, 7.2), bodyMat);
    body.position.y = 1.65;
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(2.38, 0.25, 7.22),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.45 })
    );
    stripe.position.y = 1.1;
    const windows = new THREE.Mesh(new THREE.BoxGeometry(2.39, 0.85, 6.2), glassMat);
    windows.position.y = 2.08;
    g.add(body, stripe, windows);
    const wGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.3, 12);
    wGeo.rotateZ(Math.PI / 2);
    for (const [x, z] of [
      [-1.12, 2.2],
      [1.12, 2.2],
      [-1.12, -2.1],
      [1.12, -2.1],
    ]) {
      const w = new THREE.Mesh(wGeo, darkMat);
      w.position.set(x, 0.45, z);
      g.add(w);
    }
    const hl = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.18, 0.08), lightMat);
    hl.position.set(0, 0.9, 3.61);
    g.add(hl);
  } else if (kind === 'sedan') {
    const lower = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.65, 3.9), bodyMat);
    lower.position.y = 0.62;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.55, 2.0), glassMat);
    cabin.position.set(0, 1.18, -0.15);
    g.add(lower, cabin);
    const wGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.22, 10);
    wGeo.rotateZ(Math.PI / 2);
    for (const [x, z] of [
      [-0.86, 1.2],
      [0.86, 1.2],
      [-0.86, -1.2],
      [0.86, -1.2],
    ]) {
      const w = new THREE.Mesh(wGeo, darkMat);
      w.position.set(x, 0.32, z);
      g.add(w);
    }
    const hl = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.12, 0.08), lightMat);
    hl.position.set(0, 0.68, 1.96);
    g.add(hl);
  } else {
    // Iconic Kigali green/yellow moto-taxi with helmeted rider
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.55, 1.65), bodyMat);
    chassis.position.y = 0.65;
    const rider = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.68, 0.32),
      new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.65 })
    );
    rider.position.set(0, 1.22, -0.1);
    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 10, 10),
      new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.25 })
    );
    helmet.position.set(0, 1.68, -0.05);
    const wGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.12, 10);
    wGeo.rotateZ(Math.PI / 2);
    const wf = new THREE.Mesh(wGeo, darkMat);
    wf.position.set(0, 0.3, 0.65);
    const wr = new THREE.Mesh(wGeo, darkMat);
    wr.position.set(0, 0.3, -0.65);
    g.add(chassis, rider, helmet, wf, wr);
  }

  const disc = new THREE.Mesh(
    new THREE.PlaneGeometry(kind === 'bus' ? 3.4 : kind === 'moto' ? 1.2 : 2.6, kind === 'bus' ? 8.2 : kind === 'moto' ? 2.4 : 4.8),
    new THREE.MeshBasicMaterial({
      map: textures.contactShadow,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    })
  );
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.03;
  g.add(disc);
  return g;
}

/**
 * Iconic architectural Rwanda landmarks for exploration & vista framing.
 */
export function buildLandmarkMesh(
  lm: LandmarkDef,
  textures: ProceduralTextureSet,
  castShadow: boolean
): { group: THREE.Group; glowMeshes: THREE.Mesh[] } {
  const group = new THREE.Group();
  const glowMeshes: THREE.Mesh[] = [];

  if (lm.kind === 'convention_center') {
    // Kigali Convention Centre — sculpted translucent dome with illuminated spiraling ribs!
    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(28, 32, 3.5, 24),
      new THREE.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.78 })
    );
    plinth.position.y = 1.75;
    plinth.receiveShadow = true;
    group.add(plinth);

    const glassCore = new THREE.Mesh(
      new THREE.SphereGeometry(22, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.55),
      new THREE.MeshPhysicalMaterial({
        color: 0x0ea5e9,
        emissive: 0x1d4ed8,
        emissiveIntensity: 0.55,
        roughness: 0.12,
        metalness: 0.65,
        clearcoat: 1,
      })
    );
    glassCore.position.y = 3.2;
    group.add(glassCore);
    glowMeshes.push(glassCore);

    // Golden-lit horizontal architectural ring bands
    const bandColors = [0x00a1de, 0xfad201, 0x20603d, 0xf59e0b, 0x38bdf8];
    for (let i = 0; i < 5; i++) {
      const h = 5.5 + i * 3.8;
      const r = Math.sqrt(Math.max(1, 22.8 * 22.8 - (h - 3.2) * (h - 3.2)));
      const ringMat = new THREE.MeshStandardMaterial({
        color: bandColors[i],
        emissive: bandColors[i],
        emissiveIntensity: 1.15,
        roughness: 0.25,
      });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.36, 8, 32), ringMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = h;
      group.add(ring);
      glowMeshes.push(ring);
    }

    // White lattice ribs converging on dome crown
    const ribMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.4, metalness: 0.3 });
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      const rib = new THREE.Mesh(
        new THREE.TorusGeometry(22.9, 0.25, 6, 20, Math.PI * 0.55),
        ribMat
      );
      rib.position.y = 3.2;
      rib.rotation.y = angle;
      group.add(rib);
    }

    // Adjacent Radisson-inspired curved annex wing (offset behind dome)
    const wing = new THREE.Mesh(
      new THREE.BoxGeometry(26, 9.5, 9),
      new THREE.MeshStandardMaterial({
        map: textures.facadeColor,
        emissiveMap: textures.facadeEmissive,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.55,
        roughness: 0.38,
        metalness: 0.55,
      })
    );
    wing.position.set(22, 4.75, -24);
    wing.rotation.y = -0.45;
    wing.castShadow = castShadow;
    group.add(wing);
  } else if (lm.kind === 'tower') {
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(26, 8, 22),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 })
    );
    base.position.y = 4;
    const towerMat = new THREE.MeshStandardMaterial({
      map: textures.facadeColor,
      emissiveMap: textures.facadeEmissive,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.65,
      roughness: 0.28,
      metalness: 0.68,
    });
    const t1 = new THREE.Mesh(new THREE.BoxGeometry(16, 42, 14), towerMat);
    t1.position.set(-4, 21, 0);
    t1.castShadow = castShadow;
    const t2 = new THREE.Mesh(new THREE.BoxGeometry(12, 30, 12), towerMat);
    t2.position.set(8, 15, 2);
    t2.castShadow = castShadow;
    const crown = new THREE.Mesh(
      new THREE.BoxGeometry(16.6, 1.2, 14.6),
      new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.3,
      })
    );
    crown.position.set(-4, 42.6, 0);
    glowMeshes.push(crown);
    group.add(base, t1, t2, crown);
  } else if (lm.kind === 'volcano_arch' || lm.kind === 'savannah_gate') {
    const stoneColor = lm.kind === 'volcano_arch' ? 0x3f3f46 : 0xa16207;
    const stoneMat = new THREE.MeshStandardMaterial({ color: stoneColor, roughness: 0.88 });
    const thatchMat = new THREE.MeshStandardMaterial({ color: 0x713f12, roughness: 0.92 });
    const leftP = new THREE.Mesh(new THREE.BoxGeometry(4.5, 11, 4.5), stoneMat);
    leftP.position.set(-9, 5.5, 0);
    leftP.castShadow = castShadow;
    const rightP = new THREE.Mesh(new THREE.BoxGeometry(4.5, 11, 4.5), stoneMat);
    rightP.position.set(9, 5.5, 0);
    rightP.castShadow = castShadow;
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(24, 2.8, 5.2), thatchMat);
    lintel.position.set(0, 11.4, 0);
    lintel.castShadow = castShadow;
    const crest = new THREE.Mesh(
      new THREE.ConeGeometry(13.5, 5, 4),
      new THREE.MeshStandardMaterial({ color: 0x854d0e, roughness: 0.92 })
    );
    crest.rotation.y = Math.PI / 4;
    crest.position.set(0, 15.2, 0);
    group.add(leftP, rightP, lintel, crest);
  } else if (lm.kind === 'lake_pier') {
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x854d0e, roughness: 0.82 });
    const deck = new THREE.Mesh(new THREE.BoxGeometry(10, 0.8, 28), woodMat);
    deck.position.set(0, 2.2, 0);
    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(7.2, 3.6, 6),
      new THREE.MeshStandardMaterial({ color: 0x155e75, roughness: 0.55 })
    );
    roof.position.set(0, 7.6, 8);
    group.add(deck, roof);
    for (const [px, pz] of [
      [-4, 12],
      [4, 12],
      [-4, -12],
      [4, -12],
    ]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 6.5, 8), woodMat);
      post.position.set(px, 2.4, pz);
      group.add(post);
    }
    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.65, 10, 10),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 1.4,
      })
    );
    beacon.position.set(0, 9.8, 8);
    group.add(beacon);
    glowMeshes.push(beacon);
  } else if (lm.kind === 'tea_pavilion' || lm.kind === 'cliff_lookout') {
    const stone = new THREE.Mesh(
      new THREE.CylinderGeometry(11, 13, 2.4, 8),
      new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.85 })
    );
    stone.position.y = 1.2;
    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(12.5, 5.2, 8),
      new THREE.MeshStandardMaterial({ color: lm.kind === 'tea_pavilion' ? 0x166534 : 0x334155, roughness: 0.68 })
    );
    roof.position.y = 8.4;
    roof.castShadow = castShadow;
    group.add(stone, roof);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const col = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.48, 6.2, 8),
        new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.78 })
      );
      col.position.set(Math.cos(a) * 8.5, 4.4, Math.sin(a) * 8.5);
      group.add(col);
    }
  } else {
    // Market / craft pavilion
    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(14, 15, 1.2, 12),
      new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.85 })
    );
    floor.position.y = 0.6;
    const canopy = new THREE.Mesh(
      new THREE.ConeGeometry(15.5, 6.5, 12),
      new THREE.MeshStandardMaterial({ color: 0x9a3412, roughness: 0.75 })
    );
    canopy.position.y = 9.2;
    canopy.castShadow = castShadow;
    group.add(floor, canopy);
    const stallColors = [0xeab308, 0x0284c7, 0x16a34a, 0xdc2626, 0x9333ea, 0xf97316];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const stall = new THREE.Mesh(
        new THREE.BoxGeometry(3.2, 2.2, 2.2),
        new THREE.MeshStandardMaterial({ color: stallColors[i], roughness: 0.75 })
      );
      stall.position.set(Math.cos(a) * 9, 2.2, Math.sin(a) * 9);
      stall.rotation.y = -a;
      group.add(stall);
    }
  }

  // Subtle floating discovery beacon ring around landmark
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(18, 19.6, 32),
    new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.45;
  group.add(ring);
  glowMeshes.push(ring);

  return { group, glowMeshes };
}
