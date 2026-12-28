import { ElevationGrid, SamplePoint, TrackDef, TrackId } from './types';

export interface TrackCurveData {
  track: TrackDef;
  samples: SamplePoint[];
  totalLength: number;
  halfWidth: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const curveCache = new Map<string, TrackCurveData>();
const elevationGrids = new Map<TrackId, ElevationGrid>();

export const TERRAIN_EXTENT = 540; // half-size of terrain world in meters (1080m x 1080m)

/**
 * Attach a real Google Maps Elevation API grid for a track so the 3D hills,
 * volcanoes, and Lake Kivu basin sculpt to real-world topography.
 */
export function setTrackElevationGrid(trackId: TrackId, grid: ElevationGrid | null): void {
  if (grid) {
    elevationGrids.set(trackId, grid);
  } else {
    elevationGrids.delete(trackId);
  }
  curveCache.delete(trackId);
}

export function getTrackElevationGrid(trackId: TrackId): ElevationGrid | null {
  return elevationGrids.get(trackId) ?? null;
}

/**
 * Bilinearly sample a synced Google Elevation grid in world coordinates (meters).
 * Scales vertical relief to stay exciting yet drivable in-game.
 */
function sampleElevationGrid(grid: ElevationGrid, x: number, z: number): number {
  const u = Math.max(0, Math.min(1, (x + TERRAIN_EXTENT) / (TERRAIN_EXTENT * 2)));
  const v = Math.max(0, Math.min(1, (z + TERRAIN_EXTENT) / (TERRAIN_EXTENT * 2)));
  const gx = u * (grid.cols - 1);
  const gz = v * (grid.rows - 1);
  const x0 = Math.floor(gx);
  const z0 = Math.floor(gz);
  const x1 = Math.min(grid.cols - 1, x0 + 1);
  const z1 = Math.min(grid.rows - 1, z0 + 1);
  const fx = gx - x0;
  const fz = gz - z0;

  const s00 = grid.samplesM[z0 * grid.cols + x0] ?? 0;
  const s10 = grid.samplesM[z0 * grid.cols + x1] ?? 0;
  const s01 = grid.samplesM[z1 * grid.cols + x0] ?? 0;
  const s11 = grid.samplesM[z1 * grid.cols + x1] ?? 0;

  const top = s00 + (s10 - s00) * fx;
  const bot = s01 + (s11 - s01) * fx;
  const meters = top + (bot - top) * fz;
  // Subtle dramatic vertical scale (real Kigali/Kivu spans ~50-350m across a region)
  const span = Math.max(12, grid.maxElevM - grid.minElevM);
  const scale = span > 180 ? 0.24 : span > 80 ? 0.36 : 0.48;
  return meters * scale;
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Multi-octave geographically inspired Rwanda topography ("Land of a Thousand Hills").
 * Shapes Kigali's iconic twin ridges (Mt Kigali / Rebero / Jali), Virunga volcano massifs,
 * Huye terraced tea hills, Akagera undulating plains, and Lake Kivu steep shoreline cliffs & islands.
 */
export function baseTerrainNoise(x: number, z: number, biome: TrackDef['biome']): number {
  if (biome === 'city') {
    // Rolling Kigali ridges + gentle Kimihurura basin around origin
    const ridge1 = Math.sin(x * 0.0075 + 0.3) * Math.cos(z * 0.0072) * 6.4;
    const ridge2 = Math.cos(x * 0.016 - z * 0.011) * 2.8;
    const detail = Math.sin(x * 0.032 + 1.1) * Math.cos(z * 0.028) * 1.1;
    // Iconic Mount Kigali shoulder to the west & Rebero ridge to the south
    const mtKigali = Math.exp(-((x + 310) * (x + 310) + (z + 40) * (z + 40)) / 24000) * 34;
    const rebero = Math.exp(-((x - 90) * (x - 90) + (z - 335) * (z - 335)) / 26000) * 26;
    const jali = Math.exp(-((x + 60) * (x + 60) + (z + 365) * (z + 365)) / 30000) * 30;
    return ridge1 + ridge2 + detail + mtKigali + rebero + jali;
  }
  if (biome === 'volcano') {
    // Dramatic foothills sweeping upward toward northern Virunga massif (Karisimbi / Bisoke / Sabyinyo)
    const foothill = Math.sin(x * 0.0085) * Math.cos(z * 0.0075) * 7.8 + Math.cos((x + z) * 0.014) * 3.4;
    const northSlope = Math.max(0, (-z - 120) / 360);
    const northRise = northSlope * northSlope * 38;
    // Ridged volcanic spur to the east
    const spur = Math.exp(-((x - 320) * (x - 320) + (z + 180) * (z + 180)) / 22000) * 28;
    return foothill + northRise + spur;
  }
  if (biome === 'highland') {
    // Steep lush terraced tea hills of Southern Province (Huye)
    const raw =
      Math.sin(x * 0.0095) * Math.sin(z * 0.0085) * 11.5 +
      Math.cos(x * 0.018 + z * 0.012) * 4.2;
    // Subtle agricultural terrace stepping effect
    const terraced = raw - Math.sin(raw * 1.15) * 0.55;
    const westHill = Math.exp(-((x + 310) * (x + 310) + (z - 80) * (z - 80)) / 25000) * 32;
    return terraced + westHill;
  }
  if (biome === 'savannah') {
    // Open Akagera plains punctuated by rocky kopje outcrops
    const plains = Math.sin(x * 0.0065) * Math.cos(z * 0.0065) * 3.2 + Math.sin(z * 0.014) * 1.1;
    const kopje1 = Math.exp(-((x + 190) * (x + 190) + (z + 250) * (z + 250)) / 6500) * 18;
    const kopje2 = Math.exp(-((x - 310) * (x - 310) + (z - 220) * (z - 220)) / 9000) * 22;
    return plains + kopje1 + kopje2;
  }
  if (biome === 'lake') {
    // Gentle shoreline rolling hills around Rubavu bay
    return (
      Math.sin(x * 0.0085) * Math.cos(z * 0.0085) * 4.8 +
      Math.cos(x * 0.018 - 0.5) * 1.8
    );
  }
  // cliff (Karongi Kivu Belt)
  return (
    Math.sin(x * 0.0095) * Math.cos(z * 0.009) * 8.2 +
    Math.sin((x - z) * 0.015) * 3.6 +
    Math.exp(-((x + 320) * (x + 320) + (z - 190) * (z - 190)) / 24000) * 30
  );
}

export function buildTrackCurve(track: TrackDef, sampleCount = 260): TrackCurveData {
  const cached = curveCache.get(track.id);
  if (cached) return cached;

  const grid = elevationGrids.get(track.id) ?? null;
  const pts = track.controlPoints;
  const n = pts.length;
  const raw: Array<{ x: number; y: number; z: number }> = [];

  for (let i = 0; i < sampleCount; i++) {
    const u = (i / sampleCount) * n;
    const seg = Math.floor(u) % n;
    const t = u - Math.floor(u);
    const p0 = pts[(seg - 1 + n) % n];
    const p1 = pts[seg];
    const p2 = pts[(seg + 1) % n];
    const p3 = pts[(seg + 2) % n];
    const x = catmullRom(p0[0], p1[0], p2[0], p3[0], t);
    const z = catmullRom(p0[1], p1[1], p2[1], p3[1], t);
    let y = grid
      ? sampleElevationGrid(grid, x, z) * 0.55 + baseTerrainNoise(x, z, track.biome) * 0.18
      : baseTerrainNoise(x, z, track.biome) * 0.55;
    if (track.hasWater) {
      y = Math.max(y + 1.8, track.waterLevel + 3.8);
    }
    raw.push({ x, y, z });
  }

  // Smooth elevation along loop so roads have sweeping grand grades without kinks
  const smoothY = new Array<number>(sampleCount).fill(0);
  for (let i = 0; i < sampleCount; i++) {
    let acc = 0;
    const win = 7;
    for (let k = -win; k <= win; k++) {
      acc += raw[(i + k + sampleCount) % sampleCount].y;
    }
    smoothY[i] = acc / (win * 2 + 1);
  }

  const samples: SamplePoint[] = [];
  let totalLength = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < sampleCount; i++) {
    const cur = raw[i];
    const prev = raw[(i - 1 + sampleCount) % sampleCount];
    const next = raw[(i + 1) % sampleCount];
    if (i > 0) {
      totalLength += Math.hypot(cur.x - prev.x, cur.z - prev.z);
    }
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    const tx = dx / len;
    const tz = dz / len;
    const nx = -tz;
    const nz = tx;

    minX = Math.min(minX, cur.x);
    maxX = Math.max(maxX, cur.x);
    minZ = Math.min(minZ, cur.z);
    maxZ = Math.max(maxZ, cur.z);

    samples.push({
      x: cur.x,
      y: smoothY[i],
      z: cur.z,
      tx,
      tz,
      nx,
      nz,
      s: totalLength,
    });
  }

  const last = raw[sampleCount - 1];
  const first = raw[0];
  totalLength += Math.hypot(first.x - last.x, first.z - last.z);

  const data: TrackCurveData = {
    track,
    samples,
    totalLength,
    halfWidth: track.roadWidth * 0.5,
    minX,
    maxX,
    minZ,
    maxZ,
  };
  curveCache.set(track.id, data);
  return data;
}

export interface RoadQuery {
  sampleIndex: number;
  distance: number;
  signedOffset: number;
  roadY: number;
  onRoad: boolean;
  sample: SamplePoint;
}

export function queryNearestRoad(curve: TrackCurveData, x: number, z: number): RoadQuery {
  let bestIdx = 0;
  let bestDistSq = Infinity;
  const samples = curve.samples;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const dx = x - s.x;
    const dz = z - s.z;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }
  const sample = samples[bestIdx];
  const distance = Math.sqrt(bestDistSq);
  const signedOffset = (x - sample.x) * sample.nx + (z - sample.z) * sample.nz;
  return {
    sampleIndex: bestIdx,
    distance,
    signedOffset,
    roadY: sample.y,
    onRoad: distance <= curve.halfWidth + 0.9,
    sample,
  };
}

