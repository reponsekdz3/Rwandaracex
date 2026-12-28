import {
  AIState,
  CarState,
  EffectiveCarStats,
  InputState,
  PlayerFootState,
  TrafficUnit,
} from './types';
import {
  TrackCurveData,
  queryNearestRoad,
  sampleAtDistance,
  slopeGradeAlong,
  surfaceHeightAt,
} from './trackMath';

export const WORLD_RADIUS = 440;

export function createInitialCarState(
  curve: TrackCurveData,
  startS: number,
  laneOffset: number,
  maxNitro: number
): CarState {
  const pt = sampleAtDistance(curve, startS);
  const x = pt.x + pt.nx * laneOffset;
  const z = pt.z + pt.nz * laneOffset;
  const y = surfaceHeightAt(curve, x, z);
  const heading = Math.atan2(pt.tx, pt.tz);
  return {
    x,
    y,
    z,
    vx: 0,
    vz: 0,
    heading,
    speed: 0,
    steerAngle: 0,
    pitch: 0,
    roll: 0,
    wheelSpin: 0,
    nitro: maxNitro,
    maxNitro,
    isBoosting: false,
    isDrifting: false,
    driftTime: 0,
    driftScore: 0,
    totalDriftScore: 0,
    damage: 0,
    onRoad: true,
    gear: 1,
    rpmRatio: 0.15,
    lap: 1,
    checkpoint: 0,
    progress: 0,
    finished: false,
    finishTime: 0,
    suspensionBounce: 0,
    suspensionVel: 0,
    braking: false,
  };
}

export function createInitialFootState(
  curve: TrackCurveData,
  car: CarState
): PlayerFootState {
  // Spawn driver beside left side of car on open surface
  const sideX = -Math.cos(car.heading);
  const sideZ = Math.sin(car.heading);
  const x = car.x + sideX * 3.1;
  const z = car.z + sideZ * 3.1;
  const y = surfaceHeightAt(curve, x, z);
  return {
    x,
    y,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    heading: car.heading,
    speed: 0,
    grounded: true,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    walkDistance: 0,
    sprinting: false,
    climbing: false,
    stamina: 100,
    slopeAngle: 0,
    leanAngle: 0,
    scaleY: 1,
    scaleXZ: 1,
  };
}

export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Pure car physics step with realistic drift slip, nitro boost, off-road drag,
 * suspension pitch/roll, checkpoint progression, and lap completion.
 */
