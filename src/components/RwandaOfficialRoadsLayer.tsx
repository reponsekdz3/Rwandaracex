import { useEffect, useRef } from 'react';
import { useMap } from '@vis.gl/react-google-maps';

type GeoJsonGeometry = {
  type: 'LineString' | 'MultiLineString' | 'Polygon' | 'MultiPolygon';
  coordinates: unknown[];
};

type GeoJsonFeature = {
  geometry?: GeoJsonGeometry | null;
  properties?: Record<string, unknown> | null;
};

type GeoJsonCollection = { features?: GeoJsonFeature[] };
type LatLngLiteral = { lat: number; lng: number };
type OverlayHandle = { setMap(map: unknown): void };
type MapsRuntime = {
  Polyline: new (options: Record<string, unknown>) => OverlayHandle;
  Polygon: new (options: Record<string, unknown>) => OverlayHandle;
};

function getMapsRuntime(): MapsRuntime | null {
  return (window as Window & { google?: { maps?: MapsRuntime } }).google?.maps ?? null;
}

const ROADS_QUERY_URL =
  'https://geodata.rw/server/rest/services/basemap/Road_network/MapServer/0/query';
const DISTRICTS_QUERY_URL =
  'https://gis-server.statistics.gov.rw/server/rest/services/Hosted/District_Boundary_2022/FeatureServer/0/query';

const roadCache = new Map<string, GeoJsonCollection>();
let districtRequest: Promise<GeoJsonCollection> | null = null;

function asLatLngPath(coordinates: unknown[]): LatLngLiteral[] {
  return coordinates
    .filter((point): point is number[] => Array.isArray(point) && point.length >= 2)
    .map(([lng, lat]) => ({ lat, lng }));
}

async function requestGeoJson(url: string, params: URLSearchParams, signal: AbortSignal): Promise<GeoJsonCollection> {
  const response = await fetch(`${url}?${params.toString()}`, {
    signal,
    headers: { Accept: 'application/geo+json, application/json' },
  });
  if (!response.ok) throw new Error(`Rwanda GIS request failed (${response.status})`);
  const payload = (await response.json()) as GeoJsonCollection & { error?: { message?: string } };
  if (payload.error) throw new Error(payload.error.message ?? 'Rwanda GIS service returned an error');
  if (!Array.isArray(payload.features)) throw new Error('Rwanda GIS response did not contain GeoJSON features');
  return payload;
}

async function loadDistricts(signal: AbortSignal): Promise<GeoJsonCollection> {
  if (!districtRequest) {
    const params = new URLSearchParams({
      where: '1=1',
      outFields: '*',
      returnGeometry: 'true',
      outSR: '4326',
      f: 'geojson',
      resultRecordCount: '100',
    });
    districtRequest = requestGeoJson(DISTRICTS_QUERY_URL, params, signal).catch((error) => {
      districtRequest = null;
      throw error;
    });
  }
  return districtRequest;
}

function roadStyle(type: unknown, zoom: number): { color: string; weight: number; zIndex: number } {
  const value = String(type ?? '').toLowerCase();
  if (value.includes('national')) return { color: '#fbbf24', weight: zoom >= 13 ? 4 : 3, zIndex: 4 };
  if (value.includes('class1')) return { color: '#f8fafc', weight: zoom >= 13 ? 3 : 2, zIndex: 3 };
  if (value.includes('class2')) return { color: '#cbd5e1', weight: zoom >= 13 ? 2.4 : 1.5, zIndex: 2 };
  return { color: '#94a3b8', weight: zoom >= 14 ? 1.8 : 1, zIndex: 1 };
}

/**
 * Adds real Rwanda GIS road and administrative boundary features to the atlas.
 * Roads are requested for the visible map extent, not downloaded country-wide.
 * District geometry is the official NISR 2022 census boundary layer.
 */
