import React, { useEffect, useState } from 'react';
import { VoxQuestLogo } from './VoxQuestLogo';

/**
 * Clean orbital-arc launch splash (~1.8s total) centered on the smiling robot mark.
 * Smooth SVG stroke sweep (teal -> amber) draws around the logo as the app initializes.
 */
export const AppSplash: React.FC = () => {
  const [phase, setPhase] = useState<'enter' | 'fill' | 'fading' | 'done'>('enter');

  useEffect(() => {
    const fillTimer = requestAnimationFrame(() => setPhase('fill'));
    const fadeTimer = setTimeout(() => setPhase('fading'), 1350);
    const doneTimer = setTimeout(() => setPhase('done'), 1800);
    return () => {
      cancelAnimationFrame(fillTimer);
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, []);

  if (phase === 'done') return null;

  const r = 46;
  const circumference = 2 * Math.PI * r;
  const progressOffset = phase === 'enter' ? circumference : 0;

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-[200] flex flex-col items-center justify-center select-none"
      style={{
        backgroundColor: '#DFDFD4',
        backgroundImage:
          'radial-gradient(560px 380px at 50% 44%, rgba(7, 81, 76, 0.12), transparent 68%), radial-gradient(400px 280px at 50% 58%, rgba(221, 164, 77, 0.12), transparent 70%)',
        opacity: phase === 'fading' ? 0 : 1,
        transform: phase === 'fading' ? 'scale(1.02)' : 'scale(1)',
        transition: 'opacity 420ms cubic-bezier(0.22, 1, 0.36, 1), transform 420ms cubic-bezier(0.22, 1, 0.36, 1)',
        pointerEvents: phase === 'fading' ? 'none' : 'auto',
      }}
    >
      <div className="flex flex-col items-center gap-4">
        <div className="relative flex items-center justify-center w-28 h-28">
          <svg
            width="112"
            height="112"
            viewBox="0 0 112 112"
            className="absolute inset-0 -rotate-90"
          >
            <defs>
              <linearGradient id="vq-splash-arc" x1="0" y1="0" x2="112" y2="112" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#07514C" />
                <stop offset="65%" stopColor="#1E8F86" />
                <stop offset="100%" stopColor="#DDA44D" />
              </linearGradient>
            </defs>
            {/* Subtle track */}
            <circle
              cx="56"
              cy="56"
              r={r}
              fill="rgba(255,255,255,0.55)"
              stroke="rgba(7, 81, 76, 0.12)"
              strokeWidth="3"
            />
            {/* Smooth sweeping progress ring */}
            <circle
              cx="56"
              cy="56"
              r={r}
              fill="none"
              stroke="url(#vq-splash-arc)"
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={progressOffset}
              style={{
                transition: 'stroke-dashoffset 1200ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            />
          </svg>

          <div className="relative z-10 vq-splash-logo drop-shadow-[0_8px_18px_rgba(7,81,76,0.24)]">
            <VoxQuestLogo size={60} />
          </div>
        </div>

        <span className="text-[15px] font-extrabold tracking-[0.28em] text-darkTeal pl-1 vq-splash-wordmark">
          VOXQUEST
        </span>
      </div>
    </div>
  );
};
