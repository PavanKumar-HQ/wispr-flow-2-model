'use client';

import React, { useState, useEffect } from 'react';
import { 
  Download, 
  Apple, 
  Monitor, 
  Terminal, 
  CheckCircle2, 
  ShieldCheck, 
  Smartphone,
  Copy,
  Check,
  X 
} from 'lucide-react';

const MAC_BREW_CMD = 'brew install --cask PavanKumar-HQ/voxquest/voxquest';
const MAC_INSTALL_CMD = 'curl -fsSL https://raw.githubusercontent.com/PavanKumar-HQ/wispr-flow-2-model/main/install.sh | bash';

export type PlatformKey = 'mac-arm' | 'mac-intel' | 'windows' | 'linux' | 'mobile';

export interface PlatformInfo {
  id: PlatformKey;
  name: string;
  badge: string;
  osFamily: 'mac' | 'windows' | 'linux' | 'mobile';
  architecture: string;
  format: string;
  recommendedFilename: string;
  downloadUrl: string;
  directDownloadUrl: string;
  checksum: string;
  instructions: string[];
}

const GITHUB_RELEASES_LATEST = 'https://github.com/PavanKumar-HQ/wispr-flow-2-model/releases/latest';
const GITHUB_RELEASES_API = 'https://api.github.com/repos/PavanKumar-HQ/wispr-flow-2-model/releases/latest';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Direct Installer';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

const DEFAULT_PLATFORMS: Record<PlatformKey, PlatformInfo> = {
  'mac-arm': {
    id: 'mac-arm',
    name: 'macOS (Apple Silicon M1/M2/M3/M4)',
    badge: 'APPLE SILICON',
    osFamily: 'mac',
    architecture: 'Apple Silicon (aarch64)',
    format: '.dmg installer (GitHub Release)',
    recommendedFilename: 'VoxQuest_aarch64.dmg',
    downloadUrl: GITHUB_RELEASES_LATEST,
    directDownloadUrl: GITHUB_RELEASES_LATEST,
    checksum: 'GitHub Releases • macOS arm64',
    instructions: [
      'Download the aarch64 .dmg installer and drag VoxQuest to Applications.',
      'If macOS says "Not Opened", click Done → System Settings → Privacy & Security → Open Anyway (or run: xattr -cr /Applications/VoxQuest.app).',
      'Grant Accessibility & Microphone permissions when prompted.',
      'Press shortcut or click the floating pill to dictate anywhere!'
    ],
  },
  'mac-intel': {
    id: 'mac-intel',
    name: 'macOS (Intel x86_64)',
    badge: 'INTEL MAC',
    osFamily: 'mac',
    architecture: 'Intel (x86_64)',
    format: '.dmg installer (GitHub Release)',
    recommendedFilename: 'VoxQuest_x64.dmg',
    downloadUrl: GITHUB_RELEASES_LATEST,
    directDownloadUrl: GITHUB_RELEASES_LATEST,
    checksum: 'GitHub Releases • macOS x64',
    instructions: [
      'Download the x64 .dmg installer and drag VoxQuest to Applications.',
      'If macOS says "Not Opened", click Done → System Settings → Privacy & Security → Open Anyway (or run: xattr -cr /Applications/VoxQuest.app).',
      'Grant Accessibility & Microphone permissions when prompted.',
      'Press shortcut or click the floating pill to dictate anywhere!'
    ],
  },
  'windows': {
    id: 'windows',
    name: 'Windows 10 / 11 (64-bit)',
    badge: 'WINDOWS 64-BIT',
    osFamily: 'windows',
    architecture: 'x64 (AMD64)',
    format: '.exe / .msi installer (GitHub Release)',
    recommendedFilename: 'VoxQuest_x64-setup.exe',
    downloadUrl: GITHUB_RELEASES_LATEST,
    directDownloadUrl: GITHUB_RELEASES_LATEST,
    checksum: 'GitHub Releases • Windows NSIS/MSI',
    instructions: [
      'Download the Windows setup .exe or .msi from the GitHub Releases page.',
      'Run the setup wizard to install VoxQuest into your user programs directory.',
      'Launch VoxQuest from your Desktop or Start Menu.',
      'Dictate into Notepad, VS Code, Slack, or any Windows application!'
    ],
  },
  'linux': {
    id: 'linux',
    name: 'Linux (Debian / Ubuntu / Fedora / Arch)',
    badge: 'APPIMAGE & DEB',
    osFamily: 'linux',
    architecture: 'x86_64',
    format: '.AppImage / .deb (GitHub Release)',
    recommendedFilename: 'VoxQuest_amd64.AppImage',
    downloadUrl: GITHUB_RELEASES_LATEST,
    directDownloadUrl: GITHUB_RELEASES_LATEST,
    checksum: 'GitHub Releases • Linux x64',
    instructions: [
      'Download the .AppImage or .deb package from the GitHub Releases page.',
      'For AppImage: chmod +x VoxQuest*.AppImage && ./VoxQuest*.AppImage',
      'Launch VoxQuest from application launcher or terminal.',
      'Ensure audio input and accessibility permissions are active.'
    ],
  },
  'mobile': {
    id: 'mobile',
    name: 'Android (VoxQuest Mobile Companion)',
    badge: 'ANDROID APK',
    osFamily: 'mobile',
    architecture: 'ARM64 / Universal Android',
    format: '.apk installer (Android 8.0+)',
    recommendedFilename: 'VoxQuest-android.apk',
    downloadUrl: GITHUB_RELEASES_LATEST,
    directDownloadUrl: GITHUB_RELEASES_LATEST,
    checksum: 'GitHub Releases • Android APK',
    instructions: [
      'Download VoxQuest-android.apk directly onto your Android device.',
      'Tap the APK and allow "Install unknown apps" for your browser/Files app if prompted.',
      'Grant Microphone permission and enable the VoxQuest Voice Keyboard in Android Settings.',
      'Dictate inside the app (auto-copies to clipboard) or switch to VoxQuest Keyboard in any app!'
    ],
  },
};

