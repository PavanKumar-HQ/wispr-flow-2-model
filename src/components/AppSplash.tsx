import React, { useEffect, useState } from 'react';
import { VoxQuestLogo } from './VoxQuestLogo';

/**
 * Smooth Liquid Glass launch reveal (~900ms) with subtle breathing halo and crisp wordmark.
 */
export const AppSplash: React.FC = () => {
  const [phase, setPhase] = useState<'enter' | 'fading' | 'done'>('enter');

  useEffect(() => {
    const fadeTimer = setTimeout(() => setPhase('fading'), 650);
    const doneTimer = setTimeout(() => setPhase('done'), 1000);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, []);

  if (phase === 'done') return null;

  return (
    <div
      aria-hidden="true"
      className={`fixed inset-0 z-[200] flex flex-col items-center justify-center bg-[#DFDFD4]/95 backdrop-blur-xl transition-all duration-350 ease-out select-none ${
        phase === 'fading' ? 'opacity-0 scale-[1.02] pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      <div className="relative flex flex-col items-center gap-4">
        <div className="relative flex items-center justify-center">
          <span
            className="absolute w-24 h-24 rounded-full bg-darkTeal/12 blur-2xl animate-pulse"
          />
          <div className="relative drop-shadow-[0_12px_24px_rgba(7,81,76,0.28)] animate-fadeIn">
            <VoxQuestLogo size={64} />
          </div>
        </div>

        <span className="text-base font-extrabold tracking-[0.26em] text-darkTeal pl-1 animate-fadeIn">
          VOXQUEST
        </span>
      </div>
    </div>
  );
};