export function stepCarPhysics(
  car: CarState,
  input: InputState,
  stats: EffectiveCarStats,
  curve: TrackCurveData,
  dtRaw: number,
  totalLaps: number,
  elapsedTime: number,
  isRaceMode: boolean
): { completedLap: boolean; finishedRace: boolean } {
  const dt = Math.min(dtRaw, 0.05);
  let completedLap = false;
  let finishedRace = false;

  const fx = Math.sin(car.heading);
  const fz = Math.cos(car.heading);
  const rx = Math.cos(car.heading);
  const rz = -Math.sin(car.heading);

  let forwardVel = car.vx * fx + car.vz * fz;
  let lateralVel = car.vx * rx + car.vz * rz;

  const roadInfo = queryNearestRoad(curve, car.x, car.z);
  car.onRoad = roadInfo.onRoad;

  const canBoost = input.nitro && car.nitro > 1 && input.forward && forwardVel > 6;
  car.isBoosting = canBoost;
  if (canBoost) {
    car.nitro = Math.max(0, car.nitro - 26 * dt);
  } else {
    car.nitro = Math.min(car.maxNitro, car.nitro + (car.isDrifting ? 18 : 6.5) * dt);
  }

  const maxSpeed =
    stats.topSpeedMs *
    (canBoost ? stats.nitroPower : 1) *
    (car.onRoad ? 1 : 0.76) *
    (1 - (car.damage / 100) * 0.12);

  car.braking = false;
  if (input.forward) {
    const boostAccel = canBoost ? stats.accel * 1.65 : stats.accel;
    forwardVel += boostAccel * dt;
  } else if (input.backward) {
    if (forwardVel > 1.5) {
      forwardVel -= stats.brakeForce * dt;
      car.braking = true;
    } else {
      forwardVel -= stats.accel * 0.55 * dt;
      car.braking = true;
    }
  }

  // Real slope gravity resistance/assist on Kigali & Virunga hills
  const roadSlope = slopeGradeAlong(curve, car.x, car.z, fx, fz);
  forwardVel -= Math.sin(roadSlope) * 14.5 * dt;

  // Rolling & aerodynamic drag
  if (!input.forward && !input.backward) {
    forwardVel *= Math.exp(-(car.onRoad ? 0.58 : 1.45) * dt);
  }

  // Soft speed cap
  if (forwardVel > maxSpeed) {
    forwardVel += (maxSpeed - forwardVel) * (1 - Math.exp(-5 * dt));
  }
  if (forwardVel < -18) {
    forwardVel = -18;
  }

  // Steering input
  const steerTarget = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  car.steerAngle += (steerTarget * 0.45 - car.steerAngle) * (1 - Math.exp(-12 * dt));

  const speedFactor = Math.min(1, Math.abs(forwardVel) / 11);
  const reverseSign = forwardVel >= -0.2 ? 1 : -1;
  const highSpeedDamp = 1 / (1 + Math.abs(forwardVel) * 0.011);

  const wantsDrift = input.drift && Math.abs(forwardVel) > 15 && Math.abs(steerTarget) > 0.1;
  const turnRate = stats.handling * (wantsDrift ? 1.28 : 1.0) * highSpeedDamp;
  car.heading = wrapAngle(car.heading + steerTarget * turnRate * speedFactor * reverseSign * dt);

  // Recompute forward/right basis after turning & project momentum for real slip/drift
  const nfx = Math.sin(car.heading);
  const nfz = Math.cos(car.heading);
  const nrx = Math.cos(car.heading);
  const nrz = -Math.sin(car.heading);

  const prevVx = nfx * forwardVel + rx * lateralVel;
  const prevVz = nfz * forwardVel + rz * lateralVel;
  // Blend momentum slightly toward pre-turn heading so tail kicks out when drifting
  const slipMix = wantsDrift ? 0.85 : 0.25;
  const momVx = fx * forwardVel + rx * lateralVel;
  const momVz = fz * forwardVel + rz * lateralVel;
  const blendVx = prevVx * (1 - slipMix) + momVx * slipMix;
  const blendVz = prevVz * (1 - slipMix) + momVz * slipMix;
  forwardVel = blendVx * nfx + blendVz * nfz;
  lateralVel = blendVx * nrx + blendVz * nrz;

  // Lateral grip damping (lower when drifting so tail kicks out smoothly)
  const lateralGrip = wantsDrift ? stats.driftGrip * 1.65 : 8.5;
  lateralVel *= Math.exp(-lateralGrip * dt);

  if (wantsDrift && Math.abs(lateralVel) > 1.2) {
    car.isDrifting = true;
    car.driftTime += dt;
    car.driftScore += Math.round(Math.abs(lateralVel) * 20 * dt + forwardVel * 0.9 * dt);
  } else {
    if (car.isDrifting && car.driftScore > 40) {
      car.totalDriftScore += car.driftScore;
    }
    car.isDrifting = false;
    car.driftTime = 0;
    car.driftScore = 0;
  }

  // Reconstruct world velocity
  car.vx = nfx * forwardVel + nrx * lateralVel;
  car.vz = nfz * forwardVel + nrz * lateralVel;

  car.x += car.vx * dt;
  car.z += car.vz * dt;

  // Natural outer valley boundary (gentle elastic pushback so car never leaves world)
  const distFromCenter = Math.hypot(car.x, car.z);
  if (distFromCenter > WORLD_RADIUS) {
    const ux = car.x / distFromCenter;
    const uz = car.z / distFromCenter;
    car.x = ux * WORLD_RADIUS;
    car.z = uz * WORLD_RADIUS;
    const outDot = car.vx * ux + car.vz * uz;
    if (outDot > 0) {
      car.vx -= ux * outDot * 1.3;
      car.vz -= uz * outDot * 1.3;
    }
  }

  // Suspension height tracking
  const targetY = surfaceHeightAt(curve, car.x, car.z);
  const heightDiff = targetY - car.y;
  car.suspensionVel += (heightDiff * 95 - car.suspensionBounce * 120 - car.suspensionVel * 14) * dt;
  car.suspensionBounce = Math.max(-0.22, Math.min(0.22, car.suspensionBounce + car.suspensionVel * dt));
  car.y = targetY;

  car.speed = Math.hypot(car.vx, car.vz);
  car.wheelSpin += (forwardVel / 0.38) * dt;

  // Body pitch/roll weight transfer for juicy driving feel
  const targetPitch = input.forward ? -0.028 : car.braking ? 0.04 : 0;
  const targetRoll = -steerTarget * Math.min(0.065, Math.abs(forwardVel) * 0.0014);
  car.pitch += (targetPitch - car.pitch) * (1 - Math.exp(-8 * dt));
  car.roll += (targetRoll - car.roll) * (1 - Math.exp(-8 * dt));

  // Simulated 6-speed gearbox & RPM
  const speedKmh = car.speed * 3.6;
  const gearBreaks = [0, 42, 82, 128, 178, 232, 310];
  let g = 1;
  for (let i = 1; i < gearBreaks.length; i++) {
    if (speedKmh >= gearBreaks[i]) g = Math.min(6, i + 1);
  }
  car.gear = forwardVel < -1 ? 0 : g;
  const lo = gearBreaks[Math.max(0, g - 1)];
  const hi = gearBreaks[Math.min(gearBreaks.length - 1, g)];
  car.rpmRatio = Math.max(0.15, Math.min(1, (speedKmh - lo) / Math.max(10, hi - lo)));

  // Checkpoint & lap progression along closed circuit
  const n = curve.samples.length;
  const numCheckpoints = 8;
  const curIdx = roadInfo.sampleIndex;
  const curBucket = Math.floor((curIdx / n) * numCheckpoints);

  if (isRaceMode && !car.finished) {
    // Advance sequentially through buckets so players can't reverse across start line
    if (curBucket === (car.checkpoint + 1) % numCheckpoints) {
      if (car.checkpoint === numCheckpoints - 1 && curBucket === 0) {
        completedLap = true;
        if (car.lap >= totalLaps) {
          car.finished = true;
          car.finishTime = elapsedTime;
          finishedRace = true;
        } else {
          car.lap += 1;
        }
      }
      car.checkpoint = curBucket;
    }
    const checkpointProgress =
      curBucket < car.checkpoint && car.checkpoint === numCheckpoints - 1 ? n + curIdx : curIdx;
    car.progress = (car.lap - 1) * n + checkpointProgress;
  }

  return { completedLap, finishedRace };
}

