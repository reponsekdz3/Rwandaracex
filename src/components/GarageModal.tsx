import { Check, Lock, X } from 'lucide-react';
import { CARS, PAINT_SWATCHES, UPGRADE_COSTS, getEffectiveCarStats } from '../game/data';
import { CarId, SaveData, UpgradeLevels } from '../game/types';
import { formatRwf } from '../game/storage';

interface GarageModalProps {
  open: boolean;
  save: SaveData;
  onUpdateSave: (next: SaveData) => void;
  onClose: () => void;
}

const UPGRADE_META: Array<{ key: keyof UpgradeLevels; label: string }> = [
  { key: 'engine', label: 'Engine & Top Speed' },
  { key: 'handling', label: 'Suspension & Handling' },
  { key: 'nitro', label: 'Nitro System' },
  { key: 'brakes', label: 'Carbon Brakes' },
];

export function GarageModal({ open, save, onUpdateSave, onClose }: GarageModalProps) {
  if (!open) return null;

  const activeCar = CARS.find((c) => c.id === save.selectedCar) ?? CARS[0];
  const unlocked = save.unlockedCars.includes(activeCar.id);
  const upgrades = save.upgrades[activeCar.id] ?? { engine: 0, handling: 0, nitro: 0, brakes: 0 };
  const stats = getEffectiveCarStats(activeCar, upgrades);
  const activePaint = save.carColors[activeCar.id] ?? activeCar.baseColor;

  const selectOrBuy = (carId: CarId, price: number) => {
    if (save.unlockedCars.includes(carId)) {
      onUpdateSave({ ...save, selectedCar: carId });
      return;
    }
    if (save.creditsRwf >= price) {
      onUpdateSave({
        ...save,
        creditsRwf: save.creditsRwf - price,
        unlockedCars: [...save.unlockedCars, carId],
        selectedCar: carId,
      });
    }
  };

  const buyUpgrade = (key: keyof UpgradeLevels) => {
    const level = upgrades[key];
    if (level >= 3 || !unlocked) return;
    const cost = UPGRADE_COSTS[level];
    if (save.creditsRwf < cost) return;
    onUpdateSave({
      ...save,
      creditsRwf: save.creditsRwf - cost,
      upgrades: {
        ...save.upgrades,
        [activeCar.id]: { ...upgrades, [key]: level + 1 },
      },
    });
  };

  const setPaint = (hex: string) => {
    onUpdateSave({
      ...save,
      carColors: { ...save.carColors, [activeCar.id]: hex },
    });
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/75"
      role="dialog"
      aria-modal="true"
      aria-label="Rwanda Racing X Garage"
    >
      <div className="w-full max-w-5xl max-h-[86vh] flex flex-col bg-[#0c141c] border border-white/15 rounded-xl overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div>
            <h2 className="font-display text-xl font-bold text-white">Garage & Upgrades</h2>
            <p className="text-xs text-slate-400">
              Wins: {save.careerWins} · Races: {save.racesCompleted} · Drift Pts:{' '}
              {save.totalDriftPoints.toLocaleString()}
            </p>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-right">
              <div className="text-[11px] uppercase tracking-wider text-slate-400">Balance</div>
              <div className="font-mono-num text-sm font-bold text-amber-400">
                {formatRwf(save.creditsRwf)}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Garage"
              className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 grid md:grid-cols-5 overflow-y-auto custom-scroll">
          {/* Car List */}
          <div className="md:col-span-2 p-4 space-y-2 border-b md:border-b-0 md:border-r border-white/10">
            {CARS.map((car) => {
              const isUnlocked = save.unlockedCars.includes(car.id);
              const isSelected = save.selectedCar === car.id;
              const paint = save.carColors[car.id] ?? car.baseColor;
              return (
                <button
                  key={car.id}
                  type="button"
                  onClick={() => selectOrBuy(car.id, car.priceRwf)}
                  className={`w-full text-left p-3.5 rounded-lg border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-amber-500/15 border-amber-400/80'
                      : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.06]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span
                        className="w-3.5 h-3.5 rounded-sm border border-white/30 shrink-0"
                        style={{ backgroundColor: paint }}
                      />
                      <span className="font-display font-bold text-white text-sm">
                        {car.name}
                      </span>
                    </div>
                    {isSelected ? (
                      <Check className="w-4 h-4 text-amber-400 shrink-0" />
                    ) : !isUnlocked ? (
                      <span className="text-[11px] font-mono-num text-amber-300 flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        {formatRwf(car.priceRwf)}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-slate-400 mt-1">{car.tagline}</p>
                </button>
              );
            })}
          </div>

          {/* Active Car Specs & Upgrades */}
          <div className="md:col-span-3 p-6 space-y-6">
            <div>
              <h3 className="font-display text-2xl font-bold text-white">{activeCar.name}</h3>
              <p className="text-sm text-slate-400 mt-1">{activeCar.tagline}</p>
            </div>

            {/* Performance bars */}
            <div className="grid sm:grid-cols-2 gap-4">
              {[
                { label: 'Top Speed', val: `${Math.round(stats.topSpeedMs * 3.6)} km/h`, pct: Math.min(100, (stats.topSpeedMs / 95) * 100) },
                { label: 'Acceleration', val: stats.accel.toFixed(1), pct: Math.min(100, (stats.accel / 48) * 100) },
                { label: 'Handling', val: stats.handling.toFixed(2), pct: Math.min(100, (stats.handling / 3.4) * 100) },
                { label: 'Nitro Capacity', val: `${Math.round(stats.nitroCapacity)}`, pct: Math.min(100, (stats.nitroCapacity / 225) * 100) },
              ].map((m) => (
                <div key={m.label}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-400">{m.label}</span>
                    <span className="font-mono-num text-white font-semibold">{m.val}</span>
                  </div>
                  <div className="h-2 bg-white/10 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-amber-400 transition-all duration-200"
                      style={{ width: `${m.pct}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            {/* Paint Swatches */}
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Exterior Paint
              </div>
              <div className="flex flex-wrap gap-2">
                {PAINT_SWATCHES.map((sw) => (
                  <button
                    key={sw.hex}
                    type="button"
                    onClick={() => setPaint(sw.hex)}
                    title={sw.name}
                    aria-label={`Paint ${sw.name}`}
                    className={`w-8 h-8 rounded-md border-2 transition-transform cursor-pointer ${
                      activePaint === sw.hex ? 'border-white scale-110' : 'border-white/20'
                    }`}
                    style={{ backgroundColor: sw.hex }}
                  />
                ))}
              </div>
            </div>

            {/* Performance Upgrades */}
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
                Performance Upgrades
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                {UPGRADE_META.map(({ key, label }) => {
                  const lvl = upgrades[key];
                  const maxed = lvl >= 3;
                  const cost = maxed ? 0 : UPGRADE_COSTS[lvl];
                  const canAfford = !maxed && save.creditsRwf >= cost && unlocked;
                  return (
                    <div
                      key={key}
                      className="p-3 rounded-lg bg-white/[0.04] border border-white/10 flex flex-col justify-between gap-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-white">{label}</span>
                        <span className="font-mono-num text-[11px] text-amber-300">
                          Lv {lvl}/3
                        </span>
                      </div>
                      <div className="flex gap-1">
                        {[0, 1, 2].map((idx) => (
                          <div
                            key={idx}
                            className={`h-1.5 flex-1 rounded-sm ${
                              idx < lvl ? 'bg-amber-400' : 'bg-white/15'
                            }`}
                          />
                        ))}
                      </div>
                      <button
                        type="button"
                        disabled={!canAfford}
                        onClick={() => buyUpgrade(key)}
                        className={`mt-1 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                          maxed
                            ? 'bg-emerald-900/40 text-emerald-300 cursor-default'
                            : canAfford
                            ? 'bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer'
                            : 'bg-white/10 text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        {maxed ? 'Maxed Out' : formatRwf(cost)}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
