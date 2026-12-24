import React from 'react';

interface AppSourceBadgeProps {
  source?: string | null;
  size?: 'sm' | 'md' | 'lg';
  isPlaying?: boolean;
}

export const isMusicOrVideoPlatform = (source?: string | null): boolean => {
  const s = (source || '').toLowerCase();
  return (
    s.includes('youtube') ||
    s.includes('spotify') ||
    s === 'music' ||
    s.includes('apple music')
  );
};

const renderAppLogo = (lower: string, raw: string, iconClass: string): { bg: string; icon: React.ReactNode } => {
  if (lower.includes('whatsapp')) {
    return {
      bg: 'linear-gradient(135deg, #25D366 0%, #128C7E 100%)',
      icon: (
        <svg viewBox="0 0 24 24" className={iconClass} fill="currentColor" aria-hidden="true">
          <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm5.76 14.11c-.24.68-1.41 1.3-1.95 1.38-.5.07-1.13.1-1.82-.12-.42-.13-.96-.31-1.65-.61-2.9-1.25-4.79-4.18-4.94-4.37-.14-.2-1.18-1.57-1.18-3s.75-2.13 1.01-2.42c.27-.29.58-.36.77-.36.19 0 .39 0 .56.01.18.01.42-.07.66.5.24.58.82 2 .89 2.14.07.15.12.32.02.52-.1.2-.15.32-.29.49-.15.17-.31.38-.44.51-.15.15-.3.31-.13.61.17.29.76 1.25 1.63 2.02 1.12 1 2.07 1.31 2.36 1.46.29.15.46.12.63-.07.17-.2.73-.85.92-1.14.2-.29.39-.24.66-.15.27.1 1.7.8 1.99.95.29.14.49.22.56.34.07.12.07.7-.17 1.38z" />
        </svg>
      ),
    };
  }

  if (lower.includes('brave')) {
    return {
      bg: 'linear-gradient(135deg, #FB542B 0%, #D92B1B 100%)',
      icon: (
        <svg viewBox="0 0 24 24" className={iconClass} fill="currentColor" aria-hidden="true">
          <path d="M19.3 6.2l.8-1.6-1.9-.9-1.5.7C15.3 3.5 13.7 3 12 3s-3.3.5-4.7 1.4l-1.5-.7-1.9.9.8 1.6C4 7.7 3.7 9.6 4.1 11.4l1.1 4.6c.4 1.6 1.4 3 2.8 3.9l3.3 2c.4.2.9.2 1.4 0l3.3-2c1.4-.9 2.4-2.3 2.8-3.9l1.1-4.6c.4-1.8.1-3.7-.6-5.2zM12 18.6l-2.6-1.6c-.8-.5-1.3-1.2-1.5-2.1l-.4-1.7 2.4-1.2-1.3-1.7 1.8-.9L12 11l1.6-1.6 1.8.9-1.3 1.7 2.4 1.2-.4 1.7c-.2.9-.7 1.6-1.5 2.1L12 18.6z" />
        </svg>
      ),
    };
  }

  if (lower.includes('zoom')) {
    return {
      bg: 'linear-gradient(135deg, #2D8CFF 0%, #0B5CFF 100%)',
      icon: (
        <svg viewBox="0 0 24 24" className={iconClass} fill="currentColor" aria-hidden="true">
          <path d="M4.5 7A2.5 2.5 0 002 9.5v5A2.5 2.5 0 004.5 17h9A2.5 2.5 0 0016 14.5v-5A2.5 2.5 0 0013.5 7h-9zm13.2 2.4l3.2-2.1A.7.7 0 0122 7.9v8.2a.7.7 0 01-1.1.6l-3.2-2.1V9.4z" />
        </svg>
      ),
    };
  }

  if (lower.includes('telegram')) {
    return {
      bg: 'linear-gradient(135deg, #2AABEE 0%, #229ED9 100%)',
      icon: (
        <svg viewBox="0 0 24 24" className={iconClass} fill="currentColor" aria-hidden="true">
          <path d="M20.66 3.72L2.88 10.58c-1.21.49-1.2 1.17-.22 1.47l4.56 1.42 10.56-6.66c.5-.3.96-.14.58.2l-8.55 7.72-.32 4.71c.46 0 .67-.21.93-.46l2.23-2.17 4.64 3.43c.85.47 1.47.23 1.68-.79l3.04-14.32c.31-1.25-.48-1.82-1.35-1.43z" />
        </svg>
      ),
    };
  }

  if (lower.includes('safari')) {
    return {
      bg: 'linear-gradient(135deg, #00A6FF 0%, #0066CC 100%)',
      icon: (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <polygon points="15.5 8.5 13.4 13.4 8.5 15.5 10.6 10.6 15.5 8.5" fill="currentColor" stroke="none" />
        </svg>
      ),
    };
  }

  if (lower.includes('chrome')) {
    return {
      bg: 'linear-gradient(135deg, #4285F4 0%, #1A73E8 100%)',
      icon: (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="3.5" fill="currentColor" />
        </svg>
      ),
    };
  }

  if (lower.includes('discord')) {
    return {
      bg: 'linear-gradient(135deg, #5865F2 0%, #4752C4 100%)',
      icon: (
        <svg viewBox="0 0 24 24" className={iconClass} fill="currentColor" aria-hidden="true">
          <path d="M19.27 5.33A16.4 16.4 0 0015.2 4l-.2.4a15 15 0 013.6 1.8 11.9 11.9 0 00-13.2 0A15 15 0 019 4.4L8.8 4a16.4 16.4 0 00-4.07 1.33C2.14 9.18 1.44 12.93 1.79 16.63a16.6 16.6 0 005.01 2.52l1.08-1.75a10.6 10.6 0 01-1.69-.82l.4-.31a11.7 11.7 0 0010.82 0l.4.31c-.54.32-1.1.6-1.69.82l1.08 1.75a16.6 16.6 0 005.01-2.52c.42-4.3-.71-8.01-2.94-11.3zM9.2 14.3c-.98 0-1.78-.9-1.78-2s.78-2 1.78-2c1 0 1.8.9 1.78 2 0 1.1-.78 2-1.78 2zm5.6 0c-.98 0-1.78-.9-1.78-2s.78-2 1.78-2c1 0 1.8.9 1.78 2 0 1.1-.78 2-1.78 2z" />
        </svg>
      ),
    };
  }

  if (lower.includes('vlc')) {
    return {
      bg: 'linear-gradient(135deg, #FF8800 0%, #E06000 100%)',
      icon: (
        <svg viewBox="0 0 24 24" className={iconClass} fill="currentColor" aria-hidden="true">
          <path d="M12 3l-5.5 15H4v2h16v-2h-2.5L12 3zm-2.1 9h4.2l1.1 3H8.8l1.1-3z" />
        </svg>
      ),
    };
  }

  if (lower.includes('slack')) {
    return {
      bg: 'linear-gradient(135deg, #611F69 0%, #4A154B 100%)',
      icon: (
        <svg viewBox="0 0 24 24" className={iconClass} fill="currentColor" aria-hidden="true">
          <path d="M6 15a2 2 0 11-2-2h2v2zm1 0a2 2 0 114 0v5a2 2 0 11-4 0v-5zM9 6a2 2 0 112-2v2H9zm0 1a2 2 0 110 4H4a2 2 0 110-4h5zm9 2a2 2 0 112 2h-2V9zm-1 0a2 2 0 11-4 0V4a2 2 0 114 0v5zm-2 9a2 2 0 11-2 2v-2h2zm0-1a2 2 0 110-4h5a2 2 0 110 4h-5z" />
        </svg>
      ),
    };
  }

  const initials = raw.slice(0, 2).toUpperCase() || 'AP';
  return {
    bg: 'linear-gradient(135deg, #0E6B78 0%, #094552 100%)',
    icon: <span>{initials}</span>,
  };
};

export const AppSourceBadge: React.FC<AppSourceBadgeProps> = ({
  source,
  size = 'md',
  isPlaying = false,
}) => {
  const raw = (source || 'App').trim();
  const lower = raw.toLowerCase();

  const sizeClass =
    size === 'sm'
      ? 'w-4 h-4 rounded-[5px] text-[7px]'
      : size === 'lg'
      ? 'w-11 h-11 rounded-xl text-[13px]'
      : 'w-8 h-8 rounded-lg text-[10px]';

  const iconClass =
    size === 'sm' ? 'w-2.5 h-2.5' : size === 'lg' ? 'w-6 h-6' : 'w-4 h-4';

  const { bg, icon } = renderAppLogo(lower, raw, iconClass);

  return (
    <div
      className={`${sizeClass} relative flex items-center justify-center font-extrabold tracking-tight text-white shrink-0 border border-white/30 shadow-sm select-none`}
      style={{ background: bg }}
      title={raw}
      aria-label={raw}
    >
      {icon}
      {isPlaying && size !== 'sm' && (
        <span className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-300 border border-[#094552] animate-pulse" />
      )}
    </div>
  );
};