/**
 * AI opponent steering along road spline with gentle overtaking and rubber-banding.
 */
export function stepAICar(
  ai: AIState,
  curve: TrackCurveData,
  playerProgress: number,
  dtRaw: number,
  totalLaps: number,
  elapsedTime: number
): void {
  const dt = Math.min(dtRaw, 0.05);
  const c = ai.state;
  if (c.finished) {
    c.vx *= Math.exp(-3 * dt);
    c.vz *= Math.exp(-3 * dt);
    c.speed = Math.hypot(c.vx, c.vz);
    return;
  }

  const road = queryNearestRoad(curve, c.x, c.z);
  const lookAheadS = (road.sample.s + 22) % curve.totalLength;
  const targetPt = sampleAtDistance(curve, lookAheadS);
  const tx = targetPt.x + targetPt.nx * ai.laneOffset;
  const tz = targetPt.z + targetPt.nz * ai.laneOffset;

  const desiredHeading = Math.atan2(tx - c.x, tz - c.z);
  const diff = wrapAngle(desiredHeading - c.heading);

  // Subtle rubber-banding to keep races exciting and fair
  const progressGap = playerProgress - c.progress;
  const rubber = Math.max(0.88, Math.min(1.12, 1 + progressGap * 0.002));

  const aiInput: InputState = {
    forward: Math.abs(diff) < 1.15,
    backward: Math.abs(diff) >= 1.35,
    left: diff > 0.06,
    right: diff < -0.06,
    nitro: progressGap > 18 && c.nitro > 40 && Math.abs(diff) < 0.16,
    drift: Math.abs(diff) > 0.55 && c.speed > 26,
    jump: false,
    jumpJustPressed: false,
    interactJustPressed: false,
  };

  const aiStats: EffectiveCarStats = {
    topSpeedMs: 59 * ai.skill * rubber,
    accel: 24.5 * ai.skill * rubber,
    brakeForce: 40,
    handling: 2.55,
    nitroCapacity: 100,
    nitroPower: 1.3,
    driftGrip: 0.92,
  };

  stepCarPhysics(c, aiInput, aiStats, curve, dt, totalLaps, elapsedTime, true);
}

