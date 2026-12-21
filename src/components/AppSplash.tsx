import React, { useEffect, useState } from 'react';

/**
 * Minimal 5-bar voice waveform launch reveal (~650ms, no mascot box, no progress bar).
 */
export const AppSplash: React.FC = () => {
  const [phase, setPhase] = useState<'visible' | 'fading' | 'done'>('visible');

  useEffect(() => {
    const fadeTimer = setTimeout(() => setPhase('fading'), 480);
    const doneTimer = setTimeout(() => setPhase('done'), 780);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, []);

  if (phase === 'done') return null;

  const delays = [0, 90, 180, 90, 0];
  const heights = [20, 32, 42, 32, 20];

  return (
    <div
      aria-hidden="true"
      className={`fixed inset-0 z-[200] flex flex-col items-center justify-center bg-[#DFDFD4] transition-opacity duration-300 ease-out select-none ${
        phase === 'fading' ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="flex flex-col items-center gap-4">
        <div className="flex items-center gap-1.5 h-12">
          {heights.map((h, i) => (
            <span
              key={i}
              className="w-1.5 rounded-full bg-darkTeal vq-wave-bar"
              style={{
                height: `${h}px`,
                animationDelay: `${delays[i]}ms`,
              }}
            />
          ))}
        </div>
        <span className="text-sm font-extrabold tracking-[0.2em] text-darkTeal">
          VOXQUEST
        </span>
      </div>
    </div>
  );
};
