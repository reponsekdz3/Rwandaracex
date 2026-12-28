import { useEffect, useRef } from 'react';

type GeoPoint = { lat: number; lng: number };
type TravelMode = 'walk' | 'run' | 'moto' | 'car' | 'minibus';
type PlayerState = GeoPoint & { heading: number; mode: TravelMode };
type MutableRef<T> = { current: T };
type TerrainTile = { pixels: Uint8ClampedArray };
type TerrainPatch = {
  zoom: number;
  centerX: number;
  centerY: number;
  originX: number;
  originY: number;
  pixels: Uint8ClampedArray;
  width: number;
};
type OSMWay = { geometry: GeoPoint[]; tags: Record<string, string> };
type AmbientActor = { path: GeoPoint[]; progress: number; speed: number; kind: 'person' | 'vehicle' };

interface Props {
  playerRef: MutableRef<PlayerState>;
  keysRef: MutableRef<Set<string>>;
  routeRef: MutableRef<GeoPoint[]>;
  routeIndexRef: MutableRef<number>;
  followingRef: MutableRef<boolean>;
  cameraView: 'follow' | 'aerial';
  weather: { rain: number; code: number; cloud: number } | null;
  onTelemetry: (speedKmh: number, heading: number, elevation: number) => void;
  onStatus: (message: string) => void;
  onFollowingChange: (following: boolean) => void;
  onRouteRemaining: (meters: number) => void;
}

const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const TILE_SIZE = 256;
const EARTH_RADIUS = 6378137;
const tileCache = new Map<string, Promise<TerrainTile>>();

const MODES: Record<TravelMode, { speed: number; height: number; behind: number }> = {
  walk: { speed: 1.55, height: 1.8, behind: 0 },
  run: { speed: 4.4, height: 1.8, behind: 0 },
  moto: { speed: 12.5, height: 5.4, behind: 8 },
  car: { speed: 18, height: 6.5, behind: 10 },
  minibus: { speed: 13, height: 7.4, behind: 12 },
};

function tileFor(lat: number, lng: number, zoom: number) {
  const n = 2 ** zoom;
  const safeLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const x = ((lng + 180) / 360) * n;
  const r = safeLat * Math.PI / 180;
  const y = (1 - Math.asinh(Math.tan(r)) / Math.PI) * 0.5 * n;
  return { x, y, tx: Math.floor(x), ty: Math.floor(y) };
}

function pixelToGeo(px: number, py: number, zoom: number): GeoPoint {
  const n = 2 ** zoom;
  const world = TILE_SIZE * n;
  const lng = px / world * 360 - 180;
  const mercator = Math.PI * (1 - 2 * py / world);
  const lat = Math.atan(Math.sinh(mercator)) * 180 / Math.PI;
  return { lat, lng };
}

function loadTerrainTile(x: number, y: number, zoom: number): Promise<TerrainTile> {
  const n = 2 ** zoom;
  const wrappedX = ((x % n) + n) % n;
  const safeY = Math.max(0, Math.min(n - 1, y));
  const key = zoom + '/' + wrappedX + '/' + safeY;
  const existing = tileCache.get(key);
  if (existing) return existing;

  const task = new Promise<TerrainTile>((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = TILE_SIZE;
        canvas.height = TILE_SIZE;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) throw new Error('Canvas pixel access is unavailable.');
        context.drawImage(image, 0, 0, TILE_SIZE, TILE_SIZE);
        resolve({ pixels: context.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data });
      } catch (error) {
        reject(error instanceof Error ? error : new Error('Terrain tile could not be decoded.'));
      }
    };
    image.onerror = () => reject(new Error('Open elevation tile could not be downloaded.'));
    image.src = TERRARIUM.replace('{z}', String(zoom)).replace('{x}', String(wrappedX)).replace('{y}', String(safeY));
  }).catch((error) => {
    tileCache.delete(key);
    throw error;
  });

  tileCache.set(key, task);
  if (tileCache.size > 90) {
    const oldest = tileCache.keys().next().value;
    if (oldest) tileCache.delete(oldest);
  }
  return task;
}

