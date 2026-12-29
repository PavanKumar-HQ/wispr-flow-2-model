'use client';

import React, { useEffect, useRef, useState } from 'react';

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

/**
 * Lightweight 10fps single-canvas seasonal overlay (16 particles).
 * Pauses automatically when tab is hidden or prefers-reduced-motion is set.
 */
export function SeasonalEffect() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [season, setSeason] = useState<WebsiteHolidaySeason>('none');
  const [hidden, setHidden] = useState<boolean>(false);

  useEffect(() => {
    const syncSeason = () => setSeason(getWebsiteHolidaySeason());
    const syncVisibility = () => setHidden(document.hidden);

    syncSeason();
    syncVisibility();

    // Check every 60s so Dec 31 11:59 PM -> Jan 1 12:00 AM and Jan 2 2:00 PM transitions happen live
    const clockTimer = window.setInterval(syncSeason, 60_000);
    document.addEventListener('visibilitychange', syncVisibility);
    return () => {
      window.clearInterval(clockTimer);
      document.removeEventListener('visibilitychange', syncVisibility);
    };
  }, []);

  useEffect(() => {
    if (season === 'none' || hidden) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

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

    const count = 16;
    const particles = Array.from({ length: count }, (_, i) => {
      const depth = i % 3;
      return {
        x: Math.random() * width,
        y: Math.random() * height,
        r: depth === 0 ? 1.3 : depth === 1 ? 1.9 : 2.5,
        vy: depth === 0 ? 18 : depth === 1 ? 26 : 36,
        vxSeed: Math.random() * Math.PI * 2,
        amp: depth === 0 ? 7 : 12,
        alpha: depth === 0 ? 0.35 : depth === 1 ? 0.55 : 0.8,
        tone: i % 3,
      };
    });

    let lastDraw = Date.now();
    const FRAME_MS = 100; // ~10 fps via setInterval so browser sleeps between frames

    const tick = () => {
      const now = Date.now();
      const dt = Math.min(0.2, (now - lastDraw) / 1000);
      lastDraw = now;

      ctx.clearRect(0, 0, width, height);

      for (const p of particles) {
        p.y += p.vy * dt;
        p.x += Math.sin(now * 0.0008 + p.vxSeed) * p.amp * dt;

        if (p.y > height + 8) {
          p.y = -8;
          p.x = Math.random() * width;
        }
        if (p.x > width + 8) p.x = -8;
        if (p.x < -8) p.x = width + 8;

        ctx.globalAlpha = p.alpha;
        if (season === 'new_year') {
          ctx.fillStyle = p.tone === 0 ? '#FBBF24' : p.tone === 1 ? '#34A89E' : '#FFFFFF';
          ctx.fillRect(p.x, p.y, p.r * 2.1, p.r * 2.1);
        } else {
          ctx.fillStyle = p.tone === 0 ? '#FFFFFF' : '#E0F2FE';
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    };

    tick();
    const timerId = window.setInterval(tick, FRAME_MS);
    return () => {
      window.clearInterval(timerId);
      window.removeEventListener('resize', onResize);
    };
  }, [season, hidden]);

  if (season === 'none' || hidden) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-40 select-none"
    />
  );
}