export function RwandaOfficialRoadsLayer() {
  const map = useMap();
  const roadOverlaysRef = useRef<OverlayHandle[]>([]);
  const districtOverlaysRef = useRef<OverlayHandle[]>([]);

  useEffect(() => {
    const maps = getMapsRuntime();
    if (!map || !maps) return;
    let disposed = false;
    let activeController: AbortController | null = null;

    const clearRoads = () => {
      roadOverlaysRef.current.forEach((overlay) => overlay.setMap(null));
      roadOverlaysRef.current = [];
    };

    const clearDistricts = () => {
      districtOverlaysRef.current.forEach((overlay) => overlay.setMap(null));
      districtOverlaysRef.current = [];
    };

    const drawDistricts = (collection: GeoJsonCollection) => {
      if (disposed) return;
      clearDistricts();
      for (const feature of collection.features ?? []) {
        const geometry = feature.geometry;
        if (!geometry) continue;
        const polygons =
          geometry.type === 'Polygon'
            ? [geometry.coordinates as unknown[][]]
            : geometry.type === 'MultiPolygon'
              ? (geometry.coordinates as unknown[][][])
              : [];
        for (const polygon of polygons) {
          const paths = polygon
            .map((ring) => asLatLngPath(ring))
            .filter((ring) => ring.length >= 4);
          if (paths.length === 0) continue;
          const outline = new maps.Polygon({
            map,
            paths,
            strokeColor: '#38bdf8',
            strokeOpacity: 0.72,
            strokeWeight: 1.35,
            fillColor: '#0ea5e9',
            fillOpacity: 0.025,
            clickable: false,
            zIndex: 1,
          });
          districtOverlaysRef.current.push(outline);
        }
      }
    };

    const syncDistricts = async (signal: AbortSignal) => {
      try {
        const data = await loadDistricts(signal);
        drawDistricts(data);
      } catch (error) {
        if (!disposed && !(error instanceof DOMException && error.name === 'AbortError')) {
          console.warn('[Rwanda GIS] District boundary layer unavailable:', error);
        }
      }
    };

    const syncRoads = async () => {
      activeController?.abort();
      activeController = new AbortController();
      const signal = activeController.signal;
      const zoom = map.getZoom() ?? 8;
      const bounds = map.getBounds();
      if (!bounds || zoom < 8) {
        clearRoads();
        return;
      }

      const box = bounds.toJSON();
      const west = Number(box.west.toFixed(3));
      const south = Number(box.south.toFixed(3));
      const east = Number(box.east.toFixed(3));
      const north = Number(box.north.toFixed(3));
      const cacheKey = [west, south, east, north].join(',');
      let collection = roadCache.get(cacheKey);

      try {
        if (!collection) {
          const params = new URLSearchParams({
            where: '1=1',
            outFields: 'type,road_no,district,class,status',
            returnGeometry: 'true',
            outSR: '4326',
            inSR: '4326',
            geometry: `${west},${south},${east},${north}`,
            geometryType: 'esriGeometryEnvelope',
            spatialRel: 'esriSpatialRelIntersects',
            resultRecordCount: '1500',
            f: 'geojson',
          });
          collection = await requestGeoJson(ROADS_QUERY_URL, params, signal);
          if (disposed || signal.aborted) return;
          roadCache.set(cacheKey, collection);
          if (roadCache.size > 28) roadCache.delete(roadCache.keys().next().value as string);
        }

        if (disposed || signal.aborted) return;
        clearRoads();
        for (const feature of collection.features ?? []) {
          const geometry = feature.geometry;
          if (!geometry) continue;
          const lines =
            geometry.type === 'LineString'
              ? [geometry.coordinates]
              : geometry.type === 'MultiLineString'
                ? geometry.coordinates
                : [];
          const style = roadStyle(feature.properties?.type, zoom);
          for (const line of lines) {
            const path = asLatLngPath(line as unknown[]);
            if (path.length < 2) continue;
            const road = new maps.Polyline({
              map,
              path,
              strokeColor: style.color,
              strokeOpacity: 0.88,
              strokeWeight: style.weight,
              clickable: false,
              zIndex: style.zIndex,
              geodesic: false,
            });
            roadOverlaysRef.current.push(road);
          }
        }
      } catch (error) {
        if (!disposed && !(error instanceof DOMException && error.name === 'AbortError')) {
          console.warn('[Rwanda GIS] Road network layer unavailable:', error);
        }
      }
    };

    const controller = new AbortController();
    void syncDistricts(controller.signal);
    void syncRoads();
    const idleListener = map.addListener('idle', () => void syncRoads());

    return () => {
      disposed = true;
      controller.abort();
      activeController?.abort();
      idleListener.remove();
      clearRoads();
      clearDistricts();
    };
  }, [map]);

  return null;
}
