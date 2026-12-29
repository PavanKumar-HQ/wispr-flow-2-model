'use client';

import React, { useEffect, useState } from 'react';

export type WebsiteHolidaySeason = 'christmas' | 'new_year' | 'none';

/**
 * Automatic seasonal schedule (local device time):
 * - Dec 20 00:00 – Dec 31 23:59:59: Christmas (SVG snowflakes, warm fairy lights, Santa hat)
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
  { left: '4%', size: 14, dur: 11.5, delay: -1.2, drift: 22, opacity: 0.72, tone: 0 },
  { left: '10%', size: 18, dur: 9.2, delay: -4.1, drift: -26, opacity: 0.85, tone: 1 },
  { left: '17%', size: 11, dur: 13.0, delay: -6.5, drift: 16, opacity: 0.58, tone: 2 },
  { left: '24%', size: 16, dur: 10.0, delay: -2.7, drift: -20, opacity: 0.80, tone: 0 },
  { left: '31%', size: 13, dur: 12.1, delay: -5.3, drift: 24, opacity: 0.65, tone: 1 },
  { left: '38%', size: 20, dur: 8.8, delay: -0.9, drift: -22, opacity: 0.88, tone: 2 },
  { left: '45%', size: 12, dur: 11.8, delay: -7.2, drift: 18, opacity: 0.60, tone: 0 },
  { left: '52%', size: 15, dur: 10.4, delay: -3.4, drift: -28, opacity: 0.76, tone: 1 },
  { left: '59%', size: 11, dur: 12.8, delay: -8.1, drift: 19, opacity: 0.55, tone: 2 },
  { left: '66%', size: 18, dur: 9.0, delay: -1.9, drift: -18, opacity: 0.84, tone: 0 },
  { left: '73%', size: 13, dur: 11.0, delay: -4.8, drift: 24, opacity: 0.68, tone: 1 },
  { left: '80%', size: 17, dur: 9.7, delay: -6.0, drift: -22, opacity: 0.78, tone: 2 },
  { left: '87%', size: 12, dur: 12.3, delay: -2.2, drift: 16, opacity: 0.62, tone: 0 },
  { left: '94%', size: 19, dur: 9.4, delay: -5.7, drift: -24, opacity: 0.82, tone: 1 },
  { left: '14%', size: 15, dur: 10.2, delay: -3.9, drift: 20, opacity: 0.70, tone: 2 },
  { left: '77%', size: 14, dur: 11.4, delay: -7.5, drift: -16, opacity: 0.66, tone: 0 },
];

const BULBS = [
  { x: 40, y: 12, color: '#EF4444' },
  { x: 120, y: 18, color: '#FBBF24' },
  { x: 200, y: 13, color: '#34D399' },
  { x: 280, y: 19, color: '#60A5FA' },
  { x: 360, y: 12, color: '#EF4444' },
  { x: 440, y: 18, color: '#FBBF24' },
  { x: 520, y: 13, color: '#34D399' },
  { x: 600, y: 19, color: '#60A5FA' },
  { x: 680, y: 12, color: '#EF4444' },
  { x: 760, y: 18, color: '#FBBF24' },
  { x: 840, y: 13, color: '#34D399' },
  { x: 920, y: 19, color: '#60A5FA' },
  { x: 1000, y: 12, color: '#EF4444' },
  { x: 1080, y: 18, color: '#FBBF24' },
  { x: 1160, y: 13, color: '#34D399' },
];

/**
 * Festive 60fps GPU-composited seasonal overlay (16 SVG snowflakes / New Year confetti + subtle top fairy lights).
 * Zero JS animation loop; unmounts when tab is hidden or prefers-reduced-motion is enabled.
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
            transform: translate3d(0, -32px, 0) rotate(0deg);
          }
          50% {
            transform: translate3d(var(--vq-drift, 20px), 52vh, 0) rotate(180deg);
          }
          100% {
            transform: translate3d(0, 106vh, 0) rotate(360deg);
          }
        }
        @keyframes vqTwinkle {
          0%, 100% { opacity: 0.95; }
          50% { opacity: 0.48; }
        }
      `}</style>

      {/* Subtle festive fairy lights / garland right beneath the top navbar */}
      <svg
        viewBox="0 0 1200 28"
        preserveAspectRatio="none"
        className="fixed top-20 left-0 w-full h-7 opacity-90"
      >
        <path
          d="M0,4 Q80,22 160,8 T320,8 T480,8 T640,8 T800,8 T960,8 T1120,8 T1200,4"
          fill="none"
          stroke={season === 'new_year' ? '#DDA44D' : '#14532D'}
          strokeWidth="2"
          opacity="0.75"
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
                animation: `vqTwinkle ${2.2 + (i % 3) * 0.6}s ease-in-out ${(i % 4) * 0.4}s infinite`,
              }}
            >
              <circle cx={b.x} cy={b.y} r="6.5" fill={fill} opacity="0.22" />
              <circle cx={b.x} cy={b.y} r="3.4" fill={fill} />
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
                filter: 'drop-shadow(0 0 3px rgba(255,255,255,0.45))',
                willChange: 'transform',
                '--vq-drift': `${p.drift}px`,
                animation: `vqFall ${p.dur}s linear ${p.delay}s infinite`,
              } as React.CSSProperties
            }
          >
            <g stroke={strokeColor} strokeWidth="1.7" strokeLinecap="round">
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
