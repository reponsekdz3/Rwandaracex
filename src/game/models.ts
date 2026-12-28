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
  headlightPool: THREE.Mesh;
  shadowDisc: THREE.Mesh;
}

/**
 * High-detail procedural AAA supercar rig (30+ sculpted parts):
 * beveled aerodynamic chassis, flared wheel arches, carbon-fiber weave splitter/skirts/diffuser
 * with aero strakes, reflective wrap-around glass canopy, Y-spoke alloy rims with brake rotors
 * & calipers, LED lightbars, Rwanda plate (RAD 001X), quad exhausts & nitro flames.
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
    metalness: 0.86,
    roughness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1.9,
  });

  const accentMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(spec.accentColor),
    metalness: 0.68,
    roughness: 0.22,
    clearcoat: 0.9,
  });

  const carbonMat = new THREE.MeshStandardMaterial({
    map: textures.carbonFiber,
    color: 0xffffff,
    metalness: 0.45,
    roughness: 0.42,
  });

  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: 0x0d1015,
    metalness: 0.25,
    roughness: 0.72,
  });

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b1a29,
    metalness: 0.18,
    roughness: 0.03,
    transparent: true,
    opacity: 0.68,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    envMapIntensity: 2.1,
  });

  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    metalness: 0.94,
    roughness: 0.16,
  });

  const rotorMat = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    metalness: 0.85,
    roughness: 0.38,
  });

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x16171a,
    metalness: 0.04,
    roughness: 0.86,
  });

  const caliperColor =
    paintHex.toLowerCase() === '#eab308' ? 0xdc2626 : spec.bodyStyle === 'hyper' ? 0x22d3ee : 0xfacc15;
  const caliperMat = new THREE.MeshStandardMaterial({
    color: caliperColor,
    metalness: 0.45,
    roughness: 0.28,
  });

  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfff7e2,
    emissiveIntensity: 2.0,
    roughness: 0.1,
  });

  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xff2a2a,
    emissive: 0xe11d48,
    emissiveIntensity: 1.6,
    roughness: 0.18,
  });

  const plateMat = new THREE.MeshStandardMaterial({
    map: textures.licensePlate,
    roughness: 0.4,
    metalness: 0.2,
  });

  // 1. Sleek sculpted side silhouette extruded across body width (car faces +Z)
  const profile = new THREE.Shape();
  if (spec.bodyStyle === 'hyper' || spec.bodyStyle === 'wedge') {
    profile.moveTo(-2.32, 0.28);
    profile.lineTo(-2.26, 0.72);
    profile.quadraticCurveTo(-1.85, 0.95, -1.25, 0.99);
    profile.lineTo(-0.32, 1.05);
    profile.quadraticCurveTo(0.28, 1.0, 1.08, 0.68);
    profile.quadraticCurveTo(1.88, 0.56, 2.34, 0.36);
    profile.lineTo(2.32, 0.23);
    profile.lineTo(-2.32, 0.23);
  } else if (spec.bodyStyle === 'rally') {
    profile.moveTo(-2.22, 0.36);
    profile.lineTo(-2.14, 0.94);
    profile.lineTo(-1.25, 1.02);
    profile.lineTo(-0.42, 1.18);
    profile.lineTo(0.88, 0.98);
    profile.quadraticCurveTo(1.75, 0.86, 2.26, 0.6);
    profile.lineTo(2.24, 0.3);
    profile.lineTo(-2.22, 0.3);
  } else {
    // GT / Spider
    profile.moveTo(-2.26, 0.28);
    profile.lineTo(-2.2, 0.79);
    profile.quadraticCurveTo(-1.72, 0.96, -1.18, 0.98);
    profile.lineTo(-0.3, 1.06);
    profile.quadraticCurveTo(0.45, 0.98, 1.24, 0.76);
    profile.quadraticCurveTo(1.92, 0.64, 2.3, 0.42);
    profile.lineTo(2.28, 0.24);
    profile.lineTo(-2.26, 0.24);
  }
  profile.closePath();

  const bodyWidth = spec.bodyStyle === 'hyper' ? 1.94 : 1.84;
  const extrudeGeo = new THREE.ExtrudeGeometry(profile, {
    depth: bodyWidth,
    bevelEnabled: true,
    bevelThickness: 0.16,
    bevelSize: 0.09,
    bevelSegments: 5,
    curveSegments: 24,
  });
  extrudeGeo.translate(0, 0, -bodyWidth / 2);
  extrudeGeo.rotateY(-Math.PI / 2);
  const chassis = new THREE.Mesh(extrudeGeo, paintMat);
  chassis.castShadow = castShadow;
  chassis.receiveShadow = true;
  bodyGroup.add(chassis);

  // 2. Sculpted widebody flared wheel arches (4) + recessed wheel wells
  const archGeo = new THREE.TorusGeometry(0.46, 0.11, 8, 16, Math.PI);
  archGeo.rotateY(Math.PI / 2);
  const wellGeo = new THREE.CylinderGeometry(0.44, 0.44, 0.36, 12);
  wellGeo.rotateZ(Math.PI / 2);
  for (const [ax, az] of [
    [bodyWidth / 2 + 0.06, 1.4],
    [-bodyWidth / 2 - 0.06, 1.4],
    [bodyWidth / 2 + 0.06, -1.38],
    [-bodyWidth / 2 - 0.06, -1.38],
  ]) {
    const flare = new THREE.Mesh(archGeo, paintMat);
    flare.position.set(ax, 0.41, az);
    flare.scale.set(0.75, 1.0, 1.08);
    bodyGroup.add(flare);

    const well = new THREE.Mesh(wellGeo, darkTrimMat);
    well.position.set(ax * 0.88, 0.39, az);
    bodyGroup.add(well);
  }

  // 3. Carbon fiber aero splitter, side skirts, front winglets & rear diffuser w/ strakes
  const frontLip = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth + 0.24, 0.06, 0.78),
    carbonMat
  );
  frontLip.position.set(0, 0.22, 2.04);
  frontLip.castShadow = castShadow;
  bodyGroup.add(frontLip);

  const skirtBase = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth + 0.22, 0.07, 2.25),
    carbonMat
  );
  skirtBase.position.set(0, 0.22, 0.0);
  bodyGroup.add(skirtBase);

  for (const side of [-1, 1]) {
    // Aero canard endplate on front splitter
    const canard = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.38), carbonMat);
    canard.position.set(side * (bodyWidth / 2 + 0.12), 0.3, 2.18);
    bodyGroup.add(canard);

    // Sculpted side intake louver blade
    const intake = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.3, 0.92), darkTrimMat);
    intake.position.set(side * (bodyWidth / 2 + 0.08), 0.56, -0.35);
    bodyGroup.add(intake);

    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, 0.86), accentMat);
    blade.position.set(side * (bodyWidth / 2 + 0.11), 0.58, -0.32);
    blade.rotation.x = -0.18;
    bodyGroup.add(blade);

    // Sculpted aero wing mirror on slender stalk
    const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 0.06), darkTrimMat);
    stalk.position.set(side * (bodyWidth / 2 + 0.06), 0.94, 0.65);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), paintMat);
    cap.scale.set(1.25, 0.55, 0.85);
    cap.position.set(side * (bodyWidth / 2 + 0.18), 0.98, 0.64);
    bodyGroup.add(stalk, cap);
  }

  // Front radiator grille mouth
  const grille = new THREE.Mesh(new THREE.BoxGeometry(bodyWidth * 0.66, 0.2, 0.14), darkTrimMat);
  grille.position.set(0, 0.32, 2.34);
  bodyGroup.add(grille);

  // Hood sculpted vent / accent stripe
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 1.48), accentMat);
  stripe.position.set(0, spec.bodyStyle === 'rally' ? 0.91 : 0.72, 1.38);
  stripe.rotation.x = spec.bodyStyle === 'rally' ? 0.22 : 0.26;
  bodyGroup.add(stripe);

  const hoodVent = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.035, 0.45), carbonMat);
  hoodVent.position.set(0, spec.bodyStyle === 'rally' ? 0.84 : 0.63, 1.72);
  hoodVent.rotation.x = 0.24;
  bodyGroup.add(hoodVent);

  // 4. Swept fastback glass canopy (distinct sculpted cabin + roof)
  const canopyBaseY =
    spec.bodyStyle === 'rally' ? 1.15 : spec.bodyStyle === 'hyper' || spec.bodyStyle === 'wedge' ? 0.98 : 1.04;
  if (spec.bodyStyle === 'spider') {
    // Open-top roadster windshield + twin roll hoops + bucket seats
    const wind = new THREE.Mesh(new THREE.BoxGeometry(bodyWidth - 0.28, 0.44, 0.08), glassMat);
    wind.position.set(0, 1.08, 0.62);
    wind.rotation.x = -0.82;
    bodyGroup.add(wind);
    for (const side of [-0.42, 0.42]) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.42, 0.38), darkTrimMat);
      seat.position.set(side, 0.88, -0.18);
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.045, 6, 12, Math.PI), rimMat);
      hoop.position.set(side, 1.02, -0.52);
      bodyGroup.add(seat, hoop);
    }
  } else {
    const canopyShape = new THREE.Shape();
    canopyShape.moveTo(-1.18, 0);
    canopyShape.quadraticCurveTo(-0.55, 0.44, 0.15, 0.42);
    canopyShape.quadraticCurveTo(0.75, 0.38, 1.16, 0);
    canopyShape.closePath();
    const cw = bodyWidth - 0.36;
    const canopyGeo = new THREE.ExtrudeGeometry(canopyShape, {
      depth: cw,
      bevelEnabled: true,
      bevelThickness: 0.1,
      bevelSize: 0.05,
      bevelSegments: 4,
      curveSegments: 20,
    });
    canopyGeo.translate(0, 0, -cw / 2);
    canopyGeo.rotateY(-Math.PI / 2);
    const canopy = new THREE.Mesh(canopyGeo, glassMat);
    canopy.position.set(0, canopyBaseY - 0.06, 0.02);
    bodyGroup.add(canopy);

    // Visible realistic interior cockpit (racing bucket seats, dashboard cowl & steering wheel)
    const dash = new THREE.Mesh(new THREE.BoxGeometry(cw - 0.18, 0.18, 0.34), darkTrimMat);
    dash.position.set(0, canopyBaseY + 0.05, 0.56);
    const steering = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.02, 6, 12), darkTrimMat);
    steering.position.set(-0.34, canopyBaseY + 0.16, 0.38);
    steering.rotation.x = 0.45;
    bodyGroup.add(dash, steering);
    for (const sx of [-0.34, 0.34]) {
      const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.38, 0.1), darkTrimMat);
      seatBack.position.set(sx, canopyBaseY + 0.14, -0.22);
      seatBack.rotation.x = -0.22;
      const seatAccent = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.24, 0.12), accentMat);
      seatAccent.position.set(sx, canopyBaseY + 0.16, -0.22);
      seatAccent.rotation.x = -0.22;
      bodyGroup.add(seatBack, seatAccent);
    }

    // Body-colored sleek roof cap + engine louvers
    const roofCap = new THREE.Mesh(
      new THREE.BoxGeometry(cw - 0.1, 0.055, 0.96),
      spec.bodyStyle === 'hyper' ? carbonMat : paintMat
    );
    roofCap.position.set(0, canopyBaseY + 0.34, 0.04);
    bodyGroup.add(roofCap);

    // Shark-fin spine for hyper/wedge, roof scoop for rally
    if (spec.bodyStyle === 'hyper' || spec.bodyStyle === 'wedge') {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.28, 1.18), carbonMat);
      fin.position.set(0, canopyBaseY + 0.22, -0.96);
      fin.rotation.x = -0.2;
      bodyGroup.add(fin);
    } else if (spec.bodyStyle === 'rally') {
      const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.56), carbonMat);
      scoop.position.set(0, canopyBaseY + 0.42, 0.15);
      bodyGroup.add(scoop);
      const rallyBar = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.1, 0.12), headlightMat);
      rallyBar.position.set(0, canopyBaseY + 0.38, 0.56);
      bodyGroup.add(rallyBar);
    }
  }

  // 5. Multi-element GT rear wing with curved endplates
  if (spec.bodyStyle !== 'spider') {
    const wingY = spec.bodyStyle === 'hyper' ? 1.32 : spec.bodyStyle === 'rally' ? 1.34 : 1.18;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(bodyWidth + 0.22, 0.055, 0.36), carbonMat);
    wing.position.set(0, wingY, -2.06);
    wing.rotation.x = 0.09;
    wing.castShadow = castShadow;
    bodyGroup.add(wing);

    const upperFlap = new THREE.Mesh(new THREE.BoxGeometry(bodyWidth + 0.2, 0.04, 0.16), accentMat);
    upperFlap.position.set(0, wingY + 0.08, -2.18);
    upperFlap.rotation.x = 0.24;
    bodyGroup.add(upperFlap);

    for (const side of [-1, 1]) {
      const endplate = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.34, 0.56), carbonMat);
      endplate.position.set(side * (bodyWidth / 2 + 0.11), wingY + 0.02, -2.08);
      bodyGroup.add(endplate);
    }
    for (const side of [-0.52, 0.52]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.42, 0.24), darkTrimMat);
      pylon.position.set(side, wingY - 0.21, -2.0);
      bodyGroup.add(pylon);
    }
  }

  // 6. Recessed dual-projector LED headlights w/ DRL eyebrows & continuous rear LED lightbar
  const lensGeo = new THREE.SphereGeometry(0.055, 10, 8);
  for (const side of [-0.66, 0.66]) {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.11, 0.14), darkTrimMat);
    housing.position.set(side, 0.52, 2.27);
    housing.rotation.z = side > 0 ? 0.1 : -0.1;
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.032, 0.08), headlightMat);
    hl.position.set(side, 0.555, 2.33);
    hl.rotation.z = side > 0 ? 0.1 : -0.1;
    const projA = new THREE.Mesh(lensGeo, headlightMat);
    projA.position.set(side - 0.08, 0.51, 2.33);
    const projB = new THREE.Mesh(lensGeo, headlightMat);
    projB.position.set(side + 0.08, 0.51, 2.33);
    bodyGroup.add(housing, hl, projA, projB);
  }
  const tailBar = new THREE.Mesh(new THREE.BoxGeometry(bodyWidth - 0.14, 0.085, 0.08), taillightMat);
  tailBar.position.set(0, 0.68, -2.35);
  bodyGroup.add(tailBar);
  for (const side of [-bodyWidth / 2 + 0.12, bodyWidth / 2 - 0.12]) {
    const wingTail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.08), taillightMat);
    wingTail.position.set(side, 0.62, -2.34);
    bodyGroup.add(wingTail);
  }

  // Rear Rwanda license plate
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.14), plateMat);
  plate.position.set(0, 0.52, -2.39);
  plate.rotation.y = Math.PI;
  bodyGroup.add(plate);

  // 7. Rear diffuser with 5 aero strakes + quad titanium exhaust tips + nitro afterburner cones
  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(bodyWidth - 0.22, 0.22, 0.22), carbonMat);
  diffuser.position.set(0, 0.3, -2.32);
  bodyGroup.add(diffuser);
  for (let i = -2; i <= 2; i++) {
    const strake = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.2, 0.26), darkTrimMat);
    strake.position.set(i * 0.28, 0.28, -2.38);
    bodyGroup.add(strake);
  }

  const nitroFlames: THREE.Mesh[] = [];
  const exhaustGeo = new THREE.CylinderGeometry(0.06, 0.075, 0.18, 10);
  exhaustGeo.rotateX(Math.PI / 2);
  const flameGeo = new THREE.ConeGeometry(0.11, 1.55, 8);
  flameGeo.rotateX(-Math.PI / 2);
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  for (const ex of [-0.46, -0.31, 0.31, 0.46]) {
    const pipe = new THREE.Mesh(exhaustGeo, rimMat);
    pipe.position.set(ex, 0.35, -2.38);
    bodyGroup.add(pipe);
  }
  for (const fx of [-0.38, 0.38]) {
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(fx, 0.35, -3.12);
    flame.visible = false;
    bodyGroup.add(flame);
    nitroFlames.push(flame);
  }

  // 8. Four Y-spoke alloy wheels with brake rotors & painted calipers
  const wheelPositions: Array<{ x: number; z: number; front: boolean }> = [
    { x: bodyWidth / 2 + 0.08, z: 1.4, front: true },
    { x: -bodyWidth / 2 - 0.08, z: 1.4, front: true },
    { x: bodyWidth / 2 + 0.09, z: -1.38, front: false },
    { x: -bodyWidth / 2 - 0.09, z: -1.38, front: false },
  ];

  const wheels: THREE.Object3D[] = [];
  const frontSteerPivots: THREE.Object3D[] = [];
  const tireGeo = new THREE.CylinderGeometry(0.39, 0.39, 0.3, 28);
  tireGeo.rotateZ(Math.PI / 2);
  const shoulderGeo = new THREE.TorusGeometry(0.34, 0.065, 10, 24);
  shoulderGeo.rotateY(Math.PI / 2);
  const rimOuterGeo = new THREE.CylinderGeometry(0.275, 0.275, 0.315, 24);
  rimOuterGeo.rotateZ(Math.PI / 2);
  const rimBarrelGeo = new THREE.TorusGeometry(0.265, 0.022, 8, 24);
  rimBarrelGeo.rotateY(Math.PI / 2);
  const rotorGeo = new THREE.CylinderGeometry(0.215, 0.215, 0.075, 20);
  rotorGeo.rotateZ(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.33, 0.026, 0.5);
  const hubGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.34, 14);
  hubGeo.rotateZ(Math.PI / 2);
  const caliperGeo = new THREE.BoxGeometry(0.14, 0.21, 0.13);

  for (const wp of wheelPositions) {
    const pivot = new THREE.Group();
    pivot.position.set(wp.x, 0.39, wp.z);
    group.add(pivot);

    const caliper = new THREE.Mesh(caliperGeo, caliperMat);
    caliper.position.set(wp.x > 0 ? -0.04 : 0.04, 0.06, -0.17);
    pivot.add(caliper);

    const rotor = new THREE.Mesh(rotorGeo, rotorMat);
    rotor.position.set(wp.x > 0 ? -0.03 : 0.03, 0, 0);
    pivot.add(rotor);

    const spinGroup = new THREE.Group();
    pivot.add(spinGroup);
    spinGroup.add(new THREE.Mesh(tireGeo, tireMat));
    // Rounded tire sidewall shoulders for photorealistic real-life stance
    const shOut = new THREE.Mesh(shoulderGeo, tireMat);
    shOut.position.x = wp.x > 0 ? 0.1 : -0.1;
    const shIn = new THREE.Mesh(shoulderGeo, tireMat);
    shIn.position.x = wp.x > 0 ? -0.1 : 0.1;
    const barrelLip = new THREE.Mesh(rimBarrelGeo, rimMat);
    barrelLip.position.x = wp.x > 0 ? 0.145 : -0.145;
    spinGroup.add(shOut, shIn, barrelLip);
    spinGroup.add(new THREE.Mesh(rimOuterGeo, darkTrimMat));
    for (let s = 0; s < 5; s++) {
      const spokeA = new THREE.Mesh(spokeGeo, rimMat);
      spokeA.rotation.x = (s / 5) * Math.PI + 0.07;
      const spokeB = new THREE.Mesh(spokeGeo, rimMat);
      spokeB.rotation.x = (s / 5) * Math.PI - 0.07;
      spinGroup.add(spokeA, spokeB);
    }
    spinGroup.add(new THREE.Mesh(hubGeo, accentMat));

    wheels.push(spinGroup);
    if (wp.front) frontSteerPivots.push(pivot);
  }

  // 9. Grounded contact shadow & night headlight projection pool decal
  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadow,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
  });
  const shadowDisc = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 5.9), shadowMat);
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.03;
  group.add(shadowDisc);

  const hlPoolMat = new THREE.MeshBasicMaterial({
    map: textures.lightPool,
    color: 0xfff3c4,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const headlightPool = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 22), hlPoolMat);
  headlightPool.rotation.x = -Math.PI / 2;
  headlightPool.position.set(0, 0.08, 12.2);
  group.add(headlightPool);

  return {
    group,
    bodyGroup,
    paintMaterials: [paintMat],
    wheels,
    frontSteerPivots,
    headlightMat,
    taillightMat,
    nitroFlames,
    headlightPool,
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
 * Anatomically proportioned adult Rwanda explorer character built with smooth LatheGeometry
 * waist-to-shoulder torso, contoured thighs/calves & forearms, sculpted head with neck/ears/nose/hair,
 * detailed technical outdoor jacket, strapped trekking pack & contoured trail hiking boots.
 */
