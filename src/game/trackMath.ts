import { SamplePoint, TrackDef } from './types';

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

/**
 * Closed Catmull-Rom interpolation in XZ plane.
 */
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
 * Gentle, drivable rolling elevation profile per biome.
 */
export function baseTerrainNoise(x: number, z: number, biome: TrackDef['biome']): number {
  if (biome === 'city') {
    return (
      Math.sin(x * 0.008) * Math.cos(z * 0.008) * 3.5 +
      Math.sin(x * 0.019 + 1.2) * 1.1
    );
  }
  if (biome === 'volcano') {
    return (
      Math.sin(x * 0.009) * Math.cos(z * 0.008) * 5.2 +
      Math.cos((x + z) * 0.015) * 2.2
    );
  }
  if (biome === 'highland') {
    return (
      Math.sin(x * 0.011) * Math.sin(z * 0.009) * 6.0 +
      Math.cos(x * 0.021) * 1.4
    );
  }
  if (biome === 'savannah') {
    return Math.sin(x * 0.007) * Math.cos(z * 0.007) * 2.0 + Math.sin(z * 0.015) * 0.8;
  }
  if (biome === 'lake') {
    return Math.sin(x * 0.009) * Math.cos(z * 0.009) * 2.4;
  }
  // cliff
  return (
    Math.sin(x * 0.01) * Math.cos(z * 0.009) * 4.8 +
    Math.sin((x - z) * 0.014) * 2.0
  );
}

export function buildTrackCurve(track: TrackDef, sampleCount = 240): TrackCurveData {
  const cached = curveCache.get(track.id);
  if (cached) return cached;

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
    let y = baseTerrainNoise(x, z, track.biome) * 0.65;
    if (track.hasWater) {
      y = Math.max(y + 1.2, track.waterLevel + 3.2);
    }
    raw.push({ x, y, z });
  }

  // Smooth elevation along loop so roads never have abrupt kinks
  const smoothY = new Array<number>(sampleCount).fill(0);
  for (let i = 0; i < sampleCount; i++) {
    let acc = 0;
    const win = 5;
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
    // Right-hand outward normal in XZ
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
  distance: number; // distance from centerline
  signedOffset: number;
  roadY: number;
  onRoad: boolean;
  sample: SamplePoint;
}

/**
 * Find the closest road sample point to (x, z).
 * Fast linear scan over 240 points (~microseconds).
 */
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

/**
 * Sample road point smoothly by arc-length s (wrapping around loop).
 */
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
 * road embankment, vehicles, on-foot character, buildings, and foliage.
 */
export function groundHeightAt(curve: TrackCurveData, x: number, z: number): number {
  const q = queryNearestRoad(curve, x, z);
  const track = curve.track;
  const r = Math.hypot(x, z);

  // Smoothly flatten central plaza around landmarks (within ~70m of origin)
  const centerDist = r;
  let natural = baseTerrainNoise(x, z, track.biome);

  // Distant rising Rwanda hills & volcanic ring outside the track (natural perimeter!)
  if (r > 300) {
    const edge = (r - 300) / 140;
    const hillBoost =
      track.biome === 'volcano'
        ? 44
        : track.biome === 'highland' || track.biome === 'cliff'
        ? 28
        : track.biome === 'city'
        ? 20
        : 15;
    natural += edge * edge * hillBoost * (0.75 + 0.35 * Math.sin(Math.atan2(z, x) * 5));
  }

  // Water-basin tracks carve a shimmering central lake / lagoon
  if (track.hasWater && centerDist < 125) {
    const basinT = Math.max(0, Math.min(1, (125 - centerDist) / 55));
    const smoothBasin = basinT * basinT * (3 - 2 * basinT);
    if (track.biome === 'lake' || track.biome === 'cliff') {
      natural = natural * (1 - smoothBasin) + (track.waterLevel - 2.6) * smoothBasin;
    } else if (track.biome === 'savannah' && x > 25 && Math.hypot(x - 105, z - 15) < 65) {
      const wT = Math.max(0, Math.min(1, (65 - Math.hypot(x - 105, z - 15)) / 30));
      natural = natural * (1 - wT) + (track.waterLevel - 1.6) * wT;
    }
  } else if (!track.hasWater && centerDist < 60) {
    // Gentle elevated central civic plaza for Kigali / Musanze / Huye landmarks
    const pT = Math.max(0, Math.min(1, (60 - centerDist) / 35));
    const smoothP = pT * pT * (3 - 2 * pT);
    natural = natural * (1 - smoothP) + 0.5 * smoothP;
  }

  // Blend smoothly into road deck so terrain hugs the asphalt with zero z-fighting
  const roadEdge = curve.halfWidth + 2.4;
  const blendWidth = 14;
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
 * Exact surface height for driving/walking (uses elevated road surface when on road).
 */
export function surfaceHeightAt(curve: TrackCurveData, x: number, z: number): number {
  const q = queryNearestRoad(curve, x, z);
  if (q.distance <= curve.halfWidth + 0.8) {
    return q.roadY + 0.04;
  }
  const gh = groundHeightAt(curve, x, z);
  if (curve.track.hasWater && gh < curve.track.waterLevel + 0.15) {
    return curve.track.waterLevel + 0.15;
  }
  return gh;
}

export function isWaterAt(curve: TrackCurveData, x: number, z: number): boolean {
  if (!curve.track.hasWater) return false;
  const q = queryNearestRoad(curve, x, z);
  if (q.distance <= curve.halfWidth + 1.5) return false;
  return groundHeightAt(curve, x, z) < curve.track.waterLevel;
}
