'use client';

import React, { useEffect, useState } from 'react';

export type WebsiteHolidaySeason = 'christmas' | 'new_year' | 'none';

/**
 * Automatic seasonal schedule (local device time):
 * - Dec 20 00:00 – Dec 31 23:59:59: Christmas (snowflakes, pine garland, glowing lights, Santa hat)
 * - Jan 1 00:00 – Jan 2 14:00 (2 PM): New Year (golden/teal confetti, sparkles, party hat)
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

const PARTICLES = [
  { left: '3%', size: 16, dur: 11.2, delay: -1.2, drift: 24, opacity: 0.80, tone: 0 },
  { left: '8%', size: 24, dur: 8.6, delay: -4.1, drift: -28, opacity: 0.90, tone: 1 },
  { left: '13%', size: 13, dur: 13.0, delay: -6.5, drift: 18, opacity: 0.65, tone: 2 },
  { left: '19%', size: 20, dur: 9.8, delay: -2.7, drift: -22, opacity: 0.85, tone: 0 },
  { left: '25%', size: 15, dur: 11.8, delay: -5.3, drift: 25, opacity: 0.72, tone: 1 },
  { left: '31%', size: 26, dur: 8.4, delay: -0.9, drift: -24, opacity: 0.92, tone: 2 },
  { left: '37%', size: 14, dur: 12.2, delay: -7.2, drift: 20, opacity: 0.66, tone: 0 },
  { left: '43%', size: 19, dur: 9.9, delay: -3.4, drift: -28, opacity: 0.84, tone: 1 },
  { left: '49%', size: 12, dur: 13.2, delay: -8.1, drift: 19, opacity: 0.60, tone: 2 },
  { left: '55%', size: 23, dur: 8.9, delay: -1.9, drift: -20, opacity: 0.88, tone: 0 },
  { left: '61%', size: 15, dur: 11.0, delay: -4.8, drift: 24, opacity: 0.74, tone: 1 },
  { left: '67%', size: 21, dur: 9.5, delay: -6.0, drift: -22, opacity: 0.86, tone: 2 },
  { left: '73%', size: 14, dur: 12.4, delay: -2.2, drift: 18, opacity: 0.68, tone: 0 },
  { left: '79%', size: 24, dur: 9.1, delay: -5.7, drift: -26, opacity: 0.88, tone: 1 },
  { left: '85%', size: 16, dur: 10.6, delay: -3.9, drift: 20, opacity: 0.75, tone: 2 },
  { left: '91%', size: 20, dur: 9.4, delay: -7.5, drift: -18, opacity: 0.84, tone: 0 },
  { left: '96%', size: 14, dur: 11.8, delay: -2.5, drift: 16, opacity: 0.70, tone: 1 },
  { left: '28%', size: 17, dur: 10.4, delay: -9.1, drift: -16, opacity: 0.76, tone: 2 },
  { left: '58%', size: 18, dur: 10.1, delay: -4.3, drift: 22, opacity: 0.78, tone: 0 },
  { left: '88%', size: 22, dur: 8.8, delay: -6.9, drift: -20, opacity: 0.86, tone: 1 },
];

const BULBS = [
  { x: 40, y: 18, color: '#EF4444' },
  { x: 110, y: 26, color: '#FBBF24' },
  { x: 180, y: 19, color: '#22C55E' },
  { x: 250, y: 27, color: '#38BDF8' },
  { x: 320, y: 18, color: '#EF4444' },
  { x: 390, y: 26, color: '#FBBF24' },
  { x: 460, y: 19, color: '#22C55E' },
  { x: 530, y: 27, color: '#38BDF8' },
  { x: 600, y: 18, color: '#EF4444' },
  { x: 670, y: 26, color: '#FBBF24' },
  { x: 740, y: 19, color: '#22C55E' },
  { x: 810, y: 27, color: '#38BDF8' },
  { x: 880, y: 18, color: '#EF4444' },
  { x: 950, y: 26, color: '#FBBF24' },
  { x: 1020, y: 19, color: '#22C55E' },
  { x: 1090, y: 27, color: '#38BDF8' },
  { x: 1160, y: 18, color: '#EF4444' },
];

export function useWebsiteHolidaySeason(): WebsiteHolidaySeason {
  const [season, setSeason] = useState<WebsiteHolidaySeason>('none');

  useEffect(() => {
    const syncSeason = () => setSeason(getWebsiteHolidaySeason());
    syncSeason();
    const timer = window.setInterval(syncSeason, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  return season;
}

/**
 * Festive 60fps GPU-composited seasonal overlay (20 SVG snowflakes / New Year confetti + glowing pine garland).
 * Zero JS animation loop; unmounts when tab is hidden or prefers-reduced-motion is enabled.
 */