/**
 * Resolve elastic car-to-car collision with knockback & damage.
 */
export function resolveCarCollision(a: CarState, b: CarState, minDist = 3.2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const dist = Math.hypot(dx, dz);
  if (dist >= minDist || dist < 0.0001) return 0;

  const nx = dx / dist;
  const nz = dz / dist;
  const overlap = (minDist - dist) * 0.52;

  a.x -= nx * overlap;
  a.z -= nz * overlap;
  b.x += nx * overlap;
  b.z += nz * overlap;

  const rvx = b.vx - a.vx;
  const rvz = b.vz - a.vz;
  const relNormal = rvx * nx + rvz * nz;
  if (relNormal > 0) return 0;

  const impulse = -1.35 * relNormal * 0.5;
  a.vx -= nx * impulse;
  a.vz -= nz * impulse;
  b.vx += nx * impulse;
  b.vz += nz * impulse;

  const impact = Math.abs(relNormal);
  if (impact > 4) {
    a.damage = Math.min(100, a.damage + impact * 0.45);
    b.damage = Math.min(100, b.damage + impact * 0.45);
  }
  return impact;
}

/**
 * Third-person on-foot character movement with sprint, coyote time, jump buffering,
 * gravity, and squash-and-stretch animation factors.
 */
export function stepFootPhysics(
  foot: PlayerFootState,
  input: InputState,
  cameraYaw: number,
  curve: TrackCurveData,
  dtRaw: number
): void {
  const dt = Math.min(dtRaw, 0.05);

  const forwardInput = (input.forward ? 1 : 0) - (input.backward ? 1 : 0);
  const strafeInput = (input.right ? 1 : 0) - (input.left ? 1 : 0);

  // Move relative to camera forward projected onto XZ plane
  const camFwdX = -Math.sin(cameraYaw);
  const camFwdZ = -Math.cos(cameraYaw);
  const camRightX = Math.cos(cameraYaw);
  const camRightZ = -Math.sin(cameraYaw);

  let moveX = camFwdX * forwardInput + camRightX * strafeInput;
  let moveZ = camFwdZ * forwardInput + camRightZ * strafeInput;
  const moveLen = Math.hypot(moveX, moveZ);

  // Compute real slope grade along movement direction for hill climbing
  let slopeAngle = 0;
  if (moveLen > 0.1) {
    const nx = moveX / moveLen;
    const nz = moveZ / moveLen;
    slopeAngle = slopeGradeAlong(curve, foot.x, foot.z, nx, nz);
    const desiredYaw = Math.atan2(nx, nz);
    foot.heading = wrapAngle(
      foot.heading + wrapAngle(desiredYaw - foot.heading) * (1 - Math.exp(-14 * dt))
    );
    moveX = nx;
    moveZ = nz;
  }

  const climbingUphill = foot.grounded && moveLen > 0.1 && slopeAngle > 0.18;
  foot.climbing = climbingUphill;
  foot.slopeAngle += (slopeAngle - foot.slopeAngle) * (1 - Math.exp(-10 * dt));

  const wantsSprint = input.nitro && moveLen > 0.1 && foot.stamina > 2;
  foot.sprinting = wantsSprint;

  // Slope-responsive movement speed (authentic uphill hiking power & downhill momentum)
  const slopeSpeedFactor =
    slopeAngle > 0.1
      ? Math.max(0.56, 1 - slopeAngle * 0.72)
      : slopeAngle < -0.1
      ? Math.min(1.22, 1 + Math.abs(slopeAngle) * 0.35)
      : 1.0;

  const baseTargetSpeed = wantsSprint ? 16.0 : 8.6;
  const targetSpeed = moveLen > 0.1 ? baseTargetSpeed * slopeSpeedFactor : 0;

  // Stamina drains during sprint or steep uphill climbing, recovers quickly when walking/resting
  if (wantsSprint && climbingUphill) {
    foot.stamina = Math.max(0, foot.stamina - 22 * dt);
  } else if (wantsSprint) {
    foot.stamina = Math.max(0, foot.stamina - 14 * dt);
  } else if (climbingUphill && moveLen > 0.1) {
    foot.stamina = Math.max(0, foot.stamina - 6 * dt);
  } else {
    foot.stamina = Math.min(100, foot.stamina + (moveLen > 0.1 ? 14 : 26) * dt);
  }

  // Forward/back torso lean matches sprint & hill slope naturally
  const targetLean =
    moveLen > 0.1
      ? (wantsSprint ? 0.18 : 0.06) + Math.max(-0.18, Math.min(0.42, slopeAngle * 0.8))
      : 0;
  foot.leanAngle += (targetLean - foot.leanAngle) * (1 - Math.exp(-10 * dt));

  const accel = foot.grounded ? 15 : 6;
  foot.vx += (moveX * targetSpeed - foot.vx) * (1 - Math.exp(-accel * dt));
  foot.vz += (moveZ * targetSpeed - foot.vz) * (1 - Math.exp(-accel * dt));

  // Coyote time + jump buffering
  if (foot.grounded) {
    foot.coyoteTimer = 0.12;
  } else {
    foot.coyoteTimer = Math.max(0, foot.coyoteTimer - dt);
  }
  if (input.jumpJustPressed) {
    foot.jumpBufferTimer = 0.12;
  } else {
    foot.jumpBufferTimer = Math.max(0, foot.jumpBufferTimer - dt);
  }

  const wasGrounded = foot.grounded;
  if (foot.jumpBufferTimer > 0 && foot.coyoteTimer > 0) {
    foot.vy = climbingUphill ? 11.4 : 10.8;
    foot.grounded = false;
    foot.coyoteTimer = 0;
    foot.jumpBufferTimer = 0;
    foot.scaleY = 1.22;
    foot.scaleXZ = 0.84;
  }

  // Gravity
  foot.vy -= 26 * dt;
  foot.x += foot.vx * dt;
  foot.z += foot.vz * dt;
  foot.y += foot.vy * dt;

  // Keep player inside world valley
  const dist = Math.hypot(foot.x, foot.z);
  if (dist > WORLD_RADIUS - 8) {
    const ux = foot.x / dist;
    const uz = foot.z / dist;
    foot.x = ux * (WORLD_RADIUS - 8);
    foot.z = uz * (WORLD_RADIUS - 8);
  }

  const floorY = surfaceHeightAt(curve, foot.x, foot.z);
  if (foot.y <= floorY) {
    if (!wasGrounded && foot.vy < -5) {
      foot.scaleY = 0.78;
      foot.scaleXZ = 1.18;
    }
    foot.y = floorY;
    foot.vy = 0;
    foot.grounded = true;
  } else {
    foot.grounded = false;
  }

  foot.speed = Math.hypot(foot.vx, foot.vz);
  if (foot.grounded && foot.speed > 0.35) {
    foot.walkDistance += foot.speed * dt;
  }

  // Exponentially damp squash-and-stretch back to 1
  foot.scaleY += (1 - foot.scaleY) * (1 - Math.exp(-12 * dt));
  foot.scaleXZ += (1 - foot.scaleXZ) * (1 - Math.exp(-12 * dt));
}

export function stepTraffic(traffic: TrafficUnit[], curve: TrackCurveData, dtRaw: number): void {
  const dt = Math.min(dtRaw, 0.05);
  for (let i = 0; i < traffic.length; i++) {
    const t = traffic[i];
    t.s = (t.s + t.speed * t.direction * dt + curve.totalLength) % curve.totalLength;
    const pt = sampleAtDistance(curve, t.s);
    t.x = pt.x + pt.nx * t.laneOffset;
    t.z = pt.z + pt.nz * t.laneOffset;
    t.y = surfaceHeightAt(curve, t.x, t.z);
    t.heading = Math.atan2(pt.tx * t.direction, pt.tz * t.direction);
  }
}

export function isPlayerNearCar(foot: PlayerFootState, car: CarState, radius = 5.4): boolean {
  return Math.hypot(foot.x - car.x, foot.z - car.z) <= radius;
}
