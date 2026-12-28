import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Bike, CarFront, Compass, Eye, Footprints, Layers, LocateFixed, MapPin, Mountain, Pause, Play, RotateCcw, Search, Sparkles, X } from 'lucide-react';
import {
  GeoPoint,
  WorldLaunchTarget,
  latLngValue,
  loadGoogleMapsRuntime,
  readCachedJson,
  reportIfQuotaError,
  writeCachedJson,
} from './googleMapsHelpers';

declare global {
  interface Window { Cesium?: any; CESIUM_BASE_URL?: string; }
}

type TravelMode = 'walk' | 'run' | 'moto' | 'car' | 'minibus';
type PlayerState = { lat: number; lng: number; heading: number; mode: TravelMode };
type NearbyPlaceBeacon = { id: string; name: string; category: string; lat: number; lng: number; discovered: boolean };
type RouteElevationSummary = { minM: number; maxM: number; gainM: number };
type AutocompleteItem = { placeId: string; text: string; suggestion: any };

const MAPS_KEY = (import.meta as any).env?.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
const CESIUM_VERSION = '1.144';
const ROAD_SERVICE = 'https://geodata.rw/server/rest/services/basemap/Road_network/MapServer/0/query';
const KIGALI_BUILDINGS = 'https://services7.arcgis.com/htgaiKX6RV2DDGgK/ArcGIS/rest/services/Kigali_Building_Use__Parcels_Zoning/FeatureServer/0/query';
// Rwanda Space Agency national building-footprint layer; viewport queries keep payloads bounded.
const OSM_OVERPASS = 'https://overpass-api.de/api/interpreter';
const PEDESTRIAN_MODEL = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/CesiumMan/glTF-Binary/CesiumMan.glb';
const DISTRICT_SERVICE = 'https://gis-server.statistics.gov.rw/server/rest/services/Hosted/District_Boundary_2022/FeatureServer/0/query';
const VEHICLES: Partial<Record<TravelMode, { uri: string; scale: number }>> = {
  moto: { uri: 'https://cdn.3dassets.dev/assets/18683/v1/model.glb', scale: 0.95 },
  car: { uri: 'https://cdn.3dassets.dev/assets/32518/v1/model.glb', scale: 1 },
  minibus: { uri: 'https://cdn.3dassets.dev/assets/32521/v1/model.glb', scale: 1 },
};

const ADMIN_LAYERS = {
  province: { label: 'Provinces', url: 'https://portal.space.gov.rw/server/rest/services/Hosted/Topographic_Basemap/MapServer/17', color: '#f59e0b', count: 20 },
  sector: { label: 'Sectors', url: 'https://gis-server.statistics.gov.rw/server/rest/services/Hosted/Sector_Boundary__Open_Data_/FeatureServer/1', color: '#38bdf8', count: 180 },
  cell: { label: 'Cells', url: 'https://gis-server.statistics.gov.rw/server/rest/services/Hosted/Cell_Boundary_2022__Open_Data_/FeatureServer/2', color: '#a78bfa', count: 220 },
  village: { label: 'Villages', url: 'https://gh.space.gov.rw/server/rest/services/Admin_Boundaries/MapServer/4', color: '#34d399', count: 350 },
} as const;
type AdminLayerKey = keyof typeof ADMIN_LAYERS;
type RwandaWeather = { temperature: number; apparent: number; humidity: number; precipitation: number; rain: number; cloud: number; wind: number; code: number; time: string };
function weatherLabel(code: number, rain: number, cloud: number) {
  if (rain > 0.2 || code >= 51 && code <= 82) return 'Rain / showers';
  if (code >= 95) return 'Thunderstorm';
  if (code >= 45 && code <= 48) return 'Fog / mist';
  if (cloud > 75) return 'Overcast';
  if (cloud > 25) return 'Partly cloudy';
  return 'Sunny / clear';
}

const MODES: Record<TravelMode, { label: string; speed: number; height: number; behind: number; route: string }> = {
  walk: { label: 'Walk', speed: 1.55, height: 1.72, behind: 0, route: 'WALKING' },
  run: { label: 'Run', speed: 4.4, height: 1.72, behind: 0, route: 'WALK' },
  moto: { label: 'Moto taxi', speed: 12.5, height: 5.4, behind: 8, route: 'TWO_WHEELER' },
  car: { label: 'Car', speed: 18, height: 6.5, behind: 10, route: 'DRIVING' },
  minibus: { label: 'Minibus', speed: 13, height: 7.4, behind: 12, route: 'DRIVE' },
};
const DESTINATIONS = [
  'Kigali City, Rwanda', 'Musanze, Northern Province, Rwanda', 'Huye, Southern Province, Rwanda',
  'Nyagatare, Eastern Province, Rwanda', 'Rubavu, Western Province, Rwanda', 'Karongi, Western Province, Rwanda',
  'Rusizi, Western Province, Rwanda', 'Akagera National Park, Rwanda', 'Nyungwe National Park, Rwanda',
  'Lake Kivu, Rwanda',
];

