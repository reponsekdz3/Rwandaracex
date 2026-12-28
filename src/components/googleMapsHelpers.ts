// Shared Google Maps Platform helpers (zero legacy APIs, quota-safe 30-day cache)

export const GMP_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30-day ToS cache limit
export const GMP_ATTRIBUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface WorldLaunchTarget {
  lat: number;
  lng: number;
  label?: string;
}

export function isQuotaError(err: unknown): boolean {
  const msg = String(err ?? '');
  return (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('OverQuotaMapError') ||
    msg.includes('QuotaExceededError') ||
    msg.includes('429')
  );
}

export function reportIfQuotaError(err: unknown): boolean {
  if (isQuotaError(err)) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    return true;
  }
  return false;
}

export function readCachedJson<T extends { fetchedAt?: number }>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as T;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.fetchedAt === 'number' && Date.now() - parsed.fetchedAt > GMP_CACHE_MAX_AGE_MS) {
      window.localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeCachedJson<T extends { fetchedAt: number }>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export function latLngValue(pt: unknown): GeoPoint | null {
  if (!pt || typeof pt !== 'object') return null;
  const candidate = pt as { lat?: number | (() => number); lng?: number | (() => number) };
  const lat = typeof candidate.lat === 'function' ? candidate.lat() : Number(candidate.lat);
  const lng = typeof candidate.lng === 'function' ? candidate.lng() : Number(candidate.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

let mapsScriptPromise: Promise<any> | null = null;

/**
 * Safely loads the modern Google Maps JS API (weekly channel, RW/en) and reuses
 * any already-loaded instance (e.g., from @vis.gl/react-google-maps).
 * Never calls legacy Geocoder, DirectionsService, or PlacesService.
 */
export function loadGoogleMapsRuntime(apiKey: string): Promise<any> {
  const existing = (window as any).google?.maps;
  if (existing?.importLibrary) {
    return Promise.resolve(existing);
  }
  if (mapsScriptPromise) return mapsScriptPromise;

  mapsScriptPromise = new Promise((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src*="maps.googleapis.com/maps/api/js"]'
    );
    if (existingScript) {
      const checkTimer = window.setInterval(() => {
        const maps = (window as any).google?.maps;
        if (maps?.importLibrary) {
          window.clearInterval(checkTimer);
          resolve(maps);
        }
      }, 120);
      window.setTimeout(() => {
        window.clearInterval(checkTimer);
        const maps = (window as any).google?.maps;
        if (maps?.importLibrary) resolve(maps);
        else {
          mapsScriptPromise = null;
          reject(new Error('Google Maps JavaScript API timed out while loading.'));
        }
      }, 12000);
      return;
    }

    const callbackName = '__discoverRwandaGmpReady';
    (window as any)[callbackName] = () => {
      const loaded = (window as any).google?.maps;
      delete (window as any)[callbackName];
      if (loaded?.importLibrary) resolve(loaded);
      else {
        mapsScriptPromise = null;
        reject(new Error('Google Maps did not initialize.'));
      }
    };

    const script = document.createElement('script');
    script.async = true;
    script.defer = true;
    script.src =
      'https://maps.googleapis.com/maps/api/js?key=' +
      encodeURIComponent(apiKey) +
      '&libraries=places,routes,elevation,streetView&v=weekly&language=en&region=RW&callback=' +
      callbackName;
    script.onerror = () => {
      delete (window as any)[callbackName];
      mapsScriptPromise = null;
      reject(new Error('Google Maps could not load. Check your API key and enabled APIs.'));
    };
    document.head.appendChild(script);
  });

  return mapsScriptPromise;
}
