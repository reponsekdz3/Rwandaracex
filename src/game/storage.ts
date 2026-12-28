import { CarId, SaveData, UpgradeLevels } from './types';

const STORAGE_KEY = 'rwanda_racing_x_save_v1';

const DEFAULT_UPGRADES: UpgradeLevels = { engine: 0, handling: 0, nitro: 0, brakes: 0 };

export function createDefaultSave(): SaveData {
  return {
    creditsRwf: 150000,
    unlockedCars: ['kigali_apex'],
    selectedCar: 'kigali_apex',
    carColors: {},
    upgrades: {
      kigali_apex: { ...DEFAULT_UPGRADES },
      kivu_stradale: { ...DEFAULT_UPGRADES },
      akagera_dune: { ...DEFAULT_UPGRADES },
      virunga_v12: { ...DEFAULT_UPGRADES },
      nyungwe_hyperion: { ...DEFAULT_UPGRADES },
    },
    bestTimes: {},
    careerWins: 0,
    racesCompleted: 0,
    discoveredLandmarks: [],
    totalDriftPoints: 0,
    muted: false,
  };
}

export function loadSaveData(): SaveData {
  try {
    if (typeof localStorage === 'undefined') return createDefaultSave();
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultSave();
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    const base = createDefaultSave();
    return {
      ...base,
      ...parsed,
      unlockedCars:
        Array.isArray(parsed.unlockedCars) && parsed.unlockedCars.length > 0
          ? (parsed.unlockedCars as CarId[])
          : base.unlockedCars,
      upgrades: {
        ...base.upgrades,
        ...(parsed.upgrades ?? {}),
      },
      bestTimes: parsed.bestTimes ?? {},
      carColors: parsed.carColors ?? {},
      discoveredLandmarks: Array.isArray(parsed.discoveredLandmarks)
        ? parsed.discoveredLandmarks
        : [],
    };
  } catch {
    return createDefaultSave();
  }
}

export function persistSaveData(data: SaveData): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function formatRwf(amount: number): string {
  return `${Math.round(amount).toLocaleString('en-US')} RWF`;
}

export function formatRaceTime(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths}`;
}