export function SeasonalEffect() {
  const season = useWebsiteHolidaySeason();
  const [hidden, setHidden] = useState<boolean>(false);
  const [reducedMotion, setReducedMotion] = useState<boolean>(false);

  useEffect(() => {
    const syncVisibility = () => setHidden(document.hidden);
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const syncMotion = () => setReducedMotion(Boolean(mq?.matches));

    syncVisibility();
    syncMotion();

    document.addEventListener('visibilitychange', syncVisibility);
    mq?.addEventListener?.('change', syncMotion);

    return () => {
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
            transform: translate3d(0, -36px, 0) rotate(0deg);
          }
          50% {
            transform: translate3d(var(--vq-drift, 20px), 52vh, 0) rotate(180deg);
          }
          100% {
            transform: translate3d(0, 106vh, 0) rotate(360deg);
          }
        }
        @keyframes vqTwinkle {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.42; }
        }
      `}</style>

      {/* Pine garland & warm glowing fairy lights beneath the top navbar */}
      <svg
        viewBox="0 0 1200 40"
        preserveAspectRatio="none"
        className="fixed top-20 left-0 w-full h-10"
      >
        {/* Soft snow frost rim */}
        <path
          d="M0,2 Q60,12 120,4 T240,4 T360,4 T480,4 T600,4 T720,4 T840,4 T960,4 T1080,4 T1200,2 L1200,0 L0,0 Z"
          fill="#F0F9FF"
          opacity="0.7"
        />
        {/* Garland cord */}
        <path
          d="M0,6 Q70,28 140,10 T280,10 T420,10 T560,10 T700,10 T840,10 T980,10 T1120,10 T1200,6"
          fill="none"
          stroke={season === 'new_year' ? '#DDA44D' : '#166534'}
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        {BULBS.map((b, i) => {
          const fill =
            season === 'new_year'
              ? i % 2 === 0
                ? '#FBBF24'
                : '#34A89E'
              : b.color;
          return (
            <g
              key={i}
              style={{
                animation: `vqTwinkle ${2.0 + (i % 3) * 0.55}s ease-in-out ${(i % 4) * 0.35}s infinite`,
              }}
            >
              <circle cx={b.x} cy={b.y} r="11" fill={fill} opacity="0.22" />
              <circle cx={b.x} cy={b.y} r="4.8" fill={fill} />
              <circle cx={b.x - 1.2} cy={b.y - 1.2} r="1.4" fill="#FFFFFF" opacity="0.85" />
            </g>
          );
        })}
      </svg>

      {/* Crisp 6-point SVG Snowflakes (Christmas) or Golden/Teal Confetti (New Year) */}
      {PARTICLES.map((p, idx) => {
        if (season === 'new_year') {
          const bg =
            p.tone === 0 ? '#FBBF24' : p.tone === 1 ? '#34A89E' : '#FFFFFF';
          return (
            <span
              key={idx}
              style={
                {
                  position: 'absolute',
                  top: 0,
                  left: p.left,
                  width: `${Math.round(p.size * 0.42)}px`,
                  height: `${Math.round(p.size * 0.62)}px`,
                  borderRadius: '2px',
                  backgroundColor: bg,
                  opacity: p.opacity,
                  willChange: 'transform',
                  '--vq-drift': `${p.drift}px`,
                  animation: `vqFall ${p.dur}s linear ${p.delay}s infinite`,
                } as React.CSSProperties
              }
            />
          );
        }

        const strokeColor = p.tone === 0 ? '#FFFFFF' : p.tone === 1 ? '#E0F2FE' : '#BAE6FD';
        return (
          <svg
            key={idx}
            viewBox="0 0 24 24"
            style={
              {
                position: 'absolute',
                top: 0,
                left: p.left,
                width: `${p.size}px`,
                height: `${p.size}px`,
                opacity: p.opacity,
                filter: 'drop-shadow(0 0 4px rgba(255,255,255,0.55))',
                willChange: 'transform',
                '--vq-drift': `${p.drift}px`,
                animation: `vqFall ${p.dur}s linear ${p.delay}s infinite`,
              } as React.CSSProperties
            }
          >
            <g stroke={strokeColor} strokeWidth="1.8" strokeLinecap="round">
              <line x1="12" y1="2" x2="12" y2="22" />
              <line x1="3.3" y1="7" x2="20.7" y2="17" />
              <line x1="20.7" y1="7" x2="3.3" y2="17" />
              <path d="M9.5,4.5 L12,7 L14.5,4.5 M9.5,19.5 L12,17 L14.5,19.5" fill="none" />
              <path d="M5,10 L7.5,9.5 L6.5,7 M19,14 L16.5,14.5 L17.5,17" fill="none" />
            </g>
          </svg>
        );
      })}
    </div>
  );
}