export function buildHumanCharacter(textures: ProceduralTextureSet, castShadow: boolean): CharacterRig {
  const group = new THREE.Group();
  const bodyPivot = new THREE.Group();
  group.add(bodyPivot);

  const skinMat = new THREE.MeshPhysicalMaterial({
    color: 0x6b4228,
    roughness: 0.62,
    metalness: 0.02,
    clearcoat: 0.08,
    clearcoatRoughness: 0.7,
  });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x161210, roughness: 0.92 });
  const jacketMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.68, metalness: 0.05 });
  const jacketDarkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: 0x26323f, roughness: 0.86 });
  const bootUpperMat = new THREE.MeshStandardMaterial({ color: 0x432818, roughness: 0.76 });
  const bootSoleMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1d, roughness: 0.92 });
  const packMat = new THREE.MeshStandardMaterial({ color: 0x065f46, roughness: 0.82 });
  const strapMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.78 });
  const rollMat = new THREE.MeshStandardMaterial({ color: 0x0369a1, roughness: 0.85 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.25 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.15 });

  // Sculpted athletic adult torso (narrower waist -> broad chest/shoulders)
  const torsoPts = [
    new THREE.Vector2(0.01, -0.26),
    new THREE.Vector2(0.155, -0.24), // hips/belt
    new THREE.Vector2(0.142, -0.1),  // natural waist taper
    new THREE.Vector2(0.175, 0.1),   // ribcage
    new THREE.Vector2(0.195, 0.24),  // chest
    new THREE.Vector2(0.16, 0.295),  // trapezius slope
    new THREE.Vector2(0.075, 0.315), // collar opening
    new THREE.Vector2(0.01, 0.32),
  ];
  const torsoGeo = new THREE.LatheGeometry(torsoPts, 18);
  const torso = new THREE.Mesh(torsoGeo, jacketMat);
  torso.scale.set(1.16, 1.0, 0.68);
  torso.position.y = 1.22;
  torso.castShadow = castShadow;
  bodyPivot.add(torso);

  // Pelvis / hip shorts transition & belt
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.17, 0.055, 16), strapMat);
  belt.scale.set(1.1, 1, 0.7);
  belt.position.y = 0.96;
  const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.06, 6, 12), pantsMat);
  pelvis.scale.set(1.12, 0.9, 0.74);
  pelvis.position.y = 0.9;
  bodyPivot.add(belt, pelvis);

  // Technical jacket collar, front zipper seam & yoke trim
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.105, 0.08, 14), jacketDarkMat);
  collar.position.set(0, 1.535, 0.01);
  const zipper = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.5, 0.02), jacketDarkMat);
  zipper.position.set(0, 1.22, 0.125);
  const yoke = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.2, 0.1, 16), jacketDarkMat);
  yoke.scale.set(1.16, 1, 0.7);
  yoke.position.set(0, 1.43, 0);
  bodyPivot.add(collar, zipper, yoke);

  // Detailed trekking backpack w/ curved body, top sleeping roll, twin shoulder straps & water bottle
  const packGeo = new THREE.CapsuleGeometry(0.135, 0.28, 6, 12);
  const backpack = new THREE.Mesh(packGeo, packMat);
  backpack.scale.set(1.12, 1.0, 0.62);
  backpack.position.set(0, 1.24, -0.185);
  backpack.castShadow = castShadow;
  const bedroll = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.3, 12), rollMat);
  bedroll.rotation.z = Math.PI / 2;
  bedroll.position.set(0, 1.5, -0.19);
  const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.14, 10), rollMat);
  bottle.position.set(0.175, 1.15, -0.18);
  bodyPivot.add(backpack, bedroll, bottle);
  for (const side of [-0.115, 0.115]) {
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.44, 0.26), strapMat);
    strap.position.set(side, 1.32, -0.02);
    strap.rotation.x = 0.08;
    bodyPivot.add(strap);
  }

  // Natural neck + anatomically proportioned sculpted head (ears, nose, eyes, brows, hair)
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.062, 0.12, 12), skinMat);
  neck.position.set(0, 1.58, 0.0);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.112, 18, 16), skinMat);
  head.scale.set(0.92, 1.08, 0.98);
  head.position.set(0, 1.69, 0.012);
  head.castShadow = castShadow;

  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.118, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
    hairMat
  );
  hair.scale.set(0.94, 1.06, 1.0);
  hair.position.set(0, 1.71, -0.004);
  hair.rotation.x = -0.18;

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.042, 8), skinMat);
  nose.rotation.x = Math.PI * 0.5;
  nose.position.set(0, 1.685, 0.118);

  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), skinMat);
    ear.scale.set(0.48, 1.15, 0.72);
    ear.position.set(side * 0.104, 1.69, 0.0);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 8), eyeMat);
    eye.position.set(side * 0.038, 1.705, 0.098);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.007, 6, 6), pupilMat);
    pupil.position.set(side * 0.038, 1.705, 0.11);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.01, 0.016), hairMat);
    brow.position.set(side * 0.038, 1.726, 0.102);
    bodyPivot.add(ear, eye, pupil, brow);
  }
  bodyPivot.add(neck, head, hair, nose);

  // Tapered realistic articulated legs (thigh -> knee -> calf -> contoured trail hiking boot)
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.105, 0.88, 0);
  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.105, 0.88, 0);

  const thighGeo = new THREE.CylinderGeometry(0.088, 0.068, 0.42, 12);
  const kneeGeo = new THREE.SphereGeometry(0.068, 10, 10);
  const calfGeo = new THREE.CylinderGeometry(0.066, 0.048, 0.39, 12);
  const bootAnkleGeo = new THREE.CylinderGeometry(0.056, 0.06, 0.11, 10);
  const bootToeGeo = new THREE.CapsuleGeometry(0.054, 0.12, 6, 10);
  bootToeGeo.rotateX(Math.PI / 2);
  const soleGeo = new THREE.BoxGeometry(0.118, 0.032, 0.255);

  for (const leg of [leftLeg, rightLeg]) {
    const thigh = new THREE.Mesh(thighGeo, pantsMat);
    thigh.position.set(0, -0.21, 0);
    thigh.castShadow = castShadow;
    const knee = new THREE.Mesh(kneeGeo, pantsMat);
    knee.position.set(0, -0.42, 0.01);
    const calf = new THREE.Mesh(calfGeo, pantsMat);
    calf.position.set(0, -0.61, -0.01);
    calf.castShadow = castShadow;
    const ankle = new THREE.Mesh(bootAnkleGeo, bootUpperMat);
    ankle.position.set(0, -0.78, 0.0);
    const toe = new THREE.Mesh(bootToeGeo, bootUpperMat);
    toe.position.set(0, -0.825, 0.055);
    const sole = new THREE.Mesh(soleGeo, bootSoleMat);
    sole.position.set(0, -0.865, 0.04);
    leg.add(thigh, knee, calf, ankle, toe, sole);
    bodyPivot.add(leg);
  }

  // Contoured realistic arms (deltoid shoulder -> upper arm -> slight elbow bend -> forearm -> sculpted hand)
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.235, 1.45, 0);
  const rightArm = new THREE.Group();
  rightArm.position.set(0.235, 1.45, 0);

  const shoulderGeo = new THREE.SphereGeometry(0.068, 10, 10);
  const upperArmGeo = new THREE.CylinderGeometry(0.058, 0.048, 0.28, 10);
  const forearmGeo = new THREE.CylinderGeometry(0.046, 0.034, 0.26, 10);
  const handGeo = new THREE.CapsuleGeometry(0.03, 0.055, 5, 8);

  for (const [idx, arm] of [leftArm, rightArm].entries()) {
    const side = idx === 0 ? -1 : 1;
    const deltoid = new THREE.Mesh(shoulderGeo, jacketDarkMat);
    const upper = new THREE.Mesh(upperArmGeo, jacketMat);
    upper.position.set(side * 0.01, -0.15, 0);
    upper.rotation.z = side * 0.08;
    upper.castShadow = castShadow;
    const forearm = new THREE.Mesh(forearmGeo, jacketMat);
    forearm.position.set(side * 0.02, -0.39, 0.035);
    forearm.rotation.x = -0.22;
    forearm.castShadow = castShadow;
    const hand = new THREE.Mesh(handGeo, skinMat);
    hand.scale.set(0.78, 1.0, 1.15);
    hand.position.set(side * 0.02, -0.54, 0.072);
    hand.rotation.x = -0.2;
    arm.add(deltoid, upper, forearm, hand);
    bodyPivot.add(arm);
  }

  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadow,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const disc = new THREE.Mesh(new THREE.PlaneGeometry(1.35, 1.35), shadowMat);
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.03;
  group.add(disc);

  return { group, bodyPivot, leftLeg, rightLeg, leftArm, rightArm };
}

