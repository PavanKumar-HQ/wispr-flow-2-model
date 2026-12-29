'use client';

import React, { useEffect, useState } from 'react';

export type WebsiteHolidaySeason = 'christmas' | 'new_year' | 'none';

/**
 * Automatic seasonal schedule (local device time):
 * - Dec 20 00:00 – Dec 31 23:59:59: Christmas snowfall
 * - Jan 1 00:00 – Jan 2 14:00 (2 PM): New Year golden/teal confetti
 * - Otherwise: none
 */
export function getWebsiteHolidaySeason(date: Date = new Date()): WebsiteHolidaySeason {
  const m = date.getMonth(); // 0 = Jan, 11 = Dec
  const d = date.getDate();
  const h = date.getHours();

  if (m === 11 && d >= 20) return 'christmas';
  if (m === 0 && (d === 1 || (d === 2 && h < 14))) return 'new_year';
  return 'none';
}

const FLAKES = [
  { left: '5%', size: 4, dur: 9.5, delay: -1.2, drift: 18, opacity: 0.55, tone: 0 },
  { left: '11%', size: 6, dur: 7.8, delay: -4.1, drift: -22, opacity: 0.78, tone: 1 },
  { left: '18%', size: 3.5, dur: 11.2, delay: -6.5, drift: 14, opacity: 0.45, tone: 2 },
  { left: '25%', size: 5.5, dur: 8.4, delay: -2.7, drift: -16, opacity: 0.72, tone: 0 },
  { left: '32%', size: 4.5, dur: 10.1, delay: -5.3, drift: 20, opacity: 0.60, tone: 1 },
  { left: '39%', size: 6.5, dur: 7.4, delay: -0.9, drift: -18, opacity: 0.82, tone: 2 },
  { left: '46%', size: 4, dur: 9.8, delay: -7.2, drift: 15, opacity: 0.50, tone: 0 },
  { left: '53%', size: 5, dur: 8.9, delay: -3.4, drift: -24, opacity: 0.70, tone: 1 },
  { left: '60%', size: 3.5, dur: 10.8, delay: -8.1, drift: 16, opacity: 0.48, tone: 2 },
  { left: '67%', size: 6, dur: 7.6, delay: -1.9, drift: -15, opacity: 0.80, tone: 0 },
  { left: '74%', size: 4.5, dur: 9.3, delay: -4.8, drift: 21, opacity: 0.62, tone: 1 },
  { left: '81%', size: 5.5, dur: 8.2, delay: -6.0, drift: -19, opacity: 0.74, tone: 2 },
  { left: '88%', size: 4, dur: 10.5, delay: -2.2, drift: 14, opacity: 0.52, tone: 0 },
  { left: '94%', size: 6, dur: 7.9, delay: -5.7, drift: -20, opacity: 0.76, tone: 1 },
  { left: '15%', size: 5, dur: 8.7, delay: -3.9, drift: 17, opacity: 0.66, tone: 2 },
  { left: '78%', size: 4.5, dur: 9.6, delay: -7.5, drift: -14, opacity: 0.58, tone: 0 },
];

/**
 * Smooth 60fps GPU-composited seasonal overlay (16 particles, zero JS animation loop).
 * Unmounts when tab is hidden or prefers-reduced-motion is enabled.
 */
export function SeasonalEffect() {
  const [season, setSeason] = useState<WebsiteHolidaySeason>('none');
  const [hidden, setHidden] = useState<boolean>(false);
  const [reducedMotion, setReducedMotion] = useState<boolean>(false);

  useEffect(() => {
    const syncSeason = () => setSeason(getWebsiteHolidaySeason());
    const syncVisibility = () => setHidden(document.hidden);
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const syncMotion = () => setReducedMotion(Boolean(mq?.matches));

    syncSeason();
    syncVisibility();
    syncMotion();

    const clockTimer = window.setInterval(syncSeason, 60_000);
    document.addEventListener('visibilitychange', syncVisibility);
    mq?.addEventListener?.('change', syncMotion);

    return () => {
      window.clearInterval(clockTimer);
      document.removeEventListener('visibilitychange', syncVisibility);
      mq?.removeEventListener?.('change', syncMotion);
    };
  }, []);

  if (season === 'none' || hidden || reducedMotion) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-40 overflow-hidden select-none"
    >
      <style>{`
        @keyframes vqFall {
          0% {
            transform: translate3d(0, -24px, 0) rotate(0deg);
          }
          50% {
            transform: translate3d(var(--vq-drift, 16px), 52vh, 0) rotate(180deg);
          }
          100% {
            transform: translate3d(0, 105vh, 0) rotate(360deg);
          }
        }
      `}</style>
      {FLAKES.map((f, idx) => {
        const bg =
          season === 'new_year'
            ? f.tone === 0
              ? '#FBBF24'
              : f.tone === 1
              ? '#34A89E'
              : '#FFFFFF'
            : f.tone === 0
            ? '#FFFFFF'
            : '#E0F2FE';

        return (
          <span
            key={idx}
            style={
              {
                position: 'absolute',
                top: 0,
                left: f.left,
                width: `${f.size}px`,
                height: `${season === 'new_year' ? f.size * 1.3 : f.size}px`,
                borderRadius: season === 'new_year' ? '2px' : '9999px',
                backgroundColor: bg,
                opacity: f.opacity,
                boxShadow: season === 'christmas' ? '0 0 4px rgba(255,255,255,0.45)' : 'none',
                willChange: 'transform',
                '--vq-drift': `${f.drift}px`,
                animation: `vqFall ${f.dur}s linear ${f.delay}s infinite`,
              } as React.CSSProperties
            }
          />
        );
      })}
    </div>
  );
}
