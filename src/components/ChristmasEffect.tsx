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
  tone: 'teal' | 'sky' | 'gold';
}

const SNOWFLAKES: SnowflakeSpec[] = Array.from({ length: 30 }, (_, i) => {
  const seed = (i * 37 + 13) % 100;
  const tones: Array<'teal' | 'sky' | 'gold'> = ['sky', 'teal', 'sky', 'gold'];
  return {
    id: i,
    leftPct: (i * 3.4 + (seed % 5)) % 98,
    sizePx: i % 3 === 0 ? 12 + (seed % 6) : 5 + (seed % 5),
    durationSec: 8 + (seed % 9),
    delaySec: -((i * 1.37) % 12),
    opacity: i % 3 === 0 ? 0.85 : 0.55 + ((seed % 30) / 100),
    driftPx: (i % 2 === 0 ? 1 : -1) * (16 + (seed % 26)),
    isStar: i % 3 === 0,
    tone: tones[i % tones.length],
  };
});

const FAIRY_COLORS = ['#D97706', '#DC2626', '#059669', '#0284C7', '#E11D48', '#0D9488'];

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
      <div className="absolute inset-x-0 top-0 h-6 flex items-start justify-around px-6">
        {Array.from({ length: 20 }, (_, i) => {
          const color = FAIRY_COLORS[i % FAIRY_COLORS.length];
          return (
            <div key={i} className="flex flex-col items-center">
              <span className="w-[1.5px] h-2 bg-charcoal/25 dark:bg-white/25" />
              <span
                className="w-2.5 h-2.5 rounded-full vq-twinkle border border-white/70"
                style={{
                  backgroundColor: color,
                  boxShadow: `0 0 10px ${color}`,
                  animationDelay: `${(i * 0.24).toFixed(2)}s`,
                }}
              />
            </div>
          );
        })}
      </div>

      {/* Crisp glacier-teal & sky-blue snowfall visible on both light cream and dark surfaces */}
      {SNOWFLAKES.map((flake) => {
        const starColor =
          flake.tone === 'gold'
            ? 'text-amber-500'
            : flake.tone === 'teal'
            ? 'text-teal-600 dark:text-teal-200'
            : 'text-sky-500 dark:text-sky-200';
        const dotColor =
          flake.tone === 'gold'
            ? 'bg-amber-400/80 ring-1 ring-white/80'
            : flake.tone === 'teal'
            ? 'bg-teal-500/70 ring-1 ring-white/85'
            : 'bg-sky-400/80 ring-1 ring-white/85';

        return (
          <span
            key={flake.id}
            className="absolute top-[-20px] vq-snowflake"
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
                className={`block ${starColor} drop-shadow-[0_1px_2px_rgba(7,81,76,0.28)]`}
                style={{ fontSize: `${flake.sizePx}px`, lineHeight: 1 }}
              >
                ❄
              </span>
            ) : (
              <span
                className={`block rounded-full ${dotColor} shadow-[0_1px_4px_rgba(7,81,76,0.22)]`}
                style={{ width: `${flake.sizePx}px`, height: `${flake.sizePx}px` }}
              />
            )}
          </span>
        );
      })}
    </div>
  );
};