async function loadTerrainPatch(lat: number, lng: number, zoom: number): Promise<TerrainPatch> {
  const center = tileFor(lat, lng, zoom);
  const radius = 2;
  const size = (radius * 2 + 1) * TILE_SIZE;
  const pixels = new Uint8ClampedArray(size * size * 4);
  const requests: Array<{ x: number; y: number }> = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) requests.push({ x: center.tx + dx, y: center.ty + dy });
  }
  const results = await Promise.allSettled(requests.map((tile) => loadTerrainTile(tile.x, tile.y, zoom)));
  let loaded = 0;
  for (let i = 0; i < requests.length; i++) {
    const result = results[i];
    if (result.status !== 'fulfilled') continue;
    loaded += 1;
    const tile = requests[i];
    const destX = (tile.x - (center.tx - radius)) * TILE_SIZE;
    const destY = (tile.y - (center.ty - radius)) * TILE_SIZE;
    const source = result.value.pixels;
    for (let row = 0; row < TILE_SIZE; row++) {
      const srcStart = row * TILE_SIZE * 4;
      const dstStart = ((destY + row) * size + destX) * 4;
      pixels.set(source.subarray(srcStart, srcStart + TILE_SIZE * 4), dstStart);
    }
  }
  if (loaded < 9) throw new Error('Too few open elevation tiles loaded to build the 3D terrain surface.');
  return {
    zoom,
    centerX: center.tx,
    centerY: center.ty,
    originX: (center.tx - radius) * TILE_SIZE,
    originY: (center.ty - radius) * TILE_SIZE,
    pixels,
    width: size,
  };
}

function sampleHeight(patch: TerrainPatch | null, lat: number, lng: number): number | null {
  if (!patch) return null;
  const world = tileFor(lat, lng, patch.zoom);
  const px = Math.floor(world.x * TILE_SIZE) - patch.originX;
  const py = Math.floor(world.y * TILE_SIZE) - patch.originY;
  if (px < 0 || py < 0 || px >= patch.width || py >= patch.width) return null;
  const index = (py * patch.width + px) * 4;
  const r = patch.pixels[index], g = patch.pixels[index + 1], b = patch.pixels[index + 2];
  if (r === 0 && g === 0 && b === 0) return null;
  return r * 256 + g + b / 256 - 32768;
}

function distanceMeters(a: GeoPoint, b: GeoPoint) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad * Math.cos((a.lat + b.lat) * 0.5 * rad);
  return EARTH_RADIUS * Math.hypot(dLat, dLng);
}

function movePoint(point: GeoPoint, heading: number, meters: number): GeoPoint {
  const latRad = point.lat * Math.PI / 180;
  return {
    lat: point.lat + Math.cos(heading) * meters / 110540,
    lng: point.lng + Math.sin(heading) * meters / (111320 * Math.max(0.08, Math.cos(latRad))),
  };
}

function pointAlongPath(path: GeoPoint[], progress: number): GeoPoint | null {
  if (path.length < 2) return null;
  const lengths: number[] = [];
  let total = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const length = distanceMeters(path[i], path[i + 1]);
    lengths.push(length);
    total += length;
  }
  if (total < 1) return path[0];
  let remaining = ((progress % total) + total) % total;
  for (let i = 0; i < lengths.length; i++) {
    if (remaining <= lengths[i]) {
      const t = lengths[i] > 0 ? remaining / lengths[i] : 0;
      return {
        lat: path[i].lat + (path[i + 1].lat - path[i].lat) * t,
        lng: path[i].lng + (path[i + 1].lng - path[i].lng) * t,
      };
    }
    remaining -= lengths[i];
  }
  return path[path.length - 1];
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

