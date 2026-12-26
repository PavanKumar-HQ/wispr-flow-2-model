import React, { useEffect, useRef, useState } from 'react';

export type HolidaySeason = 'christmas' | 'new_year' | 'none';

interface ChristmasEffectProps {
  enabled: boolean;
}

/**
 * Automatic calendar window:
 * - Dec 20–26: Christmas (snowfall, Santa hats, snow-drift caps)
 * - Dec 27–30: None (post-Christmas cooldown — clean normal UI)
 * - Dec 31–Jan 3: New Year (golden/teal confetti & party hats)
 * - Jan 4–Dec 19: None
 */
export const getActiveHolidaySeason = (date: Date = new Date()): HolidaySeason => {
  const m = date.getMonth(); // 0 = Jan, 11 = Dec
  const d = date.getDate();
  if (m === 11 && d >= 20 && d <= 26) return 'christmas';
  if ((m === 11 && d === 31) || (m === 0 && d >= 1 && d <= 3)) return 'new_year';
  return 'none';
};

export const isHolidaySeason = (): boolean => getActiveHolidaySeason() !== 'none';

export const isSeasonalEffectsEnabled = (): boolean => {
  try {
    const saved = localStorage.getItem('voxquest_christmas_effect');
    if (saved !== null) return saved === 'true';
  } catch {}
  return true;
};

export const getEffectiveHolidaySeason = (): HolidaySeason => {
  if (!isSeasonalEffectsEnabled()) return 'none';
  return getActiveHolidaySeason();
};

/**
 * Festive trim for the Home Hero card (adapts automatically to Christmas or New Year).
 */
export const ChristmasCardTrim: React.FC<{ variant?: 'hero' | 'card' }> = ({ variant = 'hero' }) => {
  const season = getActiveHolidaySeason();
  if (season === 'none') return null;

  if (season === 'new_year') {
    if (variant !== 'hero') return null;
    return (
      <div aria-hidden="true" className="pointer-events-none select-none">
        <div
          className="absolute inset-x-4 top-0 h-[2px] rounded-full opacity-80"
          style={{ background: 'linear-gradient(90deg, transparent, #DDA44D 25%, #34A89E 55%, #DDA44D 80%, transparent)' }}
        />
        <svg
          viewBox="0 0 64 56"
          className="absolute -top-5 -left-3.5 w-10 h-10 z-30 -rotate-[16deg] drop-shadow-[0_3px_5px_rgba(33,33,33,0.22)]"
        >
          <defs>
            <linearGradient id="vqNyHat" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#0D6E67" />
              <stop offset="100%" stopColor="#063F3B" />
            </linearGradient>
          </defs>
          <polygon points="34,8 14,42 46,42" fill="url(#vqNyHat)" stroke="#DDA44D" strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M23,26 L40,26 M19,34 L43,34" stroke="#DDA44D" strokeWidth="2" strokeLinecap="round" opacity="0.85" />
          <circle cx="34" cy="8" r="4" fill="#FBBF24" />
        </svg>
        <svg viewBox="0 0 80 36" className="absolute top-1 right-2 w-16 h-8 z-20 opacity-80" fill="#DDA44D">
          <path d="M64,6 L65.5,10.5 L70,12 L65.5,13.5 L64,18 L62.5,13.5 L58,12 L62.5,10.5 Z" />
          <path d="M46,16 L47,19 L50,20 L47,21 L46,24 L45,21 L42,20 L45,19 Z" fill="#34A89E" />
          <circle cx="55" cy="8" r="1.4" />
        </svg>
      </div>
    );
  }

  return (
    <div aria-hidden="true" className="pointer-events-none select-none">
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
          <path
            d="M14,34 C16,16 30,6 47,12 C53,14 55,21 51,26 C46,24 41,24 38,29 L46,35 Z"
            fill="url(#vqSantaRed)"
          />
          <rect x="10" y="31" width="38" height="11" rx="5.5" fill="url(#vqSantaFur)" stroke="#D6D0C0" strokeWidth="0.8" />
          <circle cx="52" cy="25" r="5.5" fill="url(#vqSantaFur)" stroke="#D6D0C0" strokeWidth="0.8" />
        </svg>
      )}
    </div>
  );
};

/**
 * Compact festive hat badge for FloatingPill (Christmas Santa hat or New Year party hat).
 */
