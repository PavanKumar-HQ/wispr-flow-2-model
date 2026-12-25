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
  tone: 'teal' | 'sky';
}

const SNOWFLAKES: SnowflakeSpec[] = Array.from({ length: 42 }, (_, i) => {
  const seed = (i * 41 + 17) % 100;
  const depth = i % 3; // 0 = far tiny speck, 1 = mid flake, 2 = near crisp flake
  return {
    id: i,
    leftPct: (i * 2.38 + (seed % 4)) % 99,
    sizePx: depth === 0 ? 1.5 : depth === 1 ? 2.2 : 3,
    durationSec: depth === 0 ? 15 + (seed % 7) : depth === 1 ? 11 + (seed % 5) : 8 + (seed % 4),
    delaySec: -((i * 1.19) % 16),
    opacity: depth === 0 ? 0.35 : depth === 1 ? 0.6 : 0.85,
    driftPx: (i % 2 === 0 ? 1 : -1) * (12 + (seed % 22)),
    tone: i % 2 === 0 ? 'sky' : 'teal',
  };
});

export const isHolidaySeason = (): boolean => {
  const now = new Date();
  return now.getMonth() === 11 && now.getDate() >= 20 && now.getDate() <= 27;
};

/**
 * Antigravity-inspired festive trim for cards:
 * - Tilted plush Santa hat perched on the top-left corner
 * - Crisp snow-drift ledge along the top edge
 * - Delicate frost-crystal filigree on the top-right corner
 */
export const ChristmasCardTrim: React.FC<{ variant?: 'hero' | 'card' }> = ({ variant = 'hero' }) => (
  <div aria-hidden="true" className="pointer-events-none select-none">
    {/* Snow-drift ledge along the top edge */}
    <svg
      viewBox="0 0 800 16"
      preserveAspectRatio="none"
      className={`absolute -top-[6px] ${variant === 'hero' ? 'left-5 right-3 w-[calc(100%-2rem)] h-[11px]' : 'left-3 right-3 w-[calc(100%-1.5rem)] h-[9px]'} z-20 drop-shadow-[0_1px_1.5px_rgba(7,81,76,0.18)]`}
    >
      <path
        d="M0,13 Q24,4 58,9 T124,8 T196,10 T268,7 T344,10 T422,7 T502,9 T580,7 T658,10 T732,7 Q768,5 800,13 L800,16 L0,16 Z"
        fill="#EEF6FA"
        stroke="#B8D4E3"
        strokeWidth="1"
      />
      <path
        d="M8,13 Q32,7 64,10 T132,9 T210,11 T290,9 T372,11 T454,9 T534,10 T616,9 T698,11 T788,12"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="1.5"
        opacity="0.9"
      />
    </svg>

    {/* Top-right frost crystal filigree */}
    <svg
      viewBox="0 0 120 48"
      className="absolute top-0 right-0 w-24 h-9 z-10 opacity-45 overflow-hidden rounded-tr-2xl"
      fill="none"
      stroke="#5FA8C4"
      strokeWidth="0.9"
      strokeLinecap="round"
    >
      <path d="M120,2 L92,16 M106,9 L102,2 M106,9 L114,13 M92,16 L88,8 M92,16 L84,19" />
      <path d="M116,20 L80,26 M98,23 L94,16 M98,23 L95,30 M80,26 L75,21 M80,26 L74,31" opacity="0.75" />
      <path d="M74,4 L62,14 M68,9 L64,4 M68,9 L72,13" opacity="0.6" />
    </svg>

    {/* Tilted Santa hat perched on the top-left corner (hero card only) */}
    {variant === 'hero' && (
      <svg
        viewBox="0 0 64 56"
        className="absolute -top-5 -left-3.5 w-11 h-10 z-30 -rotate-[16deg] drop-shadow-[0_3px_5px_rgba(33,33,33,0.22)]"
      >
        <defs>
          <linearGradient id="vqSantaRed" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#DC2626" />
            <stop offset="55%" stopColor="#B91C1C" />
            <stop offset="100%" stopColor="#7F1D1D" />
          </linearGradient>
          <linearGradient id="vqSantaFur" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#E9E5D8" />
          </linearGradient>
        </defs>
        {/* Red velvet cap */}
        <path
          d="M14,34 C16,16 30,6 47,12 C53,14 55,21 51,26 C46,24 41,24 38,29 L46,35 Z"
          fill="url(#vqSantaRed)"
        />
        {/* Fluffy cream brim */}
        <rect x="10" y="31" width="38" height="11" rx="5.5" fill="url(#vqSantaFur)" stroke="#D6D0C0" strokeWidth="0.8" />
        {/* Pom-pom */}
        <circle cx="52" cy="25" r="5.5" fill="url(#vqSantaFur)" stroke="#D6D0C0" strokeWidth="0.8" />
      </svg>
    )}
  </div>
);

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
      {SNOWFLAKES.map((flake) => (
        <span
          key={flake.id}
          className="absolute top-[-12px] vq-snowflake"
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
          <span
            className={`block rounded-full ${
              flake.tone === 'sky'
                ? 'bg-sky-600/55 dark:bg-white'
                : 'bg-teal-700/45 dark:bg-slate-200'
            }`}
            style={{ width: `${flake.sizePx}px`, height: `${flake.sizePx}px` }}
          />
        </span>
      ))}
    </div>
  );
};
