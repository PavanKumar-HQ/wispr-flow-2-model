import React from 'react';

interface VoxQuestLogoProps {
  size?: number;
  className?: string;
}

/**
 * Refined VoxQuest smiling robot brand mark:
 * cream outer bezel, deep teal collar, glossy dark glass visor,
 * glowing amber happy eyes & smile, ear-cups, and resonance antenna.
 */
export const VoxQuestLogo: React.FC<VoxQuestLogoProps> = ({ size = 34, className = '' }) => {
  const bezelId = React.useId();
  const visorId = React.useId();
  const tealId = React.useId();
  const glowId = React.useId();
  const shineId = React.useId();

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 ${className}`}
      aria-label="VoxQuest Robot Logo"
    >
      <defs>
        <linearGradient id={bezelId} x1="12" y1="14" x2="52" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FAF9F2" />
          <stop offset="55%" stopColor="#EAE8DC" />
          <stop offset="100%" stopColor="#D3D0C1" />
        </linearGradient>
        <linearGradient id={tealId} x1="14" y1="16" x2="50" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0E7C73" />
          <stop offset="100%" stopColor="#053B37" />
        </linearGradient>
        <linearGradient id={visorId} x1="32" y1="22" x2="32" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#122120" />
          <stop offset="100%" stopColor="#081211" />
        </linearGradient>
        <linearGradient id={shineId} x1="32" y1="22" x2="32" y2="33" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <filter id={glowId} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="1.6" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* Antenna stem & glowing tip */}
      <rect x="27" y="12.5" width="10" height="4" rx="2" fill={`url(#${tealId})`} />
      <rect x="30.6" y="6.5" width="2.8" height="7" rx="1.4" fill="#0B6B63" />
      <circle cx="32" cy="5.5" r="3" fill="#DDA44D" filter={`url(#${glowId})`} />
      <circle cx="31.2" cy="4.7" r="0.9" fill="#FFF3D1" />

      {/* Neck & subtle teal shoulder peek */}
      <rect x="26.5" y="50" width="11" height="5" rx="2" fill="#2A3433" />
      <path d="M18.5 59.5C19.5 54.8 24.5 53 32 53C39.5 53 44.5 54.8 45.5 59.5H18.5Z" fill={`url(#${tealId})`} />

      {/* Side ear-cups */}
      <rect x="4" y="26.5" width="7" height="17" rx="3.5" fill="#263030" />
      <rect x="53" y="26.5" width="7" height="17" rx="3.5" fill="#263030" />
      <path d="M6.5 31C4.5 31 3 32.8 3 35C3 37.2 4.5 39 6.5 39H7.5V31H6.5Z" fill="#178A81" />
      <path d="M57.5 31C59.5 31 61 32.8 61 35C61 37.2 59.5 39 57.5 39H56.5V31H57.5Z" fill="#178A81" />

      {/* Cream outer bezel */}
      <rect x="8.5" y="15.5" width="47" height="36" rx="14.5" fill={`url(#${bezelId})`} stroke="#212121" strokeWidth="1.2" strokeOpacity="0.18" />
      {/* Specular rim highlight on bezel */}
      <path
        d="M19 17.5H45C49.5 17.5 52.8 20 53.7 23.5"
        stroke="#FFFFFF"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeOpacity="0.85"
      />

      {/* Deep teal inner collar */}
      <rect x="12.5" y="19.5" width="39" height="28" rx="11" fill={`url(#${tealId})`} />

      {/* Glossy dark visor glass */}
      <rect x="16" y="22.8" width="32" height="21.4" rx="8.5" fill={`url(#${visorId})`} />

      {/* Curved glass reflection band */}
      <path
        d="M19 27.5C24.5 24.8 39.5 24.8 45 27.5"
        stroke={`url(#${shineId})`}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M21 26.2C26 24.4 38 24.4 43 26.2"
        stroke="#5CC5BC"
        strokeOpacity="0.28"
        strokeWidth="0.9"
        strokeLinecap="round"
      />

      {/* Glowing warm-amber happy eyes (^ ^) & smile */}
      <g filter={`url(#${glowId})`}>
        <path
          d="M21.5 34.2C22.6 31.2 26.4 31.2 27.5 34.2"
          stroke="#F7C76C"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M36.5 34.2C37.6 31.2 41.4 31.2 42.5 34.2"
          stroke="#F7C76C"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M27.2 38.2C29.4 40.6 34.6 40.6 36.8 38.2"
          stroke="#F7C76C"
          strokeWidth="2.3"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
};
