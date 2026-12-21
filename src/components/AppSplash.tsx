import React, { useEffect, useState } from 'react';
import { Mascot } from './Mascot';

/**
 * Lightweight native-app launch splash (~650ms total + fade-out).
 * Runs once on initial main-window mount and never blocks tab switching.
 */
export const AppSplash: React.FC = () => {
  const [phase, setPhase] = useState<'visible' | 'fading' | 'done'>('visible');

  useEffect(() => {
    const fadeTimer = setTimeout(() => setPhase('fading'), 520);
    const doneTimer = setTimeout(() => setPhase('done'), 880);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, []);

  if (phase === 'done') return null;

  return (
    <div
      aria-hidden="true"
      className={`fixed inset-0 z-[200] flex flex-col items-center justify-center bg-cream dark:bg-darkTealCanvas transition-opacity duration-350 ease-out select-none ${
        phase === 'fading' ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="flex flex-col items-center gap-4 vq-splash-pop">
        <div className="relative">
          <div className="absolute inset-0 rounded-full bg-darkTeal/15 blur-xl scale-150 animate-pulse" />
          <div className="relative p-3 rounded-3xl bg-white/90 dark:bg-darkTealSurface border border-charcoal/10 shadow-lg">
            <Mascot size={56} />
          </div>
        </div>

        <div className="text-center space-y-1">
          <div className="flex items-center justify-center gap-1.5">
            <span className="text-lg font-extrabold tracking-[0.14em] text-darkTeal dark:text-white">
              VOXQUEST
            </span>
            <span className="w-2 h-2 rounded-full bg-amber animate-pulse" />
          </div>
          <p className="text-[11px] font-medium tracking-wide text-charcoal/55 dark:text-sage">
            Local Voice Studio
          </p>
        </div>

        <div className="w-36 h-1 rounded-full bg-charcoal/10 dark:bg-white/10 overflow-hidden mt-1">
          <div className="h-full bg-gradient-to-r from-darkTeal via-[#1E8F86] to-amber rounded-full vq-splash-bar" />
        </div>
      </div>
    </div>
  );
};
