import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Car,
  Clock,
  CloudRain,
  Footprints,
  MapPin,
  Mountain,
  Pause,
  Play,
  RotateCcw,
  Sun,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import { GameEngine } from './game/GameEngine';
import { TRACKS, TOTAL_LANDMARKS, getCarById, getTrackById } from './game/data';
import { HudSnapshot, SaveData, TimeOfDay, TrackId, WeatherMode } from './game/types';
import { formatRaceTime, formatRwf, loadSaveData, persistSaveData } from './game/storage';
import { Minimap } from './components/Minimap';
import { GarageModal } from './components/GarageModal';
import { RwandaAtlasModal, loadCachedElevationGrid } from './components/RwandaAtlasModal';
import { RwandaImmersiveWorld } from './components/RwandaImmersiveWorld';
import { WorldLaunchTarget } from './components/googleMapsHelpers';

const INITIAL_HUD: HudSnapshot = {
  gameState: 'title',
  playMode: 'explore',
  controlMode: 'car',
  cameraMode: 'chase',
  trackId: 'kigali_sprint',
  timeOfDay: 'golden',
  timeHours: 17.2,
  autoCycle: false,
  weather: 'clear',
  speedKmh: 0,
  gear: 1,
  rpmRatio: 0.15,
  nitroPct: 100,
  isBoosting: false,
  isDrifting: false,
  driftScore: 0,
  totalDriftScore: 0,
  damagePct: 0,
  onRoad: true,
  position: 1,
  totalRacers: 4,
  lap: 1,
  totalLaps: 2,
  raceTime: 0,
  countdown: 0,
  nearCar: false,
  nearLandmark: null,
  discoveredCount: 0,
  totalLandmarks: TOTAL_LANDMARKS,
  toast: null,
  creditsRwf: 150000,
  elevationM: 0,
  elevationSynced: false,
  staminaPct: 100,
  climbing: false,
  slopePct: 0,
  headingDeg: 0,
  result: null,
};

const VALID_TIMES: TimeOfDay[] = ['dawn', 'midday', 'golden', 'dusk', 'night'];
const VALID_WEATHERS: WeatherMode[] = ['clear', 'mist', 'rain', 'storm'];

