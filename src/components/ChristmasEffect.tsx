import React, { useEffect, useState } from 'react';

interface ChristmasEffectProps {
  enabled: boolean;
}

interface SnowflakeSpec {
  id: number;
  leftPct: number;
  sizePx: number;
  durationSec: number;
  delaySec: number;
  opacity: number;
  driftPx: number;
  isStar: boolean;
}

const SNOWFLAKES: SnowflakeSpec[] = Array.from({ length: 28 }, (_, i) => {
  const seed = (i * 37 + 13) % 100;
  return {
    id: i,
    leftPct: (i * 3.6 + (seed % 5)) % 98,
    sizePx: i % 5 === 0 ? 11 : 4 + (seed % 5),
    durationSec: 8 + (seed % 9),
    delaySec: -((i * 1.37) % 12),
    opacity: i % 4 === 0 ? 0.72 : 0.35 + ((seed % 35) / 100),
    driftPx: (i % 2 === 0 ? 1 : -1) * (14 + (seed % 24)),
    isStar: i % 5 === 0,
  };
});

const FAIRY_COLORS = ['#F59E0B', '#EF4444', '#10B981', '#38BDF8', '#FBBF24', '#34D399'];

export const isHolidaySeason = (): boolean => {
  const now = new Date();
  return now.getMonth() === 11 && now.getDate() >= 20 && now.getDate() <= 27;
};

export const ChristmasEffect: React.FC<ChristmasEffectProps> = ({ enabled }) => {
  const [paused, setPaused] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false
  );

  useEffect(() => {
    const onVis = () => setPaused(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  if (!enabled || paused) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-40 overflow-hidden select-none vq-christmas-layer"
    >
      {/* Delicate top fairy lights */}
      <div className="absolute inset-x-0 top-0 h-5 flex items-start justify-around px-6 opacity-80">
        {Array.from({ length: 18 }, (_, i) => {
          const color = FAIRY_COLORS[i % FAIRY_COLORS.length];
          return (
            <div key={i} className="flex flex-col items-center">
              <span className="w-[1px] h-1.5 bg-charcoal/20 dark:bg-white/20" />
              <span
                className="w-2 h-2 rounded-full vq-twinkle"
                style={{
                  backgroundColor: color,
                  boxShadow: `0 0 8px ${color}`,
                  animationDelay: `${(i * 0.28).toFixed(2)}s`,
                }}
              />
            </div>
          );
        })}
      </div>

      {/* Gentle GPU-composited snowfall */}
      {SNOWFLAKES.map((flake) => (
        <span
          key={flake.id}
          className="absolute top-[-16px] vq-snowflake"
          style={
            {
              left: `${flake.leftPct}%`,
              opacity: flake.opacity,
              animationDuration: `${flake.durationSec}s`,
              animationDelay: `${flake.delaySec}s`,
              '--vq-drift': `${flake.driftPx}px`,
            } as React.CSSProperties
          }
        >
          {flake.isStar ? (
            <span
              className="block text-white drop-shadow-[0_1px_3px_rgba(7,81,76,0.35)]"
              style={{ fontSize: `${flake.sizePx}px`, lineHeight: 1 }}
            >
              ❄
            </span>
          ) : (
            <span
              className="block rounded-full bg-white/90 dark:bg-cyan-100/85 shadow-[0_0_6px_rgba(255,255,255,0.8)]"
              style={{ width: `${flake.sizePx}px`, height: `${flake.sizePx}px` }}
            />
          )}
        </span>
      ))}
    </div>
  );
};