/**
 * Upgraded Rwanda road traffic: rounded transit buses, sculpted SUVs/sedans, and green/yellow moto-taxis.
 */
export function buildTrafficMesh(
  kind: 'bus' | 'sedan' | 'moto',
  colorHex: string,
  textures: ProceduralTextureSet
): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(colorHex),
    roughness: 0.34,
    metalness: 0.38,
    clearcoat: 0.65,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0e1a28,
    roughness: 0.08,
    metalness: 0.55,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x16161a, roughness: 0.88 });
  const hlMat = new THREE.MeshBasicMaterial({ color: 0xfff7dc });
  const tlMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });

  if (kind === 'bus') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.35, 7.4), bodyMat);
    body.position.y = 1.6;
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.2, 7.2, 10), bodyMat);
    roof.rotation.x = Math.PI / 2;
    roof.scale.set(1, 1, 0.25);
    roof.position.y = 2.75;
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(2.44, 0.26, 7.42),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4 })
    );
    stripe.position.y = 1.12;
    const windows = new THREE.Mesh(new THREE.BoxGeometry(2.43, 0.86, 6.4), glassMat);
    windows.position.y = 2.08;
    const destLed = new THREE.Mesh(
      new THREE.BoxGeometry(1.2, 0.22, 0.08),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    destLed.position.set(0, 2.58, 3.72);
    g.add(body, roof, stripe, windows, destLed);

    const wGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.3, 12);
    wGeo.rotateZ(Math.PI / 2);
    for (const [x, z] of [
      [-1.16, 2.25],
      [1.16, 2.25],
      [-1.16, -2.15],
      [1.16, -2.15],
    ]) {
      const w = new THREE.Mesh(wGeo, darkMat);
      w.position.set(x, 0.46, z);
      g.add(w);
    }
    const hl = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.16, 0.08), hlMat);
    hl.position.set(0, 0.88, 3.71);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.16, 0.08), tlMat);
    tl.position.set(0, 0.9, -3.71);
    g.add(hl, tl);
  } else if (kind === 'sedan') {
    const lower = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.62, 4.15), bodyMat);
    lower.position.y = 0.6;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.56, 2.15), glassMat);
    cabin.position.set(0, 1.16, -0.18);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.08, 1.6), bodyMat);
    roof.position.set(0, 1.46, -0.22);
    g.add(lower, cabin, roof);
    const wGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 12);
    wGeo.rotateZ(Math.PI / 2);
    for (const [x, z] of [
      [-0.9, 1.28],
      [0.9, 1.28],
      [-0.9, -1.25],
      [0.9, -1.25],
    ]) {
      const w = new THREE.Mesh(wGeo, darkMat);
      w.position.set(x, 0.34, z);
      g.add(w);
    }
    const hl = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.12, 0.08), hlMat);
    hl.position.set(0, 0.66, 2.09);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.11, 0.08), tlMat);
    tl.position.set(0, 0.68, -2.09);
    g.add(hl, tl);
  } else {
    // Iconic Kigali green/yellow moto-taxi with helmeted rider
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.56, 1.72), bodyMat);
    chassis.position.y = 0.65;
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.06, 0.08), darkMat);
    handle.position.set(0, 1.05, 0.55);
    const rider = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.18, 0.42, 4, 8),
      new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.6 })
    );
    rider.position.set(0, 1.22, -0.05);
    rider.rotation.x = 0.18;
    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 12, 10),
      new THREE.MeshPhysicalMaterial({ color: 0x22c55e, roughness: 0.2, clearcoat: 0.8 })
    );
    helmet.position.set(0, 1.66, 0.04);
    const wGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.13, 12);
    wGeo.rotateZ(Math.PI / 2);
    const wf = new THREE.Mesh(wGeo, darkMat);
    wf.position.set(0, 0.32, 0.68);
    const wr = new THREE.Mesh(wGeo, darkMat);
    wr.position.set(0, 0.32, -0.68);
    g.add(chassis, handle, rider, helmet, wf, wr);
  }

  const disc = new THREE.Mesh(
    new THREE.PlaneGeometry(
      kind === 'bus' ? 3.5 : kind === 'moto' ? 1.25 : 2.7,
      kind === 'bus' ? 8.4 : kind === 'moto' ? 2.5 : 5.0
    ),
    new THREE.MeshBasicMaterial({
      map: textures.contactShadow,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
    })
  );
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.03;
  g.add(disc);
  return g;
}

