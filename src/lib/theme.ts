export type ThemeMode = 'light' | 'dark' | 'system';

const THEME_STORAGE_KEY = 'voxquest_theme';

export function getStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'dark' || raw === 'light' || raw === 'system') return raw;
  } catch {}
  return 'light';
}

export function resolveIsDark(mode?: string): boolean {
  const m = (mode || getStoredTheme()).toLowerCase();
  if (m === 'dark') return true;
  if (m === 'system' && typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return false;
}

export function applyTheme(mode?: string) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const chosen: ThemeMode =
    mode === 'dark' || mode === 'light' || mode === 'system' ? mode : getStoredTheme();
  const isDark = resolveIsDark(chosen);

  const root = document.documentElement;
  const isPill =
    (typeof window !== 'undefined' && window.location.hash.includes('pill')) ||
    (typeof document !== 'undefined' &&
      (document.body?.classList.contains('pill-window') ||
        document.documentElement?.classList.contains('pill-window')));

  if (isPill) {
    if (document.body) {
      document.body.style.backgroundColor = 'transparent';
      document.body.style.background = 'transparent';
    }
    if (root) {
      root.style.backgroundColor = 'transparent';
      root.style.background = 'transparent';
    }
  }

  if (isDark) {
    root.classList.add('dark');
    root.classList.remove('light');
    root.setAttribute('data-theme', 'dark');
    if (!isPill && document.body) {
      document.body.style.backgroundColor = '#121417';
      document.body.style.color = '#F3F4F6';
    }
  } else {
    root.classList.remove('dark');
    root.classList.add('light');
    root.setAttribute('data-theme', 'light');
    if (!isPill && document.body) {
      document.body.style.backgroundColor = '#DFDFD4';
      document.body.style.color = '#212121';
    }
  }

  try {
    localStorage.setItem(THEME_STORAGE_KEY, chosen);
  } catch {}
}

export function initThemeListener(onThemeChange?: (isDark: boolean) => void) {
  applyTheme(getStoredTheme());
  if (typeof window === 'undefined') return () => {};

  const onStorage = (e: StorageEvent) => {
    if (e.key === THEME_STORAGE_KEY) {
      applyTheme(e.newValue || 'light');
      onThemeChange?.(resolveIsDark(e.newValue || 'light'));
    }
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