export function sampleAtDistance(curve: TrackCurveData, sRaw: number): SamplePoint {
  const L = curve.totalLength;
  const s = ((sRaw % L) + L) % L;
  const samples = curve.samples;
  const n = samples.length;

  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (samples[mid].s <= s) lo = mid;
    else hi = mid - 1;
  }
  const a = samples[lo];
  const b = samples[(lo + 1) % n];
  const segLen = lo === n - 1 ? L - a.s : b.s - a.s;
  const t = segLen > 1e-4 ? Math.min(1, Math.max(0, (s - a.s) / segLen)) : 0;

  const tx = a.tx + (b.tx - a.tx) * t;
  const tz = a.tz + (b.tz - a.tz) * t;
  const tLen = Math.hypot(tx, tz) || 1;
  const ntx = tx / tLen;
  const ntz = tz / tLen;

  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    tx: ntx,
    tz: ntz,
    nx: -ntz,
    nz: ntx,
    s,
  };
}

/**
 * Single source of truth for ground elevation across terrain mesh,
 * road embankment, vehicles, on-foot character, houses, skyscrapers, and trees.
 */
export function groundHeightAt(curve: TrackCurveData, x: number, z: number): number {
  const q = queryNearestRoad(curve, x, z);
  const track = curve.track;
  const grid = elevationGrids.get(track.id) ?? null;
  const r = Math.hypot(x, z);

  // Use live synced Google Elevation grid blended with micro-relief when available
  let natural = grid
    ? sampleElevationGrid(grid, x, z) * 0.92 + baseTerrainNoise(x, z, track.biome) * 0.25
    : baseTerrainNoise(x, z, track.biome);

  // Sweeping outer amphitheater of Rwandan hills & mountain horizons
  if (r > 305) {
    const edge = (r - 305) / 160;
    const angle = Math.atan2(z, x);
    const hillBoost =
      track.biome === 'volcano'
        ? 58
        : track.biome === 'highland' || track.biome === 'cliff'
        ? 44
        : track.biome === 'city'
        ? 36
        : 22;
    natural +=
      edge *
      edge *
      hillBoost *
      (0.75 + 0.3 * Math.sin(angle * 5) + 0.18 * Math.cos(angle * 9 + 0.7));
  }

  // Water-basin tracks carve Lake Kivu (with lush Napoleon Island!) / Akagera Lake Ihema
  if (track.hasWater && r < 145) {
    const basinT = Math.max(0, Math.min(1, (145 - r) / 62));
    const smoothBasin = basinT * basinT * (3 - 2 * basinT);
    if (track.biome === 'lake' || track.biome === 'cliff') {
      natural = natural * (1 - smoothBasin) + (track.waterLevel - 3.6) * smoothBasin;
      // Iconic Napoleon-style lush islet rising dramatically from Lake Kivu center-west
      const islandD = Math.hypot(x + 32, z + 18);
      if (islandD < 44) {
        const it = (44 - islandD) / 44;
        natural += it * it * (track.biome === 'cliff' ? 24 : 14);
      }
      // Secondary small rocky islet
      const island2D = Math.hypot(x - 62, z - 28);
      if (island2D < 24) {
        const it2 = (24 - island2D) / 24;
        natural += it2 * it2 * 9.5;
      }
    } else if (track.biome === 'savannah') {
      const lakeD = Math.hypot(x - 105, z - 15);
      if (lakeD < 72) {
        const wT = Math.max(0, Math.min(1, (72 - lakeD) / 34));
        const sw = wT * wT * (3 - 2 * wT);
        natural = natural * (1 - sw) + (track.waterLevel - 2.2) * sw;
      }
    }
  } else if (!track.hasWater && r < 66) {
    // Elevated sculpted central civic plaza for Kigali Convention Centre / Musanze Gate / Huye Pavilion
    const pT = Math.max(0, Math.min(1, (66 - r) / 36));
    const smoothP = pT * pT * (3 - 2 * pT);
    natural = natural * (1 - smoothP) + 0.8 * smoothP;
  }

  // Hug road deck seamlessly with raised sidewalk shoulders and smooth embankment
  const roadEdge = curve.halfWidth + 3.8;
  const blendWidth = 18;
  if (q.distance <= roadEdge) {
    return q.roadY - 0.14;
  }
  if (q.distance < roadEdge + blendWidth) {
    const t = (q.distance - roadEdge) / blendWidth;
    const smooth = t * t * (3 - 2 * t);
    return (q.roadY - 0.14) * (1 - smooth) + natural * smooth;
  }
  return natural;
}

