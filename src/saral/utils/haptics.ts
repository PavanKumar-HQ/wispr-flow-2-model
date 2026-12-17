// Haptic feedback utility with graceful web fallback (desktop-safe)

export type HapticType = 'light' | 'medium' | 'heavy' | 'selection' | 'success' | 'warning' | 'error';

export async function triggerHaptic(type: HapticType = 'light'): Promise<void> {
  if (typeof window === 'undefined') return;

  // Web fallback
  try {
    if ('navigator' in window && 'vibrate' in navigator && typeof navigator.vibrate === 'function') {
      switch (type) {
        case 'light':
        case 'selection':
          navigator.vibrate(10);
          break;
        case 'medium':
          navigator.vibrate(22);
          break;
        case 'heavy':
        case 'error':
          navigator.vibrate([35, 30, 45]);
          break;
        case 'success':
          navigator.vibrate([15, 40, 20]);
          break;
        case 'warning':
          navigator.vibrate([25, 30, 25]);
          break;
        default:
          navigator.vibrate(12);
          break;
      }
    }
  } catch {
    // Graceful fallback
  }
}
