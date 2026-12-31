import { check } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import {
  executeMandatoryUpdate,
  isUpdateRequired,
  type UpdateStatus,
} from './updaterCore';

export type { UpdateStatus };

const GITHUB_LATEST_RELEASE_API =
  'https://api.github.com/repos/PavanKumar-HQ/wispr-flow-2-model/releases/latest';

export const APP_VERSION = '0.1.7';

/**
 * Checks for updates using Tauri v2 official updater, and falls back to GitHub Releases
 * version check so outdated clients are always detected and gated.
 */
export async function checkForAppUpdates(
  onProgress?: (progressText: string) => void,
  onDetected?: (version: string, body?: string) => void
): Promise<UpdateStatus> {
  try {
    const res = await executeMandatoryUpdate({
      checkFn: () => check(),
      relaunchFn: relaunchToApplyUpdate,
      onDetected,
      onProgress,
    });
    if (res.available) {
      return res;
    }
  } catch (err: any) {
    console.warn('Tauri updater check failed, falling back to GitHub release check:', err);
  }

  try {
    const resp = await fetch(GITHUB_LATEST_RELEASE_API, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (resp.ok) {
      const data = await resp.json();
      const latestTag = String(data?.tag_name || '').replace(/^v/i, '');
      if (latestTag && isUpdateRequired(APP_VERSION, latestTag)) {
        onDetected?.(latestTag, data?.body);
        return {
          available: true,
          version: latestTag,
          body: data?.body,
          downloading: false,
          downloaded: false,
          error: 'Automatic in-app replacement requires manual install for this build.',
        };
      }
    }
  } catch {
    // Offline or rate-limited
  }

  return { available: false, downloading: false, downloaded: false };
}

/**
 * Restarts VoxQuest to apply the downloaded update.
 */
export async function relaunchToApplyUpdate(): Promise<void> {
  try {
    await relaunch();
  } catch (err) {
    console.error('Failed to relaunch:', err);
  }
}
