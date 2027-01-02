import { check } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import {
  executeMandatoryUpdate,
  isUpdateRequired,
  type UpdateStatus,
} from './updaterCore';

export type { UpdateStatus };

const LATEST_MANIFEST_URL =
  'https://github.com/PavanKumar-HQ/wispr-flow-2-model/releases/latest/download/latest.json';

export const APP_VERSION = '0.1.13';

/**
 * Checks for updates using Tauri v2 official updater, and falls back to the
 * CDN-backed latest.json manifest (no 60/hr GitHub API rate limit) so outdated
 * clients are always detected and gated at scale.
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
    console.warn('Tauri updater check failed, falling back to latest.json manifest:', err);
  }

  try {
    const resp = await fetch(LATEST_MANIFEST_URL, { cache: 'no-store' });
    if (resp.ok) {
      const data = await resp.json();
      const latestTag = String(data?.version || '').replace(/^v/i, '');
      if (latestTag && isUpdateRequired(APP_VERSION, latestTag)) {
        onDetected?.(latestTag, data?.notes);
        return {
          available: true,
          version: latestTag,
          body: data?.notes,
          downloading: false,
          downloaded: false,
          error: 'Automatic in-app replacement requires manual install for this build.',
        };
      }
    }
  } catch {
    // Offline or network unreachable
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
