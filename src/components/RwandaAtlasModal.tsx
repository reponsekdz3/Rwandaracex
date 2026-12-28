import { useEffect, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { Compass, Eye, Layers, MapPin, Navigation, Search, X } from 'lucide-react';
import { TRACKS } from '../game/data';
import { RwandaOfficialRoadsLayer } from './RwandaOfficialRoadsLayer';
import { ElevationGrid, TrackDef, TrackId } from '../game/types';
import {
  GMP_ATTRIBUTION_ID,
  GMP_CACHE_MAX_AGE_MS,
  WorldLaunchTarget,
  latLngValue,
  readCachedJson,
  reportIfQuotaError,
  writeCachedJson,
} from './googleMapsHelpers';

interface RwandaAtlasModalProps {
  open: boolean;
  currentTrackId: TrackId;
  onClose: () => void;
  onSelectTrack: (trackId: TrackId, mode: 'race' | 'explore') => void;
  onElevationSynced?: (grid: ElevationGrid) => void;
  onExploreWorld?: (target?: WorldLaunchTarget) => void;
}

interface NearbyLandmarkItem {
  name: string;
  category: string;
}

const ELEV_CACHE_PREFIX = 'rwanda_racing_x_elev_';
const LANDMARK_CACHE_PREFIX = 'rwanda_racing_x_landmarks_';
const TRACK_PLACES_CACHE_KEY = 'rwanda_atlas_places_v1';

export function loadCachedElevationGrid(trackId: TrackId): ElevationGrid | null {
  try {
    const raw = window.localStorage.getItem(`${ELEV_CACHE_PREFIX}${trackId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ElevationGrid;
    if (
      parsed &&
      parsed.source === 'google_elevation' &&
      parsed.trackId === trackId &&
      Array.isArray(parsed.samplesM) &&
      parsed.samplesM.length === parsed.cols * parsed.rows
    ) {
      if (typeof parsed.fetchedAt === 'number' && Date.now() - parsed.fetchedAt > GMP_CACHE_MAX_AGE_MS) {
        window.localStorage.removeItem(`${ELEV_CACHE_PREFIX}${trackId}`);
        return null;
      }
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function saveCachedElevationGrid(grid: ElevationGrid): void {
  try {
    window.localStorage.setItem(`${ELEV_CACHE_PREFIX}${grid.trackId}`, JSON.stringify(grid));
  } catch {
    // ignore storage quota errors
  }
}

function loadCachedLandmarks(trackId: TrackId): NearbyLandmarkItem[] {
  try {
    const raw = window.localStorage.getItem(`${LANDMARK_CACHE_PREFIX}${trackId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as NearbyLandmarkItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCachedLandmarks(trackId: TrackId, items: NearbyLandmarkItem[]): void {
  try {
    window.localStorage.setItem(`${LANDMARK_CACHE_PREFIX}${trackId}`, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

interface ResolvedLocation {
  lat: number;
  lng: number;
  displayName: string;
}

interface RouteSummary {
  distanceKm: string;
  durationMin: number;
}

// Rwanda country bounding center (geographic region center only, not place records)
const RWANDA_OVERVIEW_CENTER = { lat: -1.9403, lng: 29.8739 };
const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) ?? '';

interface LatLngLiteral {
  lat: number;
  lng: number;
}

interface PolylineHandle {
  setOptions: (opts: { strokeColor: string; strokeWeight: number }) => void;
  setMap: (map: unknown) => void;
}

function DestinationMarker({
  track,
  position,
  selected,
  onSelect,
  onLaunch,
}: {
  track: TrackDef;
  position: LatLngLiteral;
  selected: boolean;
  onSelect: () => void;
  onLaunch: (mode: 'race' | 'explore') => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={position}
        title={track.name}
        onClick={onSelect}
      >
        <Pin
          background={selected ? '#f59e0b' : '#0284c7'}
          borderColor={selected ? '#fffbeb' : '#e0f2fe'}
          glyphColor="#0f172a"
          scale={selected ? 1.25 : 1.0}
        />
      </AdvancedMarker>
      {selected && marker && (
        <InfoWindow anchor={marker} maxWidth={250} onCloseClick={onSelect}>
          <div className="text-slate-900 p-1">
            <div className="font-bold text-sm">{track.name}</div>
            <div className="text-xs text-slate-600 mb-2">
              {track.region} · {track.difficulty}
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => onLaunch('race')}
                className="px-2.5 py-1 text-xs font-semibold bg-amber-500 text-slate-950 rounded hover:bg-amber-400 cursor-pointer"
              >
                Race
              </button>
              <button
                type="button"
                onClick={() => onLaunch('explore')}
                className="px-2.5 py-1 text-xs font-semibold bg-slate-900 text-white rounded hover:bg-slate-800 cursor-pointer"
              >
                Explore
              </button>
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

/**
 * Resolves real Rwanda destination coordinates via Places API (New) and computes
 * live driving routes via Routes API (Route.computeRoutes).
 */
function RwandaMapContent({
  selectedTrack,
  customTarget,
  onSelectTrackId,
  onLaunch,
  onRouteUpdate,
  syncRequestNonce,
  onSyncStateChange,
  onElevationSynced,
  onLandmarksLoaded,
  onResolvedLocationChange,
}: {
  selectedTrack: TrackDef;
  customTarget: WorldLaunchTarget | null;
  onSelectTrackId: (id: TrackId) => void;
  onLaunch: (trackId: TrackId, mode: 'race' | 'explore') => void;
  onRouteUpdate: (summary: RouteSummary | null, err: string | null) => void;
  syncRequestNonce: number;
  onSyncStateChange: (state: { loading: boolean; message: string | null; grid: ElevationGrid | null }) => void;
  onElevationSynced?: (grid: ElevationGrid) => void;
  onLandmarksLoaded: (trackId: TrackId, items: NearbyLandmarkItem[]) => void;
  onResolvedLocationChange: (loc: WorldLaunchTarget | null) => void;
}) {
  const map = useMap();
  const placesLib = useMapsLibrary('places');
  const routesLib = useMapsLibrary('routes');
  const elevationLib = useMapsLibrary('elevation');

  const [resolved, setResolved] = useState<Record<string, ResolvedLocation>>(() => {
    const cached = readCachedJson<{ locations: Record<string, ResolvedLocation>; fetchedAt: number }>(TRACK_PLACES_CACHE_KEY);
    return cached?.locations ?? {};
  });
  const fetchedPlacesRef = useRef(false);
  const polylinesRef = useRef<PolylineHandle[]>([]);
  const lastRouteKeyRef = useRef<string | null>(null);
  const lastSyncNonceRef = useRef(0);
  const onRouteUpdateRef = useRef(onRouteUpdate);
  const onSyncStateChangeRef = useRef(onSyncStateChange);
  const onElevationSyncedRef = useRef(onElevationSynced);
  const onLandmarksLoadedRef = useRef(onLandmarksLoaded);
  const onResolvedLocationChangeRef = useRef(onResolvedLocationChange);

  useEffect(() => {
    onRouteUpdateRef.current = onRouteUpdate;
    onSyncStateChangeRef.current = onSyncStateChange;
    onElevationSyncedRef.current = onElevationSynced;
    onLandmarksLoadedRef.current = onLandmarksLoaded;
    onResolvedLocationChangeRef.current = onResolvedLocationChange;
  });

  // Resolve real Rwanda place coordinates via Places API (New) once per 30 days
  useEffect(() => {
    if (!placesLib || fetchedPlacesRef.current) return;
    const missingTracks = TRACKS.filter((t) => !resolved[t.id]);
    if (missingTracks.length === 0) {
      fetchedPlacesRef.current = true;
      return;
    }
    fetchedPlacesRef.current = true;
    let cancelled = false;

    const loadAll = async () => {
      const next: Record<string, ResolvedLocation> = { ...resolved };
      let changed = false;
      await Promise.all(
        missingTracks.map(async (track) => {
          try {
            const { places } = await placesLib.Place.searchByText({
              textQuery: track.searchQuery,
              fields: ['displayName', 'location'],
              maxResultCount: 1,
            });
            const p = places?.[0];
            const pt = latLngValue(p?.location);
            if (pt) {
              next[track.id] = {
                lat: pt.lat,
                lng: pt.lng,
                displayName: p.displayName ?? track.name,
              };
              changed = true;
            }
          } catch (err: unknown) {
            reportIfQuotaError(err);
          }
        })
      );
      if (changed) {
        writeCachedJson(TRACK_PLACES_CACHE_KEY, { locations: next, fetchedAt: Date.now() });
      }
      if (!cancelled) {
        setResolved(next);
      }
    };
    loadAll();

    return () => {
      cancelled = true;
    };
  }, [placesLib]);

  const originLoc = resolved['kigali_sprint'];
  const activeDestLoc = customTarget
    ? { lat: customTarget.lat, lng: customTarget.lng, displayName: customTarget.label ?? 'Selected place' }
    : resolved[selectedTrack.id];
  const originKey = originLoc ? `${originLoc.lat},${originLoc.lng}` : '';
  const destKey = activeDestLoc ? `${activeDestLoc.lat},${activeDestLoc.lng}` : '';

  useEffect(() => {
    if (activeDestLoc) {
      onResolvedLocationChangeRef.current({
        lat: activeDestLoc.lat,
        lng: activeDestLoc.lng,
        label: activeDestLoc.displayName,
      });
    } else {
      onResolvedLocationChangeRef.current(null);
    }
  }, [activeDestLoc?.lat, activeDestLoc?.lng, activeDestLoc?.displayName]);

  // Compute real driving route from Kigali to selected province destination
  useEffect(() => {
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    if (!map || !routesLib || !originKey || !destKey) {
      return;
    }

    if (selectedTrack.id === 'kigali_sprint' && !customTarget) {
      map.panTo({ lat: originLoc.lat, lng: originLoc.lng });
      map.setZoom(13);
      onRouteUpdateRef.current(null, null);
      lastRouteKeyRef.current = 'kigali';
      return;
    }

    const requestKey = `${originKey}->${destKey}`;
    if (lastRouteKeyRef.current === requestKey) return;

    let cancelled = false;
    routesLib.Route.computeRoutes({
      origin: { lat: originLoc.lat, lng: originLoc.lng },
      destination: { lat: activeDestLoc.lat, lng: activeDestLoc.lng },
      travelMode: 'DRIVING',
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
    })
      .then(({ routes }: { routes?: Array<{ createPolylines: () => PolylineHandle[]; viewport?: unknown; distanceMeters?: number; durationMillis?: number }> }) => {
        if (cancelled) return;
        lastRouteKeyRef.current = requestKey;
        const primary = routes?.[0];
        if (!primary) {
          onRouteUpdateRef.current(null, 'No driving route found between these destinations.');
          return;
        }
        const polys = primary.createPolylines();
        polys.forEach((poly: PolylineHandle) => {
          poly.setOptions({ strokeColor: '#f59e0b', strokeWeight: 5 });
          poly.setMap(map);
        });
        polylinesRef.current = polys;
        if (primary.viewport) {
          map.fitBounds(primary.viewport as Parameters<typeof map.fitBounds>[0]);
        }
        onRouteUpdateRef.current(
          {
            distanceKm: ((primary.distanceMeters ?? 0) / 1000).toFixed(1),
            durationMin: Math.round((primary.durationMillis ?? 0) / 60000),
          },
          null
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        lastRouteKeyRef.current = requestKey;
        const msg = String(err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT') || msg.includes('429')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onRouteUpdateRef.current(null, 'Live route preview is temporarily unavailable.');
      });

    return () => {
      cancelled = true;
    };
  }, [map, routesLib, originKey, destKey, selectedTrack.id, customTarget]);

  // On-demand Google Elevation API 10x10 grid + real nearby landmarks sync
  useEffect(() => {
    if (syncRequestNonce === 0 || syncRequestNonce === lastSyncNonceRef.current) return;
    lastSyncNonceRef.current = syncRequestNonce;

    const targetLoc = resolved[selectedTrack.id];
    if (!targetLoc) {
      onSyncStateChangeRef.current({
        loading: false,
        message: 'Waiting for destination coordinates from Google Maps...',
        grid: loadCachedElevationGrid(selectedTrack.id),
      });
      return;
    }

    const cachedGrid = loadCachedElevationGrid(selectedTrack.id);
    const cachedLandmarks = loadCachedLandmarks(selectedTrack.id);
    if (cachedGrid) {
      onElevationSyncedRef.current?.(cachedGrid);
      if (cachedLandmarks.length > 0) {
        onLandmarksLoadedRef.current(selectedTrack.id, cachedLandmarks);
      }
      onSyncStateChangeRef.current({
        loading: false,
        message: `Synced ${Math.round(cachedGrid.minElevM).toLocaleString()}–${Math.round(cachedGrid.maxElevM).toLocaleString()} m ASL (cached)`,
        grid: cachedGrid,
      });
      return;
    }

    let cancelled = false;
    onSyncStateChangeRef.current({ loading: true, message: 'Fetching terrain elevations & landmarks...', grid: null });

    const runSync = async () => {
      let syncedGrid: ElevationGrid | null = null;
      let elevError: string | null = null;

      if (elevationLib?.ElevationService) {
        try {
          const cols = 10;
          const rows = 10;
          const spanDeg = selectedTrack.biome === 'volcano' ? 0.08 : 0.06;
          const locations: LatLngLiteral[] = [];
          for (let r = 0; r < rows; r++) {
            const lat = targetLoc.lat + ((r / (rows - 1)) - 0.5) * spanDeg;
            for (let c = 0; c < cols; c++) {
              const lng = targetLoc.lng + ((c / (cols - 1)) - 0.5) * spanDeg;
              locations.push({ lat, lng });
            }
          }
          const service = new elevationLib.ElevationService();
          const response = await service.getElevationForLocations({ locations });
          const results = response?.results ?? [];
          if (results.length === cols * rows) {
            const rawElevs = results.map((res: { elevation: number }) => res.elevation);
            let minElevM = Infinity;
            let maxElevM = -Infinity;
            for (const e of rawElevs) {
              if (e < minElevM) minElevM = e;
              if (e > maxElevM) maxElevM = e;
            }
            const centerIdx = Math.floor(rows / 2) * cols + Math.floor(cols / 2);
            const centerElevM = rawElevs[centerIdx] ?? (minElevM + maxElevM) * 0.5;
            const samplesM = rawElevs.map((e: number) => e - centerElevM);
            syncedGrid = {
              trackId: selectedTrack.id,
              cols,
              rows,
              minElevM,
              maxElevM,
              centerElevM,
              samplesM,
              source: 'google_elevation',
              fetchedAt: Date.now(),
            };
            saveCachedElevationGrid(syncedGrid);
            if (!cancelled) {
              onElevationSyncedRef.current?.(syncedGrid);
            }
          } else {
            elevError = 'Incomplete elevation grid returned.';
          }
        } catch (err: unknown) {
          const msg = String(err);
          if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT') || msg.includes('429')) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
            elevError = 'Elevation quota reached; using sculpted terrain.';
          } else {
            elevError = 'Elevation API unavailable on this key; using sculpted terrain.';
          }
        }
      } else {
        elevError = 'Elevation service unavailable; using sculpted terrain.';
      }

      if (placesLib?.Place?.searchNearby) {
        try {
          const { places } = await placesLib.Place.searchNearby({
            locationRestriction: {
              center: { lat: targetLoc.lat, lng: targetLoc.lng },
              radius: 4000,
            },
            fields: ['displayName', 'primaryTypeDisplayName'],
            maxResultCount: 6,
          });
          if (!cancelled && Array.isArray(places)) {
            const items: NearbyLandmarkItem[] = places
              .map((p: { displayName?: string; primaryTypeDisplayName?: string }) => ({
                name: p.displayName ?? '',
                category: p.primaryTypeDisplayName ?? 'Landmark',
              }))
              .filter((item) => item.name.length > 0);
            if (items.length > 0) {
              saveCachedLandmarks(selectedTrack.id, items);
              onLandmarksLoadedRef.current(selectedTrack.id, items);
            }
          }
        } catch (err: unknown) {
          const msg = String(err);
          if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT') || msg.includes('429')) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
        }
      }

      if (!cancelled) {
        if (syncedGrid) {
          onSyncStateChangeRef.current({
            loading: false,
            message: `Synced ${Math.round(syncedGrid.minElevM).toLocaleString()}–${Math.round(syncedGrid.maxElevM).toLocaleString()} m ASL`,
            grid: syncedGrid,
          });
        } else {
          onSyncStateChangeRef.current({
            loading: false,
            message: elevError,
            grid: null,
          });
        }
      }
    };

    runSync();
    return () => {
      cancelled = true;
    };
  }, [syncRequestNonce, elevationLib, placesLib, resolved, selectedTrack.id, selectedTrack.biome]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return (
    <>
      {TRACKS.map((track) => {
        const loc = resolved[track.id];
        if (!loc) return null;
        return (
          <DestinationMarker
            key={track.id}
            track={track}
            position={{ lat: loc.lat, lng: loc.lng }}
            selected={!customTarget && selectedTrack.id === track.id}
            onSelect={() => onSelectTrackId(track.id)}
            onLaunch={(mode) => onLaunch(track.id, mode)}
          />
        );
      })}
      {customTarget && (
        <AdvancedMarker position={{ lat: customTarget.lat, lng: customTarget.lng }} title={customTarget.label ?? 'Selected place'}>
          <Pin background="#10b981" borderColor="#ecfdf5" glyphColor="#022c22" scale={1.3} />
        </AdvancedMarker>
      )}
    </>
  );
}

/**
 * Live Places API (New) search bar inside the Atlas modal (debounced, session-token reused).
 */
function AtlasPlaceSearch({
  onSelect,
}: {
  onSelect: (target: WorldLaunchTarget) => void;
}) {
  const placesLib = useMapsLibrary('places');
  const map = useMap();
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<Array<{ id: string; text: string; suggestion: any }>>([]);
  const tokenRef = useRef<any>(null);

  useEffect(() => {
    if (!placesLib?.AutocompleteSuggestion) return;
    const trimmed = query.trim();
    if (trimmed.length < 3) {
      setItems([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        if (!tokenRef.current) tokenRef.current = new placesLib.AutocompleteSessionToken();
        const res = await placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: trimmed,
          sessionToken: tokenRef.current,
          includedRegionCodes: ['rw'],
          language: 'en',
          region: 'RW',
        });
        if (cancelled) return;
        setItems(
          (res?.suggestions ?? [])
            .filter((s: any) => s?.placePrediction)
            .slice(0, 5)
            .map((s: any) => ({
              id: s.placePrediction.placeId || s.placePrediction.text?.text || '',
              text: s.placePrediction.text?.text || '',
              suggestion: s,
            }))
        );
      } catch (err) {
        if (!cancelled) {
          reportIfQuotaError(err);
          setItems([]);
        }
      }
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [placesLib, query]);

  const pick = async (item: { id: string; text: string; suggestion: any }) => {
    try {
      const place = item.suggestion.placePrediction.toPlace();
      await place.fetchFields({ fields: ['displayName', 'location', 'viewport'] });
      tokenRef.current = null;
      const pt = latLngValue(place.location);
      setItems([]);
      setQuery(place.displayName || item.text);
      if (pt) {
        onSelect({ lat: pt.lat, lng: pt.lng, label: place.displayName || item.text });
        if (map) {
          map.panTo(pt);
          map.setZoom(14);
        }
      }
    } catch (err) {
      tokenRef.current = null;
      reportIfQuotaError(err);
    }
  };

  return (
    <div className="absolute top-3 left-3 z-10 w-[min(320px,calc(100%-24px))]">
      <div className="flex items-center gap-2 rounded-lg border border-white/20 bg-[#07111d]/92 px-3 py-2 shadow-xl backdrop-blur-md">
        <Search className="w-3.5 h-3.5 text-amber-300 shrink-0" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search any real Rwanda place..."
          className="w-full bg-transparent text-xs text-white outline-none placeholder:text-slate-400"
        />
        {query && (
          <button
            type="button"
            onClick={() => { setQuery(''); setItems([]); }}
            className="text-slate-400 hover:text-white cursor-pointer"
            aria-label="Clear search"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {items.length > 0 && (
        <div className="mt-1 rounded-lg border border-white/15 bg-[#07111d]/95 overflow-hidden divide-y divide-white/10 shadow-xl">
          {items.map((item) => (
            <button
              key={item.id || item.text}
              type="button"
              onClick={() => void pick(item)}
              className="w-full text-left px-3 py-2 text-[11px] text-slate-100 hover:bg-amber-500/20 flex items-center gap-1.5 cursor-pointer"
            >
              <MapPin className="w-3 h-3 text-amber-300 shrink-0" />
              <span className="truncate">{item.text}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Interactive Google Street View preview inside the Atlas modal.
 */
function AtlasStreetViewPane({
  target,
  onClose,
}: {
  target: WorldLaunchTarget;
  onClose: () => void;
}) {
  const svLib = useMapsLibrary('streetView');
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'unavailable'>('loading');

  useEffect(() => {
    if (!svLib || !hostRef.current) return;
    let cancelled = false;
    setState('loading');
    const svc = new svLib.StreetViewService();
    svc.getPanorama({
      location: { lat: target.lat, lng: target.lng },
      radius: 2500,
      source: svLib.StreetViewSource?.OUTDOOR ?? 'outdoor',
    })
      .then((res: any) => {
        if (cancelled || !hostRef.current) return;
        const pos = latLngValue(res?.data?.location?.latLng);
        if (!pos) {
          setState('unavailable');
          return;
        }
        new svLib.StreetViewPanorama(hostRef.current, {
          position: pos,
          pov: { heading: 0, pitch: 2 },
          zoom: 1,
          addressControl: true,
          linksControl: true,
          fullscreenControl: false,
        });
        setState('ready');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        reportIfQuotaError(err);
        setState('unavailable');
      });
    return () => {
      cancelled = true;
    };
  }, [svLib, target.lat, target.lng]);

  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-[#08121b]">
      <div className="flex items-center justify-between px-4 py-2 border-b border-white/10">
        <div className="text-xs font-semibold text-sky-300 flex items-center gap-1.5">
          <Eye className="w-3.5 h-3.5" /> Street View · {target.label ?? 'Rwanda'}
        </div>
        <button type="button" onClick={onClose} className="p-1.5 rounded hover:bg-white/10 text-slate-300 cursor-pointer" aria-label="Close Street View">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="relative flex-1 min-h-0">
        <div ref={hostRef} className="w-full h-full" />
        {state === 'loading' && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#08121b]/90 text-xs text-slate-300">
            Checking real Street View imagery...
          </div>
        )}
        {state === 'unavailable' && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#08121b] p-6 text-center">
            <div>
              <Eye className="w-8 h-8 text-amber-300 mx-auto mb-2" />
              <div className="text-sm font-semibold text-white">No Street View capture nearby</div>
              <p className="text-xs text-slate-400 mt-1">Street View is available mainly along key Kigali roads and highways.</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function RwandaAtlasModal({
  open,
  currentTrackId,
  onClose,
  onSelectTrack,
  onElevationSynced,
  onExploreWorld,
}: RwandaAtlasModalProps) {
  const [selectedId, setSelectedId] = useState<TrackId>(currentTrackId);
  const [customTarget, setCustomTarget] = useState<WorldLaunchTarget | null>(null);
  const [resolvedTarget, setResolvedTarget] = useState<WorldLaunchTarget | null>(null);
  const [streetViewOpen, setStreetViewOpen] = useState(false);
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [mapTypeId, setMapTypeId] = useState<'hybrid' | 'roadmap' | 'terrain'>('hybrid');
  const [syncRequestNonce, setSyncRequestNonce] = useState(0);
  const [syncLoading, setSyncLoading] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncedGrid, setSyncedGrid] = useState<ElevationGrid | null>(null);
  const [landmarksByTrack, setLandmarksByTrack] = useState<Partial<Record<TrackId, NearbyLandmarkItem[]>>>({});

  useEffect(() => {
    if (open) setSelectedId(currentTrackId);
  }, [open, currentTrackId]);

  useEffect(() => {
    const cached = loadCachedElevationGrid(selectedId);
    setSyncedGrid(cached);
    setSyncMessage(
      cached
        ? `Synced ${Math.round(cached.minElevM).toLocaleString()}–${Math.round(cached.maxElevM).toLocaleString()} m ASL (cached)`
        : null
    );
    const cachedLm = loadCachedLandmarks(selectedId);
    if (cachedLm.length > 0) {
      setLandmarksByTrack((prev) => ({ ...prev, [selectedId]: cachedLm }));
    }
  }, [selectedId]);

  if (!open) return null;

  const activeLandmarks = landmarksByTrack[selectedId] ?? [];

  const selectedTrack = TRACKS.find((t) => t.id === selectedId) ?? TRACKS[0];

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/75"
      role="dialog"
      aria-modal="true"
      aria-label="Rwanda Google Maps Atlas"
    >
      <div className="w-full max-w-6xl h-[86vh] flex flex-col bg-[#0c141c] border border-white/15 rounded-xl overflow-hidden shadow-2xl">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-white/10">
          <div>
            <h2 className="font-display text-xl font-bold text-white tracking-wide">
              Rwanda Route Atlas
            </h2>
            <p className="text-xs text-slate-400">
              Select Kigali or any province destination powered by Google Maps
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="hidden sm:flex items-center bg-black/40 p-0.5 rounded-lg border border-white/10">
              {(['hybrid', 'terrain', 'roadmap'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setMapTypeId(mode)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize cursor-pointer whitespace-nowrap ${
                    mapTypeId === mode
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Rwanda Atlas"
              className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Main split: Destination selector + live Google Map */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          <aside className="w-full md:w-80 shrink-0 border-b md:border-b-0 md:border-r border-white/10 overflow-y-auto custom-scroll p-3 space-y-2 max-h-56 md:max-h-none">
            {TRACKS.map((track) => {
              const active = track.id === selectedId;
              return (
                <button
                  key={track.id}
                  type="button"
                  onClick={() => { setCustomTarget(null); setStreetViewOpen(false); setSelectedId(track.id); }}
                  className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                    active && !customTarget
                      ? 'bg-amber-500/15 border-amber-400/70'
                      : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.07]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display font-semibold text-sm text-white">
                      {track.name}
                    </span>
                    <span className="text-[11px] font-mono-num text-amber-300">
                      {track.lengthLabel}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {track.region} · {track.difficulty}
                  </div>
                  {active && (
                    <div className="mt-2 space-y-2">
                      <p className="text-xs text-slate-300 leading-relaxed">
                        {track.description}
                      </p>
                      {activeLandmarks.length > 0 && (
                        <div className="pt-1.5 border-t border-white/10">
                          <div className="text-[10px] uppercase tracking-wider text-sky-300 mb-1 flex items-center gap-1">
                            <MapPin className="w-3 h-3" />
                            Nearby Real Landmarks
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {activeLandmarks.map((lm) => (
                              <span
                                key={lm.name}
                                className="px-1.5 py-0.5 text-[10px] rounded bg-white/10 text-slate-200 border border-white/10"
                                title={lm.category}
                              >
                                {lm.name}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </aside>

          <div className="flex-1 min-h-[260px] flex flex-col">
            <div className="flex-1 min-h-0 relative">
              <div className="absolute bottom-3 left-3 z-10 pointer-events-none rounded-lg border border-white/15 bg-[#07111d]/90 px-3 py-2 shadow-xl backdrop-blur-sm">
                <div className="text-[9px] font-bold uppercase tracking-[0.18em] text-slate-300 mb-1.5">Live Rwanda GIS layers</div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-100">
                  <span className="flex items-center gap-1.5"><i className="w-3 h-0.5 bg-amber-400 rounded-full" /> National roads</span>
                  <span className="flex items-center gap-1.5"><i className="w-3 h-0.5 bg-slate-100 rounded-full" /> District roads</span>
                  <span className="flex items-center gap-1.5"><i className="w-3 h-0.5 bg-sky-400 rounded-full" /> District boundaries</span>
                </div>
                <div className="mt-1.5 text-[9px] text-slate-400">Roads: GeoData Rwanda · Boundaries: NISR 2022</div>
              </div>
              {MAPS_API_KEY ? (
                <APIProvider
                  apiKey={MAPS_API_KEY}
                  language="en"
                  region="RW"
                  libraries={['marker', 'places', 'routes', 'elevation', 'streetView']}
                >
                  <GoogleMap
                    style={{ width: '100%', height: '100%' }}
                    mapId="DEMO_MAP_ID"
                    mapTypeId={mapTypeId}
                    defaultCenter={RWANDA_OVERVIEW_CENTER}
                    defaultZoom={8}
                    gestureHandling="greedy"
                    disableDefaultUI={false}
                    mapTypeControl={false}
                    streetViewControl={false}
                    fullscreenControl={false}
                    internalUsageAttributionIds={[GMP_ATTRIBUTION_ID]}
                  >
                    <RwandaOfficialRoadsLayer />
                    <AtlasPlaceSearch
                      onSelect={(target) => {
                        setStreetViewOpen(false);
                        setCustomTarget(target);
                      }}
                    />
                    <RwandaMapContent
                      selectedTrack={selectedTrack}
                      customTarget={customTarget}
                      onSelectTrackId={(id) => {
                        setCustomTarget(null);
                        setStreetViewOpen(false);
                        setSelectedId(id);
                      }}
                      onLaunch={(id, mode) => {
                        onSelectTrack(id, mode);
                        onClose();
                      }}
                      onRouteUpdate={(summary, err) => {
                        setRouteSummary(summary);
                        setRouteError(err);
                      }}
                      syncRequestNonce={syncRequestNonce}
                      onSyncStateChange={({ loading, message, grid }) => {
                        setSyncLoading(loading);
                        setSyncMessage(message);
                        if (grid) setSyncedGrid(grid);
                      }}
                      onElevationSynced={onElevationSynced}
                      onLandmarksLoaded={(trackId, items) => {
                        setLandmarksByTrack((prev) => ({ ...prev, [trackId]: items }));
                      }}
                      onResolvedLocationChange={setResolvedTarget}
                    />
                  </GoogleMap>
                  {streetViewOpen && resolvedTarget && (
                    <AtlasStreetViewPane target={resolvedTarget} onClose={() => setStreetViewOpen(false)} />
                  )}
                </APIProvider>
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-[#101c26] p-6 text-center">
                  <div>
                    <Compass className="w-10 h-10 text-amber-400 mx-auto mb-2" />
                    <p className="text-sm text-slate-200 font-medium">
                      Live Google Maps key is not configured.
                    </p>
                    <p className="text-xs text-slate-400 mt-1">
                      You can still select any Rwanda destination on the left and jump right in.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Bottom launch strip */}
            <div className="px-5 py-3.5 bg-[#091017] border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-300 flex items-center gap-3 min-w-0">
                <Navigation className="w-4 h-4 text-amber-400 shrink-0" />
                <div className="min-w-0">
                  <div>
                    <span className="font-semibold text-white">{customTarget?.label ?? selectedTrack.name}</span>
                    {routeSummary ? (
                      <span className="ml-2 text-amber-300 font-mono-num">
                        {routeSummary.distanceKm} km · ~{routeSummary.durationMin} min drive from Kigali
                      </span>
                    ) : routeError ? (
                      <span className="ml-2 text-slate-400">{routeError}</span>
                    ) : (
                      <span className="ml-2 text-slate-400">{customTarget ? 'Custom search destination' : selectedTrack.provinceLabel}</span>
                    )}
                  </div>
                  {syncMessage && (
                    <div className="text-[11px] text-emerald-300/90 font-mono-num mt-0.5 truncate">
                      {syncMessage}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {MAPS_API_KEY && resolvedTarget && (
                  <button
                    type="button"
                    onClick={() => setStreetViewOpen((v) => !v)}
                    className={`px-3 py-2 text-xs font-semibold rounded-lg border flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      streetViewOpen
                        ? 'border-sky-300 bg-sky-500/25 text-sky-100'
                        : 'border-white/20 bg-white/5 text-slate-100 hover:bg-white/10'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    {streetViewOpen ? 'Map View' : 'Street View'}
                  </button>
                )}
                {MAPS_API_KEY && (
                  <button
                    type="button"
                    disabled={syncLoading}
                    onClick={() => setSyncRequestNonce((n) => n + 1)}
                    className={`px-3.5 py-2 text-xs font-semibold rounded-lg border flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                      syncedGrid
                        ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                        : 'border-sky-400/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    {syncLoading ? 'Syncing...' : syncedGrid ? 'Re-apply Real Topography' : 'Sync Real Topography'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    if (onExploreWorld) onExploreWorld(resolvedTarget ?? undefined);
                    else onSelectTrack(selectedTrack.id, 'explore');
                  }}
                  className="px-5 py-2 text-xs font-bold rounded-lg bg-emerald-400 text-slate-950 hover:bg-emerald-300 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  Explore in Real 3D
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