export function RwandaSoftwareWorld(props: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) {
      propsRef.current.onStatus('This browser does not provide a Canvas 2D software surface.');
      return;
    }

    let alive = true;
    let raf = 0;
    let width = 1;
    let height = 1;
    let patch: TerrainPatch | null = null;
    let patchLoading = false;
    let currentZoom = -1;
    let lastPatchCheck = 0;
    let lastOsmCheck = 0;
    let lastTelemetry = 0;
    let previous = performance.now();
    let lastRender = 0;
    let lastGround = 1540;
    let osmWays: OSMWay[] = [];
    let actors: AmbientActor[] = [];
    let osmAbort: AbortController | null = null;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, width < 720 ? 1 : 1.35);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);
    window.addEventListener('resize', resize, { passive: true });

    const requestPatch = async (zoom: number) => {
      if (patchLoading || !alive) return;
      patchLoading = true;
      const p = propsRef.current.playerRef.current;
      propsRef.current.onStatus('Building terrain from open elevation tiles · zoom ' + zoom + '…');
      try {
        const next = await loadTerrainPatch(p.lat, p.lng, zoom);
        if (!alive) return;
        patch = next;
        currentZoom = zoom;
        lastGround = sampleHeight(patch, p.lat, p.lng) ?? lastGround;
        propsRef.current.onStatus('Real elevation terrain online · OSM roads and mapped buildings loading');
      } catch (error) {
        if (alive) propsRef.current.onStatus(error instanceof Error ? error.message : 'Open terrain data is unavailable.');
      } finally {
        patchLoading = false;
      }
      lastPatchCheck = performance.now();
    };

    const loadOSM = async () => {
      if (!alive) return;
      const p = propsRef.current.playerRef.current;
      const radius = 0.045;
      const bbox = [
        (p.lat - radius).toFixed(5),
        (p.lng - radius).toFixed(5),
        (p.lat + radius).toFixed(5),
        (p.lng + radius).toFixed(5),
      ].join(',');
      const query = '[out:json][timeout:20];(way["highway"](' + bbox + ');way["building"](' + bbox + ');way["natural"="water"](' + bbox + ');way["waterway"~"river|stream|canal"](' + bbox + '););out tags geom 1400;';
      osmAbort?.abort();
      osmAbort = new AbortController();
      const signal = osmAbort.signal;
      let response: Response | null = null;
      for (const endpoint of OVERPASS_ENDPOINTS) {
        try {
          const candidate = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
            body: 'data=' + encodeURIComponent(query),
            signal,
          });
          if (candidate.ok) {
            response = candidate;
            break;
          }
        } catch (error) {
          if ((error as Error)?.name === 'AbortError') return;
        }
      }
      if (!response) {
        propsRef.current.onStatus('Terrain is active; OSM street detail is temporarily unavailable.');
        return;
      }
      try {
        const data = await response.json();
        const ways: OSMWay[] = (data.elements || [])
          .filter((item: any) => item.type === 'way' && Array.isArray(item.geometry) && item.geometry.length > 1)
          .map((item: any) => ({
            geometry: item.geometry.map((point: any) => ({ lat: Number(point.lat), lng: Number(point.lon) })),
            tags: item.tags || {},
          }));
        if (!alive || signal.aborted) return;
        osmWays = ways;
        const roads = ways.filter((way) => way.tags.highway && way.geometry.length > 3);
        const paths = roads.slice(0, 8);
        actors = paths.slice(0, 6).map((way, index) => ({
          path: way.geometry,
          progress: index * 18,
          speed: index % 2 === 0 ? 2.4 + index * 0.5 : 8 + index * 1.3,
          kind: index % 2 === 0 ? 'person' : 'vehicle',
        }));
        propsRef.current.onStatus('3D terrain online · ' + ways.length.toLocaleString() + ' mapped OSM ways in this area');
      } catch {
        propsRef.current.onStatus('Terrain is active; the OSM response could not be decoded.');
      }
    };

    const drawSky = () => {
      const sky = ctx.createLinearGradient(0, 0, 0, height);
      sky.addColorStop(0, '#8ec4dc');
      sky.addColorStop(0.5, '#c7d9d0');
      sky.addColorStop(1, '#8caa89');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, width, height);
      const sunX = width * 0.78, sunY = height * 0.16;
      const glow = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, Math.max(width, height) * 0.22);
      glow.addColorStop(0, 'rgba(255,244,201,0.52)');
      glow.addColorStop(1, 'rgba(255,244,201,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height * 0.55);
    };

    type Projected = { x: number; y: number; depth: number };
    type Vertex = { geo: GeoPoint; elevation: number; projected: Projected | null };

    const drawFrame = (now: number) => {
      const state = propsRef.current;
      const player = state.playerRef.current;
      const terrainZoom = state.cameraView === 'aerial' ? 9 : 14;
      if (!patch && !patchLoading) void requestPatch(terrainZoom);
      if (now - lastPatchCheck > 1400 && !patchLoading) {
        const center = tileFor(player.lat, player.lng, terrainZoom);
        if (patch && (center.tx !== patch.centerX || center.ty !== patch.centerY || terrainZoom !== currentZoom)) {
          void requestPatch(terrainZoom);
        }
      }
      if (now - lastOsmCheck > 18000) {
        lastOsmCheck = now;
        void loadOSM();
      }

      const dt = Math.min(0.05, Math.max(0, (now - previous) / 1000));
      previous = now;
      const pressed = state.keysRef.current;
      const turn = (pressed.has('ArrowLeft') || pressed.has('a') ? 1 : 0) - (pressed.has('ArrowRight') || pressed.has('d') ? 1 : 0);
      const forward = (pressed.has('ArrowUp') || pressed.has('w') ? 1 : 0) - (pressed.has('ArrowDown') || pressed.has('s') ? 1 : 0);
      const speed = MODES[player.mode].speed * (player.mode === 'walk' && pressed.has('Shift') ? 2.4 : 1);
      if (turn && !state.followingRef.current) player.heading += turn * dt * (player.mode === 'walk' || player.mode === 'run' ? 1.8 : 1.05);

      if (state.followingRef.current && state.routeRef.current.length > 1) {
        let target = state.routeRef.current[state.routeIndexRef.current];
        let remaining = speed * dt;
        while (target && remaining > 0) {
          const d = distanceMeters(player, target);
          if (d < 2.5) {
            state.routeIndexRef.current += 1;
            target = state.routeRef.current[state.routeIndexRef.current];
            continue;
          }
          const step = Math.min(d, remaining);
          player.heading = Math.atan2(
            (target.lng - player.lng) * Math.cos(player.lat * Math.PI / 180),
            target.lat - player.lat,
          );
          const next = movePoint(player, player.heading, step);
          player.lat = next.lat;
          player.lng = next.lng;
          remaining -= step;
          if (step < d) break;
          state.routeIndexRef.current += 1;
          target = state.routeRef.current[state.routeIndexRef.current];
        }
        if (state.routeIndexRef.current >= state.routeRef.current.length) {
          state.followingRef.current = false;
          state.onFollowingChange(false);
          state.onStatus('You have reached your destination.');
        }
      } else if (forward) {
        const next = movePoint(player, player.heading, forward * speed * dt);
        player.lat = next.lat;
        player.lng = next.lng;
      }

      if (now - lastTelemetry > 240) {
        lastTelemetry = now;
        const elevation = sampleHeight(patch, player.lat, player.lng);
        if (elevation !== null) lastGround = elevation;
        state.onTelemetry((forward || state.followingRef.current) ? Math.round(speed * 3.6) : 0,
          Math.round((((player.heading * 180 / Math.PI) % 360) + 360) % 360), Math.round(lastGround));
        if (state.followingRef.current && state.routeRef.current.length > 1) {
          let remaining = 0;
          const startIndex = Math.min(state.routeRef.current.length - 1, state.routeIndexRef.current);
          remaining += distanceMeters(player, state.routeRef.current[startIndex]);
          for (let i = startIndex; i < state.routeRef.current.length - 1; i++) {
            remaining += distanceMeters(state.routeRef.current[i], state.routeRef.current[i + 1]);
          }
          state.onRouteRemaining(remaining);
        }
      }

      if (now - lastRender < 82) {
        raf = requestAnimationFrame(drawFrame);
        return;
      }
      lastRender = now;
      drawSky();

      if (!patch) {
        ctx.fillStyle = 'rgba(5,18,27,0.72)';
        ctx.fillRect(0, height * 0.68, width, height * 0.18);
        ctx.fillStyle = '#fff';
        ctx.font = '600 13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Loading real elevation tiles for Rwanda…', width / 2, height * 0.77);
        raf = requestAnimationFrame(drawFrame);
        return;
      }

      const p = player;
      const ground = sampleHeight(patch, p.lat, p.lng) ?? lastGround;
      lastGround = ground;
      const aerial = state.cameraView === 'aerial';
      const mode = MODES[p.mode];
      const back = aerial ? 1800 : mode.behind;
      const cameraLatLng = back > 0 ? movePoint(p, p.heading + Math.PI, back) : p;
      const cameraGround = sampleHeight(patch, cameraLatLng.lat, cameraLatLng.lng) ?? ground;
      const cameraHeight = aerial ? 950 : mode.height;
      const cameraAltitude = cameraGround + cameraHeight;
      const pitch = aerial ? 1.06 : (p.mode === 'walk' || p.mode === 'run' ? 0.13 : 0.22);
      const focal = Math.min(width, height) * 0.94;
      const cosHeading = Math.cos(p.heading);
      const sinHeading = Math.sin(p.heading);
      const cosPitch = Math.cos(pitch);
      const sinPitch = Math.sin(pitch);
      const latScale = Math.cos(cameraLatLng.lat * Math.PI / 180);

      const project = (point: GeoPoint, elevation: number): Projected | null => {
        const east = (point.lng - cameraLatLng.lng) * 111320 * latScale;
        const north = (point.lat - cameraLatLng.lat) * 110540;
        const right = cosHeading * east - sinHeading * north;
        const forward = sinHeading * east + cosHeading * north;
        const relativeHeight = elevation - cameraAltitude;
        const depth = forward * cosPitch - relativeHeight * sinPitch;
        if (depth < 1 || depth > (aerial ? 450000 : 90000)) return null;
        const vertical = relativeHeight * cosPitch - forward * sinPitch;
        return {
          x: width * 0.5 + right * focal / depth,
          y: height * 0.61 - vertical * focal / depth,
          depth,
        };
      };

      const grid = width < 720 ? (aerial ? 46 : 56) : (aerial ? 80 : 84);
      const vertices: Vertex[][] = [];
      const half = patch.width - 1;
      const minElevation = 500, maxElevation = 4700;
      for (let row = 0; row <= grid; row++) {
        const line: Vertex[] = [];
        for (let col = 0; col <= grid; col++) {
          const px = patch.originX + col / grid * half;
          const py = patch.originY + row / grid * half;
          const geo = pixelToGeo(px, py, patch.zoom);
          const elevation = sampleHeight(patch, geo.lat, geo.lng) ?? ground;
          const projected = project(geo, elevation);
          line.push({ geo, elevation, projected });
        }
        vertices.push(line);
      }

      type Triangle = { a: Vertex; b: Vertex; c: Vertex; depth: number };
      const triangles: Triangle[] = [];
      for (let row = 0; row < grid; row++) {
        for (let col = 0; col < grid; col++) {
          const a = vertices[row][col];
          const b = vertices[row][col + 1];
          const c = vertices[row + 1][col];
          const d = vertices[row + 1][col + 1];
          for (const face of [[a, c, b], [b, c, d]] as Vertex[][]) {
            if (!face[0].projected || !face[1].projected || !face[2].projected) continue;
            triangles.push({
              a: face[0], b: face[1], c: face[2],
              depth: (face[0].projected!.depth + face[1].projected!.depth + face[2].projected!.depth) / 3,
            });
          }
        }
      }
      triangles.sort((a, b) => b.depth - a.depth);
      for (const triangle of triangles) {
        const va = triangle.a, vb = triangle.b, vc = triangle.c;
        const pa = va.projected!, pb = vb.projected!, pc = vc.projected!;
        const ax = (vb.geo.lng - va.geo.lng) * 111320 * latScale;
        const ay = (vb.geo.lat - va.geo.lat) * 110540;
        const az = vb.elevation - va.elevation;
        const bx = (vc.geo.lng - va.geo.lng) * 111320 * latScale;
        const by = (vc.geo.lat - va.geo.lat) * 110540;
        const bz = vc.elevation - va.elevation;
        const nx = ay * bz - az * by;
        const ny = az * bx - ax * bz;
        const nz = ax * by - ay * bx;
        const magnitude = Math.max(0.000001, Math.hypot(nx, ny, nz));
        const illumination = Math.max(0.62, Math.min(1.24, 0.88 + ((-nx * 0.42 - ny * 0.55 + nz * 0.72) / magnitude) * 0.30));
        const altitude = (va.elevation + vb.elevation + vc.elevation) / 3;
        let base = altitude < 1200 ? [66, 112, 69] : altitude < 2100 ? [76, 125, 72] : altitude < 3000 ? [92, 121, 78] : altitude < 3700 ? [132, 122, 91] : [157, 145, 123];
        if (Math.abs(nz) < Math.abs(nx) + Math.abs(ny)) base = [base[0] + 13, base[1] + 7, base[2] + 1];
        const color = base.map((channel) => Math.max(0, Math.min(255, Math.round(channel * illumination))));
        ctx.fillStyle = 'rgb(' + color.join(',') + ')';
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.lineTo(pc.x, pc.y);
        ctx.closePath();
        ctx.fill();
      }

      const drawPolyline = (points: GeoPoint[], color: string, baseWidth: number, alpha = 1) => {
        if (points.length < 2) return;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 1; i < points.length; i++) {
          const h1 = sampleHeight(patch, points[i - 1].lat, points[i - 1].lng) ?? ground;
          const h2 = sampleHeight(patch, points[i].lat, points[i].lng) ?? ground;
          const a = project(points[i - 1], h1 + 1.1);
          const b = project(points[i], h2 + 1.1);
          if (!a || !b) continue;
          const depth = (a.depth + b.depth) * 0.5;
          ctx.strokeStyle = color;
          ctx.lineWidth = Math.max(1, Math.min(10, baseWidth * focal / Math.max(80, depth)));
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
        ctx.restore();
      };

      for (const way of osmWays) {
        const tags = way.tags;
        if (tags.highway) {
          const foot = ['footway', 'path', 'pedestrian', 'steps', 'track'].includes(tags.highway);
          const major = ['motorway', 'trunk', 'primary', 'secondary'].includes(tags.highway);
          drawPolyline(way.geometry, foot ? '#d2c6ad' : major ? '#e0c18b' : '#a9a99b', foot ? 1.7 : major ? 5.2 : 3.2, 0.95);
        }
      }

      // Draw mapped lakes, ponds and waterways on top of the elevation surface.
      for (const way of osmWays) {
        if (way.tags.natural === 'water' && way.geometry.length >= 4 &&
            distanceMeters(way.geometry[0], way.geometry[way.geometry.length - 1]) < 8) {
          const ring = way.geometry.slice(0, -1);
          const projected = ring.map((point) => {
            const elevation = sampleHeight(patch, point.lat, point.lng) ?? ground;
            return project(point, elevation + 0.8);
          });
          if (projected.some((point) => !point)) continue;
          ctx.save();
          ctx.fillStyle = 'rgba(37, 139, 181, 0.78)';
          ctx.strokeStyle = 'rgba(157, 224, 244, 0.72)';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          projected.forEach((point, index) => {
            if (!point) return;
            if (index === 0) ctx.moveTo(point.x, point.y);
            else ctx.lineTo(point.x, point.y);
          });
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        } else if (way.tags.waterway) {
          const riverWidth = way.tags.waterway === 'river' ? 3.8 : way.tags.waterway === 'stream' ? 1.8 : 2.6;
          drawPolyline(way.geometry, '#54bddd', riverWidth, 0.9);
        }
      }

      for (const way of osmWays) {
        if (!way.tags.building || way.geometry.length < 4) continue;
        const ring = way.geometry;
        if (distanceMeters(ring[0], ring[ring.length - 1]) > 8) continue;
        const rawHeight = Number(String(way.tags.height || '').replace(/[^0-9.]/g, ''));
        const levels = Number(way.tags['building:levels'] || 0);
        const buildingHeight = Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : (Number.isFinite(levels) && levels > 0 ? levels * 3 : 0);
        const basePoints = ring.map((point) => {
          const baseHeight = sampleHeight(patch, point.lat, point.lng) ?? ground;
          return project(point, baseHeight);
        });
        if (basePoints.some((point) => !point)) continue;
        const topPoints = ring.map((point) => {
          const baseHeight = sampleHeight(patch, point.lat, point.lng) ?? ground;
          return project(point, baseHeight + buildingHeight);
        });
        ctx.save();
        ctx.fillStyle = '#b9b4a6';
        ctx.strokeStyle = 'rgba(58,53,45,0.55)';
        ctx.lineWidth = 0.65;
        if (buildingHeight > 0 && topPoints.every(Boolean)) {
          for (let i = 1; i < ring.length; i++) {
            const next = i;
            const prev = i - 1;
            const lowA = basePoints[prev]!;
            const lowB = basePoints[next]!;
            const highA = topPoints[prev]!;
            const highB = topPoints[next]!;
            ctx.fillStyle = (i % 2 ? '#9d9d90' : '#b8b5a8');
            ctx.beginPath();
            ctx.moveTo(lowA.x, lowA.y); ctx.lineTo(lowB.x, lowB.y);
            ctx.lineTo(highB!.x, highB!.y); ctx.lineTo(highA!.x, highA!.y);
            ctx.closePath(); ctx.fill(); ctx.stroke();
          }
          ctx.fillStyle = '#c9c2b0';
          ctx.beginPath();
          topPoints.forEach((point, index) => {
            if (index === 0) ctx.moveTo(point!.x, point!.y); else ctx.lineTo(point!.x, point!.y);
          });
          ctx.closePath(); ctx.fill(); ctx.stroke();
        } else {
          ctx.beginPath();
          basePoints.forEach((point, index) => {
            if (index === 0) ctx.moveTo(point!.x, point!.y); else ctx.lineTo(point!.x, point!.y);
          });
          ctx.closePath(); ctx.fill(); ctx.stroke();
        }
        ctx.restore();
      }

      if (state.routeRef.current.length > 1) drawPolyline(state.routeRef.current, '#3bd9ff', 7.2, 0.96);

      for (const actor of actors) {
        actor.progress += actor.speed * dt;
        const position = pointAlongPath(actor.path, actor.progress);
        if (!position) continue;
        const elevation = sampleHeight(patch, position.lat, position.lng) ?? ground;
        const screen = project(position, elevation + (actor.kind === 'person' ? 1.7 : 1.1));
        if (!screen) continue;
        const size = Math.max(2, Math.min(12, focal * (actor.kind === 'person' ? 0.75 : 2.2) / screen.depth));
        ctx.fillStyle = actor.kind === 'person' ? '#26343a' : '#e0a43d';
        ctx.beginPath();
        if (actor.kind === 'person') {
          ctx.arc(screen.x, screen.y, size * 0.34, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillRect(screen.x - size * 0.2, screen.y, size * 0.4, size * 1.25);
        } else {
          ctx.beginPath();
          ctx.moveTo(screen.x - size, screen.y + size * 0.35);
          ctx.lineTo(screen.x - size * 0.7, screen.y - size * 0.25);
          ctx.lineTo(screen.x + size * 0.65, screen.y - size * 0.25);
          ctx.lineTo(screen.x + size, screen.y + size * 0.35);
          ctx.closePath();
          ctx.fill();
        }
      }

      if (p.mode !== 'walk' && p.mode !== 'run') {
        const ahead = movePoint(p, p.heading, 10);
        const marker = project(ahead, ground + 1.3);
        if (marker) {
          const scale = Math.max(7, Math.min(22, focal * 1.5 / marker.depth));
          ctx.save();
          ctx.fillStyle = 'rgba(0,0,0,0.28)';
          ctx.beginPath(); ctx.ellipse(marker.x, marker.y + scale * 0.7, scale * 1.5, scale * 0.55, 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = p.mode === 'moto' ? '#f59e0b' : p.mode === 'minibus' ? '#f3e6c7' : '#dce8f1';
          ctx.strokeStyle = '#1d2930'; ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(marker.x - scale, marker.y + scale * 0.45);
          ctx.lineTo(marker.x - scale * 0.72, marker.y - scale * 0.3);
          ctx.lineTo(marker.x + scale * 0.62, marker.y - scale * 0.3);
          ctx.lineTo(marker.x + scale, marker.y + scale * 0.45);
          ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.restore();
        }
      } else {
        ctx.strokeStyle = 'rgba(240,249,255,0.75)';
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(width / 2, height * 0.54, 5, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(width / 2 - 10, height * 0.54); ctx.lineTo(width / 2 + 10, height * 0.54); ctx.stroke();
      }

      if (state.weather && (state.weather.rain > 0.15 || state.weather.code >= 51)) {
        ctx.save();
        ctx.strokeStyle = 'rgba(220,239,255,0.27)';
        ctx.lineWidth = 1;
        const amount = Math.min(90, Math.max(18, Math.round(state.weather.rain * 14)));
        for (let i = 0; i < amount; i++) {
          const x = (i * 97 + now * 0.12) % width;
          const y = (i * 53 + now * 0.48) % height;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 5, y + 13); ctx.stroke();
        }
        ctx.restore();
      }

      const vignette = ctx.createLinearGradient(0, 0, 0, height);
      vignette.addColorStop(0, 'rgba(5,18,27,0.04)');
      vignette.addColorStop(0.72, 'rgba(5,18,27,0)');
      vignette.addColorStop(1, 'rgba(5,18,27,0.16)');
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, width, height);
      raf = requestAnimationFrame(drawFrame);
    };

    void requestPatch(14);
    void loadOSM();
    raf = requestAnimationFrame(drawFrame);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      osmAbort?.abort();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-label="Software-rendered interactive 3D terrain of Rwanda"
      data-testid="rwanda-software-3d-world"
      className="absolute inset-0 h-full w-full"
      style={{ display: 'block', touchAction: 'none', background: '#8ec4dc' }}
    />
  );
}
