export interface UpdateStatus {
  available: boolean;
  version?: string;
  body?: string;
  downloading: boolean;
  downloaded: boolean;
  error?: string;
}

export interface UpdaterCheckHandle {
  available: boolean;
  version: string;
  body?: string;
  downloadAndInstall: (
    onEvent?: (event: { event: string; data?: { contentLength?: number; chunkLength?: number } }) => void
  ) => Promise<void>;
}

/** Compares two semver strings (ignoring leading 'v'). Returns 1 if a > b, -1 if a < b, 0 if equal. */
export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function isUpdateRequired(currentVersion: string, latestVersion: string): boolean {
  return compareSemver(latestVersion, currentVersion) > 0;
}

export async function executeMandatoryUpdate(opts: {
  checkFn: () => Promise<UpdaterCheckHandle | null | undefined>;
  relaunchFn: () => Promise<void>;
  onDetected?: (version: string, body?: string) => void;
  onProgress?: (progressText: string) => void;
}): Promise<UpdateStatus> {
  const update = await opts.checkFn();
  if (!update || !update.available) {
    return { available: false, downloading: false, downloaded: false };
  }

  opts.onDetected?.(update.version, update.body);
  opts.onProgress?.(`Downloading VoxQuest v${update.version}...`);

  let downloadedBytes = 0;
  let contentLength = 0;

  try {
    await update.downloadAndInstall((event) => {
      switch (event.event) {
        case 'Started':
          contentLength = event.data?.contentLength || 0;
          break;
        case 'Progress':
          downloadedBytes += event.data?.chunkLength || 0;
          if (contentLength > 0 && opts.onProgress) {
            const pct = Math.round((downloadedBytes / contentLength) * 100);
            opts.onProgress(`Downloading update: ${pct}%`);
          }
          break;
        case 'Finished':
          opts.onProgress?.('Update downloaded and verified. Restarting...');
          break;
      }
    });

    await opts.relaunchFn();
    return {
      available: true,
      version: update.version,
      body: update.body,
      downloading: false,
      downloaded: true,
    };
  } catch (err: any) {
    return {
      available: true,
      version: update.version,
      body: update.body,
      downloading: false,
      downloaded: false,
      error: String(err?.message || err),
    };
  }
}