export function SmartDownloadSection() {
  const [detectedKey, setDetectedKey] = useState<PlatformKey>('mac-arm');
  const [isMobileDevice, setIsMobileDevice] = useState<boolean>(false);
  const [downloadModal, setDownloadModal] = useState<{
    isOpen: boolean;
    platform: PlatformInfo;
    downloadStarted: boolean;
  }>({
    isOpen: false,
    platform: DEFAULT_PLATFORMS['mac-arm'],
    downloadStarted: false,
  });
  const [platforms, setPlatforms] = useState<Record<PlatformKey, PlatformInfo>>(DEFAULT_PLATFORMS);
  const [latestTag, setLatestTag] = useState<string>('0.1.5');
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const handleCopyCommand = (cmd: string) => {
    navigator.clipboard?.writeText(cmd);
    setCopiedCmd(cmd);
    setTimeout(() => setCopiedCmd((prev) => (prev === cmd ? null : prev)), 2000);
  };

  // 1. Detect Client Operating System & Architecture + Resolve Direct GitHub Release Assets
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const ua = navigator.userAgent.toLowerCase();
    const platform = (navigator.platform || '').toLowerCase();

    const isMobile = /android|iphone|ipad|ipod|mobile/.test(ua);
    setIsMobileDevice(isMobile);

    let detected: PlatformKey = 'mac-arm';

    if (isMobile) {
      detected = 'mobile';
    } else if (ua.includes('mac') || platform.includes('mac')) {
      const isAppleSilicon = 
        navigator.maxTouchPoints > 2 || 
        ua.includes('arm64') || 
        (window as any)?.navigator?.userAgentData?.brands?.some((b: any) => b.brand?.toLowerCase().includes('apple'));
      
      detected = isAppleSilicon ? 'mac-arm' : 'mac-intel';
    } else if (ua.includes('win') || platform.includes('win')) {
      detected = 'windows';
    } else if (ua.includes('linux') || platform.includes('linux')) {
      detected = 'linux';
    }

    setDetectedKey(detected);

    fetch(GITHUB_RELEASES_API, { headers: { Accept: 'application/vnd.github+json' } })
      .then((res) => (res.ok ? res.json() : null))
      .then((release) => {
        if (!release || !Array.isArray(release.assets)) return;
        if (release.tag_name) setLatestTag(String(release.tag_name).replace(/^v/, ''));
        const assets: Array<{ name: string; browser_download_url: string; size: number }> = release.assets;

        const findAsset = (pred: (name: string) => boolean) =>
          assets.find((a) => pred(a.name.toLowerCase()) && !a.name.toLowerCase().endsWith('.sig'));

        const macArm = findAsset((n) => n.endsWith('.dmg') && n.includes('aarch64'));
        const macIntel = findAsset((n) => n.endsWith('.dmg') && (n.includes('x64') || n.includes('x86_64')));
        const winExe = findAsset((n) => n.endsWith('-setup.exe') || n.endsWith('.exe'));
        const linuxApp = findAsset((n) => n.endsWith('.appimage'));
        const androidApk = findAsset((n) => n.endsWith('.apk'));

        setPlatforms((prev) => ({
          'mac-arm': macArm
            ? {
                ...prev['mac-arm'],
                recommendedFilename: macArm.name,
                downloadUrl: macArm.browser_download_url,
                directDownloadUrl: macArm.browser_download_url,
                checksum: `${formatBytes(macArm.size)} • macOS arm64`,
              }
            : prev['mac-arm'],
          'mac-intel': macIntel
            ? {
                ...prev['mac-intel'],
                recommendedFilename: macIntel.name,
                downloadUrl: macIntel.browser_download_url,
                directDownloadUrl: macIntel.browser_download_url,
                checksum: `${formatBytes(macIntel.size)} • macOS x64`,
              }
            : prev['mac-intel'],
          windows: winExe
            ? {
                ...prev.windows,
                recommendedFilename: winExe.name,
                downloadUrl: winExe.browser_download_url,
                directDownloadUrl: winExe.browser_download_url,
                checksum: `${formatBytes(winExe.size)} • Windows NSIS`,
              }
            : prev.windows,
          linux: linuxApp
            ? {
                ...prev.linux,
                recommendedFilename: linuxApp.name,
                downloadUrl: linuxApp.browser_download_url,
                directDownloadUrl: linuxApp.browser_download_url,
                checksum: `${formatBytes(linuxApp.size)} • Linux AppImage`,
              }
            : prev.linux,
          mobile: androidApk
            ? {
                ...prev.mobile,
                recommendedFilename: androidApk.name,
                downloadUrl: androidApk.browser_download_url,
                directDownloadUrl: androidApk.browser_download_url,
                checksum: `${formatBytes(androidApk.size)} • Android APK`,
              }
            : prev.mobile,
        }));
      })
      .catch(() => {
        // Fallback to DEFAULT_PLATFORMS pointing to GITHUB_RELEASES_LATEST
      });
  }, []);

  // 2. Initiate Direct Binary Download (or Releases page fallback)
  const handleDownload = (platform: PlatformInfo) => {
    const directUrl = platform.downloadUrl || platform.directDownloadUrl;
    const lowerUrl = directUrl.toLowerCase();
    const isDirectFile =
      lowerUrl.endsWith('.apk') ||
      lowerUrl.endsWith('.dmg') ||
      lowerUrl.endsWith('.exe') ||
      lowerUrl.endsWith('.msi') ||
      lowerUrl.endsWith('.appimage');

    setDownloadModal({
      isOpen: true,
      platform,
      downloadStarted: isDirectFile,
    });

    try {
      const a = document.createElement('a');
      a.href = directUrl;
      if (isDirectFile) {
        a.download = platform.recommendedFilename;
      } else {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch {
      window.open(directUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const detectedPlatform = platforms[detectedKey];

  return (
    <div className="w-full space-y-8 sm:space-y-10 font-sans">
      {/* Mobile Notice if user is browsing from a phone */}
      {isMobileDevice && (
        <div className="p-4 sm:p-5 rounded-2xl bg-[#07514C]/90 border border-[#DDA44D]/40 text-white flex items-start gap-3 shadow-lg">
          <div className="p-2 bg-[#DDA44D] text-[#212121] rounded-xl shrink-0 mt-0.5">
            <Smartphone className="w-4 h-4" />
          </div>
          <div className="space-y-1 text-xs">
            <span className="font-bold text-[#DDA44D] uppercase font-mono tracking-wider">
              Mobile Browser Detected
            </span>
            <p className="text-white/85 leading-relaxed">
              VoxQuest desktop client is designed for macOS, Windows, and Linux. For Android smartphones, install the native companion build with the floating trigger bubble.
            </p>
          </div>
        </div>
      )}

      {/* HERO AUTO-DETECTED PLATFORM CARD */}
      <div className="p-5 sm:p-8 md:p-10 rounded-2xl bg-white/[0.06] backdrop-blur-xl border border-white/15 shadow-2xl">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6 sm:gap-8">
          <div className="space-y-3 flex-1 w-full">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1.5 px-3 py-1 bg-[#DDA44D]/20 text-[#DDA44D] font-mono text-[11px] font-bold rounded-full border border-[#DDA44D]/40">
                <span className="w-2 h-2 rounded-full bg-[#DDA44D] animate-pulse inline-block" />
                <span>RECOMMENDED FOR YOUR SYSTEM</span>
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-white/10 text-white border border-white/20 font-mono text-[11px] font-bold">
                {detectedPlatform.badge}
              </span>
            </div>

            <h2 className="font-pixel text-base sm:text-xl text-white tracking-tight leading-relaxed">
              {detectedPlatform.name}
            </h2>

            <p className="text-xs sm:text-sm text-white/80 leading-relaxed max-w-2xl">
              Native application installer optimized for your hardware. Runs 100% on-device with zero cloud streaming and complete offline Whisper voice dictation.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1 font-mono text-[11px] sm:text-xs text-white/70">
              <span className="flex items-center gap-1.5 text-white">
                <ShieldCheck className="w-4 h-4 text-[#DDA44D]" />
                Format: <strong>{detectedPlatform.format}</strong>
              </span>
              <span>&bull;</span>
              <span>Arch: <strong>{detectedPlatform.architecture}</strong></span>
              <span>&bull;</span>
              <span className="text-[#DDA44D] font-bold">Direct Standalone Binary</span>
            </div>

            {detectedPlatform.osFamily === 'mac' && (
              <div className="mt-3 p-3.5 rounded-xl bg-black/45 border border-[#DDA44D]/40 space-y-3 max-w-2xl">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#DDA44D] font-bold">
                  Recommended for macOS (Guided One-Command Install)
                </div>
                {[
                  { label: 'Homebrew', cmd: MAC_BREW_CMD },
                  { label: 'Terminal (curl + SHA-256 verify)', cmd: MAC_INSTALL_CMD },
                ].map((item) => (
                  <div key={item.label} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-white/60">
                      <span>{item.label}</span>
                      <button
                        type="button"
                        onClick={() => handleCopyCommand(item.cmd)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
                      >
                        {copiedCmd === item.cmd ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedCmd === item.cmd ? 'Copied!' : 'Copy'}</span>
                      </button>
                    </div>
                    <code className="block px-2.5 py-1.5 rounded bg-black/50 text-[11px] font-mono text-white/95 break-all select-all">
                      {item.cmd}
                    </code>
                  </div>
                ))}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-white/10 text-[10px] font-mono text-white/75">
                  <div>1. Check macOS &amp; arch</div>
                  <div>2. Download release</div>
                  <div>3. Verify SHA-256</div>
                  <div>4. Install &amp; launch</div>
                </div>
                <div className="text-[10px] text-white/55 leading-relaxed">
                  Open-source &amp; inspectable on GitHub. SHA-256 verifies release integrity; VoxQuest is ad-hoc signed (not Apple-notarized).
                </div>
              </div>
            )}
          </div>

          {/* Primary Direct Download Action */}
          <div className="w-full md:w-auto flex flex-col items-stretch gap-2.5 shrink-0">
            <button
              onClick={() => handleDownload(detectedPlatform)}
              className="w-full sm:w-auto px-6 sm:px-8 py-3.5 sm:py-4 rounded-xl bg-gradient-to-r from-[#DDA44D] to-[#C99039] hover:from-[#E5B25F] hover:to-[#DDA44D] text-[#212121] font-pixel text-[10px] sm:text-[11px] tracking-wide shadow-xl hover:shadow-[#DDA44D]/30 transition-all flex items-center justify-center gap-2.5 cursor-pointer active:scale-95"
            >
              <Download className="w-4 h-4 sm:w-5 sm:h-5 text-[#212121]" />
              <span>DOWNLOAD VOXQUEST FREE</span>
            </button>
            <div className="text-[11px] font-mono text-center text-white/60">
              Version {latestTag} &middot; {detectedPlatform.checksum}
            </div>
            {detectedPlatform.osFamily === 'mac' && (
              <div className="text-[10px] font-mono text-center text-[#DDA44D]/80 max-w-[230px] mx-auto">
                Browser .dmg requires Open Anyway; use Homebrew or curl above to skip it.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ALL PLATFORMS CATALOG */}
      <div className="space-y-4">
        <div className="flex items-center justify-between text-xs font-mono font-bold text-white/70 uppercase px-1">
          <span>All OS Releases</span>
          <span>Offline Packages</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(Object.keys(platforms) as PlatformKey[]).map((key) => {
            const p = platforms[key];
            const isSelected = key === detectedKey;

            return (
              <div
                key={p.id}
                className={`p-4 sm:p-5 rounded-xl border transition-all flex flex-col justify-between ${
                  isSelected
                    ? 'bg-white/[0.08] border-[#DDA44D]/60 shadow-lg ring-1 ring-[#DDA44D]/30'
                    : 'bg-white/[0.03] border-white/10 hover:border-white/25'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2 sm:mb-3">
                    <div className="flex items-center gap-2">
                      {p.osFamily === 'mac' && <Apple className="w-4 h-4 sm:w-5 sm:h-5 text-[#DDA44D]" />}
                      {p.osFamily === 'windows' && <Monitor className="w-4 h-4 sm:w-5 sm:h-5 text-blue-400" />}
                      {p.osFamily === 'linux' && <Terminal className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400" />}
                      {p.osFamily === 'mobile' && <Smartphone className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-400" />}
                      <span className="font-pixel text-[11px] sm:text-xs text-white">{p.name}</span>
                    </div>
                    {isSelected && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[#DDA44D]/20 text-[#DDA44D] border border-[#DDA44D]/40 shrink-0">
                        DETECTED
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] sm:text-xs text-white/70 font-mono mb-4">
                    {p.format} &bull; {p.architecture}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-white/10 gap-2">
                  <span className="text-[10px] sm:text-[11px] font-mono text-white/50 truncate">{p.checksum}</span>
                  <button
                    onClick={() => handleDownload(p)}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-white/10 hover:bg-white/20 text-white border border-white/15 transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 shrink-0"
                  >
                    <Download className="w-3.5 h-3.5 text-[#DDA44D]" />
                    <span>Download</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* DOWNLOAD SUCCESS & INSTALLATION MODAL */}
      {downloadModal.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-fadeIn">
          <div className="relative w-full max-w-lg p-5 sm:p-8 rounded-2xl bg-[#0D2422] border border-white/20 text-white shadow-2xl space-y-4 sm:space-y-5 max-h-[90vh] overflow-y-auto">
            <button
              onClick={() => setDownloadModal((prev) => ({ ...prev, isOpen: false }))}
              className="absolute top-4 right-4 p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white/70 hover:text-white transition-colors"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#DDA44D]/20 text-[#DDA44D] border border-[#DDA44D]/40 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm sm:text-base text-white">
                  Download Initiated!
                </h3>
                <p className="text-[11px] sm:text-xs text-white/70 font-mono truncate max-w-[240px] sm:max-w-none">
                  {downloadModal.platform.recommendedFilename}
                </p>
              </div>
            </div>

            <div className="p-3.5 sm:p-4 rounded-xl bg-white/[0.04] border border-white/10 space-y-2 text-xs">
              <div className="font-bold text-white uppercase tracking-wider font-mono text-[11px]">
                Setup Instructions ({downloadModal.platform.name})
              </div>
              <ol className="list-decimal list-inside space-y-1.5 text-white/80 leading-relaxed font-sans">
                {downloadModal.platform.instructions.map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ol>
              {downloadModal.platform.osFamily === 'mac' && (
                <div className="mt-2 pt-2 border-t border-white/10 space-y-1">
                  <div className="text-[10px] font-mono text-[#DDA44D] uppercase font-bold">
                    Or install in 1 command (no Gatekeeper warning):
                  </div>
                  <code className="block p-2 rounded bg-black/40 text-[10px] font-mono text-white/90 break-all select-all">
                    {MAC_INSTALL_CMD}
                  </code>
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs pt-1">
              <a
                href={downloadModal.platform.directDownloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#DDA44D] hover:underline font-mono text-center sm:text-left"
              >
                Open GitHub Releases &rarr;
              </a>
              <button
                onClick={() => setDownloadModal((prev) => ({ ...prev, isOpen: false }))}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-white text-[#212121] font-bold text-xs hover:bg-neutral-200 transition-all cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