/**
 * Scenic wooden Lake Kivu passenger boat cruising near Rubavu & Karongi islands.
 */
export function buildLakeBoatMesh(): THREE.Group {
  const g = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.5 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.6 });
  const hull = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.1, 8.2), hullMat);
  hull.position.y = 0.5;
  const bow = new THREE.Mesh(new THREE.ConeGeometry(1.98, 2.6, 4), trimMat);
  bow.rotation.x = Math.PI / 2;
  bow.rotation.y = Math.PI / 4;
  bow.scale.set(1, 1, 0.45);
  bow.position.set(0, 0.5, 5.2);
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.16, 4.8), roofMat);
  canopy.position.set(0, 2.35, -0.4);
  g.add(hull, bow, canopy);
  for (const [px, pz] of [
    [-1.1, 1.8],
    [1.1, 1.8],
    [-1.1, -2.5],
    [1.1, -2.5],
  ]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.5, 6), trimMat);
    post.position.set(px, 1.6, pz);
    g.add(post);
  }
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
    // Kigali Convention Centre — sculpted translucent dome, geodesic lattice, reflecting pool & flagpoles
    const plaza = new THREE.Mesh(
      new THREE.CylinderGeometry(36, 40, 2.6, 32),
      new THREE.MeshStandardMaterial({
        map: textures.sidewalkColor,
        normalMap: textures.sidewalkNormal,
        roughness: 0.85,
      })
    );
    plaza.position.y = 1.3;
    plaza.receiveShadow = true;
    group.add(plaza);

    // Shimmering circular reflecting pool ring surrounding dome plinth
    const pool = new THREE.Mesh(
      new THREE.RingGeometry(24.5, 31.5, 36),
      new THREE.MeshPhysicalMaterial({
        color: 0x0284c7,
        roughness: 0.08,
        metalness: 0.72,
        clearcoat: 1.0,
      })
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 2.68;
    group.add(pool);

    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(24.5, 25.5, 2.2, 32),
      new THREE.MeshStandardMaterial({ color: 0xe5e5e5, roughness: 0.72 })
    );
    plinth.position.y = 3.2;
    plinth.receiveShadow = true;
    group.add(plinth);

    const glassCore = new THREE.Mesh(
      new THREE.SphereGeometry(22.2, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.55),
      new THREE.MeshPhysicalMaterial({
        color: 0x0ea5e9,
        emissive: 0x1d4ed8,
        emissiveIntensity: 0.65,
        roughness: 0.08,
        metalness: 0.78,
        clearcoat: 1,
        envMapIntensity: 1.8,
      })
    );
    glassCore.position.y = 3.6;
    group.add(glassCore);
    glowMeshes.push(glassCore);

    // Illuminated Rwanda tricolor horizontal LED rings
    const bandColors = [0x00a1de, 0xfad201, 0x20603d, 0xf59e0b, 0x38bdf8, 0xf8fafc];
    for (let i = 0; i < 6; i++) {
      const h = 5.6 + i * 3.3;
      const r = Math.sqrt(Math.max(1, 22.9 * 22.9 - (h - 3.6) * (h - 3.6)));
      const ringMat = new THREE.MeshStandardMaterial({
        color: bandColors[i],
        emissive: bandColors[i],
        emissiveIntensity: 1.45,
        roughness: 0.2,
      });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.34, 8, 40), ringMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = h;
      group.add(ring);
      glowMeshes.push(ring);
    }

    // Crisp geodesic dome steel lattice ribs
    const ribMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.3,
      metalness: 0.55,
    });
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      const rib = new THREE.Mesh(
        new THREE.TorusGeometry(23.0, 0.22, 6, 22, Math.PI * 0.55),
        ribMat
      );
      rib.position.y = 3.6;
      rib.rotation.y = angle;
      group.add(rib);
    }

    // Rwanda ceremonial flagpole row at front plaza
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.85, roughness: 0.25 });
    const flagColors = [0x00a1de, 0xfad201, 0x20603d];
    for (let f = -1; f <= 1; f++) {
      const fx = f * 4.5;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 10, 6), poleMat);
      pole.position.set(fx, 7.6, 33.5);
      const flag = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, 1.5, 0.08),
        new THREE.MeshStandardMaterial({ color: flagColors[f + 1], roughness: 0.65 })
      );
      flag.position.set(fx + 1.35, 11.4, 33.5);
      group.add(pole, flag);
    }

    // Curved Radisson-inspired annex hotel tucked cleanly behind dome
    const wing = new THREE.Mesh(
      new THREE.BoxGeometry(26, 9.5, 9),
      new THREE.MeshStandardMaterial({
        map: textures.facadeColor,
        normalMap: textures.facadeNormal,
        emissiveMap: textures.facadeEmissive,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.72,
        roughness: 0.28,
        metalness: 0.62,
      })
    );
    wing.position.set(22, 5.2, -26);
    wing.rotation.y = -0.45;
    wing.castShadow = castShadow;
    group.add(wing);
  } else if (lm.kind === 'tower') {
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(28, 9, 24),
      new THREE.MeshStandardMaterial({
        map: textures.sidewalkColor,
        color: 0x64748b,
        roughness: 0.58,
      })
    );
    base.position.y = 4.5;
    const towerMat = new THREE.MeshStandardMaterial({
      map: textures.facadeColor,
      normalMap: textures.facadeNormal,
      emissiveMap: textures.facadeEmissive,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.85,
      roughness: 0.22,
      metalness: 0.76,
    });
    const t1 = new THREE.Mesh(new THREE.BoxGeometry(16, 48, 14), towerMat);
    t1.position.set(-4, 24, 0);
    t1.castShadow = castShadow;
    const t2 = new THREE.Mesh(new THREE.BoxGeometry(12, 34, 12), towerMat);
    t2.position.set(8, 17, 2);
    t2.castShadow = castShadow;
    const crown = new THREE.Mesh(
      new THREE.BoxGeometry(16.8, 1.3, 14.8),
      new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.5,
      })
    );
    crown.position.set(-4, 48.6, 0);
    const spire = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.45, 14, 6),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.85, roughness: 0.2 })
    );
    spire.position.set(-4, 55.6, 0);
    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.6, 8, 8),
      new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 2.5 })
    );
    beacon.position.set(-4, 62.6, 0);
    glowMeshes.push(crown, beacon);
    group.add(base, t1, t2, crown, spire, beacon);
  } else if (lm.kind === 'volcano_arch' || lm.kind === 'savannah_gate') {
    const stoneMat = new THREE.MeshStandardMaterial({
      map: textures.volcanoRock,
      color: lm.kind === 'volcano_arch' ? 0x9ca3af : 0xd6b078,
      roughness: 0.9,
    });
    const thatchMat = new THREE.MeshStandardMaterial({
      map: textures.roofColor,
      normalMap: textures.roofNormal,
      color: 0x713f12,
      roughness: 0.92,
    });
    const leftP = new THREE.Mesh(new THREE.BoxGeometry(4.8, 11.5, 4.8), stoneMat);
    leftP.position.set(-9.5, 5.75, 0);
    leftP.castShadow = castShadow;
    const rightP = new THREE.Mesh(new THREE.BoxGeometry(4.8, 11.5, 4.8), stoneMat);
    rightP.position.set(9.5, 5.75, 0);
    rightP.castShadow = castShadow;
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(25, 3, 5.4), thatchMat);
    lintel.position.set(0, 12, 0);
    lintel.castShadow = castShadow;
    const crest = new THREE.Mesh(new THREE.ConeGeometry(14, 5.5, 4), thatchMat);
    crest.rotation.y = Math.PI / 4;
    crest.position.set(0, 16.2, 0);
    group.add(leftP, rightP, lintel, crest);
  } else if (lm.kind === 'lake_pier') {
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.82 });
    const deck = new THREE.Mesh(new THREE.BoxGeometry(11, 0.8, 30), woodMat);
    deck.position.set(0, 2.2, 0);
    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(7.8, 3.8, 6),
      new THREE.MeshStandardMaterial({
        map: textures.roofColor,
        normalMap: textures.roofNormal,
        color: 0x0e7490,
        roughness: 0.45,
      })
    );
    roof.position.set(0, 7.8, 8);
    group.add(deck, roof);
    for (const [px, pz] of [
      [-4.2, 12],
      [4.2, 12],
      [-4.2, 0],
      [4.2, 0],
      [-4.2, -12],
      [4.2, -12],
    ]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 6.5, 8), woodMat);
      post.position.set(px, 2.4, pz);
      group.add(post);
    }
    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.7, 10, 10),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 1.9,
      })
    );
    beacon.position.set(0, 10.1, 8);
    group.add(beacon);
    glowMeshes.push(beacon);
  } else if (lm.kind === 'tea_pavilion' || lm.kind === 'cliff_lookout') {
    const stone = new THREE.Mesh(
      new THREE.CylinderGeometry(11.5, 13.5, 2.4, 8),
      new THREE.MeshStandardMaterial({
        map: textures.sidewalkColor,
        color: 0xa8a29e,
        roughness: 0.85,
      })
    );
    stone.position.y = 1.2;
    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(13, 5.4, 8),
      new THREE.MeshStandardMaterial({
        map: textures.roofColor,
        normalMap: textures.roofNormal,
        color: lm.kind === 'tea_pavilion' ? 0x166534 : 0x334155,
        roughness: 0.58,
      })
    );
    roof.position.y = 8.6;
    roof.castShadow = castShadow;
    group.add(stone, roof);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const col = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.48, 6.4, 8),
        new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.78 })
      );
      col.position.set(Math.cos(a) * 8.6, 4.4, Math.sin(a) * 8.6);
      group.add(col);
    }
  } else {
    // Market / craft pavilion
    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(14.5, 15.5, 1.2, 12),
      new THREE.MeshStandardMaterial({
        map: textures.sidewalkColor,
        color: 0xc2935f,
        roughness: 0.85,
      })
    );
    floor.position.y = 0.6;
    const canopy = new THREE.Mesh(
      new THREE.ConeGeometry(16, 6.6, 12),
      new THREE.MeshStandardMaterial({
        map: textures.roofColor,
        normalMap: textures.roofNormal,
        color: 0xb93815,
        roughness: 0.68,
      })
    );
    canopy.position.y = 9.2;
    canopy.castShadow = castShadow;
    group.add(floor, canopy);
    const stallColors = [0xeab308, 0x0284c7, 0x16a34a, 0xdc2626, 0x9333ea, 0xf97316];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const stall = new THREE.Mesh(
        new THREE.BoxGeometry(3.4, 2.3, 2.4),
        new THREE.MeshStandardMaterial({ color: stallColors[i], roughness: 0.72 })
      );
      stall.position.set(Math.cos(a) * 9.2, 2.2, Math.sin(a) * 9.2);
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