let cesiumLoad: Promise<any> | null = null;
function loadCesium(): Promise<any> {
  if (window.Cesium) return Promise.resolve(window.Cesium);
  if (cesiumLoad) return cesiumLoad;
  cesiumLoad = new Promise((resolve, reject) => {
    window.CESIUM_BASE_URL = 'https://cesium.com/downloads/cesiumjs/releases/' + CESIUM_VERSION + '/Build/Cesium/';
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = window.CESIUM_BASE_URL + 'Widgets/widgets.css';
    if (!document.querySelector('link[data-rwanda-cesium-css]')) {
      css.dataset.rwandaCesiumCss = 'true';
      document.head.appendChild(css);
    }
    const script = document.createElement('script');
    script.src = window.CESIUM_BASE_URL + 'Cesium.js';
    script.async = true;
    script.onload = () => window.Cesium ? resolve(window.Cesium) : reject(new Error('CesiumJS did not initialize.'));
    script.onerror = () => reject(new Error('CesiumJS could not be downloaded.'));
    document.head.appendChild(script);
  }).catch((error) => { cesiumLoad = null; throw error; });
  return cesiumLoad;
}
function decodePolyline(encoded: string): GeoPoint[] {
  const points: GeoPoint[] = [];
  let i = 0, lat = 0, lng = 0;
  while (i < encoded.length) {
    let result = 0, shift = 0, byte = 0;
    do { byte = encoded.charCodeAt(i++) - 63; result |= (byte & 31) << shift; shift += 5; } while (byte >= 32 && i < encoded.length);
    lat += result & 1 ? ~(result >> 1) : result >> 1;
    result = 0; shift = 0;
    do { byte = encoded.charCodeAt(i++) - 63; result |= (byte & 31) << shift; shift += 5; } while (byte >= 32 && i < encoded.length);
    lng += result & 1 ? ~(result >> 1) : result >> 1;
    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}
function distance(a: GeoPoint, b: GeoPoint): number {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const x = dLng * Math.cos(((a.lat + b.lat) / 2) * rad);
  return 6371000 * Math.sqrt(dLat * dLat + x * x);
}
function movePoint(point: GeoPoint, heading: number, meters: number): GeoPoint {
  const earth = 6378137, rad = Math.PI / 180, lat = point.lat * rad;
  return {
    lat: (lat + Math.cos(heading) * meters / earth) / rad,
    lng: (point.lng * rad + Math.sin(heading) * meters / (earth * Math.max(0.08, Math.cos(lat)))) / rad,
  };
}
async function findPlaceCoordinates(query: string, key: string): Promise<{ point: GeoPoint; name: string }> {
  const maps = await loadGoogleMapsRuntime(key);
  try {
    const placesLib = await maps.importLibrary('places');
    if (placesLib?.Place?.searchByText) {
      const { places } = await placesLib.Place.searchByText({
        textQuery: /rwanda/i.test(query) ? query : query + ', Rwanda',
        fields: ['displayName', 'location', 'formattedAddress'],
        region: 'RW',
        maxResultCount: 1,
      });
      const hit = places?.[0];
      const pt = latLngValue(hit?.location);
      if (pt) return { point: pt, name: hit.displayName || hit.formattedAddress || query };
    }
  } catch (err) {
    if (reportIfQuotaError(err)) {
      throw new Error('Google Maps quota reached. Please try again later or update your API key.');
    }
    // Fall through to official Rwanda village gazetteer when Places cannot resolve an Umudugudu.
  }

  // Official village gazetteer fallback makes local administrative names searchable
  // even when Google's address index does not contain an individual Umudugudu.
  const term = query.split(',')[0].trim().replace(/'/g, "''").toUpperCase();
  if (term.length >= 2) {
    const where = ['village', 'cell', 'sector', 'district', 'province']
      .map((field) => 'UPPER(' + field + ") LIKE '%" + term + "%'").join(' OR ');
    const params = new URLSearchParams({
      where: '(' + where + ')', outFields: 'village,cell,sector,district,province',
      returnGeometry: 'true', outSR: '4326', resultRecordCount: '12', f: 'geojson',
    });
    const gazetteer = await fetch('https://gh.space.gov.rw/server/rest/services/Admin_Boundaries/MapServer/4/query?' + params.toString());
    if (gazetteer.ok) {
      const data = await gazetteer.json();
      const feature = data.features?.[0];
      const ring = feature?.geometry?.type === 'MultiPolygon' ? feature?.geometry?.coordinates?.[0]?.[0] : feature?.geometry?.coordinates?.[0];
      if (Array.isArray(ring) && ring.length) {
        const center = ring.reduce((acc: { lng: number; lat: number }, point: number[]) => ({
          lng: acc.lng + Number(point[0]) / ring.length,
          lat: acc.lat + Number(point[1]) / ring.length,
        }), { lng: 0, lat: 0 });
        const props = feature?.properties || {};
        const label = [props.village, props.cell, props.sector, props.district].filter(Boolean).join(', ') || query;
        return { point: center, name: label };
      }
    }
  }
  throw new Error('No Google place or matching official Rwanda village/cell/sector/district was found. Try the local name followed by its district.');
}

async function fetchElevationPoint(point: GeoPoint, key: string): Promise<number | null> {
  const cacheKey = `rwanda_elev_pt_${point.lat.toFixed(2)}_${point.lng.toFixed(2)}`;
  const cached = readCachedJson<{ elevation: number; fetchedAt: number }>(cacheKey);
  if (cached && Number.isFinite(cached.elevation)) return cached.elevation;
  try {
    const maps = await loadGoogleMapsRuntime(key);
    const elevLib = await maps.importLibrary('elevation');
    if (!elevLib?.ElevationService) return null;
    const svc = new elevLib.ElevationService();
    const res = await svc.getElevationForLocations({ locations: [point] });
    const elev = res?.results?.[0]?.elevation;
    if (typeof elev === 'number' && Number.isFinite(elev)) {
      writeCachedJson(cacheKey, { elevation: elev, fetchedAt: Date.now() });
      return elev;
    }
  } catch (err) {
    reportIfQuotaError(err);
  }
  return null;
}

async function fetchRouteElevationProfile(points: GeoPoint[], key: string): Promise<RouteElevationSummary | null> {
  if (points.length < 2) return null;
  const start = points[0];
  const end = points[points.length - 1];
  const cacheKey = `rwanda_route_elev_${start.lat.toFixed(2)}_${start.lng.toFixed(2)}_${end.lat.toFixed(2)}_${end.lng.toFixed(2)}`;
  const cached = readCachedJson<RouteElevationSummary & { fetchedAt: number }>(cacheKey);
  if (cached && Number.isFinite(cached.minM)) return { minM: cached.minM, maxM: cached.maxM, gainM: cached.gainM };
  try {
    const maps = await loadGoogleMapsRuntime(key);
    const elevLib = await maps.importLibrary('elevation');
    if (!elevLib?.ElevationService) return null;
    const step = Math.max(1, Math.floor(points.length / 28));
    const sampledPath = points.filter((_, idx) => idx === 0 || idx === points.length - 1 || idx % step === 0).slice(0, 32);
    const svc = new elevLib.ElevationService();
    const res = await svc.getElevationAlongPath({ path: sampledPath, samples: Math.min(32, Math.max(8, sampledPath.length)) });
    const results = res?.results ?? [];
    if (!results.length) return null;
    let minM = Infinity;
    let maxM = -Infinity;
    let gainM = 0;
    for (let i = 0; i < results.length; i++) {
      const e = Number(results[i].elevation);
      if (!Number.isFinite(e)) continue;
      if (e < minM) minM = e;
      if (e > maxM) maxM = e;
      if (i > 0) {
        const prev = Number(results[i - 1].elevation);
        if (Number.isFinite(prev) && e > prev) gainM += e - prev;
      }
    }
    if (!Number.isFinite(minM) || !Number.isFinite(maxM)) return null;
    const summary = { minM, maxM, gainM };
    writeCachedJson(cacheKey, { ...summary, fetchedAt: Date.now() });
    return summary;
  } catch (err) {
    reportIfQuotaError(err);
    return null;
  }
}

async function googleRoute(origin: GeoPoint, target: GeoPoint, mode: TravelMode, key: string): Promise<{ points: GeoPoint[]; distance: number; duration: string }> {
  const maps = await loadGoogleMapsRuntime(key);
  const routesLibrary = await maps.importLibrary('routes');
  const request: any = {
    origin: { lat: origin.lat, lng: origin.lng },
    destination: { lat: target.lat, lng: target.lng },
    travelMode: MODES[mode].route,
    fields: ['path', 'distanceMeters', 'durationMillis'],
  };
  if (mode === 'car' || mode === 'minibus' || mode === 'moto') {
    request.routingPreference = 'TRAFFIC_AWARE';
  }
  try {
    const response = await routesLibrary.Route.computeRoutes(request);
    const result = response.routes?.[0];
    if (!result?.path?.length) throw new Error('Google Maps could not find a route for this journey.');
    const points = result.path
      .map((point: any) => latLngValue(point))
      .filter((p: GeoPoint | null): p is GeoPoint => Boolean(p));
    return {
      points,
      distance: Number(result.distanceMeters || 0),
      duration: Math.max(1, Math.round(Number(result.durationMillis || 0) / 60000)) + ' min',
    };
  } catch (err) {
    if (reportIfQuotaError(err)) {
      throw new Error('Google Maps quota reached. Route calculation paused.');
    }
    throw err;
  }
}
function distanceLabel(meters: number) {
  return meters >= 1000 ? (meters / 1000).toFixed(1) + ' km' : Math.round(meters) + ' m';
}

export function RwandaImmersiveWorld({
  open,
  onClose,
  initialTarget,
}: {
  open: boolean;
  onClose: () => void;
  initialTarget?: WorldLaunchTarget | null;
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const streetViewHost = useRef<HTMLDivElement | null>(null);
  const viewer = useRef<any>(null);
  const resizeObserver = useRef<ResizeObserver | null>(null);
  const resizeHandler = useRef<(() => void) | null>(null);
  const player = useRef<PlayerState>({ lat: -1.9441, lng: 29.8739, heading: 0, mode: 'walk' });
  const keys = useRef(new Set<string>());
  const route = useRef<GeoPoint[]>([]);
  const routeIndex = useRef(0);
  const following = useRef(false);
  const playerModel = useRef<any>(null);
  const routeEntity = useRef<any>(null);
  const roadSource = useRef<any>(null);
  const buildingSource = useRef<any>(null);
  const buildingExtent = useRef('');
  const osmBuildingEntities = useRef<any[]>([]);
  const osmRoadEntities = useRef<any[]>([]);
  const waterEntities = useRef<any[]>([]);
  const ambientActors = useRef<Array<{ entity: any; path: GeoPoint[]; distance: number; speed: number; kind: 'person' | 'vehicle' }>>([]);
  const lastOsmSync = useRef(0);
  const osmExtent = useRef('');
  const districtSource = useRef<any>(null);
  const adminSources = useRef<Partial<Record<AdminLayerKey, any>>>({});
  const adminExtents = useRef<Partial<Record<AdminLayerKey, string>>>({});
  const weatherRef = useRef<RwandaWeather | null>(null);
  const lastWeatherSync = useRef(0);
  const frame = useRef(0);
  const previousFrame = useRef(0);
  const lastRoadSync = useRef(0);
  const roadExtent = useRef('');
  const roadAbort = useRef<AbortController | null>(null);
  const initAbort = useRef<AbortController | null>(null);
  const destroyed = useRef(false);
  const lastValidGround = useRef<number>(1540);
  const lastTelemetryPush = useRef(0);
  const lastTargetKey = useRef('');
  const beaconEntities = useRef<Map<string, any>>(new Map());
  const sessionTokenRef = useRef<any>(null);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState('Preparing the Rwanda world...');
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<TravelMode>('walk');
  const [cameraView, setCameraView] = useState<'follow' | 'aerial'>('follow');
  const cameraViewRef = useRef<'follow' | 'aerial'>('follow');
  cameraViewRef.current = cameraView;
  const [destination, setDestination] = useState('Musanze, Northern Province');
  const [suggestions, setSuggestions] = useState<AutocompleteItem[]>([]);
  const [routeInfo, setRouteInfo] = useState<string | null>(null);
  const [routeElevation, setRouteElevation] = useState<RouteElevationSummary | null>(null);
  const [routeRemaining, setRouteRemaining] = useState<number | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [showDestinations, setShowDestinations] = useState(false);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [coordinates, setCoordinates] = useState('Rwanda · Resolving Kigali...');
  const [liveElevationM, setLiveElevationM] = useState<number | null>(null);
  const [liveSpeedKmh, setLiveSpeedKmh] = useState(0);
  const [liveHeadingDeg, setLiveHeadingDeg] = useState(0);
  const [nearbyBeacons, setNearbyBeacons] = useState<NearbyPlaceBeacon[]>([]);
  const nearbyBeaconsRef = useRef<NearbyPlaceBeacon[]>([]);
  nearbyBeaconsRef.current = nearbyBeacons;
  const [scanningPlaces, setScanningPlaces] = useState(false);
  const [streetViewOpen, setStreetViewOpen] = useState(false);
  const [streetViewState, setStreetViewState] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>('idle');
  const [weatherReport, setWeatherReport] = useState<RwandaWeather | null>(null);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [adminVisible, setAdminVisible] = useState<Record<AdminLayerKey, boolean>>({ province: true, sector: true, cell: false, village: false });
  const adminVisibleRef = useRef(adminVisible);
  adminVisibleRef.current = adminVisible;

  const setControl = (key: string, active: boolean) => {
    if (active) keys.current.add(key); else keys.current.delete(key);
  };

  const changeMode = (next: TravelMode) => {
    player.current.mode = next;
    setMode(next);
    following.current = false;
    setIsFollowing(false);
    const v = viewer.current;
    const C = window.Cesium;
    const asset = VEHICLES[next];
    if (v && C) {
      if (playerModel.current) v.entities.remove(playerModel.current);
      playerModel.current = asset ? v.entities.add({
        position: C.Cartesian3.fromDegrees(player.current.lng, player.current.lat, 0),
        model: { uri: asset.uri, scale: asset.scale, minimumPixelSize: 52, maximumScale: 80, runAnimations: true },
      }) : null;
    }
  };

  const loadDistricts = async (v: any, C: any, signal: AbortSignal) => {
    const params = new URLSearchParams({ where: '1=1', outFields: '*', returnGeometry: 'true', outSR: '4326', resultRecordCount: '100', f: 'geojson' });
    const response = await fetch(DISTRICT_SERVICE + '?' + params.toString(), { signal });
    if (!response.ok) throw new Error('NISR boundary service returned ' + response.status);
    const data = await response.json();
    if (data.error || !Array.isArray(data.features)) throw new Error(data.error?.message || 'NISR GeoJSON is unavailable.');
    const source = await C.GeoJsonDataSource.load(data, {
      clampToGround: true, stroke: C.Color.fromCssColorString('#38bdf8'), strokeWidth: 1.2, fill: C.Color.TRANSPARENT,
    });
    if (signal.aborted) return;
    source.entities.values.forEach((entity: any) => {
      if (entity.polygon) {
        entity.polygon.material = C.Color.TRANSPARENT;
        entity.polygon.outline = true;
        entity.polygon.outlineColor = C.Color.fromCssColorString('#38bdf8').withAlpha(0.5);
      }
    });
    districtSource.current = source;
    await v.dataSources.add(source);
  };


  const loadAdminLayer = async (v: any, C: any, key: AdminLayerKey, signal: AbortSignal) => {
    const rect = v.camera.computeViewRectangle(C.Ellipsoid.WGS84);
    if (!rect) return;
    const west = C.Math.toDegrees(rect.west), south = C.Math.toDegrees(rect.south);
    const east = C.Math.toDegrees(rect.east), north = C.Math.toDegrees(rect.north);
    if (east - west > 2.8 || north - south > 2.8) return;
    const extent = [west, south, east, north].map((n) => n.toFixed(3)).join(',');
    if (adminExtents.current[key] === extent) return;
    const layer = ADMIN_LAYERS[key];
    const params = new URLSearchParams({
      where: '1=1', outFields: '*', returnGeometry: 'true', outSR: '4326',
      inSR: '4326', geometry: extent, geometryType: 'esriGeometryEnvelope',
      spatialRel: 'esriSpatialRelIntersects', resultRecordCount: String(layer.count), f: 'geojson',
    });
    const response = await fetch(layer.url + '/query?' + params.toString(), { signal });
    if (!response.ok) throw new Error(layer.label + ' service returned ' + response.status);
    const data = await response.json();
    if (data.error || !Array.isArray(data.features)) throw new Error(data.error?.message || layer.label + ' data unavailable.');
    const source = await C.GeoJsonDataSource.load(data, {
      clampToGround: true, stroke: C.Color.fromCssColorString(layer.color), strokeWidth: key === 'village' ? 0.65 : 1.1,
      fill: C.Color.TRANSPARENT,
    });
    if (signal.aborted) return;
    source.entities.values.forEach((entity: any) => {
      if (entity.polygon) {
        entity.polygon.material = C.Color.TRANSPARENT;
        entity.polygon.outline = true;
        entity.polygon.outlineColor = C.Color.fromCssColorString(layer.color).withAlpha(key === 'village' ? 0.28 : 0.58);
      }
      entity.name = entity.properties?.village?.getValue?.() || entity.properties?.cell?.getValue?.() ||
        entity.properties?.sector?.getValue?.() || entity.properties?.district?.getValue?.() || entity.name;
    });
    if (adminSources.current[key]) v.dataSources.remove(adminSources.current[key], true);
    adminSources.current[key] = source;
    adminExtents.current[key] = extent;
    await v.dataSources.add(source);
  };

  const fetchLocalWeather = async (lat: number, lng: number, signal?: AbortSignal) => {
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat.toFixed(4) +
      '&longitude=' + lng.toFixed(4) +
      '&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,showers,snowfall,weather_code,cloud_cover,wind_speed_10m' +
      '&timezone=Africa%2FKigali';
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error('Live Rwanda weather service returned ' + response.status);
    const data = await response.json();
    const c = data.current;
    if (!c) throw new Error('Live weather is not available for this location.');
    const next: RwandaWeather = {
      temperature: Number(c.temperature_2m), apparent: Number(c.apparent_temperature),
      humidity: Number(c.relative_humidity_2m), precipitation: Number(c.precipitation),
      rain: Number(c.rain || 0) + Number(c.showers || 0), cloud: Number(c.cloud_cover),
      wind: Number(c.wind_speed_10m), code: Number(c.weather_code), time: String(c.time || ''),
    };
    weatherRef.current = next;
    const wet = next.rain > 0.1 || next.precipitation > 0.1 || next.code >= 51 && next.code <= 82;
    const Cx = window.Cesium;
    osmRoadEntities.current.forEach((entity) => {
      if (!entity.polyline || !Cx) return;
      entity.polyline.material = new Cx.PolylineGlowMaterialProperty({
        color: wet ? Cx.Color.fromCssColorString('#d8e9f5').withAlpha(0.92) : Cx.Color.fromCssColorString('#aeb9c5').withAlpha(0.78),
        glowPower: wet ? 0.24 : 0.055,
      });
      entity.polyline.width = wet ? 4.2 : 2.8;
    });
    setWeatherReport(next);
    setWeatherError(null);
    const C = window.Cesium, v = viewer.current;
    if (C && v) {
      v.scene.fog.enabled = true;
      v.scene.fog.density = Math.min(0.00016, 0.000012 + next.humidity * 0.0000008 + next.cloud * 0.00000012);
      v.scene.fog.minimumBrightness = 0.08;
      v.scene.globe.showGroundAtmosphere = true;
      v.scene.globe.atmosphereLightIntensity = 8;
      v.scene.requestRender();
    }
    return next;
  };


  const loadKigaliBuildings = async (v: any, C: any, signal: AbortSignal) => {
    const rect = v.camera.computeViewRectangle(C.Ellipsoid.WGS84);
    if (!rect) return;
    const west = C.Math.toDegrees(rect.west), south = C.Math.toDegrees(rect.south);
    const east = C.Math.toDegrees(rect.east), north = C.Math.toDegrees(rect.north);
    // The verified building-footprint dataset covers Kigali City only.
    if (west < 29.72 || east > 30.04 || south < -2.08 || north > -1.78 || east - west > 0.09 || north - south > 0.09) return;
    const extent = [west, south, east, north].map((n) => n.toFixed(4)).join(',');
    if (buildingExtent.current === extent) return;
    const params = new URLSearchParams({
      where: '1=1', outFields: '*', returnGeometry: 'true', outSR: '4326',
      inSR: '4326', geometry: extent, geometryType: 'esriGeometryEnvelope',
      spatialRel: 'esriSpatialRelIntersects', resultRecordCount: '1800', f: 'geojson',
    });
    const response = await fetch(KIGALI_BUILDINGS + '?' + params.toString(), { signal });
    if (!response.ok) throw new Error('Kigali building footprint service returned ' + response.status);
    const data = await response.json();
    if (data.error || !Array.isArray(data.features)) throw new Error(data.error?.message || 'Kigali building footprints unavailable.');
    const source = await C.GeoJsonDataSource.load(data, { clampToGround: true });
    if (signal.aborted) return;
    source.entities.values.forEach((entity: any) => {
      if (!entity.polygon) return;
      const props = entity.properties?.getValue?.(C.JulianDate.now()) || {};
      const heightKey = Object.keys(props).find((key) => /height/i.test(key) && Number.isFinite(Number(props[key])));
      const floorsKey = Object.keys(props).find((key) => /floor/i.test(key) && Number.isFinite(Number(props[key])));
      const measuredHeight = heightKey ? Number(props[heightKey]) : 0;
      const floors = floorsKey ? Number(props[floorsKey]) : 0;
      // Footprint is observed data; height is only extruded when the source provides an estimate.
      if (measuredHeight > 0) entity.polygon.extrudedHeight = measuredHeight;
      else if (floors > 0) entity.polygon.extrudedHeight = floors * 3.1;
      entity.polygon.material = C.Color.fromCssColorString('#c8b9a5').withAlpha(0.82);
      entity.polygon.outline = true;
      entity.polygon.outlineColor = C.Color.fromCssColorString('#f1e8d9').withAlpha(0.42);
    });
    if (buildingSource.current) v.dataSources.remove(buildingSource.current, true);
    buildingSource.current = source;
    buildingExtent.current = extent;
    await v.dataSources.add(source);
  };

  const loadOsmStreetsWaterAndLife = async (v: any, C: any, signal: AbortSignal) => {
    const rect = v.camera.computeViewRectangle(C.Ellipsoid.WGS84);
    if (!rect) return;
    const west = C.Math.toDegrees(rect.west), south = C.Math.toDegrees(rect.south);
    const east = C.Math.toDegrees(rect.east), north = C.Math.toDegrees(rect.north);
    if (east - west > 0.18 || north - south > 0.18) return;
    const extent = [west, south, east, north].map((n) => n.toFixed(3)).join(',');
    if (osmExtent.current === extent) return;
    const bbox = [south, west, north, east].join(',');
    const query = '[out:json][timeout:22];(way["highway"](' + bbox + ');way["building"](' + bbox + ');way["natural"="water"](' + bbox + ');way["waterway"~"river|stream|canal"](' + bbox + '););out tags geom 1800;';
    const response = await fetch(OSM_OVERPASS, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: 'data=' + encodeURIComponent(query), signal });
    if (!response.ok) throw new Error('OpenStreetMap detailed street service returned ' + response.status);
    const data = await response.json();
    const ways = (data.elements || []).filter((item: any) => item.type === 'way' && Array.isArray(item.geometry) && item.geometry.length > 1);
    if (signal.aborted) return;

    osmRoadEntities.current.forEach((entity) => v.entities.remove(entity));
    osmBuildingEntities.current.forEach((entity) => v.entities.remove(entity));
    waterEntities.current.forEach((entity) => v.entities.remove(entity));
    ambientActors.current.forEach((actor) => v.entities.remove(actor.entity));
    osmRoadEntities.current = []; osmBuildingEntities.current = []; waterEntities.current = []; ambientActors.current = [];

    const vehiclePaths: GeoPoint[][] = [];
    const footPaths: GeoPoint[][] = [];
    for (const way of ways) {
      const points = way.geometry.map((point: any) => ({ lat: Number(point.lat), lng: Number(point.lon) }));
      const tags = way.tags || {};
      if (tags.building && points.length >= 4 && distance(points[0], points[points.length - 1]) < 5) {
        const ring = points.slice(0, -1);
        const levels = Number(tags['building:levels'] || tags.levels || 0);
        const rawHeight = Number(String(tags.height || '').replace(/[^0-9.]/g, ''));
        const height = Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : (Number.isFinite(levels) && levels > 0 ? levels * 3 : 0);
        const building = v.entities.add({
          polygon: {
            hierarchy: C.Cartesian3.fromDegreesArray(ring.flatMap((point: GeoPoint) => [point.lng, point.lat])),
            height: 0,
            ...(height > 0 ? { extrudedHeight: height } : {}),
            material: C.Color.fromCssColorString('#c7b9a8').withAlpha(0.88),
            outline: true,
            outlineColor: C.Color.fromCssColorString('#f4eadb').withAlpha(0.46),
          },
          properties: { buildingName: tags.name || tags['addr:housenumber'] || 'OpenStreetMap building', buildingType: tags.building, heightSource: tags.height ? 'OSM height tag' : levels > 0 ? 'OSM floor count estimate' : 'footprint only' },
        });
        osmBuildingEntities.current.push(building);
      } else if (tags.highway) {
        const foot = ['footway', 'path', 'pedestrian', 'steps', 'living_street'].includes(tags.highway);
        const roadColor = foot ? '#b7c5d4' : '#c5cbd3';
        const road = v.entities.add({
          polyline: {
            positions: C.Cartesian3.fromDegreesArray(points.flatMap((point: GeoPoint) => [point.lng, point.lat])),
            width: foot ? 2.2 : (tags.highway === 'primary' || tags.highway === 'trunk' ? 4.2 : 3),
            clampToGround: true,
            material: new C.PolylineGlowMaterialProperty({ color: C.Color.fromCssColorString(roadColor).withAlpha(0.82), glowPower: 0.08 }),
          },
          properties: { osmName: tags.name || tags.highway, osmType: tags.highway },
        });
        osmRoadEntities.current.push(road);
        if (points.length > 3) (foot ? footPaths : vehiclePaths).push(points);
      } else if ((tags.natural === 'water' || tags.waterway) && points.length >= 4) {
        const closed = points.length > 3 && distance(points[0], points[points.length - 1]) < 4;
        if (tags.natural === 'water' && closed) {
          const ring = points.slice(0, -1);
          let material: any = C.Color.fromCssColorString('#258db5').withAlpha(0.68);
          try {
            material = C.Material.fromType(C.Material.WaterType || 'Water', {
              baseWaterColor: new C.Color(0.035, 0.28, 0.42, 0.86),
              blendColor: new C.Color(0.02, 0.18, 0.27, 0.72),
              specularMap: window.CESIUM_BASE_URL + 'Assets/Textures/waterNormals.jpg',
              frequency: 650, animationSpeed: 0.018, amplitude: 1.2,
            });
          } catch { /* retain translucent real water footprint */ }
          const water = v.entities.add({
            polygon: { hierarchy: C.Cartesian3.fromDegreesArray(ring.flatMap((point: GeoPoint) => [point.lng, point.lat])), material, outline: true, outlineColor: C.Color.fromCssColorString('#8bd5ed').withAlpha(0.5), height: 0 },
            properties: { waterName: tags.name || tags.water || 'Mapped water body' },
          });
          waterEntities.current.push(water);
        } else if (tags.waterway) {
          const river = v.entities.add({
            polyline: { positions: C.Cartesian3.fromDegreesArray(points.flatMap((point: GeoPoint) => [point.lng, point.lat])), width: tags.waterway === 'river' ? 5 : 2.5, clampToGround: true, material: C.Color.fromCssColorString('#48b9dc').withAlpha(0.72) },
          });
          waterEntities.current.push(river);
        }
      }
    }

    const addMovingActor = (path: GeoPoint[], kind: 'person' | 'vehicle', index: number) => {
      if (path.length < 2) return;
      const start = (index * 0.19) % 0.82;
      const point = path[Math.min(path.length - 1, Math.floor(start * (path.length - 1)))];
      const uri = kind === 'person' ? PEDESTRIAN_MODEL : (index % 2 ? VEHICLES.moto!.uri : VEHICLES.car!.uri);
      const actor = v.entities.add({
        position: C.Cartesian3.fromDegrees(point.lng, point.lat, kind === 'person' ? 0.1 : 0.25),
        model: { uri, scale: kind === 'person' ? 1.0 : 0.72, minimumPixelSize: kind === 'person' ? 18 : 24, maximumScale: 45, runAnimations: true },
      });
      ambientActors.current.push({ entity: actor, path, distance: start * path.length * 12, speed: kind === 'person' ? 1.1 + (index % 3) * 0.25 : 5 + (index % 4) * 2, kind });
    };
    footPaths.slice(0, 4).forEach((path, index) => addMovingActor(path, 'person', index));
    vehiclePaths.filter((path) => path.length > 5).slice(0, 5).forEach((path, index) => addMovingActor(path, 'vehicle', index));
    osmExtent.current = extent;
    v.scene.requestRender();
  };

  const loadRoads = async (v: any, C: any, signal: AbortSignal) => {
    const rect = v.camera.computeViewRectangle(C.Ellipsoid.WGS84);
    if (!rect) return;
    const west = C.Math.toDegrees(rect.west), south = C.Math.toDegrees(rect.south);
    const east = C.Math.toDegrees(rect.east), north = C.Math.toDegrees(rect.north);
    if (east - west > 2.5 || north - south > 2.5) return;
    const extent = [west, south, east, north].map((n) => n.toFixed(2)).join(',');
    if (extent === roadExtent.current) return;
    roadExtent.current = extent;
    const params = new URLSearchParams({
      where: '1=1', outFields: 'type,road_no,district,class,status', returnGeometry: 'true',
      outSR: '4326', inSR: '4326', geometry: extent, geometryType: 'esriGeometryEnvelope',
      spatialRel: 'esriSpatialRelIntersects', resultRecordCount: '1200', f: 'geojson',
    });
    const response = await fetch(ROAD_SERVICE + '?' + params.toString(), { signal });
    if (!response.ok) throw new Error('Rwanda road service returned ' + response.status);
    const data = await response.json();
    if (data.error || !Array.isArray(data.features)) throw new Error(data.error?.message || 'Rwanda road GeoJSON is unavailable.');
    const source = await C.GeoJsonDataSource.load(data, {
      clampToGround: true, stroke: C.Color.fromCssColorString('#e2e8f0'), strokeWidth: 2,
    });
    if (signal.aborted) return;
    source.entities.values.forEach((entity: any) => {
      if (!entity.polyline) return;
      const type = String(entity.properties?.type?.getValue?.() || '').toLowerCase();
      entity.polyline.material = type.includes('national') ? C.Color.fromCssColorString('#fbbf24') :
        type.includes('class1') ? C.Color.WHITE :
        type.includes('class2') ? C.Color.fromCssColorString('#93c5fd') : C.Color.fromCssColorString('#64748b');
      entity.polyline.width = type.includes('national') ? 4 : 2;
    });
    if (roadSource.current) v.dataSources.remove(roadSource.current, true);
    roadSource.current = source;
    await v.dataSources.add(source);
  };

  useEffect(() => {
    if (!open) {
      if (host.current) host.current.style.visibility = 'hidden';
      return;
    }
    if (host.current) host.current.style.visibility = 'visible';
    if (viewer.current || !host.current) return;
    if (viewer.current) { viewer.current.resize?.(); viewer.current.scene.requestRender?.(); return; }
    const controller = new AbortController();
    initAbort.current = controller;

    const initialize = async () => {
      try {
        setStatus('Loading the geospatial renderer...');
        const C = await loadCesium();
        if (destroyed.current || !host.current) return;
        let v: any;
        const baseViewerOpts = {
          animation: false, timeline: false, baseLayerPicker: false, baseLayer: false, geocoder: false,
          homeButton: false, sceneModePicker: false, navigationHelpButton: false,
          fullscreenButton: false, infoBox: false, selectionIndicator: false,
          scene3DOnly: true, requestRenderMode: false,
          terrainProvider: new C.EllipsoidTerrainProvider(),
        };
        try {
          v = new C.Viewer(host.current, {
            ...baseViewerOpts,
            contextOptions: { webgl: { alpha: false, antialias: true, powerPreference: 'high-performance' } },
          });
        } catch {
          v = new C.Viewer(host.current, {
            ...baseViewerOpts,
            contextOptions: { webgl: { alpha: false, antialias: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false } },
          });
        }
        viewer.current = v;
        v.resolutionScale = window.innerWidth < 768 ? 0.72 : Math.min(1.15, window.devicePixelRatio || 1);
        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver.current?.disconnect();
          resizeObserver.current = new ResizeObserver(() => {
            if (!destroyed.current && viewer.current && !viewer.current.isDestroyed?.()) {
              viewer.current.resize?.();
              viewer.current.scene.requestRender?.();
            }
          });
          resizeObserver.current.observe(host.current);
        }
        resizeHandler.current = () => {
          if (!destroyed.current && viewer.current && !viewer.current.isDestroyed?.()) {
            viewer.current.resize?.();
            viewer.current.scene.requestRender?.();
            viewer.current.resolutionScale = window.innerWidth < 768 ? 0.72 : Math.min(1.15, window.devicePixelRatio || 1);
          }
        };
        window.addEventListener('resize', resizeHandler.current, { passive: true });
        v.scene.backgroundColor = C.Color.fromCssColorString('#244a6e');
        v.scene.globe.baseColor = C.Color.fromCssColorString('#1d3b2c');
        v.scene.globe.depthTestAgainstTerrain = true;
        v.scene.globe.enableLighting = true;
        v.scene.globe.showGroundAtmosphere = true;
        v.clock.currentTime = C.JulianDate.now();
        v.clock.shouldAnimate = true;
        v.clock.multiplier = 1;
        try {
          if (C.ArcGISTiledElevationTerrainProvider?.fromUrl) {
            const terrain = await C.ArcGISTiledElevationTerrainProvider.fromUrl('https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer');
            if (!destroyed.current) v.terrainProvider = terrain;
          }
        } catch (terrainError) { console.warn('[Discover Rwanda] elevation terrain fallback:', terrainError); }
        v.scene.screenSpaceCameraController.minimumZoomDistance = 2;
        v.scene.screenSpaceCameraController.maximumZoomDistance = 25000000;
        v.imageryLayers.addImageryProvider(new C.UrlTemplateImageryProvider({
          url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
          credit: '© OpenStreetMap contributors', maximumLevel: 19,
        }));
        v.camera.setView({
          destination: C.Cartesian3.fromDegrees(29.8739, -1.9441, 1750),
          orientation: { heading: 0, pitch: -0.42, roll: 0 },
        });
        const initialVehicle = VEHICLES[player.current.mode];
        playerModel.current = initialVehicle ? v.entities.add({
          position: C.Cartesian3.fromDegrees(player.current.lng, player.current.lat, 0),
          model: { uri: initialVehicle.uri, scale: initialVehicle.scale, minimumPixelSize: 52, maximumScale: 80, runAnimations: true },
        }) : null;

        setStatus('Streaming official Rwanda administrative boundaries and roads...');
        void loadDistricts(v, C, controller.signal).catch((e) => console.warn('[Discover Rwanda] NISR boundaries:', e));
        void loadRoads(v, C, controller.signal).catch((e) => console.warn('[Discover Rwanda] Rwanda road network:', e));
        void loadKigaliBuildings(v, C, controller.signal).catch((e) => console.warn('[Discover Rwanda] Kigali buildings:', e));
        void loadOsmStreetsWaterAndLife(v, C, controller.signal).catch((e) => console.warn('[Discover Rwanda] detailed OSM layer:', e));
        (Object.keys(ADMIN_LAYERS) as AdminLayerKey[]).filter((key) => adminVisibleRef.current[key]).forEach((key) => {
          void loadAdminLayer(v, C, key, controller.signal).catch((e) => console.warn('[Discover Rwanda] ' + key + ' boundaries:', e));
        });
        void fetchLocalWeather(player.current.lat, player.current.lng, controller.signal).catch((e) => setWeatherError(e instanceof Error ? e.message : 'Weather unavailable.'));

        if (C.RequestScheduler?.requestsByServer) {
          C.RequestScheduler.requestsByServer['tile.googleapis.com:443'] = 18;
        }

        if (MAPS_KEY) {
          try {
            setStatus('Opening Google Photorealistic 3D Tiles...');
            if (C.GoogleMaps) C.GoogleMaps.defaultApiKey = MAPS_KEY;
            if (typeof C.createGooglePhotorealistic3DTileset !== 'function') {
              throw new Error('Google 3D Tiles loader is not available in this CesiumJS version.');
            }
            const tileset = await Promise.race([
              C.createGooglePhotorealistic3DTileset(),
              new Promise((_, reject) => setTimeout(() => reject(new Error('3D Tiles timeout')), 6500)),
            ]);
            if (destroyed.current) { tileset.destroy?.(); return; }
            tileset.showCreditsOnScreen = true;
            tileset.maximumScreenSpaceError = window.innerWidth < 768 ? 22 : 12;
            tileset.tileFailed?.addEventListener?.((ev: any) => {
              if (ev?.error) reportIfQuotaError(ev.error);
            });
            v.scene.primitives.add(tileset);
            // Keep the real terrain & OpenStreetMap globe visible underneath so areas without
            // photogrammetry coverage or slow tiles never render as a black void.
            v.scene.globe.show = true;
            setStatus('Google Photorealistic 3D Tiles connected · terrain fallback active');
          } catch (e) {
            reportIfQuotaError(e);
            console.warn('[Discover Rwanda] Google 3D tiles:', e);
            v.scene.globe.show = true;
            setStatus('Rwanda GIS online · terrain & map basemap active');
          }

          // Resolve starting point (initialTarget if provided, otherwise real Kigali City center via Places API New)
          if (initialTarget) {
            player.current.lat = initialTarget.lat;
            player.current.lng = initialTarget.lng;
            setCoordinates(initialTarget.label || `${initialTarget.lat.toFixed(4)}, ${initialTarget.lng.toFixed(4)}`);
            lastTargetKey.current = `${initialTarget.lat.toFixed(5)},${initialTarget.lng.toFixed(5)}`;
          } else {
            const kigaliCacheKey = 'rwanda_kigali_center_v1';
            const cachedKigali = readCachedJson<{ lat: number; lng: number; name: string; fetchedAt: number }>(kigaliCacheKey);
            if (cachedKigali) {
              player.current.lat = cachedKigali.lat;
              player.current.lng = cachedKigali.lng;
              setCoordinates(cachedKigali.name);
            } else {
              void findPlaceCoordinates('Kigali City, Rwanda', MAPS_KEY)
                .then(({ point, name }) => {
                  if (destroyed.current || lastTargetKey.current) return;
                  player.current.lat = point.lat;
                  player.current.lng = point.lng;
                  setCoordinates(name);
                  writeCachedJson(kigaliCacheKey, { lat: point.lat, lng: point.lng, name, fetchedAt: Date.now() });
                  void fetchElevationPoint(point, MAPS_KEY).then((elev) => {
                    if (elev !== null && !destroyed.current) {
                      lastValidGround.current = elev;
                      setLiveElevationM(elev);
                    }
                  });
                })
                .catch(() => {
                  if (!destroyed.current) setCoordinates('Rwanda · Free Explore');
                });
            }
          }

          // Seed real ground elevation so player never spawns underground before tiles stream in
          void fetchElevationPoint({ lat: player.current.lat, lng: player.current.lng }, MAPS_KEY).then((elev) => {
            if (elev !== null && !destroyed.current) {
              lastValidGround.current = elev;
              setLiveElevationM(elev);
            }
          });
        } else {
          setCoordinates('Kigali · Rwanda');
          setStatus('Rwanda GIS online · configure Google Maps key to enable photorealistic 3D tiles');
        }
        if (destroyed.current) return;
        setReady(true);
        previousFrame.current = performance.now();

        const tick = (now: number) => {
          if (destroyed.current || !viewer.current) return;
          const dt = Math.min(0.05, Math.max(0, (now - previousFrame.current) / 1000));
          previousFrame.current = now;
          const p = player.current;
          const pressed = keys.current;
          const turn = (pressed.has('ArrowLeft') || pressed.has('a') ? 1 : 0) - (pressed.has('ArrowRight') || pressed.has('d') ? 1 : 0);
          const forward = (pressed.has('ArrowUp') || pressed.has('w') ? 1 : 0) - (pressed.has('ArrowDown') || pressed.has('s') ? 1 : 0);
          const speed = MODES[p.mode].speed * (p.mode === 'walk' && pressed.has('Shift') ? 2.4 : 1);
          if (turn && !following.current) p.heading += turn * dt * (p.mode === 'walk' || p.mode === 'run' ? 1.8 : 1.05);

          if (following.current && route.current.length > 1) {
            let target = route.current[routeIndex.current];
            let remaining = speed * dt;
            while (target && remaining > 0) {
              const d = distance({ lat: p.lat, lng: p.lng }, target);
              if (d < 2.5) { routeIndex.current += 1; target = route.current[routeIndex.current]; continue; }
              const step = Math.min(d, remaining);
              p.heading = Math.atan2(
                (target.lng - p.lng) * Math.cos(p.lat * Math.PI / 180),
                target.lat - p.lat
              );
              const next = movePoint({ lat: p.lat, lng: p.lng }, p.heading, step);
              p.lat = next.lat; p.lng = next.lng; remaining -= step;
              if (step < d) break;
              routeIndex.current += 1; target = route.current[routeIndex.current];
            }
            if (routeIndex.current >= route.current.length) {
              following.current = false; setIsFollowing(false); setStatus('Arrived at your destination.');
            }
          } else if (forward) {
            const next = movePoint({ lat: p.lat, lng: p.lng }, p.heading, forward * speed * dt);
            p.lat = next.lat; p.lng = next.lng;
          }

          const ground = (() => {
            try {
              const carto = C.Cartographic.fromDegrees(p.lng, p.lat);
              const sampled = v.scene.sampleHeight(carto);
              if (typeof sampled === 'number' && Number.isFinite(sampled) && sampled > 100) {
                lastValidGround.current = sampled;
                return sampled;
              }
              const globeH = v.scene.globe?.getHeight?.(carto);
              if (typeof globeH === 'number' && Number.isFinite(globeH) && globeH > 100) {
                lastValidGround.current = globeH;
                return globeH;
              }
            } catch { /* fallback to last valid real elevation */ }
            return lastValidGround.current;
          })();

          // Check nearby real Google Places discovery beacons
          if (nearbyBeaconsRef.current.length > 0) {
            let discoveredAny = false;
            const nextBeacons = nearbyBeaconsRef.current.map((b) => {
              if (!b.discovered && distance({ lat: p.lat, lng: p.lng }, b) < 85) {
                discoveredAny = true;
                setStatus(`Discovered real place: ${b.name} (${b.category})`);
                const ent = beaconEntities.current.get(b.id);
                if (ent?.point) ent.point.color = C.Color.fromCssColorString('#34d399');
                return { ...b, discovered: true };
              }
              return b;
            });
            if (discoveredAny) setNearbyBeacons(nextBeacons);
          }

          const asset = VEHICLES[p.mode];
          if (playerModel.current && asset) {
            const position = C.Cartesian3.fromDegrees(p.lng, p.lat, ground + 0.15);
            playerModel.current.position = position;
            playerModel.current.orientation = C.Transforms.headingPitchRollQuaternion(
              position, new C.HeadingPitchRoll(p.heading, 0, 0)
            );
          }
          const isAerial = cameraViewRef.current === 'aerial';
          const back = isAerial ? 185 : MODES[p.mode].behind;
          const camHeight = isAerial ? 140 : MODES[p.mode].height;
          const camPitch = isAerial ? -0.58 : (p.mode === 'walk' || p.mode === 'run' ? -0.025 : -0.16);
          const camLng = p.lng - Math.sin(p.heading) * back / (111320 * Math.max(0.08, Math.cos(p.lat * Math.PI / 180)));
          const camLat = p.lat - Math.cos(p.heading) * back / 111320;
          v.camera.setView({
            destination: C.Cartesian3.fromDegrees(camLng, camLat, ground + camHeight),
            orientation: { heading: p.heading, pitch: camPitch, roll: 0 },
          });

          if (now - lastTelemetryPush.current > 240) {
            lastTelemetryPush.current = now;
            const moving = (following.current && route.current.length > 1) || Math.abs(forward) > 0;
            setLiveSpeedKmh(moving ? Math.round(speed * 3.6) : 0);
            setLiveHeadingDeg(Math.round((((p.heading * 180) / Math.PI) % 360 + 360) % 360));
            setLiveElevationM(Math.round(ground));
            if (following.current && route.current.length > 1) {
              let rem = 0;
              const startIdx = Math.min(route.current.length - 1, routeIndex.current);
              rem += distance({ lat: p.lat, lng: p.lng }, route.current[startIdx]);
              for (let i = startIdx; i < route.current.length - 1; i++) {
                rem += distance(route.current[i], route.current[i + 1]);
              }
              setRouteRemaining(rem);
            }
          }

          ambientActors.current.forEach((actor) => {
            const path = actor.path;
            if (path.length < 2) return;
            actor.distance = (actor.distance + actor.speed * dt) % Math.max(1, (path.length - 1) * 12);
            const segment = Math.min(path.length - 2, Math.floor(actor.distance / 12));
            const blend = (actor.distance / 12) - segment;
            const a = path[segment], b = path[segment + 1];
            const lat = a.lat + (b.lat - a.lat) * blend, lng = a.lng + (b.lng - a.lng) * blend;
            const position = C.Cartesian3.fromDegrees(lng, lat, ground + (actor.kind === 'person' ? 0.12 : 0.22));
            actor.entity.position = position;
            actor.entity.orientation = C.Transforms.headingPitchRollQuaternion(position, new C.HeadingPitchRoll(Math.atan2((b.lng - a.lng) * Math.cos(lat * Math.PI / 180), b.lat - a.lat), 0, 0));
          });
          if (now - lastWeatherSync.current > 900000) {
            lastWeatherSync.current = now;
            void fetchLocalWeather(p.lat, p.lng).catch((e) => setWeatherError(e instanceof Error ? e.message : 'Weather unavailable.'));
          }
          if (now - lastRoadSync.current > 7000) {
            lastRoadSync.current = now;
            const rect = v.camera.computeViewRectangle(C.Ellipsoid.WGS84);
            if (rect) {
              const extent = [rect.west, rect.south, rect.east, rect.north].map((n: number) => (n * 180 / Math.PI).toFixed(2)).join(',');
              if (extent !== roadExtent.current) {
                roadAbort.current?.abort();
                roadAbort.current = new AbortController();
                const signal = roadAbort.current.signal;
                void loadRoads(v, C, signal).catch((e) => {
                  if (e.name !== 'AbortError') console.warn('[Discover Rwanda] road viewport:', e);
                });
                void loadKigaliBuildings(v, C, signal).catch((e) => {
                  if (e.name !== 'AbortError') console.warn('[Discover Rwanda] Kigali buildings viewport:', e);
                });
                void loadOsmStreetsWaterAndLife(v, C, signal).catch((e) => {
                  if (e.name !== 'AbortError') console.warn('[Discover Rwanda] detailed OSM viewport:', e);
                });
                (Object.keys(ADMIN_LAYERS) as AdminLayerKey[]).filter((key) => adminVisibleRef.current[key]).forEach((key) => {
                  void loadAdminLayer(v, C, key, signal).catch((e) => {
                    if (e.name !== 'AbortError') console.warn('[Discover Rwanda] ' + key + ' viewport:', e);
                  });
                });
              }
            }
          }
          frame.current = requestAnimationFrame(tick);
        };
        frame.current = requestAnimationFrame(tick);
      } catch (e) {
        if (!destroyed.current) {
          const msg = e instanceof Error ? e.message : 'The Rwanda world could not initialize.';
          setStatus(msg);
          setError(msg + ' — You can close this view and use the 2D Rwanda Map & Street View.');
          setReady(true);
        }
      }
    };
    void initialize();
  }, [open]);

  useEffect(() => {
    const v = viewer.current, C = window.Cesium;
    if (!open || !v || !C) return;
    (Object.keys(ADMIN_LAYERS) as AdminLayerKey[]).forEach((key) => {
      if (adminVisible[key] && !adminSources.current[key]) {
        void loadAdminLayer(v, C, key, new AbortController().signal).catch((e) => console.warn('[Discover Rwanda] ' + key + ' layer:', e));
      } else if (!adminVisible[key] && adminSources.current[key]) {
        v.dataSources.remove(adminSources.current[key], true);
        delete adminSources.current[key];
        delete adminExtents.current[key];
      }
    });
  }, [adminVisible, open]);

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (!open || ['INPUT', 'TEXTAREA'].includes((event.target as HTMLElement)?.tagName || '')) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'a', 's', 'd', 'Shift'].includes(key)) {
        event.preventDefault(); keys.current.add(key);
      }
    };
    const up = (event: KeyboardEvent) => {
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      keys.current.delete(key);
    };
    window.addEventListener('keydown', down, { passive: false });
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, [open]);

  useEffect(() => {
    destroyed.current = false;
    return () => {
      destroyed.current = true;
      resizeObserver.current?.disconnect();
      resizeObserver.current = null;
      if (resizeHandler.current) window.removeEventListener('resize', resizeHandler.current);
      resizeHandler.current = null;
      initAbort.current?.abort();
      cancelAnimationFrame(frame.current);
      roadAbort.current?.abort();
      if (viewer.current && !viewer.current.isDestroyed?.()) viewer.current.destroy();
      viewer.current = null;
    };
  }, []);

  // Teleport player when RwandaAtlasModal passes a real selected destination
  useEffect(() => {
    if (!open || !initialTarget) return;
    const key = `${initialTarget.lat.toFixed(5)},${initialTarget.lng.toFixed(5)}`;
    if (lastTargetKey.current === key) return;
    lastTargetKey.current = key;
    player.current.lat = initialTarget.lat;
    player.current.lng = initialTarget.lng;
    following.current = false;
    setIsFollowing(false);
    route.current = [];
    routeIndex.current = 0;
    setRouteInfo(null);
    setRouteElevation(null);
    setRouteRemaining(null);
    setCoordinates(initialTarget.label || `${initialTarget.lat.toFixed(4)}, ${initialTarget.lng.toFixed(4)}`);
    setStatus(`Arrived in ${initialTarget.label || 'selected Rwanda destination'}`);
    if (MAPS_KEY) {
      void fetchElevationPoint(initialTarget, MAPS_KEY).then((elev) => {
        if (elev !== null && !destroyed.current) {
          lastValidGround.current = elev;
          setLiveElevationM(elev);
        }
      });
    }
    void fetchLocalWeather(initialTarget.lat, initialTarget.lng).catch((e) =>
      setWeatherError(e instanceof Error ? e.message : 'Weather unavailable.')
    );
  }, [open, initialTarget]);

  // Debounced Places API (New) Autocomplete with session token reuse
  useEffect(() => {
    if (!open || !MAPS_KEY) return;
    const q = destination.trim();
    if (q.length < 3) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const maps = await loadGoogleMapsRuntime(MAPS_KEY);
        const placesLib = await maps.importLibrary('places');
        if (!placesLib?.AutocompleteSuggestion || cancelled) return;
        if (!sessionTokenRef.current) {
          sessionTokenRef.current = new placesLib.AutocompleteSessionToken();
        }
        const res = await placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: q,
          sessionToken: sessionTokenRef.current,
          includedRegionCodes: ['rw'],
          language: 'en',
          region: 'RW',
        });
        if (cancelled) return;
        const items: AutocompleteItem[] = (res?.suggestions ?? [])
          .filter((s: any) => s?.placePrediction)
          .slice(0, 5)
          .map((s: any) => ({
            placeId: s.placePrediction.placeId || s.placePrediction.text?.text || '',
            text: s.placePrediction.text?.text || '',
            suggestion: s,
          }));
        setSuggestions(items);
      } catch (err) {
        if (!cancelled) {
          reportIfQuotaError(err);
          setSuggestions([]);
        }
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [destination, open]);

  // Live Google Street View panorama preview at current player position
  useEffect(() => {
    if (!streetViewOpen || !MAPS_KEY || !streetViewHost.current) return;
    let cancelled = false;
    setStreetViewState('loading');
    const openPano = async () => {
      try {
        const maps = await loadGoogleMapsRuntime(MAPS_KEY);
        const svLib = await maps.importLibrary('streetView');
        if (cancelled || !streetViewHost.current) return;
        const service = new svLib.StreetViewService();
        const result = await service.getPanorama({
          location: { lat: player.current.lat, lng: player.current.lng },
          radius: 1500,
          source: svLib.StreetViewSource?.OUTDOOR ?? 'outdoor',
        });
        if (cancelled || !streetViewHost.current) return;
        const panoLoc = latLngValue(result?.data?.location?.latLng);
        if (!panoLoc) {
          setStreetViewState('unavailable');
          return;
        }
        new svLib.StreetViewPanorama(streetViewHost.current, {
          position: panoLoc,
          pov: {
            heading: Math.round((((player.current.heading * 180) / Math.PI) % 360 + 360) % 360),
            pitch: 2,
          },
          zoom: 1,
          addressControl: true,
          linksControl: true,
          fullscreenControl: false,
        });
        setStreetViewState('ready');
      } catch (err) {
        if (cancelled) return;
        if (reportIfQuotaError(err)) {
          setError('Google Maps quota reached while loading Street View.');
        }
        setStreetViewState('unavailable');
      }
    };
    void openPano();
    return () => {
      cancelled = true;
    };
  }, [streetViewOpen]);

  const placeNearbyBeacons = (items: NearbyPlaceBeacon[]) => {
    const v = viewer.current, C = window.Cesium;
    if (!v || !C) return;
    beaconEntities.current.forEach((ent) => v.entities.remove(ent));
    beaconEntities.current.clear();
    items.forEach((item) => {
      const entity = v.entities.add({
        position: C.Cartesian3.fromDegrees(item.lng, item.lat, lastValidGround.current + 14),
        point: {
          pixelSize: 11,
          color: C.Color.fromCssColorString(item.discovered ? '#34d399' : '#f59e0b'),
          outlineColor: C.Color.WHITE,
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: item.name,
          font: 'bold 11px Plus Jakarta Sans, sans-serif',
          fillColor: C.Color.WHITE,
          outlineColor: C.Color.BLACK,
          outlineWidth: 3,
          style: C.LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: C.VerticalOrigin.BOTTOM,
          pixelOffset: new C.Cartesian2(0, -14),
          distanceDisplayCondition: new C.DistanceDisplayCondition(0, 3500),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
      beaconEntities.current.set(item.id, entity);
    });
  };

  const scanNearbyRealPlaces = async () => {
    if (!MAPS_KEY) { setError('Configure VITE_GOOGLE_MAPS_API_KEY to discover nearby Google places.'); return; }
    setScanningPlaces(true);
    setError(null);
    const origin = { lat: player.current.lat, lng: player.current.lng };
    const cacheKey = `rwanda_nearby_3d_${origin.lat.toFixed(2)}_${origin.lng.toFixed(2)}`;
    const cached = readCachedJson<{ items: NearbyPlaceBeacon[]; fetchedAt: number }>(cacheKey);
    if (cached?.items?.length) {
      setNearbyBeacons(cached.items);
      placeNearbyBeacons(cached.items);
      setStatus(`Loaded ${cached.items.length} real nearby landmarks (cached)`);
      setScanningPlaces(false);
      return;
    }
    try {
      const maps = await loadGoogleMapsRuntime(MAPS_KEY);
      const placesLib = await maps.importLibrary('places');
      const { places } = await placesLib.Place.searchNearby({
        locationRestriction: { center: origin, radius: 3500 },
        fields: ['id', 'displayName', 'location', 'primaryTypeDisplayName'],
        maxResultCount: 8,
      });
      const items: NearbyPlaceBeacon[] = (places ?? [])
        .map((pl: any) => {
          const pt = latLngValue(pl.location);
          if (!pt || !pl.displayName) return null;
          return {
            id: String(pl.id || pl.displayName),
            name: String(pl.displayName),
            category: String(pl.primaryTypeDisplayName || 'Landmark'),
            lat: pt.lat,
            lng: pt.lng,
            discovered: false,
          };
        })
        .filter((x: NearbyPlaceBeacon | null): x is NearbyPlaceBeacon => Boolean(x));
      writeCachedJson(cacheKey, { items, fetchedAt: Date.now() });
      setNearbyBeacons(items);
      placeNearbyBeacons(items);
      setStatus(items.length ? `Mapped ${items.length} real nearby landmarks in 3D!` : 'No nearby Google landmarks found at this spot.');
    } catch (err) {
      if (reportIfQuotaError(err)) {
        setError('Google Maps quota reached while scanning nearby places.');
      } else {
        setError('Nearby real places scan is temporarily unavailable.');
      }
    } finally {
      setScanningPlaces(false);
    }
  };

  const routeToTarget = async (target: GeoPoint, label: string) => {
    if (!MAPS_KEY) { setError('Configure VITE_GOOGLE_MAPS_API_KEY to calculate routes.'); return; }
    setError(null);
    setSuggestions([]);
    setRouteLoading(true);
    setRouteElevation(null);
    setStatus(`Calculating real Google route to ${label}...`);
    try {
      const origin = { lat: player.current.lat, lng: player.current.lng };
      const result = await googleRoute(origin, target, player.current.mode, MAPS_KEY);
      const v = viewer.current, C = window.Cesium;
      if (!v || !C) throw new Error('The 3D world is not ready.');
      if (routeEntity.current) v.entities.remove(routeEntity.current);
      routeEntity.current = v.entities.add({
        polyline: {
          positions: C.Cartesian3.fromDegreesArray(result.points.flatMap((p: GeoPoint) => [p.lng, p.lat])),
          width: 8, clampToGround: true,
          material: new C.PolylineGlowMaterialProperty({ glowPower: 0.18, color: C.Color.fromCssColorString('#37d8ff') }),
        },
      });
      route.current = result.points;
      routeIndex.current = 0;
      following.current = true;
      setIsFollowing(true);
      setRouteRemaining(result.distance);
      setRouteInfo(`${distanceLabel(result.distance)} · ${result.duration} · ${result.points.length} GPS points`);
      setStatus(`Following real route to ${label} · ${MODES[player.current.mode].label}`);
      void fetchRouteElevationProfile(result.points, MAPS_KEY).then((profile) => {
        if (profile && !destroyed.current) setRouteElevation(profile);
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not calculate this route.');
      setStatus('Route unavailable');
    } finally {
      setRouteLoading(false);
    }
  };

  const handleSelectSuggestion = async (item: AutocompleteItem) => {
    setDestination(item.text);
    setSuggestions([]);
    if (!MAPS_KEY) return;
    try {
      const place = item.suggestion.placePrediction.toPlace();
      await place.fetchFields({ fields: ['displayName', 'location', 'formattedAddress'] });
      sessionTokenRef.current = null;
      const pt = latLngValue(place.location);
      if (pt) {
        await routeToTarget(pt, place.displayName || item.text);
      } else {
        await findRoute(item.text);
      }
    } catch (err) {
      sessionTokenRef.current = null;
      if (reportIfQuotaError(err)) {
        setError('Google Maps quota reached.');
      } else {
        void findRoute(item.text);
      }
    }
  };

  const findRoute = async (overrideQuery?: string) => {
    const query = (overrideQuery ?? destination).trim();
    if (!MAPS_KEY) { setError('Configure VITE_GOOGLE_MAPS_API_KEY to calculate routes.'); return; }
    if (!query) return;
    setError(null); setRouteLoading(true); setSuggestions([]); setStatus('Finding real destination...');
    try {
      const { point, name } = await findPlaceCoordinates(query, MAPS_KEY);
      await routeToTarget(point, name);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not calculate this route.');
      setStatus('Route unavailable');
      setRouteLoading(false);
    }
  };

  const locateMe = () => {
    if (!navigator.geolocation) { setError('Location services are unavailable in this browser.'); return; }
    setError(null); setStatus('Waiting for location permission...');
    navigator.geolocation.getCurrentPosition((position) => {
      player.current.lat = position.coords.latitude;
      player.current.lng = position.coords.longitude;
      setCoordinates(position.coords.latitude.toFixed(5) + ', ' + position.coords.longitude.toFixed(5));
      if (MAPS_KEY) {
        void fetchElevationPoint({ lat: position.coords.latitude, lng: position.coords.longitude }, MAPS_KEY).then((elev) => {
          if (elev !== null && !destroyed.current) {
            lastValidGround.current = elev;
            setLiveElevationM(elev);
          }
        });
      }
      void fetchLocalWeather(position.coords.latitude, position.coords.longitude).catch((e) => setWeatherError(e instanceof Error ? e.message : 'Weather unavailable.'));
      setStatus('Your location is now the starting point.');
    }, (e) => setError(e.message || 'Location permission was not granted.'), { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 });
  };

  const returnKigali = async () => {
    route.current = []; routeIndex.current = 0; following.current = false; setIsFollowing(false);
    setRouteInfo(null); setRouteElevation(null); setRouteRemaining(null);
    if (routeEntity.current && viewer.current) viewer.current.entities.remove(routeEntity.current);
    routeEntity.current = null;
    const cached = readCachedJson<{ lat: number; lng: number; name: string; fetchedAt: number }>('rwanda_kigali_center_v1');
    if (cached) {
      player.current = { lat: cached.lat, lng: cached.lng, heading: 0, mode: player.current.mode };
      setCoordinates(cached.name);
      void fetchLocalWeather(cached.lat, cached.lng).catch(() => {});
      setStatus('Returned to Kigali City.');
      return;
    }
    if (MAPS_KEY) {
      try {
        const { point, name } = await findPlaceCoordinates('Kigali City, Rwanda', MAPS_KEY);
        player.current = { lat: point.lat, lng: point.lng, heading: 0, mode: player.current.mode };
        setCoordinates(name);
        writeCachedJson('rwanda_kigali_center_v1', { lat: point.lat, lng: point.lng, name, fetchedAt: Date.now() });
        void fetchLocalWeather(point.lat, point.lng).catch(() => {});
        setStatus('Returned to Kigali City.');
        return;
      } catch { /* fall back below */ }
    }
    player.current = { lat: -1.9441, lng: 29.8739, heading: 0, mode: player.current.mode };
    setCoordinates('Rwanda');
    setStatus('Returned to Rwanda center.');
  };

  return (
    <div className={'fixed inset-0 z-[80] bg-[#071019] text-white ' + (open ? '' : 'hidden')}>
      <div ref={host} className="absolute inset-0 touch-none" />
      {weatherReport && (weatherReport.rain > 0.15 || weatherReport.code >= 51 && weatherReport.code <= 82 || weatherReport.code >= 95) && <div aria-hidden="true" className="absolute inset-0 z-[2] pointer-events-none" style={{ backgroundImage: 'repeating-linear-gradient(105deg, transparent 0px, transparent 11px, rgba(190,220,255,.36) 12px, transparent 13px)', backgroundSize: '38px 52px', animation: 'rwanda-rain-fall 420ms linear infinite', opacity: Math.min(0.72, 0.18 + weatherReport.rain * 0.22) }} />}
      {weatherReport && weatherReport.humidity > 82 && <div aria-hidden="true" className="absolute inset-0 z-[1] pointer-events-none" style={{ background: 'linear-gradient(180deg, rgba(205,220,230,.08), rgba(205,220,230,.02) 55%, rgba(205,220,230,.1))', opacity: Math.min(0.42, (weatherReport.humidity - 82) * 0.018) }} />}
      <style>{'@keyframes rwanda-rain-fall { from { background-position: 0 0; } to { background-position: -12px 52px; } }'}</style>
      <div className="absolute inset-0 z-[3] pointer-events-none bg-gradient-to-b from-[#071019]/65 via-transparent to-[#071019]/45" />
      <header className="absolute top-0 inset-x-0 z-10 flex items-start justify-between gap-3 p-3 sm:p-5 pointer-events-none">
        <div className="pointer-events-auto max-w-[min(90vw,420px)] rounded-2xl border border-white/15 bg-[#071019]/85 backdrop-blur-xl px-4 py-3 shadow-2xl">
          <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.24em] text-emerald-300"><Compass className="w-3.5 h-3.5" /> Discover Rwanda</div>
          <div className="mt-1 text-lg sm:text-xl font-bold tracking-tight">The Land of a Thousand Hills</div>
          <div className="mt-1 text-[11px] text-slate-300 flex items-center gap-1.5"><MapPin className="w-3 h-3 text-sky-300" /> {coordinates}</div>
          <div className="mt-1.5 text-[10px] text-slate-400">{status}</div>
        </div>
        <div className="pointer-events-auto flex gap-2">
          <button onClick={() => setCameraView((prev) => (prev === 'follow' ? 'aerial' : 'follow'))} className={'h-10 px-3 rounded-xl border backdrop-blur-xl flex items-center gap-1.5 text-xs font-semibold ' + (cameraView === 'aerial' ? 'border-amber-300/60 bg-amber-400/20 text-amber-100' : 'border-white/15 bg-[#071019]/85 text-slate-100')} title="Toggle aerial drone view"><Layers className="w-4 h-4 text-amber-300" /><span className="hidden sm:inline">{cameraView === 'aerial' ? 'Drone' : 'Chase'}</span></button>
          {MAPS_KEY && <button onClick={() => setStreetViewOpen(true)} className="h-10 px-3 rounded-xl border border-white/15 bg-[#071019]/85 backdrop-blur-xl flex items-center gap-1.5 text-xs font-semibold text-sky-200" title="Open Google Street View here"><Eye className="w-4 h-4 text-sky-300" /><span className="hidden sm:inline">Street View</span></button>}
          <button onClick={locateMe} className="w-10 h-10 rounded-xl border border-white/15 bg-[#071019]/85 backdrop-blur-xl flex items-center justify-center" title="Use my location"><LocateFixed className="w-4 h-4 text-sky-300" /></button>
          <button onClick={() => void returnKigali()} className="w-10 h-10 rounded-xl border border-white/15 bg-[#071019]/85 backdrop-blur-xl flex items-center justify-center" title="Return to Kigali"><RotateCcw className="w-4 h-4 text-emerald-300" /></button>
          <button onClick={onClose} className="w-10 h-10 rounded-xl border border-white/15 bg-[#071019]/85 backdrop-blur-xl flex items-center justify-center" title="Close world"><X className="w-4 h-4" /></button>
        </div>
      </header>

      <button onClick={() => setMobilePanelOpen((value) => !value)} className="md:hidden absolute left-3 top-[112px] z-20 rounded-xl border border-white/15 bg-[#071019]/90 px-3 py-2 text-xs font-semibold text-white shadow-xl backdrop-blur-xl" aria-expanded={mobilePanelOpen} aria-controls="rwanda-world-panel">{mobilePanelOpen ? 'Close explorer panel' : 'Explorer controls'}</button>
      <aside id="rwanda-world-panel" className={'absolute left-3 top-[154px] md:top-[122px] z-10 w-[min(340px,calc(100vw-24px))] max-h-[calc(100dvh-220px)] md:max-h-[calc(100vh-160px)] overflow-y-auto overscroll-contain custom-scroll rounded-2xl border border-white/15 bg-[#071019]/95 backdrop-blur-xl p-3 shadow-2xl ' + (mobilePanelOpen ? 'block' : 'hidden md:block')}>
        <div className="flex items-center justify-between mb-2"><div className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-300">Choose transport</div><span className="text-[9px] text-emerald-300">REAL WORLD</span><button onClick={() => setMobilePanelOpen(false)} className="md:hidden rounded-md px-2 py-1 text-xs text-slate-300" aria-label="Close explorer controls">✕</button></div>
        <div className="grid grid-cols-3 gap-1.5">
          {(['walk', 'run', 'moto', 'car', 'minibus'] as TravelMode[]).map((item) => (
            <button key={item} onClick={() => changeMode(item)} className={'rounded-xl border px-2 py-2 text-[11px] font-semibold flex flex-col items-center gap-1 ' + (mode === item ? 'border-emerald-300 bg-emerald-400/15 text-emerald-100' : 'border-white/10 bg-white/[0.04] text-slate-300')}>
              {item === 'walk' || item === 'run' ? <Footprints className="w-4 h-4" /> : item === 'moto' ? <Bike className="w-4 h-4" /> : <CarFront className="w-4 h-4" />}
              {MODES[item].label}
            </button>
          ))}
        </div>

        <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.045] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-300">Live Rwanda weather</div>
            <span className="text-[9px] text-emerald-300">Open-Meteo · current model estimate</span>
          </div>
          {weatherReport ? <>
            <div className="mt-1 flex items-end justify-between">
              <div className="text-2xl font-bold tracking-tight">{Math.round(weatherReport.temperature)}°C</div>
              <div className="text-right text-[10px] text-slate-300">{weatherLabel(weatherReport.code, weatherReport.rain, weatherReport.cloud)}<br/>Feels like {Math.round(weatherReport.apparent)}°C</div>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-1 text-[9px] text-slate-300">
              <div className="rounded-md bg-black/20 p-1.5">Humidity<br/><b className="text-white">{weatherReport.humidity}%</b></div>
              <div className="rounded-md bg-black/20 p-1.5">Rain<br/><b className="text-white">{weatherReport.precipitation.toFixed(1)} mm</b></div>
              <div className="rounded-md bg-black/20 p-1.5">Wind<br/><b className="text-white">{Math.round(weatherReport.wind)} km/h</b></div>
            </div>
            <div className="mt-1 text-[8px] text-slate-500">Model time {weatherReport.time.replace('T', ' ')} · not a street sensor</div>
          </> : <div className="mt-2 text-[10px] text-slate-400">{weatherError || 'Fetching current weather for your location...'}</div>}
        </div>
        <div className="mt-3 border-t border-white/10 pt-3">
          <div className="mb-2 flex items-center justify-between"><div className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-300">Official admin boundaries</div><span className="text-[9px] text-slate-500">Rwanda-wide · viewport streamed</span></div>
          <div className="grid grid-cols-2 gap-1.5">
            {(Object.keys(ADMIN_LAYERS) as AdminLayerKey[]).map((key) => <button key={key} onClick={() => setAdminVisible((old) => ({ ...old, [key]: !old[key] }))} className={'rounded-lg border px-2 py-1.5 text-[10px] font-semibold ' + (adminVisible[key] ? 'border-emerald-300/40 bg-emerald-400/10 text-emerald-100' : 'border-white/10 bg-white/[0.03] text-slate-400')}>{adminVisible[key] ? '✓ ' : ''}{ADMIN_LAYERS[key].label}</button>)}
          </div>
          <div className="mt-1.5 text-[8px] leading-relaxed text-slate-500">Village polygons are loaded only when zoomed in, keeping mobile rendering responsive. Official counts: 5 provinces · 30 districts · 416 sectors · 2,148 cells · 14,823 villages.</div>
        </div>
        <div className="mt-3 border-t border-white/10 pt-3">
          <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-300 mb-2">Find a real destination</div>
          <div className="flex gap-1.5">
            <input value={destination} onChange={(e) => setDestination(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void findRoute(); }} placeholder="Street, place, town or landmark" className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-xs text-white outline-none focus:border-sky-300" />
            <button onClick={() => void findRoute()} disabled={routeLoading || !destination.trim()} className="rounded-lg bg-sky-500 px-3 text-slate-950 disabled:opacity-50" title="Find route">{routeLoading ? '...' : <Search className="w-4 h-4" />}</button>
          </div>
          {suggestions.length > 0 && (
            <div className="mt-1.5 rounded-lg border border-white/15 bg-[#0b1724] overflow-hidden divide-y divide-white/10">
              {suggestions.map((item) => (
                <button key={item.placeId || item.text} type="button" onClick={() => void handleSelectSuggestion(item)} className="w-full text-left px-2.5 py-2 text-[11px] text-slate-100 hover:bg-sky-500/20 flex items-center gap-1.5">
                  <MapPin className="w-3 h-3 text-sky-300 shrink-0" />
                  <span className="truncate">{item.text}</span>
                </button>
              ))}
            </div>
          )}
          <button onClick={() => setShowDestinations((value) => !value)} className="mt-2 text-[10px] text-sky-300">Explore destinations across all provinces ▾</button>
          {showDestinations && <div className="mt-2 grid grid-cols-2 gap-1">{DESTINATIONS.map((place) => <button key={place} onClick={() => { setDestination(place); setShowDestinations(false); void findRoute(place); }} className="text-left rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 text-[10px] text-slate-200 hover:bg-white/[0.09]">{place.replace(', Rwanda', '')}</button>)}</div>}
          {routeInfo && <div className="mt-2 rounded-lg bg-sky-400/10 border border-sky-300/20 px-2.5 py-2 text-[10px] text-sky-100">{routeInfo}{routeRemaining !== null && isFollowing ? ` · ${distanceLabel(routeRemaining)} left` : ''}</div>}
          {routeElevation && <div className="mt-1.5 rounded-lg bg-emerald-400/10 border border-emerald-300/20 px-2.5 py-1.5 text-[10px] text-emerald-100 flex items-center gap-1.5"><Mountain className="w-3 h-3 text-emerald-300 shrink-0" /> Elevation {Math.round(routeElevation.minM)}–{Math.round(routeElevation.maxM)} m ASL · +{Math.round(routeElevation.gainM)} m climb</div>}
          {(mode === 'walk' || mode === 'run' || mode === 'moto') && <div className="mt-2 text-[9px] leading-relaxed text-amber-200/80">Walking and two-wheeler routes can omit sidewalks or local restrictions. Follow road signs and local safety rules.</div>}
          {isFollowing ? <button onClick={() => { following.current = false; setIsFollowing(false); setStatus('Journey paused.'); }} className="mt-2 w-full rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950 flex items-center justify-center gap-2"><Pause className="w-3.5 h-3.5" /> Pause journey</button> : route.current.length > 1 ? <button onClick={() => { following.current = true; setIsFollowing(true); }} className="mt-2 w-full rounded-lg bg-emerald-400 px-3 py-2 text-xs font-bold text-slate-950 flex items-center justify-center gap-2"><Play className="w-3.5 h-3.5" /> Continue journey</button> : null}
          {MAPS_KEY && (
            <div className="mt-2.5 pt-2.5 border-t border-white/10">
              <button type="button" onClick={() => void scanNearbyRealPlaces()} disabled={scanningPlaces} className="w-full rounded-lg border border-amber-300/35 bg-amber-400/10 hover:bg-amber-400/20 px-3 py-2 text-[11px] font-semibold text-amber-100 flex items-center justify-center gap-1.5 disabled:opacity-50">
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                {scanningPlaces ? 'Scanning real landmarks...' : 'Discover Nearby Real Places'}
              </button>
              {nearbyBeacons.length > 0 && (
                <div className="mt-2 space-y-1 max-h-32 overflow-y-auto custom-scroll">
                  {nearbyBeacons.map((b) => (
                    <button key={b.id} type="button" onClick={() => void routeToTarget({ lat: b.lat, lng: b.lng }, b.name)} className="w-full text-left rounded-md bg-white/[0.04] hover:bg-white/[0.09] px-2 py-1.5 text-[10px] flex items-center justify-between gap-2">
                      <span className="truncate text-slate-100">{b.discovered ? '✓ ' : '◆ '}{b.name}</span>
                      <span className="text-[9px] text-slate-400 shrink-0">{b.category}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        {error && <div className="mt-3 rounded-lg border border-rose-300/25 bg-rose-400/10 px-3 py-2 text-[10px] leading-relaxed text-rose-100">{error}</div>}
        <div className="mt-3 border-t border-white/10 pt-3">
          <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-300 mb-1.5">Discover the five regions</div>
          <div className="grid grid-cols-2 gap-1 text-[10px] text-slate-300">
            <span className="rounded-lg bg-white/[0.05] px-2 py-1.5">Kigali City</span>
            <span className="rounded-lg bg-white/[0.05] px-2 py-1.5">Northern Province</span>
            <span className="rounded-lg bg-white/[0.05] px-2 py-1.5">Southern Province</span>
            <span className="rounded-lg bg-white/[0.05] px-2 py-1.5">Eastern Province</span>
            <span className="rounded-lg bg-white/[0.05] px-2 py-1.5 col-span-2">Western Province</span>
          </div>
        </div>
      </aside>

      <div className="absolute bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-10 w-[min(540px,calc(100vw-24px))] rounded-2xl border border-white/15 bg-[#071019]/92 backdrop-blur-xl px-3 py-2.5 shadow-2xl">
        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-300">
          <span><b className="text-white">{MODES[mode].label}</b> · <b className="font-mono-num text-amber-300">{liveSpeedKmh} km/h</b> · <b className="font-mono-num text-sky-300">{liveHeadingDeg}°</b>{liveElevationM !== null ? <> · <b className="font-mono-num text-emerald-300">{liveElevationM.toLocaleString()} m ASL</b></> : null}</span>
          <span className="hidden sm:inline text-emerald-300">WASD / Arrows</span>
        </div>
        <div className="mt-2 flex items-center justify-center gap-2 md:hidden">
          <button onPointerDown={() => setControl('ArrowLeft', true)} onPointerUp={() => setControl('ArrowLeft', false)} onPointerLeave={() => setControl('ArrowLeft', false)} className="h-11 w-12 rounded-xl border border-white/15 bg-white/10 flex items-center justify-center touch-none"><ArrowLeft className="w-5 h-5" /></button>
          <div className="flex flex-col gap-1">
            <button onPointerDown={() => setControl('ArrowUp', true)} onPointerUp={() => setControl('ArrowUp', false)} onPointerLeave={() => setControl('ArrowUp', false)} className="h-8 w-12 rounded-lg border border-white/15 bg-emerald-400/20 flex items-center justify-center touch-none"><ArrowUp className="w-4 h-4" /></button>
            <button onPointerDown={() => setControl('ArrowDown', true)} onPointerUp={() => setControl('ArrowDown', false)} onPointerLeave={() => setControl('ArrowDown', false)} className="h-8 w-12 rounded-lg border border-white/15 bg-white/10 flex items-center justify-center touch-none"><ArrowDown className="w-4 h-4" /></button>
          </div>
          <button onPointerDown={() => setControl('ArrowRight', true)} onPointerUp={() => setControl('ArrowRight', false)} onPointerLeave={() => setControl('ArrowRight', false)} className="h-11 w-12 rounded-xl border border-white/15 bg-white/10 flex items-center justify-center touch-none"><ArrowRight className="w-5 h-5" /></button>
        </div>
      </div>

      {streetViewOpen && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true" aria-label="Google Street View Preview">
          <div className="w-full max-w-4xl h-[75vh] flex flex-col rounded-2xl border border-white/20 bg-[#08121b] overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
              <div>
                <div className="text-xs font-bold text-sky-300 uppercase tracking-wider">Real Google Street View</div>
                <div className="text-[11px] text-slate-300">{coordinates}</div>
              </div>
              <button type="button" onClick={() => setStreetViewOpen(false)} className="p-2 rounded-lg hover:bg-white/10 text-slate-200" aria-label="Close Street View"><X className="w-5 h-5" /></button>
            </div>
            <div className="relative flex-1 min-h-0">
              <div ref={streetViewHost} className="w-full h-full" />
              {streetViewState === 'loading' && <div className="absolute inset-0 flex items-center justify-center bg-[#08121b]/90 text-xs text-slate-300">Checking real Street View coverage near your location...</div>}
              {streetViewState === 'unavailable' && (
                <div className="absolute inset-0 flex items-center justify-center bg-[#08121b] p-6 text-center">
                  <div className="max-w-sm">
                    <Eye className="w-8 h-8 text-amber-300 mx-auto mb-2" />
                    <div className="text-sm font-semibold text-white">No Street View capture at this spot</div>
                    <p className="text-xs text-slate-400 mt-1">Street View is strongest along major Kigali roads and highways. Try moving onto a main road or searching Kigali City.</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {!ready && <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#071019]/65 pointer-events-none"><div className="rounded-2xl border border-white/15 bg-[#071019]/90 px-5 py-4 text-center shadow-2xl"><div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-emerald-300" /><div className="text-sm font-semibold">Building the real Rwanda world</div><div className="mt-1 text-[11px] text-slate-400">{status}</div></div></div>}
      <div className="absolute bottom-1 right-2 z-10 hidden sm:block text-[9px] text-white/55 pointer-events-none">Google Maps Platform · Rwanda GIS · © OpenStreetMap where shown</div>
    </div>
  );
}