function formatClock(hours: number): string {
  const normalized = ((hours % 24) + 24) % 24;
  const hh = Math.floor(normalized);
  const mm = Math.floor((normalized - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function compassLabel(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

function RwandaEmblem() {
  return (
    <svg
      viewBox="0 0 490 112"
      className="w-[320px] sm:w-[440px] h-auto"
      role="img"
      aria-label="Discover Rwanda"
    >
      {/* Stylized sunlit hill crest silhouette + tricolor accent bar */}
      <path
        d="M8 28 L34 12 L58 24 L82 8 L108 26 L132 16 L156 28 Z"
        fill="rgba(255,255,255,0.22)"
      />
      <rect x="8" y="32" width="138" height="4" fill="#00A1DE" />
      <rect x="150" y="32" width="138" height="4" fill="#FAD201" />
      <rect x="292" y="32" width="138" height="4" fill="#20603D" />
      <text
        x="8"
        y="74"
        fill="#ffffff"
        fontFamily="Chakra Petch, sans-serif"
        fontWeight="700"
        fontSize="40"
        letterSpacing="2"
      >
        RWANDA
      </text>
      <text
        x="182"
        y="74"
        fill="#f59e0b"
        fontFamily="Chakra Petch, sans-serif"
        fontWeight="700"
        fontSize="40"
        letterSpacing="2"
      >
        RACING
      </text>
      <text
        x="360"
        y="74"
        fill="#38bdf8"
        fontFamily="Chakra Petch, sans-serif"
        fontWeight="700"
        fontStyle="italic"
        fontSize="44"
      >
        X
      </text>
      <text
        x="9"
        y="98"
        fill="rgba(226,232,240,0.92)"
        fontFamily="Plus Jakarta Sans, sans-serif"
        fontWeight="600"
        fontSize="11.5"
        letterSpacing="2.0"
      >
        REAL-WORLD EXPLORATION · KIGALI &amp; ALL PROVINCES
      </text>
    </svg>
  );
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);

  const [save, setSave] = useState<SaveData>(() => loadSaveData());
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [garageOpen, setGarageOpen] = useState(false);
  const [atlasOpen, setAtlasOpen] = useState(false);
  const [immersiveOpen, setImmersiveOpen] = useState(false);
  const [immersiveTarget, setImmersiveTarget] = useState<WorldLaunchTarget | null>(null);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [selectedTitleTrack, setSelectedTitleTrack] = useState<TrackId>('kigali_sprint');

  const saveRef = useRef(save);
  saveRef.current = save;

  const updateSave = (next: SaveData) => {
    setSave(next);
    persistSaveData(next);
    engineRef.current?.updateSave(next);
  };

  useEffect(() => {
    const onQuota = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  useEffect(() => {
    if (!canvasMountRef.current) return;
    let engine: GameEngine | null = null;
    try {
      engine = new GameEngine(canvasMountRef.current, saveRef.current, {
        onHudUpdate: (snap) => setHud(snap),
        onSaveUpdate: (next) => {
          setSave(next);
          persistSaveData(next);
        },
        onWebglError: (msg) => setWebglError(msg),
      });
      engineRef.current = engine;

      const params = new URLSearchParams(window.location.search);
      const trackParam = params.get('track') as TrackId | null;
      const validTrack = trackParam && TRACKS.some((t) => t.id === trackParam) ? trackParam : null;
      if (validTrack) {
        setSelectedTitleTrack(validTrack);
        engine.loadTrack(validTrack);
        const cached = loadCachedElevationGrid(validTrack);
        if (cached) engine.applyElevationGrid(cached);
      } else {
        const cached = loadCachedElevationGrid('kigali_sprint');
        if (cached) engine.applyElevationGrid(cached);
      }

      const timeParam = params.get('time') as TimeOfDay | null;
      if (timeParam && VALID_TIMES.includes(timeParam)) {
        engine.setTimeOfDay(timeParam);
      }
      const weatherParam = params.get('weather') as WeatherMode | null;
      if (weatherParam && VALID_WEATHERS.includes(weatherParam)) {
        engine.setWeather(weatherParam);
      }

      if (params.get('autostart') === '1') {
        const mode = params.get('mode') === 'race' ? 'race' : 'explore';
        if (mode === 'explore') engine.startExplore(validTrack ?? undefined);
        else engine.startRace(validTrack ?? undefined);
      }
    } catch (err) {
      console.error('[Discover Rwanda] GameEngine startup error:', err);
      setWebglError(err instanceof Error ? err.message : 'Unable to start the 3D scene in this browser.');
    }

    return () => {
      try {
        engine?.dispose();
      } catch {
        // ignore dispose errors
      }
      engineRef.current = null;
    };
  }, []);

  const currentTrack = getTrackById(hud.trackId);
  const currentCar = getCarById(save.selectedCar);
  const minimapState = engineRef.current?.getMinimapState() ?? {
    playerX: 0,
    playerZ: 0,
    playerHeading: 0,
    onFoot: false,
    carX: 0,
    carZ: 0,
    ai: [],
  };
  const curve = engineRef.current?.getTrackCurve() ?? null;

  const applyCachedElevation = (id: TrackId) => {
    const cached = loadCachedElevationGrid(id);
    if (cached) engineRef.current?.applyElevationGrid(cached);
  };

  const handleSelectTrackFromTitle = (id: TrackId) => {
    setSelectedTitleTrack(id);
    engineRef.current?.loadTrack(id);
    applyCachedElevation(id);
  };

  const handleAtlasLaunch = (id: TrackId, mode: 'race' | 'explore') => {
    setSelectedTitleTrack(id);
    if (mode === 'explore') engineRef.current?.startExplore(id);
    else engineRef.current?.startRace(id);
    applyCachedElevation(id);
  };

  const blurAndRun = (e: React.MouseEvent<HTMLButtonElement>, fn: () => void) => {
    e.currentTarget.blur();
    fn();
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#081016]">
      {/* Dedicated isolated WebGL canvas host */}
      <div
        ref={canvasMountRef}
        data-testid="game-canvas-host"
        className="absolute inset-0 w-full h-full"
      />

      {/* Non-WebGL scenic Rwanda fallback backdrop so low-GPU devices never see a black screen */}
      {webglError && (
        <div
          aria-hidden="true"
          className="absolute inset-0 z-0 overflow-hidden bg-gradient-to-b from-[#17486d] via-[#3c6e85] to-[#1a3a2b]"
        >
          <div className="absolute right-[14%] top-[14%] h-48 w-48 rounded-full bg-amber-300/35 blur-3xl" />
          <svg
            viewBox="0 0 1440 420"
            preserveAspectRatio="none"
            className="absolute bottom-0 left-0 h-[56%] w-full"
          >
            <path
              d="M0 190 Q240 110 480 175 T960 145 T1440 185 L1440 420 L0 420 Z"
              fill="#274e47"
            />
            <path
              d="M0 245 Q280 165 560 225 T1120 195 T1440 240 L1440 420 L0 420 Z"
              fill="#1d4436"
            />
            <path
              d="M0 305 Q320 235 660 295 T1260 265 T1440 310 L1440 420 L0 420 Z"
              fill="#112b22"
            />
          </svg>
        </div>
      )}

      {/* Non-blocking WebGL compatibility notice */}
      {webglError && (
        <div className="fixed bottom-4 right-4 z-40 max-w-sm rounded-xl border border-amber-300/30 bg-[#0d1924]/92 px-4 py-3 text-left shadow-xl backdrop-blur-md">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-amber-300">2D Compatibility Mode</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-slate-200">{webglError}</p>
            </div>
            <button
              type="button"
              onClick={() => setWebglError(null)}
              className="text-[11px] font-semibold text-slate-400 hover:text-white cursor-pointer"
            >
              Hide
            </button>
          </div>
        </div>
      )}

      {/* Conditional Google Maps demo quota banner (only shown when event fires) */}
      {quotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm flex items-center justify-center gap-3">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
          <button
            type="button"
            onClick={() => setQuotaExceeded(false)}
            className="text-xs font-bold underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ======================== TITLE SCREEN ======================== */}
      {hud.gameState === 'title' && (
        <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-6 sm:p-10 bg-gradient-to-r from-[#060d14]/82 via-[#060d14]/35 to-transparent">
          <div className="flex items-start justify-between gap-4">
            <div className="pointer-events-auto max-w-lg">
              <RwandaEmblem />
              <div className="mt-5 flex flex-wrap gap-2">
                <button
                  type="button"
                  data-start="true"
                  onClick={(e) => blurAndRun(e, () => setImmersiveOpen(true))}
                  className="px-7 py-3 rounded-lg bg-emerald-400 text-slate-950 font-display font-bold text-base tracking-wide hover:bg-emerald-300 transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shadow-lg"
                >
                  <MapPin className="w-4 h-4" />
                  Explore Real Rwanda
                </button>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={(e) => blurAndRun(e, () => setAtlasOpen(true))}
                  className="px-4 py-2 rounded-lg bg-[#0d1924]/85 border border-white/20 text-slate-100 text-xs font-semibold hover:bg-[#162838] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <MapPin className="w-3.5 h-3.5 text-sky-400" />
                  Rwanda Map
                </button>
                <button
                  type="button"
                  onClick={(e) => blurAndRun(e, () => setGarageOpen(true))}
                  className="px-4 py-2 rounded-lg bg-[#0d1924]/85 border border-white/20 text-slate-100 text-xs font-semibold hover:bg-[#162838] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Wrench className="w-3.5 h-3.5 text-amber-400" />
                  Vehicles
                </button>
              </div>
            </div>

            <div className="hidden sm:block text-right hud-text-shadow">
              <div className="text-[11px] uppercase tracking-widest text-slate-300">
                Your Vehicle · {formatRwf(save.creditsRwf)}
              </div>
              <div className="font-display text-lg font-bold text-white">{currentCar.name}</div>
              <div className="text-xs text-slate-300">
                Discoveries {save.discoveredLandmarks.length}/{TOTAL_LANDMARKS}
              </div>
            </div>
          </div>

          {/* Real Rwanda regions */}
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {['Kigali City', 'Northern Province', 'Southern Province', 'Eastern Province', 'Western Province'].map((region) => (
                <span key={region} className="rounded-full border border-white/20 bg-[#081016]/75 px-3 py-2 text-xs text-slate-100 backdrop-blur-md">{region}</span>
              ))}
            </div>
            <div className="text-xs text-slate-200/85 hud-text-shadow tracking-wide">
              WASD / Arrow keys move · A/D turn · Choose walking, running, moto taxi, car or minibus
            </div>
          </div>
        </div>
      )}

      {/* ======================== PLAYING HUD ======================== */}
      {hud.gameState === 'playing' && (
        <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-3 sm:p-5">
          {/* Top row: minimal corner clusters */}
          <div className="flex items-start justify-between gap-3">
            {/* Top-left race/explore telemetry */}
            <div className="rounded-xl bg-[#081016]/82 border border-white/15 px-3.5 py-2 shadow-lg">
              <div className="flex items-center gap-2 text-[11px] font-semibold text-amber-400 tracking-wide whitespace-nowrap">
                <span>
                  {currentTrack.name} · {currentTrack.region}
                </span>
              </div>
              {hud.playMode === 'race' ? (
                <div className="flex items-baseline gap-4 mt-0.5">
                  <div>
                    <span className="text-[10px] uppercase text-slate-400 mr-1">Pos</span>
                    <span
                      data-testid="hud-position"
                      className="font-display text-2xl font-bold text-white font-mono-num"
                    >
                      {hud.position}
                      <span className="text-xs text-slate-400">/{hud.totalRacers}</span>
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase text-slate-400 mr-1">Lap</span>
                    <span
                      data-testid="hud-lap"
                      className="font-display text-2xl font-bold text-white font-mono-num"
                    >
                      {hud.lap}
                      <span className="text-xs text-slate-400">/{hud.totalLaps}</span>
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase text-slate-400 mr-1">Time</span>
                    <span className="font-mono-num text-sm font-bold text-sky-300">
                      {formatRaceTime(hud.raceTime)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="flex items-baseline gap-4 mt-0.5">
                  <div className="text-xs font-semibold text-emerald-400">
                    {hud.controlMode === 'foot' ? (hud.climbing ? 'Climbing' : 'On Foot') : 'Driving'}
                  </div>
                  <div className="text-xs text-slate-200 font-mono-num">
                    Landmarks {hud.discoveredCount}/{hud.totalLandmarks}
                  </div>
                  <div className="text-xs text-amber-300 font-mono-num">
                    {formatRwf(hud.creditsRwf)}
                  </div>
                </div>
              )}
              <div className="flex items-center gap-3 mt-1 pt-1 border-t border-white/10 text-[10px] font-mono-num text-slate-300 whitespace-nowrap">
                <span className="flex items-center gap-1">
                  <Clock className="w-3 h-3 text-amber-300" />
                  {formatClock(hud.timeHours)}
                </span>
                <span>{compassLabel(hud.headingDeg)} {Math.round(((hud.headingDeg % 360) + 360) % 360)}°</span>
                <span className="flex items-center gap-1 text-emerald-300">
                  <Mountain className="w-3 h-3" />
                  {hud.elevationSynced
                    ? `${Math.round(hud.elevationM).toLocaleString()} m ASL`
                    : `Elev ${hud.elevationM >= 0 ? '+' : ''}${Math.round(hud.elevationM)}m`}
                </span>
              </div>
            </div>

            {/* Top-right utility icon buttons */}
            <div className="pointer-events-auto flex flex-wrap justify-end gap-1.5">
              <button
                type="button"
                tabIndex={-1}
                aria-label="Open Rwanda Google Map"
                title="Rwanda Map"
                onClick={(e) => blurAndRun(e, () => setAtlasOpen(true))}
                className="w-9 h-9 rounded-lg bg-[#081016]/85 border border-white/15 text-sky-300 hover:bg-[#132330] flex items-center justify-center cursor-pointer"
              >
                <MapPin className="w-4 h-4" />
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-label={hud.controlMode === 'car' ? 'Exit Car (F)' : 'Enter Car (F)'}
                title={hud.controlMode === 'car' ? 'Exit Car [F]' : 'Enter Car [F]'}
                onClick={(e) => blurAndRun(e, () => engineRef.current?.toggleEnterExitCar())}
                className="w-9 h-9 rounded-lg bg-[#081016]/85 border border-white/15 text-emerald-300 hover:bg-[#132330] flex items-center justify-center cursor-pointer"
              >
                {hud.controlMode === 'car' ? (
                  <Footprints className="w-4 h-4" />
                ) : (
                  <Car className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-label="Switch Camera (C)"
                title="Camera [C]"
                onClick={(e) => blurAndRun(e, () => engineRef.current?.cycleCamera())}
                className="w-9 h-9 rounded-lg bg-[#081016]/85 border border-white/15 text-slate-200 hover:bg-[#132330] flex items-center justify-center cursor-pointer"
              >
                <Camera className="w-4 h-4" />
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-label="Cycle Time of Day"
                title={`Time: ${hud.timeOfDay} (${formatClock(hud.timeHours)})`}
                onClick={(e) => blurAndRun(e, () => engineRef.current?.cycleTimeOfDay())}
                className="w-9 h-9 rounded-lg bg-[#081016]/85 border border-white/15 text-amber-300 hover:bg-[#132330] flex items-center justify-center cursor-pointer"
              >
                <Sun className="w-4 h-4" />
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-label="Toggle Auto 24h Day/Night Cycle"
                title={hud.autoCycle ? '24h Cycle: ON' : '24h Cycle: OFF'}
                onClick={(e) => blurAndRun(e, () => engineRef.current?.toggleAutoCycle())}
                className={`h-9 px-2 rounded-lg border text-[10px] font-mono-num font-bold flex items-center gap-1 cursor-pointer ${
                  hud.autoCycle
                    ? 'bg-amber-500/25 border-amber-400/70 text-amber-200'
                    : 'bg-[#081016]/85 border-white/15 text-slate-300 hover:bg-[#132330]'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                24h
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-label="Cycle Weather"
                title={`Weather: ${hud.weather}`}
                onClick={(e) => blurAndRun(e, () => engineRef.current?.cycleWeather())}
                className="w-9 h-9 rounded-lg bg-[#081016]/85 border border-white/15 text-slate-200 hover:bg-[#132330] flex items-center justify-center cursor-pointer"
              >
                <CloudRain className="w-4 h-4" />
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-label={save.muted ? 'Unmute Audio' : 'Mute Audio'}
                title="Mute [M]"
                onClick={(e) => blurAndRun(e, () => engineRef.current?.toggleMute())}
                className="w-9 h-9 rounded-lg bg-[#081016]/85 border border-white/15 text-slate-200 hover:bg-[#132330] flex items-center justify-center cursor-pointer"
              >
                {save.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-label="Pause Game (P)"
                title="Pause [P]"
                onClick={(e) => blurAndRun(e, () => engineRef.current?.togglePause())}
                className="w-9 h-9 rounded-lg bg-[#081016]/85 border border-white/15 text-white hover:bg-[#132330] flex items-center justify-center cursor-pointer"
              >
                <Pause className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Brief center race countdown only */}
          {hud.countdown > 0 && (
            <div className="flex flex-col items-center justify-center">
              <div className="font-display text-7xl font-bold text-amber-400 hud-text-shadow">
                {Math.min(3, Math.ceil(hud.countdown))}
              </div>
            </div>
          )}

          {/* Top-center transient event toast & drift indicator (clear of playfield center) */}
          {(hud.toast || (hud.isDrifting && hud.driftScore > 15)) && (
            <div className="absolute top-[76px] md:top-5 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 max-w-[min(92vw,420px)] text-center">
              {hud.isDrifting && hud.driftScore > 15 && (
                <div className="font-display text-lg font-bold text-sky-300 hud-text-shadow">
                  DRIFT +{hud.driftScore}
                </div>
              )}
              {hud.toast && (
                <div className="px-4 py-1.5 rounded-lg bg-[#081016]/88 border border-amber-400/40 text-xs font-semibold text-white">
                  {hud.toast}
                </div>
              )}
            </div>
          )}

          {/* Bottom-center grounded interaction & landmark prompts (clear of character/car) */}
          {((hud.nearCar && hud.controlMode === 'foot') || hud.nearLandmark) && (
            <div className="absolute bottom-[74px] md:bottom-5 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 max-w-[min(92vw,420px)] text-center">
              {hud.nearCar && hud.controlMode === 'foot' && (
                <div className="px-3.5 py-1.5 rounded-lg bg-emerald-950/90 border border-emerald-400/50 text-xs font-semibold text-emerald-200 whitespace-nowrap">
                  Press F to enter {currentCar.name}
                </div>
              )}
              {hud.nearLandmark && (
                <div className="px-3.5 py-1 rounded-lg bg-[#081016]/88 border border-white/15 text-xs text-slate-200 whitespace-nowrap">
                  <span className="font-semibold text-amber-300">{hud.nearLandmark.name}</span> ·{' '}
                  {hud.nearLandmark.subtitle}
                </div>
              )}
            </div>
          )}

          {/* Bottom row: minimap + mobile touch controls + speedometer */}
          <div className="flex items-end justify-between gap-3">
            <div className="hidden sm:block">
              <Minimap
                curve={curve}
                playerX={minimapState.playerX}
                playerZ={minimapState.playerZ}
                playerHeading={minimapState.playerHeading}
                onFoot={minimapState.onFoot}
                carX={minimapState.carX}
                carZ={minimapState.carZ}
                ai={minimapState.ai}
                discovered={save.discoveredLandmarks}
              />
            </div>

            {/* Compact touch controls on narrow screens */}
            <div className="pointer-events-auto flex md:hidden items-center justify-between w-full gap-2">
              <div className="flex gap-1.5">
                <button
                  type="button"
                  aria-label="Steer Left"
                  onPointerDown={() => engineRef.current?.setTouchInput({ left: true })}
                  onPointerUp={() => engineRef.current?.setTouchInput({ left: false })}
                  onPointerLeave={() => engineRef.current?.setTouchInput({ left: false })}
                  className="w-12 h-12 rounded-xl bg-[#081016]/82 border border-white/25 text-white font-bold text-lg active:bg-amber-500 active:text-slate-950"
                >
                  ‹
                </button>
                <button
                  type="button"
                  aria-label="Steer Right"
                  onPointerDown={() => engineRef.current?.setTouchInput({ right: true })}
                  onPointerUp={() => engineRef.current?.setTouchInput({ right: false })}
                  onPointerLeave={() => engineRef.current?.setTouchInput({ right: false })}
                  className="w-12 h-12 rounded-xl bg-[#081016]/82 border border-white/25 text-white font-bold text-lg active:bg-amber-500 active:text-slate-950"
                >
                  ›
                </button>
              </div>
              <div className="flex gap-1.5">
                {hud.controlMode === 'car' ? (
                  <>
                    <button
                      type="button"
                      aria-label="Nitro"
                      onPointerDown={() => engineRef.current?.setTouchInput({ nitro: true })}
                      onPointerUp={() => engineRef.current?.setTouchInput({ nitro: false })}
                      onPointerLeave={() => engineRef.current?.setTouchInput({ nitro: false })}
                      className="px-3 h-12 rounded-xl bg-sky-600/85 border border-sky-300/40 text-white text-xs font-bold"
                    >
                      NOS
                    </button>
                    <button
                      type="button"
                      aria-label="Brake"
                      onPointerDown={() => engineRef.current?.setTouchInput({ backward: true })}
                      onPointerUp={() => engineRef.current?.setTouchInput({ backward: false })}
                      onPointerLeave={() => engineRef.current?.setTouchInput({ backward: false })}
                      className="px-3 h-12 rounded-xl bg-red-700/85 border border-red-300/40 text-white text-xs font-bold"
                    >
                      BRK
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    aria-label="Jump"
                    onPointerDown={() => engineRef.current?.setTouchInput({ jump: true })}
                    onPointerUp={() => engineRef.current?.setTouchInput({ jump: false })}
                    className="px-3.5 h-12 rounded-xl bg-emerald-700/85 border border-emerald-300/40 text-white text-xs font-bold"
                  >
                    JUMP
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Accelerate"
                  onPointerDown={() => engineRef.current?.setTouchInput({ forward: true })}
                  onPointerUp={() => engineRef.current?.setTouchInput({ forward: false })}
                  onPointerLeave={() => engineRef.current?.setTouchInput({ forward: false })}
                  className="px-4 h-12 rounded-xl bg-amber-500/95 text-slate-950 text-xs font-bold"
                >
                  GAS
                </button>
              </div>
            </div>

            {/* Bottom-right Speedometer / Nitro cluster (desktop) */}
            {hud.controlMode === 'car' ? (
              <div className="hidden sm:block rounded-xl bg-[#081016]/85 border border-white/15 px-4 py-3 min-w-[190px] shadow-lg">
                <div className="flex items-end justify-between gap-3">
                  <div>
                    <span
                      data-testid="hud-speed"
                      className="font-display text-4xl font-bold text-white leading-none font-mono-num"
                    >
                      {hud.speedKmh}
                    </span>
                    <span className="text-[11px] font-semibold text-slate-400 ml-1">KM/H</span>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] uppercase text-slate-400">Gear</div>
                    <div className="font-display text-xl font-bold text-amber-400 leading-none">
                      {hud.gear === 0 ? 'R' : hud.gear}
                    </div>
                  </div>
                </div>
                {/* RPM bar */}
                <div className="mt-2 h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-75 ${
                      hud.rpmRatio > 0.85 ? 'bg-red-500' : 'bg-amber-400'
                    }`}
                    style={{ width: `${Math.round(hud.rpmRatio * 100)}%` }}
                  />
                </div>
                {/* Nitro bar */}
                <div className="mt-2 flex items-center justify-between text-[10px] uppercase text-slate-400 mb-0.5">
                  <span>Nitro [Shift]</span>
                  <span className="font-mono-num text-sky-300">{hud.nitroPct}%</span>
                </div>
                <div className="h-2 w-full bg-white/10 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-75 ${
                      hud.isBoosting ? 'bg-cyan-300' : 'bg-sky-500'
                    }`}
                    style={{ width: `${hud.nitroPct}%` }}
                  />
                </div>
                {!hud.onRoad && (
                  <div className="mt-1.5 text-[10px] font-semibold text-amber-400 uppercase tracking-wide">
                    Off-road terrain
                  </div>
                )}
              </div>
            ) : (
              <div className="hidden sm:block rounded-xl bg-[#081016]/85 border border-emerald-400/30 px-4 py-3 text-right min-w-[205px]">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[10px] uppercase tracking-wider text-emerald-400">
                    {hud.climbing ? 'Hill Climb' : 'Exploration'}
                  </span>
                  <span className="text-[11px] font-mono-num text-amber-300">
                    Grade {hud.slopePct > 0 ? `+${hud.slopePct}` : hud.slopePct}%
                  </span>
                </div>
                <div className="font-display text-lg font-bold text-white">
                  {hud.climbing ? 'Climbing Slope' : 'On Foot'}
                </div>
                {(hud.climbing || hud.staminaPct < 100) && (
                  <div className="mt-2">
                    <div className="flex items-center justify-between text-[10px] uppercase text-slate-400 mb-0.5">
                      <span>Stamina</span>
                      <span className="font-mono-num text-emerald-300">{hud.staminaPct}%</span>
                    </div>
                    <div className="h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-75 ${
                          hud.staminaPct < 25 ? 'bg-amber-400' : 'bg-emerald-400'
                        }`}
                        style={{ width: `${hud.staminaPct}%` }}
                      />
                    </div>
                  </div>
                )}
                <div className="text-[11px] text-slate-300 mt-1.5">
                  WASD Walk · Shift Run · Space Jump · Q/E Turn
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ======================== PAUSE MODAL ======================== */}
      {hud.gameState === 'paused' && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Game Paused"
        >
          <div className="w-full max-w-sm rounded-xl bg-[#0c141c] border border-white/15 p-6 text-center shadow-2xl">
            <h2 className="font-display text-2xl font-bold text-white mb-1">Paused</h2>
            <p className="text-xs text-slate-400 mb-5">
              {currentTrack.name} · {currentCar.name}
            </p>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => engineRef.current?.togglePause()}
                className="w-full py-2.5 rounded-lg bg-amber-500 text-slate-950 font-display font-bold hover:bg-amber-400 cursor-pointer"
              >
                Resume
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.restart()}
                className="w-full py-2.5 rounded-lg bg-white/10 text-white font-semibold text-sm hover:bg-white/15 flex items-center justify-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Restart
              </button>
              <button
                type="button"
                onClick={() => {
                  engineRef.current?.togglePause();
                  setGarageOpen(true);
                }}
                className="w-full py-2.5 rounded-lg bg-white/10 text-white font-semibold text-sm hover:bg-white/15 cursor-pointer"
              >
                Garage
              </button>
              <button
                type="button"
                onClick={() => {
                  engineRef.current?.togglePause();
                  setAtlasOpen(true);
                }}
                className="w-full py-2.5 rounded-lg bg-white/10 text-white font-semibold text-sm hover:bg-white/15 cursor-pointer"
              >
                Rwanda Map
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.goToTitle()}
                className="w-full py-2 text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Return to Title
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================== RACE FINISH MODAL ======================== */}
      {hud.gameState === 'gameover' && hud.result && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Race Results"
        >
          <div className="w-full max-w-md rounded-xl bg-[#0c141c] border border-white/15 p-6 text-center shadow-2xl">
            <div className="text-xs uppercase tracking-widest text-amber-400 font-semibold">
              {hud.result.won ? 'Victory' : 'Race Complete'}
            </div>
            <h2 className="font-display text-4xl font-bold text-white mt-1">
              {hud.result.position === 1
                ? '1st Place'
                : hud.result.position === 2
                ? '2nd Place'
                : hud.result.position === 3
                ? '3rd Place'
                : `${hud.result.position}th Place`}
            </h2>
            <p className="text-xs text-slate-400 mt-1">{currentTrack.name}</p>

            <div className="grid grid-cols-3 gap-2 my-5">
              <div className="p-3 rounded-lg bg-white/[0.04] border border-white/10">
                <div className="text-[10px] uppercase text-slate-400">Time</div>
                <div className="font-mono-num text-sm font-bold text-white mt-0.5">
                  {formatRaceTime(hud.result.timeSec)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-white/[0.04] border border-white/10">
                <div className="text-[10px] uppercase text-slate-400">Best</div>
                <div className="font-mono-num text-sm font-bold text-sky-300 mt-0.5">
                  {hud.result.bestTimeSec ? formatRaceTime(hud.result.bestTimeSec) : '--'}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-white/[0.04] border border-white/10">
                <div className="text-[10px] uppercase text-slate-400">Earned</div>
                <div className="font-mono-num text-xs font-bold text-amber-400 mt-1">
                  +{formatRwf(hud.result.rewardRwf + hud.result.driftBonusRwf)}
                </div>
              </div>
            </div>

            {hud.result.isNewBest && (
              <div className="text-xs font-semibold text-emerald-400 mb-3">
                New personal best lap record!
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setImmersiveOpen(true)}
                className="flex-1 py-2.5 rounded-lg bg-emerald-400 text-slate-950 font-display font-bold hover:bg-emerald-300 cursor-pointer"
              >
                Continue Discovering Rwanda
              </button>
            </div>
            <button
              type="button"
              onClick={() => engineRef.current?.goToTitle()}
              className="mt-3 text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Back to Title
            </button>
          </div>
        </div>
      )}

      {/* Garage & Google Maps Rwanda Atlas modals */}
      <GarageModal
        open={garageOpen}
        save={save}
        onUpdateSave={updateSave}
        onClose={() => setGarageOpen(false)}
      />
      <RwandaImmersiveWorld
        open={immersiveOpen}
        initialTarget={immersiveTarget}
        onClose={() => setImmersiveOpen(false)}
      />
      <RwandaAtlasModal
        open={atlasOpen}
        currentTrackId={hud.trackId}
        onClose={() => setAtlasOpen(false)}
        onSelectTrack={handleAtlasLaunch}
        onElevationSynced={(grid) => engineRef.current?.applyElevationGrid(grid)}
        onExploreWorld={(target) => {
          setImmersiveTarget(target ?? null);
          setImmersiveOpen(true);
        }}
      />
    </div>
  );
}