export const PillHolidayAccent: React.FC<{ season: HolidaySeason }> = ({ season }) => {
  if (season === 'none') return null;
  if (season === 'new_year') {
    return (
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="pointer-events-none w-4 h-4 shrink-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.2)]"
      >
        <polygon points="12,3 4,20 19,20" fill="#0D6E67" stroke="#DDA44D" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M8,13 L16,13" stroke="#DDA44D" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="12" cy="3" r="2.2" fill="#FBBF24" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 64 56"
      aria-hidden="true"
      className="pointer-events-none w-4.5 h-4 shrink-0 -rotate-[10deg] drop-shadow-[0_1px_2px_rgba(0,0,0,0.2)]"
    >
      <path d="M14,34 C16,16 30,6 47,12 C53,14 55,21 51,26 C46,24 41,24 38,29 L46,35 Z" fill="#C92222" />
      <rect x="10" y="31" width="38" height="11" rx="5.5" fill="#FFFFFF" stroke="#D6D0C0" strokeWidth="1.2" />
      <circle cx="52" cy="25" r="5.5" fill="#FFFFFF" stroke="#D6D0C0" strokeWidth="1.2" />
    </svg>
  );
};

/**
 * Battery-friendly 20fps single-canvas snowfall / New Year confetti overlay.
 * Replaces 42 separate GPU compositor layers so WebKit & WindowServer stay cool.
 */
export const ChristmasEffect: React.FC<ChristmasEffectProps> = ({ enabled }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [paused, setPaused] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden || !document.hasFocus() : false
  );
  const season = getActiveHolidaySeason();

  useEffect(() => {
    const syncPause = () => setPaused(document.hidden || !document.hasFocus());
    document.addEventListener('visibilitychange', syncPause);
    window.addEventListener('focus', syncPause);
    window.addEventListener('blur', syncPause);
    return () => {
      document.removeEventListener('visibilitychange', syncPause);
      window.removeEventListener('focus', syncPause);
      window.removeEventListener('blur', syncPause);
    };
  }, []);

  useEffect(() => {
    if (!enabled || paused || season === 'none') return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const onResize = () => {
      if (!canvas) return;
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };
    window.addEventListener('resize', onResize);

    const count = 32;
    const flakes = Array.from({ length: count }, (_, i) => {
      const depth = i % 3;
      return {
        x: Math.random() * width,
        y: Math.random() * height,
        r: depth === 0 ? 1.1 : depth === 1 ? 1.7 : 2.3,
        vy: depth === 0 ? 18 : depth === 1 ? 28 : 40,
        vxSeed: Math.random() * Math.PI * 2,
        amp: depth === 0 ? 8 : 14,
        alpha: depth === 0 ? 0.35 : depth === 1 ? 0.6 : 0.85,
        tone: i % 3,
      };
    });

    let rafId = 0;
    let lastDraw = 0;
    const FRAME_MS = 50; // 20 fps cap — smooth visually, minimal GPU/WindowServer load

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (now - lastDraw < FRAME_MS) return;
      const dt = Math.min(0.1, (now - (lastDraw || now)) / 1000);
      lastDraw = now;

      const isDark = document.documentElement.classList.contains('dark');
      ctx.clearRect(0, 0, width, height);

      for (const f of flakes) {
        f.y += f.vy * dt;
        f.x += Math.sin(now * 0.0008 + f.vxSeed) * f.amp * dt;
        if (f.y > height + 8) {
          f.y = -8;
          f.x = Math.random() * width;
        }
        if (f.x > width + 8) f.x = -8;
        if (f.x < -8) f.x = width + 8;

        ctx.globalAlpha = f.alpha;
        if (season === 'new_year') {
          ctx.fillStyle = f.tone === 0 ? '#FBBF24' : f.tone === 1 ? '#34A89E' : isDark ? '#FFFFFF' : '#0284C7';
          ctx.fillRect(f.x, f.y, f.r * 1.9, f.r * 1.9);
        } else {
          ctx.fillStyle = isDark
            ? f.tone === 0 ? '#FFFFFF' : '#E2E8F0'
            : f.tone === 0 ? '#0284C7' : '#0F766E';
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
  }, [enabled, paused, season]);

  if (!enabled || paused || season === 'none') return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-40 select-none vq-christmas-layer"
    />
  );
};
