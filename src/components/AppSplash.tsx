import React, { useEffect, useState } from 'react';
import { VoxQuestLogo } from './VoxQuestLogo';

const LEFT_BARS = [14, 24, 34, 22];
const RIGHT_BARS = [22, 34, 24, 14];

/**
 * Teal aurora launch reveal with dual reactive equalizer waveforms flanking
 * the smiling VoxQuest robot mark — zero spinner rings, zero plain background.
 */
export const AppSplash: React.FC = () => {
  const [phase, setPhase] = useState<'visible' | 'fading' | 'done'>('visible');

  useEffect(() => {
    const fadeTimer = setTimeout(() => setPhase('fading'), 1450);
    const doneTimer = setTimeout(() => setPhase('done'), 1950);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, []);

  if (phase === 'done') return null;

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-[200] flex flex-col items-center justify-center overflow-hidden select-none"
      style={{
        background: 'linear-gradient(145deg, #094552 0%, #0E6B78 52%, #138794 100%)',
        opacity: phase === 'fading' ? 0 : 1,
        transform: phase === 'fading' ? 'translateY(-14px) scale(1.03)' : 'translateY(0) scale(1)',
        transition: 'opacity 480ms cubic-bezier(0.22, 1, 0.36, 1), transform 480ms cubic-bezier(0.22, 1, 0.36, 1)',
        pointerEvents: phase === 'fading' ? 'none' : 'auto',
      }}
    >
      {/* Drifting ambient teal aurora orbs */}
      <div
        className="pointer-events-none absolute -top-28 -left-24 w-[420px] h-[420px] rounded-full blur-[90px] vq-aurora-a"
        style={{ background: 'radial-gradient(circle, rgba(56, 189, 212, 0.45) 0%, transparent 70%)' }}
      />
      <div
        className="pointer-events-none absolute -bottom-32 -right-20 w-[460px] h-[460px] rounded-full blur-[100px] vq-aurora-b"
        style={{ background: 'radial-gradient(circle, rgba(14, 165, 194, 0.35) 0%, transparent 70%)' }}
      />

      {/* Fine diagonal sheen texture */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.06]"
        style={{
          backgroundImage:
            'radial-gradient(rgba(255,255,255,0.9) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
        }}
      />

      {/* Center stage: Left EQ bars — Robot Logo — Right EQ bars */}
      <div className="relative z-10 flex flex-col items-center gap-6">
        <div className="flex items-center gap-5">
          <div className="flex items-center gap-1.5 h-10">
            {LEFT_BARS.map((h, i) => (
              <span
                key={`l-${i}`}
                className="w-[3.5px] rounded-full vq-eq-bar"
                style={{
                  height: `${h}px`,
                  background: 'linear-gradient(180deg, #67E8F9 0%, #0E93A6 100%)',
                  animationDelay: `${i * 95}ms`,
                }}
              />
            ))}
          </div>

          <div className="vq-splash-logo drop-shadow-[0_18px_36px_rgba(0,0,0,0.45)]">
            <VoxQuestLogo size={76} />
          </div>

          <div className="flex items-center gap-1.5 h-10">
            {RIGHT_BARS.map((h, i) => (
              <span
                key={`r-${i}`}
                className="w-[3.5px] rounded-full vq-eq-bar"
                style={{
                  height: `${h}px`,
                  background: 'linear-gradient(180deg, #67E8F9 0%, #0E93A6 100%)',
                  animationDelay: `${(RIGHT_BARS.length - 1 - i) * 95}ms`,
                }}
              />
            ))}
          </div>
        </div>

        {/* Crisp wordmark */}
        <div className="flex flex-col items-center gap-2 vq-splash-wordmark">
          <span
            className="text-xl font-extrabold tracking-[0.34em] pl-1"
            style={{
              background: 'linear-gradient(90deg, #FFFFFF 0%, #CFFAFE 55%, #67E8F9 100%)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            VOXQUEST
          </span>
        </div>
      </div>
    </div>
  );
};
