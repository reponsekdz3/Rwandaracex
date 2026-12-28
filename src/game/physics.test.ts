import test from 'node:test';
import assert from 'node:assert/strict';
import { CARS, TRACKS, getEffectiveCarStats } from './data';
import {
  buildTrackCurve,
  groundHeightAt,
  sampleAtDistance,
  setTrackElevationGrid,
  surfaceHeightAt,
} from './trackMath';
import {
  createInitialCarState,
  createInitialFootState,
  isPlayerNearCar,
  resolveCarCollision,
  stepCarPhysics,
  stepFootPhysics,
} from './physics';
import { InputState } from './types';

function emptyInput(): InputState {
  return {
    forward: false,
    backward: false,
    left: false,
    right: false,
    nitro: false,
    drift: false,
    jump: false,
    jumpJustPressed: false,
    interactJustPressed: false,
  };
}

test('upgrade levels increase car performance deterministically', () => {
  const car = CARS[0];
  const base = getEffectiveCarStats(car, { engine: 0, handling: 0, nitro: 0, brakes: 0 });
  const max = getEffectiveCarStats(car, { engine: 3, handling: 3, nitro: 3, brakes: 3 });
  assert.ok(max.topSpeedMs > base.topSpeedMs);
  assert.ok(max.accel > base.accel);
  assert.ok(max.handling > base.handling);
  assert.ok(max.nitroCapacity > base.nitroCapacity);
  assert.ok(max.brakeForce > base.brakeForce);
});

test('all 6 Rwanda tracks build valid closed curves with continuous heights', () => {
  assert.equal(TRACKS.length, 6);
  for (const track of TRACKS) {
    const curve = buildTrackCurve(track);
    assert.ok(curve.totalLength > 500, `${track.name} should have meaningful length`);
    const s0 = sampleAtDistance(curve, 0);
    const sEnd = sampleAtDistance(curve, curve.totalLength);
    assert.ok(Math.hypot(s0.x - sEnd.x, s0.z - sEnd.z) < 0.01);
    const gh = groundHeightAt(curve, s0.x, s0.z);
    const sh = surfaceHeightAt(curve, s0.x, s0.z);
    assert.ok(Number.isFinite(gh) && Number.isFinite(sh));
    assert.ok(sh >= gh);
  }
});

test('car accelerates, engages nitro boost, and drains nitro gauge', () => {
  const curve = buildTrackCurve(TRACKS[0]);
  const stats = getEffectiveCarStats(CARS[0], { engine: 0, handling: 0, nitro: 0, brakes: 0 });
  const car = createInitialCarState(curve, 0, 0, stats.nitroCapacity);
  const startNitro = car.nitro;

  const gas = { ...emptyInput(), forward: true };
  for (let i = 0; i < 40; i++) {
    stepCarPhysics(car, gas, stats, curve, 0.03, 2, i * 0.03, true);
  }
  assert.ok(car.speed > 15, 'car should accelerate forward');

  const boost = { ...emptyInput(), forward: true, nitro: true };
  for (let i = 0; i < 20; i++) {
    stepCarPhysics(car, boost, stats, curve, 0.03, 2, 1.2 + i * 0.03, true);
  }
  assert.ok(car.nitro < startNitro, 'nitro should drain while boosting');
});

test('car drifting builds drift score and stays grounded', () => {
  const curve = buildTrackCurve(TRACKS[0]);
  const stats = getEffectiveCarStats(CARS[1], { engine: 1, handling: 1, nitro: 0, brakes: 0 });
  const car = createInitialCarState(curve, 0, 0, stats.nitroCapacity);
  car.vx = Math.sin(car.heading) * 38;
  car.vz = Math.cos(car.heading) * 38;
  car.speed = 38;

  const driftInput = { ...emptyInput(), forward: true, left: true, drift: true };
  let drifted = false;
  for (let i = 0; i < 30; i++) {
    stepCarPhysics(car, driftInput, stats, curve, 0.03, 2, i * 0.03, false);
    if (car.isDrifting) drifted = true;
  }
  assert.ok(drifted, 'drift mode should trigger at speed with steering');
  assert.ok(Number.isFinite(car.y));
});

test('car collision separates overlapping cars and applies damage', () => {
  const curve = buildTrackCurve(TRACKS[0]);
  const a = createInitialCarState(curve, 0, 0, 100);
  const b = createInitialCarState(curve, 1, 0, 100);
  a.vx = 18;
  b.vx = -12;
  const impact = resolveCarCollision(a, b, 3.2);
  assert.ok(impact > 0);
  assert.ok(Math.hypot(b.x - a.x, b.z - a.z) >= 3.15);
  assert.ok(a.damage > 0 && b.damage > 0);
});

test('on-foot player spawns near car, walks, jumps, and re-enters proximity', () => {
  const curve = buildTrackCurve(TRACKS[0]);
  const car = createInitialCarState(curve, 0, 0, 100);
  const foot = createInitialFootState(curve, car);

  assert.equal(isPlayerNearCar(foot, car), true);
  const startY = foot.y;

  // Jump upward
  stepFootPhysics(foot, { ...emptyInput(), jumpJustPressed: true }, 0, curve, 0.03);
  assert.ok(foot.y > startY, 'player should jump upward');

  // Walk away
  const walkInput = { ...emptyInput(), forward: true, nitro: true };
  for (let i = 0; i < 40; i++) {
    stepFootPhysics(foot, walkInput, 0, curve, 0.03);
  }
  assert.equal(isPlayerNearCar(foot, car), false, 'sprinting away leaves car radius');
});

test('elevation grid bilinear interpolation shifts terrain and triggers hill climbing', () => {
  const track = TRACKS.find((t) => t.id === 'musanze_volcano') ?? TRACKS[1];
  const cols = 4;
  const rows = 4;
  // Steep ramp rising toward +Z (south) so any walker moving along +Z climbs uphill
  const samplesM: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      samplesM.push(r * 65);
    }
  }
  setTrackElevationGrid(track.id, {
    trackId: track.id,
    cols,
    rows,
    minElevM: 1850,
    maxElevM: 2045,
    centerElevM: 1940,
    samplesM,
    source: 'google_elevation',
    fetchedAt: Date.now(),
  });

  const curve = buildTrackCurve(track);
  const lowY = groundHeightAt(curve, 0, -250);
  const highY = groundHeightAt(curve, 0, 250);
  assert.ok(highY > lowY + 12, `expected terrain ramp highY (${highY}) > lowY (${lowY}) + 12`);

  const car = createInitialCarState(curve, 0, 0, 100);
  const foot = createInitialFootState(curve, car);
  foot.x = 0;
  foot.z = 0;
  foot.heading = 0; // moving toward +Z (up the ramp)
  foot.y = groundHeightAt(curve, foot.x, foot.z);
  foot.stamina = 100;

  // Step uphill sprinting for a moment
  const sprintInput = { ...emptyInput(), forward: true, nitro: true };
  for (let i = 0; i < 35; i++) {
    stepFootPhysics(foot, sprintInput, 0, curve, 0.04);
  }
  assert.ok(foot.stamina < 100, `expected stamina drain while sprinting/climbing, got ${foot.stamina}`);
  assert.ok(Number.isFinite(foot.slopeAngle) && Number.isFinite(foot.leanAngle));

  // Reset grid cleanly so other tests remain isolated
  setTrackElevationGrid(track.id, null);
});

