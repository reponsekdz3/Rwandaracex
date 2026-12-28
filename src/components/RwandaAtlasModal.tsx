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
import { Compass, Navigation, Play, X } from 'lucide-react';
import { TRACKS } from '../game/data';
import { TrackDef, TrackId } from '../game/types';

interface RwandaAtlasModalProps {
  open: boolean;
  currentTrackId: TrackId;
  onClose: () => void;
  onSelectTrack: (trackId: TrackId, mode: 'race' | 'explore') => void;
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
  onSelectTrackId,
  onLaunch,
  onRouteUpdate,
}: {
  selectedTrack: TrackDef;
  onSelectTrackId: (id: TrackId) => void;
  onLaunch: (trackId: TrackId, mode: 'race' | 'explore') => void;
  onRouteUpdate: (summary: RouteSummary | null, err: string | null) => void;
}) {
  const map = useMap();
  const placesLib = useMapsLibrary('places');
  const routesLib = useMapsLibrary('routes');

  const [resolved, setResolved] = useState<Record<string, ResolvedLocation>>({});
  const fetchedPlacesRef = useRef(false);
  const polylinesRef = useRef<PolylineHandle[]>([]);
  const lastRouteKeyRef = useRef<string | null>(null);
  const onRouteUpdateRef = useRef(onRouteUpdate);

  useEffect(() => {
    onRouteUpdateRef.current = onRouteUpdate;
  });

  // Resolve real Rwanda place coordinates via Places API (New) once per mount
  useEffect(() => {
    if (!placesLib || fetchedPlacesRef.current) return;
    fetchedPlacesRef.current = true;
    let cancelled = false;

    const loadAll = async () => {
      const next: Record<string, ResolvedLocation> = {};
      await Promise.all(
        TRACKS.map(async (track) => {
          try {
            const { places } = await placesLib.Place.searchByText({
              textQuery: track.searchQuery,
              fields: ['displayName', 'location'],
              maxResultCount: 1,
            });
            const p = places?.[0];
            if (p?.location) {
              next[track.id] = {
                lat: p.location.lat(),
                lng: p.location.lng(),
                displayName: p.displayName ?? track.name,
              };
            }
          } catch (err: unknown) {
            const msg = String(err);
            if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT') || msg.includes('429')) {
              window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
            }
          }
        })
      );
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
  const destLoc = resolved[selectedTrack.id];
  const originKey = originLoc ? `${originLoc.lat},${originLoc.lng}` : '';
  const destKey = destLoc ? `${destLoc.lat},${destLoc.lng}` : '';

  // Compute real driving route from Kigali to selected province destination
  useEffect(() => {
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    if (!map || !routesLib || !originKey || !destKey) {
      return;
    }

    if (selectedTrack.id === 'kigali_sprint') {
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
      destination: { lat: destLoc.lat, lng: destLoc.lng },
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
  }, [map, routesLib, originKey, destKey, selectedTrack.id]);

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
            selected={selectedTrack.id === track.id}
            onSelect={() => onSelectTrackId(track.id)}
            onLaunch={(mode) => onLaunch(track.id, mode)}
          />
        );
      })}
    </>
  );
}

export function RwandaAtlasModal({
  open,
  currentTrackId,
  onClose,
  onSelectTrack,
}: RwandaAtlasModalProps) {
  const [selectedId, setSelectedId] = useState<TrackId>(currentTrackId);
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [mapTypeId, setMapTypeId] = useState<'hybrid' | 'roadmap' | 'terrain'>('hybrid');

  useEffect(() => {
    if (open) setSelectedId(currentTrackId);
  }, [open, currentTrackId]);

  if (!open) return null;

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
                  onClick={() => setSelectedId(track.id)}
                  className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                    active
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
                    <p className="text-xs text-slate-300 mt-2 leading-relaxed">
                      {track.description}
                    </p>
                  )}
                </button>
              );
            })}
          </aside>

          <div className="flex-1 min-h-[260px] flex flex-col">
            <div className="flex-1 min-h-0 relative">
              {MAPS_API_KEY ? (
                <APIProvider
                  apiKey={MAPS_API_KEY}
                  language="en"
                  region="RW"
                  libraries={['marker', 'places', 'routes']}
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
                    internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                  >
                    <RwandaMapContent
                      selectedTrack={selectedTrack}
                      onSelectTrackId={setSelectedId}
                      onLaunch={(id, mode) => {
                        onSelectTrack(id, mode);
                        onClose();
                      }}
                      onRouteUpdate={(summary, err) => {
                        setRouteSummary(summary);
                        setRouteError(err);
                      }}
                    />
                  </GoogleMap>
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
              <div className="text-xs text-slate-300 flex items-center gap-3">
                <Navigation className="w-4 h-4 text-amber-400 shrink-0" />
                <div>
                  <span className="font-semibold text-white">{selectedTrack.name}</span>
                  {routeSummary ? (
                    <span className="ml-2 text-amber-300 font-mono-num">
                      {routeSummary.distanceKm} km · ~{routeSummary.durationMin} min drive from Kigali
                    </span>
                  ) : routeError ? (
                    <span className="ml-2 text-slate-400">{routeError}</span>
                  ) : (
                    <span className="ml-2 text-slate-400">{selectedTrack.provinceLabel}</span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onSelectTrack(selectedTrack.id, 'explore');
                    onClose();
                  }}
                  className="px-4 py-2 text-xs font-semibold rounded-lg border border-white/20 text-white hover:bg-white/10 cursor-pointer whitespace-nowrap"
                >
                  Explore on Foot / Drive
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelectTrack(selectedTrack.id, 'race');
                    onClose();
                  }}
                  className="px-5 py-2 text-xs font-bold rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Race Here
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