/**
 * Exact surface height for driving/walking (includes road deck & sidewalks).
 */
export function surfaceHeightAt(curve: TrackCurveData, x: number, z: number): number {
  const q = queryNearestRoad(curve, x, z);
  if (q.distance <= curve.halfWidth + 0.85) {
    return q.roadY + 0.04;
  }
  // Raised interlocking stone sidewalk shoulder
  if (q.distance <= curve.halfWidth + 3.6) {
    return q.roadY + 0.22;
  }
  const gh = groundHeightAt(curve, x, z);
  if (curve.track.hasWater && gh < curve.track.waterLevel + 0.18) {
    return curve.track.waterLevel + 0.18;
  }
  return gh;
}

/**
 * Compute surface normal & slope grade along a heading vector for realistic hill climbing.
 */
export function slopeGradeAlong(
  curve: TrackCurveData,
  x: number,
  z: number,
  dirX: number,
  dirZ: number
): number {
  const eps = 1.1;
  const hFwd = surfaceHeightAt(curve, x + dirX * eps, z + dirZ * eps);
  const hBack = surfaceHeightAt(curve, x - dirX * eps, z - dirZ * eps);
  return Math.atan2(hFwd - hBack, eps * 2);
}

export function terrainNormalAt(
  curve: TrackCurveData,
  x: number,
  z: number
): { nx: number; ny: number; nz: number } {
  const eps = 1.2;
  const hl = surfaceHeightAt(curve, x - eps, z);
  const hr = surfaceHeightAt(curve, x + eps, z);
  const hb = surfaceHeightAt(curve, x, z - eps);
  const hf = surfaceHeightAt(curve, x, z + eps);
  const nx = hl - hr;
  const ny = eps * 2;
  const nz = hb - hf;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { nx: nx / len, ny: ny / len, nz: nz / len };
}

export function isWaterAt(curve: TrackCurveData, x: number, z: number): boolean {
  if (!curve.track.hasWater) return false;
  const q = queryNearestRoad(curve, x, z);
  if (q.distance <= curve.halfWidth + 3.8) return false;
  return groundHeightAt(curve, x, z) < curve.track.waterLevel;
}
