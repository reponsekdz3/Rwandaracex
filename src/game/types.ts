export type GameState = 'title' | 'playing' | 'paused' | 'gameover';
export type PlayMode = 'race' | 'explore';
export type ControlMode = 'car' | 'foot';
export type CameraMode = 'chase' | 'bumper' | 'orbit';
export type TimeOfDay = 'dawn' | 'midday' | 'golden' | 'dusk' | 'night';
export type WeatherMode = 'clear' | 'mist' | 'rain' | 'storm';

export interface ElevationGrid {
  trackId: TrackId;
  cols: number;
  rows: number;
  minElevM: number;
  maxElevM: number;
  centerElevM: number;
  /** Row-major normalized elevations (meters relative to centerElevM) */
  samplesM: number[];
  source: 'google_elevation';
  fetchedAt: number;
}

export type TrackId =
  | 'kigali_sprint'
  | 'musanze_volcano'
  | 'huye_highland'
  | 'akagera_frontier'
  | 'lake_kivu_drift'
  | 'kivu_belt';

export type CarId =
  | 'kigali_apex'
  | 'virunga_v12'
  | 'kivu_stradale'
  | 'akagera_dune'
  | 'nyungwe_hyperion';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface LandmarkDef {
  id: string;
  name: string;
  subtitle: string;
  x: number;
  z: number;
  kind:
    | 'convention_center'
    | 'tower'
    | 'volcano_arch'
    | 'tea_pavilion'
    | 'savannah_gate'
    | 'lake_pier'
    | 'cliff_lookout'
    | 'market';
  rewardRwf: number;
}

export interface TrackDef {
  id: TrackId;
  name: string;
  region: string;
  provinceLabel: string;
  searchQuery: string;
  laps: number;
  roadWidth: number;
  lengthLabel: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  rewardFirst: number;
  rewardSecond: number;
  rewardThird: number;
  rewardFinish: number;
  hasWater: boolean;
  waterLevel: number;
  waterSide?: 'right' | 'left' | 'basin';
  palette: {
    skyTop: string;
    skyHorizon: string;
    fogColor: string;
    fogDensity: number;
    grassBase: string;
    earthBase: string;
    hillAccent: string;
    sunColor: string;
    ambientSky: string;
    ambientGround: string;
  };
  controlPoints: Array<[number, number]>; // [x, z] closed loop waypoints
  landmarks: LandmarkDef[];
  description: string;
  biome: 'city' | 'volcano' | 'highland' | 'savannah' | 'lake' | 'cliff';
}

export interface CarSpec {
  id: CarId;
  name: string;
  tagline: string;
  priceRwf: number;
  baseColor: string;
  accentColor: string;
  topSpeedMs: number;
  accel: number;
  brakeForce: number;
  handling: number;
  nitroCapacity: number;
  nitroPower: number;
  driftGrip: number;
  bodyStyle: 'gt' | 'wedge' | 'spider' | 'rally' | 'hyper';
}

export interface UpgradeLevels {
  engine: number; // 0..3
  handling: number; // 0..3
  nitro: number; // 0..3
  brakes: number; // 0..3
}

export interface EffectiveCarStats {
  topSpeedMs: number;
  accel: number;
  brakeForce: number;
  handling: number;
  nitroCapacity: number;
  nitroPower: number;
  driftGrip: number;
}

export interface CarState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  heading: number;
  speed: number;
  steerAngle: number;
  pitch: number;
  roll: number;
  wheelSpin: number;
  nitro: number;
  maxNitro: number;
  isBoosting: boolean;
  isDrifting: boolean;
  driftTime: number;
  driftScore: number;
  totalDriftScore: number;
  damage: number; // 0..100
  onRoad: boolean;
  gear: number;
  rpmRatio: number;
  lap: number;
  checkpoint: number;
  progress: number; // lap * numSamples + sampleIndex
  finished: boolean;
  finishTime: number;
  suspensionBounce: number;
  suspensionVel: number;
  braking: boolean;
}

export interface PlayerFootState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  heading: number;
  speed: number;
  grounded: boolean;
  coyoteTimer: number;
  jumpBufferTimer: number;
  walkDistance: number;
  sprinting: boolean;
  climbing: boolean;
  stamina: number; // 0..100
  slopeAngle: number; // radians (+ uphill, - downhill)
  leanAngle: number; // visual forward/back torso lean
  scaleY: number;
  scaleXZ: number;
}

export interface InputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  nitro: boolean;
  drift: boolean;
  jump: boolean;
  jumpJustPressed: boolean;
  interactJustPressed: boolean;
}

export interface AIState {
  id: string;
  name: string;
  carId: CarId;
  color: string;
  state: CarState;
  skill: number; // 0.78..1.02
  laneOffset: number;
  targetSpeedScale: number;
}

export interface TrafficUnit {
  id: string;
  kind: 'bus' | 'sedan' | 'moto';
  color: string;
  s: number; // distance along track
  laneOffset: number;
  speed: number;
  direction: 1 | -1;
  x: number;
  y: number;
  z: number;
  heading: number;
}

export interface SaveData {
  creditsRwf: number;
  unlockedCars: CarId[];
  selectedCar: CarId;
  carColors: Partial<Record<CarId, string>>;
  upgrades: Record<CarId, UpgradeLevels>;
  bestTimes: Partial<Record<TrackId, number>>;
  careerWins: number;
  racesCompleted: number;
  discoveredLandmarks: string[];
  totalDriftPoints: number;
  muted: boolean;
}

export interface HudSnapshot {
  gameState: GameState;
  playMode: PlayMode;
  controlMode: ControlMode;
  cameraMode: CameraMode;
  trackId: TrackId;
  timeOfDay: TimeOfDay;
  timeHours: number; // 0..24 continuous solar clock
  autoCycle: boolean;
  weather: WeatherMode;
  speedKmh: number;
  gear: number;
  rpmRatio: number;
  nitroPct: number;
  isBoosting: boolean;
  isDrifting: boolean;
  driftScore: number;
  totalDriftScore: number;
  damagePct: number;
  onRoad: boolean;
  position: number;
  totalRacers: number;
  lap: number;
  totalLaps: number;
  raceTime: number;
  countdown: number;
  nearCar: boolean;
  nearLandmark: { id: string; name: string; subtitle: string; discovered: boolean } | null;
  discoveredCount: number;
  totalLandmarks: number;
  toast: string | null;
  creditsRwf: number;
  elevationM: number;
  elevationSynced: boolean;
  staminaPct: number;
  climbing: boolean;
  slopePct: number;
  headingDeg: number;
  result: {
    won: boolean;
    position: number;
    timeSec: number;
    bestTimeSec: number | null;
    isNewBest: boolean;
    rewardRwf: number;
    driftBonusRwf: number;
  } | null;
}

export interface SamplePoint {
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  s: number; // cumulative arc length
}
