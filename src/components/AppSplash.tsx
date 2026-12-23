import React, { useEffect, useState } from 'react';
import { VoxQuestLogo } from './VoxQuestLogo';

/**
 * Refined acoustic-ring launch reveal (~1.15s total).
 * Features a smooth spring entrance on the smiling robot mark, two gentle
 * expanding teal voice ripples, and a hairline amber shimmer beneath VOXQUEST.
 */
export const AppSplash: React.FC = () => {
  const [phase, setPhase] = useState<'enter' | 'fading' | 'done'>('enter');

  useEffect(() => {
    const fadeTimer = setTimeout(() => setPhase('fading'), 1550);
    const doneTimer = setTimeout(() => setPhase('done'), 2000);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, []);

  if (phase === 'done') return null;

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-[200] flex flex-col items-center justify-center select-none"
      style={{
        backgroundColor: 'rgba(223, 223, 212, 0.96)',
        backgroundImage:
          'radial-gradient(520px 360px at 50% 45%, rgba(7, 81, 76, 0.11), transparent 70%), radial-gradient(360px 260px at 50% 55%, rgba(221, 164, 77, 0.10), transparent 70%)',
        opacity: phase === 'fading' ? 0 : 1,
        transform: phase === 'fading' ? 'scale(1.03)' : 'scale(1)',
        transition: 'opacity 360ms cubic-bezier(0.22, 1, 0.36, 1), transform 360ms cubic-bezier(0.22, 1, 0.36, 1)',
        pointerEvents: phase === 'fading' ? 'none' : 'auto',
      }}
    >
      <div className="relative flex flex-col items-center gap-5">
        {/* Expanding concentric voice-wave rings */}
        <div className="relative flex items-center justify-center w-28 h-28">
          <span className="vq-splash-ring" />
          <span className="vq-splash-ring vq-splash-ring-delay" />
          <div className="relative z-10 vq-splash-logo drop-shadow-[0_14px_26px_rgba(7,81,76,0.28)]">
            <VoxQuestLogo size={72} />
          </div>
        </div>

        {/* Wordmark + hairline amber progress shimmer */}
        <div className="flex flex-col items-center gap-2 vq-splash-wordmark">
          <span className="text-[17px] font-extrabold tracking-[0.28em] text-darkTeal pl-1">
            VOXQUEST
          </span>
          <div
            className="w-24 h-[2px] rounded-full overflow-hidden"
            style={{ backgroundColor: 'rgba(7, 81, 76, 0.12)' }}
          >
            <div className="h-full w-full rounded-full vq-splash-shimmer" />
          </div>
        </div>
      </div>
    </div>
  );
};
