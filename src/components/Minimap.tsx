import { TrackCurveData } from '../game/trackMath';

interface MinimapProps {
  curve: TrackCurveData | null;
  playerX: number;
  playerZ: number;
  playerHeading: number;
  onFoot: boolean;
  carX: number;
  carZ: number;
  ai: Array<{ x: number; z: number; color: string }>;
  discovered: string[];
}

export function Minimap({
  curve,
  playerX,
  playerZ,
  playerHeading,
  onFoot,
  carX,
  carZ,
  ai,
  discovered,
}: MinimapProps) {
  if (!curve) return null;

  const size = 136;
  const pad = 18;
  const spanX = Math.max(100, curve.maxX - curve.minX);
  const spanZ = Math.max(100, curve.maxZ - curve.minZ);
  const scale = (size - pad * 2) / Math.max(spanX, spanZ);
  const cx = (curve.minX + curve.maxX) * 0.5;
  const cz = (curve.minZ + curve.maxZ) * 0.5;

  const toX = (x: number) => size * 0.5 + (x - cx) * scale;
  const toY = (z: number) => size * 0.5 + (z - cz) * scale;

  const path = curve.samples
    .map((s, i) => `${i === 0 ? 'M' : 'L'}${toX(s.x).toFixed(1)},${toY(s.z).toFixed(1)}`)
    .join(' ') + ' Z';

  return (
    <div
      className="rounded-xl border border-white/15 bg-[#081016]/85 p-1.5 shadow-lg"
      aria-label="Track minimap"
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="block">
        <path
          d={path}
          fill="none"
          stroke="rgba(148,163,184,0.45)"
          strokeWidth={5}
          strokeLinejoin="round"
        />
        <path
          d={path}
          fill="none"
          stroke="rgba(241,245,249,0.85)"
          strokeWidth={1.6}
          strokeLinejoin="round"
        />

        {/* Landmarks */}
        {curve.track.landmarks.map((lm) => {
          const found = discovered.includes(lm.id);
          return (
            <circle
              key={lm.id}
              cx={toX(lm.x)}
              cy={toY(lm.z)}
              r={3.5}
              fill={found ? '#10b981' : '#facc15'}
              stroke="#0f172a"
              strokeWidth={1}
            />
          );
        })}

        {/* Parked car beacon when player is on foot */}
        {onFoot && (
          <rect
            x={toX(carX) - 3}
            y={toY(carZ) - 3}
            width={6}
            height={6}
            fill="#f59e0b"
            stroke="#0f172a"
            strokeWidth={1}
          />
        )}

        {/* AI cars */}
        {ai.map((a, idx) => (
          <circle
            key={idx}
            cx={toX(a.x)}
            cy={toY(a.z)}
            r={3}
            fill={a.color}
            stroke="#ffffff"
            strokeWidth={0.8}
          />
        ))}

        {/* Player heading chevron */}
        <g
          transform={`translate(${toX(playerX)}, ${toY(playerZ)}) rotate(${
            (-playerHeading * 180) / Math.PI + 180
          })`}
        >
          <polygon
            points="0,-6 4.5,5 0,2.5 -4.5,5"
            fill={onFoot ? '#22c55e' : '#ef4444'}
            stroke="#ffffff"
            strokeWidth={1.1}
          />
        </g>
      </svg>
    </div>
  );
}
