import React from 'react';

interface AppSourceBadgeProps {
  source?: string | null;
  size?: 'sm' | 'md' | 'lg';
  isPlaying?: boolean;
}

const APP_STYLES: Array<{ match: string; bg: string; label: string }> = [
  { match: 'whatsapp', bg: 'linear-gradient(135deg, #25D366 0%, #128C7E 100%)', label: 'WA' },
  { match: 'zoom', bg: 'linear-gradient(135deg, #2D8CFF 0%, #0B5CFF 100%)', label: 'ZM' },
  { match: 'slack', bg: 'linear-gradient(135deg, #611F69 0%, #4A154B 100%)', label: 'SL' },
  { match: 'discord', bg: 'linear-gradient(135deg, #5865F2 0%, #4752C4 100%)', label: 'DC' },
  { match: 'teams', bg: 'linear-gradient(135deg, #7B83EB 0%, #464EB8 100%)', label: 'TM' },
  { match: 'telegram', bg: 'linear-gradient(135deg, #2AABEE 0%, #229ED9 100%)', label: 'TG' },
  { match: 'facetime', bg: 'linear-gradient(135deg, #34C759 0%, #248A3D 100%)', label: 'FT' },
  { match: 'safari', bg: 'linear-gradient(135deg, #00A6FF 0%, #0066CC 100%)', label: 'SF' },
  { match: 'chrome', bg: 'linear-gradient(135deg, #4285F4 0%, #1A73E8 100%)', label: 'CH' },
  { match: 'brave', bg: 'linear-gradient(135deg, #FB542B 0%, #D93814 100%)', label: 'BR' },
  { match: 'arc', bg: 'linear-gradient(135deg, #FF5C77 0%, #C8375B 100%)', label: 'AR' },
  { match: 'vlc', bg: 'linear-gradient(135deg, #FF8800 0%, #E06000 100%)', label: 'VL' },
];

export const isMusicOrVideoPlatform = (source?: string | null): boolean => {
  const s = (source || '').toLowerCase();
  return (
    s.includes('youtube') ||
    s.includes('spotify') ||
    s === 'music' ||
    s.includes('apple music')
  );
};

export const AppSourceBadge: React.FC<AppSourceBadgeProps> = ({
  source,
  size = 'md',
  isPlaying = false,
}) => {
  const raw = (source || 'App').trim();
  const lower = raw.toLowerCase();
  const matched = APP_STYLES.find((entry) => lower.includes(entry.match));
  const label = matched?.label ?? (raw.slice(0, 2).toUpperCase() || 'AP');
  const bg = matched?.bg ?? 'linear-gradient(135deg, #0E6B78 0%, #094552 100%)';

  const sizeClass =
    size === 'sm'
      ? 'w-4 h-4 rounded-[5px] text-[7px]'
      : size === 'lg'
      ? 'w-11 h-11 rounded-xl text-[13px]'
      : 'w-8 h-8 rounded-lg text-[10px]';

  return (
    <div
      className={`${sizeClass} relative flex items-center justify-center font-extrabold tracking-tight text-white shrink-0 border border-white/30 shadow-sm select-none`}
      style={{ background: bg }}
      title={raw}
      aria-label={raw}
    >
      <span>{label}</span>
      {isPlaying && size !== 'sm' && (
        <span className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-300 border border-[#094552] animate-pulse" />
      )}
    </div>
  );
};
