import React from 'react';

interface VoxQuestLogoProps {
  size?: number;
  className?: string;
}

/**
 * Clean geometric VoxQuest brand mark: frosted dark-teal squircle with a
 * sculpted white sound-wave "V" and warm amber resonance dot.
 */
export const VoxQuestLogo: React.FC<VoxQuestLogoProps> = ({ size = 32, className = '' }) => {
  const gradId = React.useId();
  const shineId = React.useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 ${className}`}
      aria-label="VoxQuest Logo"
    >
      <defs>
        <linearGradient id={gradId} x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0E7C73" />
          <stop offset="55%" stopColor="#07514C" />
          <stop offset="100%" stopColor="#043330" />
        </linearGradient>
        <linearGradient id={shineId} x1="20" y1="1" x2="20" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Squircle glass base */}
      <rect x="1.5" y="1.5" width="37" height="37" rx="11" fill={`url(#${gradId})`} />
      <rect
        x="1.5"
        y="1.5"
        width="37"
        height="37"
        rx="11"
        stroke="#FFFFFF"
        strokeOpacity="0.22"
        strokeWidth="1"
      />
      {/* Top specular glass sheen */}
      <path
        d="M3 12.5C3 7 7.5 3 13 3H27C32.5 3 37 7 37 12.5V15.5C30 18.5 10 18.5 3 15.5V12.5Z"
        fill={`url(#${shineId})`}
      />

      {/* Sculpted geometric "V" voice waveform mark */}
      <path
        d="M11.5 14L18.1 28.1C18.8 29.6 21.2 29.6 21.9 28.1L28.5 14"
        stroke="#FFFFFF"
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Resonance amber center wave bars */}
      <rect x="18.6" y="12" width="2.8" height="7.5" rx="1.4" fill="#DDA44D" />
      <circle cx="20" cy="22.8" r="1.5" fill="#DDA44D" />
    </svg>
  );
};
