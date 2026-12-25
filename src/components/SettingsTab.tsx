import React, { useEffect, useState } from 'react';
import { Keyboard, Mic, Sliders, Shield, Target, CheckCircle2, AlertTriangle, ExternalLink, RotateCcw, BookOpen, Radio, RefreshCw, DownloadCloud, Bot, Layers, PanelBottom, Activity, Moon, Sun, Snowflake } from 'lucide-react';
import { AppSettings, SystemCapabilities } from '../types';
import { safeInvoke } from '../lib/ipc';
import { checkForAppUpdates, relaunchToApplyUpdate, UpdateStatus } from '../lib/updater';
import { isSeasonalEffectsEnabled } from './ChristmasEffect';

interface SettingsTabProps {
  settings: AppSettings;
  devices: string[];
  onUpdate: (newSettings: AppSettings) => void;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  settings,
  devices,
  onUpdate,
}) => {
  const [accessChecked, setAccessChecked] = useState<boolean | null>(null);
  const [isRecordingShortcut, setIsRecordingShortcut] = useState<boolean>(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState<boolean>(false);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const [confirmResetProfile, setConfirmResetProfile] = useState(false);
  const [resetProfileMsg, setResetProfileMsg] = useState<string | null>(null);
  const [sysCaps, setSysCaps] = useState<SystemCapabilities | null>(null);
  const [axDiag, setAxDiag] = useState<{ permission_granted: boolean; frontmost_app?: string | null; window_title?: string | null; error?: string | null } | null>(null);
  const [isRunningDiag, setIsRunningDiag] = useState(false);
  const [christmasEnabled, setChristmasEnabled] = useState<boolean>(() => isSeasonalEffectsEnabled());

  const handleToggleChristmas = (next: boolean) => {
    setChristmasEnabled(next);
    try {
      localStorage.setItem('voxquest_christmas_effect', String(next));
    } catch {}
    window.dispatchEvent(new Event('voxquest-christmas-changed'));
  };

  const runDiagnostics = async () => {
    setIsRunningDiag(true);
    try {
      const [caps, ax] = await Promise.all([
        safeInvoke<SystemCapabilities>('get_system_capabilities').catch(() => null),
        safeInvoke<{ permission_granted: boolean; frontmost_app?: string | null; window_title?: string | null; error?: string | null }>('inspect_accessibility_context_cmd').catch(() => null),
      ]);
      if (caps) setSysCaps(caps);
      if (ax) setAxDiag(ax);
    } finally {
      setIsRunningDiag(false);
    }
  };

  useEffect(() => {
    runDiagnostics();
  }, []);
  const [overlayMode, setOverlayMode] = useState<'both' | 'pill' | 'robot'>(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('voxquest_desktop_overlay_mode') : null;
    return saved === 'pill' || saved === 'robot' || saved === 'both' ? saved : 'both';
  });

  const handleOverlayModeChange = async (mode: 'both' | 'pill' | 'robot') => {
    setOverlayMode(mode);
    try {
      localStorage.setItem('voxquest_desktop_overlay_mode', mode);
    } catch (_) {}
    try {
      await safeInvoke('set_overlay_mode_cmd', { mode });
    } catch (err) {
      console.warn('Failed to switch overlay mode:', err);
    }
  };

  const handleCheckUpdate = async () => {
    setIsCheckingUpdate(true);
    setUpdateMsg('Checking for VoxQuest updates...');
    try {
      const res = await checkForAppUpdates((progress) => setUpdateMsg(progress));
      setUpdateStatus(res);
      if (!res.available && !res.downloaded) {
        setUpdateMsg('You are on the latest version of VoxQuest.');
      } else if (res.downloaded) {
        setUpdateMsg(`VoxQuest v${res.version} has been downloaded and verified!`);
      }
    } catch (err) {
      setUpdateMsg(`Update check error: ${err}`);
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleRequestAccess = async () => {
    try {
      const trusted = await safeInvoke<boolean>('request_accessibility_permission');
      setAccessChecked(Boolean(trusted));
    } catch (err) {
      console.warn('Access check failed:', err);
    }
  };

  const handleChange = (key: keyof AppSettings, value: unknown) => {
    onUpdate({ ...settings, [key]: value });
  };

  const handleShortcutKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    e.stopPropagation();

    if (e.key === 'Escape') {
      setIsRecordingShortcut(false);
      return;
    }

    const parts: string[] = [];
    if (e.metaKey || e.ctrlKey) parts.push('CommandOrControl');
    if (e.shiftKey) parts.push('Shift');
    if (e.altKey) parts.push('Alt');

    // Ignore solitary modifier presses
    if (['Meta', 'Control', 'Shift', 'Alt'].includes(e.key)) {
      return;
    }

    // Use physical e.code on macOS so Option+Space / Option+Letter don't emit '\u00a0' or 'Dead'
    let key = e.key;
    if (e.code === 'Space' || key === ' ' || key === 'Spacebar' || key === '\u00a0') {
      key = 'Space';
    } else if (e.code.startsWith('Key') && e.code.length === 4) {
      key = e.code.slice(3).toUpperCase();
    } else if (e.code.startsWith('Digit') && e.code.length === 6) {
      key = e.code.slice(5);
    } else if (/^F\d{1,2}$/.test(e.code)) {
      key = e.code;
    } else if (key.length === 1) {
      key = key.toUpperCase();
    }

    parts.push(key);
    const newShortcut = parts.join('+');
    handleChange('shortcut', newShortcut);
    setIsRecordingShortcut(false);
  };

  const formatShortcutBadges = (s: string) => {
    if (!s) return ['⌘', '⇧', 'Space'];
    return s
      .replace(/CommandOrControl/gi, '⌘')
      .replace(/Command/gi, '⌘')
      .replace(/Control/gi, '⌃')
      .replace(/Shift/gi, '⇧')
      .replace(/Alt|Option/gi, '⌥')
      .split('+')
      .map((p) => p.trim())
      .filter(Boolean);
  };

  return (
    <div className="space-y-6 animate-fadeIn select-none pb-16">
      {/* Hero Header (matches Home design language) */}
      <div className="relative overflow-hidden px-5 py-5 rounded-2xl bg-gradient-to-br from-[#07514C] via-[#085E58] to-[#053D39] text-cream border border-white/15 shadow-lg flex flex-col gap-1">
        <div className="pointer-events-none absolute -top-16 -right-16 w-48 h-48 rounded-full bg-amber/15 blur-3xl" />
        <div className="relative flex items-center gap-2">
          <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">App &amp; Voice Settings</h2>
          <span className="text-[10px] font-bold text-amber bg-black/30 border border-amber/30 px-2.5 py-0.5 rounded-full font-mono uppercase">Config</span>
        </div>
        <p className="relative text-xs text-cream/80">
          Customize your name, voice shortcut, language, wake word, and smart formatting preferences.
        </p>
      </div>

      {/* Personal Profile / Greeting Name */}
      <div className="p-5 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <label htmlFor="vq-user-name" className="text-xs font-bold uppercase tracking-wider text-darkTeal dark:text-mint block">
            Your Name
          </label>
          <p className="text-[11px] text-charcoal/65 dark:text-sage">
            Used for the time-based greeting on Home (e.g., &ldquo;Good morning, Pavan&rdquo;).
          </p>
        </div>
        <input
          id="vq-user-name"
          type="text"
          value={settings.user_name ?? ''}
          onChange={(e) => handleChange('user_name', e.target.value)}
          placeholder="Enter your name..."
          className="w-full sm:w-64 px-3 py-2 rounded-xl border border-charcoal/20 dark:border-darkTealBorder bg-stone-50 dark:bg-darkTealCanvas text-xs font-semibold text-charcoal dark:text-cream focus:outline-none focus:border-darkTeal"
        />
      </div>

      <div className="grid gap-5">
        <div className="p-5 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-darkTeal dark:text-mint flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5" /> macOS Text Insertion Permission
            </h3>
            {accessChecked === true && (
              <span className="flex items-center gap-1 text-[11px] font-bold text-darkTeal dark:text-mint bg-darkTeal/10 dark:bg-darkTealElevated border border-darkTeal/20 dark:border-darkTealBorder px-2.5 py-0.5 rounded-full">
                <CheckCircle2 className="w-3 h-3 text-darkTeal dark:text-mint" /> Granted
              </span>
            )}
            {accessChecked === false && (
              <span className="flex items-center gap-1 text-[11px] font-bold text-charcoal dark:text-amber bg-amber/20 dark:bg-amber/30 border border-amber/40 px-2.5 py-0.5 rounded-full">
                <AlertTriangle className="w-3 h-3 text-charcoal dark:text-amber" /> Action Required
              </span>
            )}
          </div>
          <p className="text-xs text-charcoal/70 dark:text-cream/70 leading-relaxed">
            For VoxQuest to automatically paste transcribed speech directly into external apps (like WhatsApp, Chrome, Notes, Slack), macOS requires Accessibility permission.
          </p>
          <button
            onClick={handleRequestAccess}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-darkTeal hover:bg-darkTealAccent dark:bg-darkTealAccent dark:hover:bg-[#0E5C56] text-white border border-darkTeal dark:border-mint/40 shadow-xs active:scale-95 transition-all cursor-pointer"
          >
            <span>Check & Enable Accessibility Permission</span>
            <ExternalLink className="w-3 h-3" />
          </button>
        </div>

        {/* Appearance & Festive Effects */}
        <div className="p-5 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-xs space-y-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-darkTeal dark:text-mint flex items-center gap-1.5">
            {settings.theme === 'dark' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            Appearance & Festive Effects
          </h3>

          <div className="grid grid-cols-3 gap-2.5">
            {[
              { id: 'light', label: 'Light', desc: 'Warm Linen & Teal' },
              { id: 'dark', label: 'Dark', desc: 'Obsidian & Mint' },
              { id: 'system', label: 'System', desc: 'Match macOS' },
            ].map((opt) => {
              const active = (settings.theme || 'light') === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleChange('theme', opt.id)}
                  className={`p-3 rounded-xl border-2 text-left transition-all cursor-pointer ${
                    active
                      ? 'border-darkTeal dark:border-mint bg-[#EAF2F1] dark:bg-darkTealElevated'
                      : 'border-[#D1D1C5] dark:border-darkTealBorder bg-[#FAF9F5] dark:bg-darkTealCanvas hover:border-darkTeal/50'
                  }`}
                >
                  <div className="text-xs font-bold text-charcoal dark:text-cream">{opt.label}</div>
                  <div className="text-[10px] text-charcoal/60 dark:text-sage mt-0.5">{opt.desc}</div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-charcoal/10 dark:border-darkTealBorder">
            <div className="flex items-center gap-2">
              <Snowflake className="w-4 h-4 text-sky-500 shrink-0" />
              <div>
                <div className="text-xs font-bold text-charcoal dark:text-cream">Seasonal Holiday Effects (Auto)</div>
                <div className="text-[10.5px] text-charcoal/60 dark:text-sage">Christmas snow &amp; Santa hats (Dec 20–26), then New Year confetti &amp; party hats (Dec 31–Jan 3)</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleToggleChristmas(!christmasEnabled)}
              className={`px-3 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
                christmasEnabled
                  ? 'bg-darkTeal text-white shadow-xs'
                  : 'bg-charcoal/10 dark:bg-darkTealElevated text-charcoal/70 dark:text-sage'
              }`}
            >
              {christmasEnabled ? 'On' : 'Off'}
            </button>
          </div>
        </div>

        {/* Destination Policy */}
        <div className="p-5 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-xs space-y-3.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-darkTeal dark:text-mint flex items-center gap-1.5">
            <Target className="w-3.5 h-3.5" /> Where to Insert Text
          </h3>

          <div className="space-y-3">
            <label className={`flex items-start gap-3 p-3 rounded-xl border transition-all cursor-pointer ${
              settings.insertion_policy === 'original_destination'
                ? 'border-darkTeal/40 dark:border-mint/40 bg-darkTeal/[0.03] dark:bg-darkTealElevated/60'
                : 'border-charcoal/10 dark:border-darkTealBorder hover:border-charcoal/25'
            }`}>
              <input
                type="radio"
                name="insertion_policy"
                value="original_destination"
                checked={settings.insertion_policy === 'original_destination'}
                onChange={() => handleChange('insertion_policy', 'original_destination')}
                className="mt-0.5 w-4 h-4 shrink-0 accent-[#07514C] dark:accent-[#34A89E]"
              />
              <div>
                <span className="text-xs font-bold text-charcoal dark:text-cream">
                  Original App (Recommended)
                </span>
                <p className="text-[11px] text-charcoal/70 dark:text-sage">
                  Always inserts text into the exact window you were working in when you started speaking. If you switch windows while speaking, text is saved safely to history instead of pasting in the wrong place.
                </p>
              </div>
            </label>

            <label className={`flex items-start gap-3 p-3 rounded-xl border transition-all cursor-pointer ${
              settings.insertion_policy === 'active_at_stop'
                ? 'border-darkTeal/40 dark:border-mint/40 bg-darkTeal/[0.03] dark:bg-darkTealElevated/60'
                : 'border-charcoal/10 dark:border-darkTealBorder hover:border-charcoal/25'
            }`}>
              <input
                type="radio"
                name="insertion_policy"
                value="active_at_stop"
                checked={settings.insertion_policy === 'active_at_stop'}
                onChange={() => handleChange('insertion_policy', 'active_at_stop')}
                className="mt-0.5 w-4 h-4 shrink-0 accent-[#07514C] dark:accent-[#34A89E]"
              />
              <div>
                <span className="text-xs font-bold text-charcoal dark:text-cream">
                  Current Window When You Finish
                </span>
                <p className="text-[11px] text-charcoal/70 dark:text-sage">
                  Pastes into whichever text box is focused when you release your shortcut or finish speaking.
                </p>
              </div>
            </label>

            {/* Destination Edit Sync Toggle */}
            <div className="pt-2 border-t border-charcoal/10 dark:border-darkTealBorder">
              <label className="flex items-start gap-3 p-2.5 rounded-xl hover:bg-stone-50 dark:hover:bg-darkTealElevated/40 transition-colors cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.enable_destination_sync ?? true}
                  onChange={(e) => handleChange('enable_destination_sync', e.target.checked)}
                  className="mt-0.5 w-4 h-4 shrink-0 accent-[#07514C] dark:accent-[#34A89E] rounded"
                />
                <div>
                  <span className="text-xs font-bold text-charcoal dark:text-cream">
                    Sync subsequent edits made in destination apps
                  </span>
                  <p className="text-[11px] text-charcoal/70 dark:text-sage">
                    When you edit text directly in TextEdit, Notes, or your browser after pasting, VoxQuest automatically synchronizes your changes back to history and learns vocabulary corrections.
                  </p>
                </div>
              </label>
            </div>
          </div>
        </div>

        {/* Shortcut and Language */}
        <div className="p-5 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-xs space-y-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-darkTeal dark:text-mint flex items-center gap-1.5">
            <Keyboard className="w-3.5 h-3.5" /> Voice Shortcut & Language
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-charcoal dark:text-cream">Global Shortcut</label>
                {settings.shortcut !== 'CommandOrControl+Shift+Space' && (
                  <button
                    onClick={() => handleChange('shortcut', 'CommandOrControl+Shift+Space')}
                    className="text-[10px] text-darkTeal dark:text-cream flex items-center gap-1 font-bold px-2.5 py-1 rounded-lg border border-[#C8C8BC] dark:border-darkTealBorder bg-[#F6F6F2] dark:bg-darkTealElevated hover:bg-[#EBEBE3] dark:hover:bg-darkTealCanvas shadow-xs transition-all active:scale-95 cursor-pointer"
                    title="Reset to default ⌘ ⇧ Space"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    <span>Reset Default</span>
                  </button>
                )}
              </div>

              {isRecordingShortcut ? (
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border-2 border-terracotta bg-white dark:bg-darkTealElevated shadow-xs overflow-hidden">
                    <input
                      type="text"
                      autoFocus
                      readOnly
                      placeholder="Press keys..."
                      onKeyDown={handleShortcutKeyDown}
                      onBlur={() => setIsRecordingShortcut(false)}
                      className="flex-1 min-w-0 bg-transparent text-xs font-mono text-terracotta focus:outline-none font-bold placeholder:text-terracotta/50 truncate"
                    />
                    <span className="shrink-0 text-[10px] font-bold text-terracotta bg-terracotta/10 px-2 py-0.5 rounded-lg border border-terracotta/25 flex items-center gap-1.5 pointer-events-none whitespace-nowrap">
                      <span className="w-1.5 h-1.5 rounded-full bg-terracotta animate-ping" />
                      Listening...
                    </span>
                  </div>
                  <p className="text-[11px] text-terracotta font-medium truncate">
                    Press any keys on keyboard (Esc to cancel)
                  </p>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsRecordingShortcut(true)}
                    className="flex-1 flex items-center justify-between px-3 py-2 rounded-xl border border-charcoal/20 dark:border-darkTealBorder bg-neutral-50 dark:bg-darkTealCanvas hover:border-darkTeal dark:hover:border-mint transition-all text-xs font-mono shadow-xs active:scale-95 group cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5">
                      {formatShortcutBadges(settings.shortcut).map((b, i) => (
                        <kbd key={i} className="px-2 py-0.5 rounded-md bg-white dark:bg-darkTealElevated border border-charcoal/20 dark:border-darkTealBorder font-bold text-charcoal dark:text-cream text-[11px] shadow-xs">
                          {b}
                        </kbd>
                      ))}
                    </div>
                    <span className="text-[10px] text-darkTeal dark:text-mint font-sans font-bold px-2 py-0.5 rounded-md bg-white dark:bg-darkTealElevated border border-[#D1D1C5] dark:border-darkTealBorder">
                      Click to Rebind
                    </span>
                  </button>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {[
                  { value: 'CommandOrControl+K', label: '⌘K' },
                  { value: 'CommandOrControl+Shift+Space', label: '⌘⇧Space' },
                  { value: 'Alt+Space', label: '⌥Space' },
                  { value: 'Control+Space', label: '⌃Space' },
                ].map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => handleChange('shortcut', preset.value)}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border transition-all cursor-pointer ${
                      settings.shortcut === preset.value
                        ? 'bg-darkTeal text-white border-darkTeal'
                        : 'bg-white dark:bg-darkTealElevated text-charcoal/70 dark:text-sage border-charcoal/15 dark:border-darkTealBorder hover:border-darkTeal/50'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <span className="text-[10px] text-charcoal/60 dark:text-sage block">Hold or tap anywhere on macOS to speak into any text box</span>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-charcoal dark:text-cream">Language</label>
              <select
                value={settings.language}
                onChange={(e) => handleChange('language', e.target.value)}
                className="w-full px-3 py-2 text-xs font-sans rounded-xl border border-charcoal/20 dark:border-darkTealBorder bg-neutral-50 dark:bg-darkTealCanvas text-charcoal dark:text-cream focus:outline-none focus:ring-2 focus:ring-darkTeal/20 dark:focus:ring-mint/20 focus:border-darkTeal dark:focus:border-mint shadow-xs"
              >
                <option value="en-IN">English (India — en-IN)</option>
                <option value="en-US">English (US — en-US)</option>
                <option value="en">English (General)</option>
                <option value="auto">Auto-detect (Multilingual)</option>
                <option value="kn">Kannada (ಕನ್ನಡ)</option>
                <option value="ta">Tamil (தமிழ்)</option>
                <option value="te">Telugu (తెలుగు)</option>
                <option value="hi">Hindi (हिंदी)</option>
                <option value="es">Spanish</option>
                <option value="fr">French</option>
                <option value="de">German</option>
                <option value="ja">Japanese</option>
              </select>
              <span className="text-[10px] text-charcoal/60 dark:text-sage block">
                Use en-IN for Indian English accents & Indic terms; use Multilingual model for Kannada/Tamil/Telugu/Hindi
              </span>
            </div>
          </div>

          <div className="pt-3 border-t border-charcoal/10 dark:border-darkTealBorder space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-charcoal dark:text-cream">Voice Activation & Trigger Mode</label>
              <span className="text-[10px] font-semibold text-darkTeal dark:text-mint bg-darkTeal/10 dark:bg-darkTealElevated px-2.5 py-0.5 rounded-full border border-darkTeal/20 dark:border-darkTealBorder">
                {settings.interaction_mode === 'push_to_talk' ? 'Hold to Talk' : 'Tap to Toggle'}
              </span>
            </div>
            <p className="text-[11px] text-charcoal/70 dark:text-sage">
              Choose how you prefer to activate voice dictation using your keyboard shortcut or UI buttons.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {/* Option 1: Push-to-Talk */}
              <button
                type="button"
                onClick={() => handleChange('interaction_mode', 'push_to_talk')}
                className={`p-3.5 rounded-xl border-2 text-left transition-all relative flex flex-col justify-between shadow-xs active:scale-98 cursor-pointer ${
                  settings.interaction_mode === 'push_to_talk'
                    ? 'border-darkTeal dark:border-mint bg-[#EAF2F1] dark:bg-darkTealElevated shadow-xs'
                    : 'border-[#D1D1C5] dark:border-darkTealBorder bg-[#FAF9F5] dark:bg-darkTealCanvas hover:border-darkTeal/50 dark:hover:border-mint/40 hover:bg-[#F3F2EC] dark:hover:bg-darkTealElevated'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-charcoal dark:text-cream flex items-center gap-1.5">
                      <Mic className="w-3.5 h-3.5 text-darkTeal dark:text-mint" />
                      Push-to-Talk (Hold Key)
                    </span>
                    {settings.interaction_mode === 'push_to_talk' && (
                      <span className="w-2 h-2 rounded-full bg-darkTeal dark:bg-mint" />
                    )}
                  </div>
                  <p className="text-[11px] text-charcoal/70 dark:text-sage leading-relaxed">
                    Hold down your shortcut key while speaking. Dictation instantly stops and pastes the exact second you release the key.
                  </p>
                </div>
                <div className="mt-2.5 pt-2 border-t border-charcoal/10 dark:border-darkTealBorder flex items-center justify-between text-[10px] text-charcoal/60 dark:text-sage font-mono">
                  <span>Fastest for quick speech</span>
                  <span className="font-bold text-darkTeal dark:text-mint">Hold & Release</span>
                </div>
              </button>

              {/* Option 2: Tap to Toggle */}
              <button
                type="button"
                onClick={() => handleChange('interaction_mode', 'toggle')}
                className={`p-3.5 rounded-xl border-2 text-left transition-all relative flex flex-col justify-between shadow-xs active:scale-98 cursor-pointer ${
                  settings.interaction_mode !== 'push_to_talk'
                    ? 'border-darkTeal dark:border-mint bg-[#EAF2F1] dark:bg-darkTealElevated shadow-xs'
                    : 'border-[#D1D1C5] dark:border-darkTealBorder bg-[#FAF9F5] dark:bg-darkTealCanvas hover:border-darkTeal/50 dark:hover:border-mint/40 hover:bg-[#F3F2EC] dark:hover:bg-darkTealElevated'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-charcoal dark:text-cream flex items-center gap-1.5">
                      <Radio className="w-3.5 h-3.5 text-amber-700 dark:text-amber" />
                      Toggle Mode (Tap to Talk)
                    </span>
                    {settings.interaction_mode !== 'push_to_talk' && (
                      <span className="w-2 h-2 rounded-full bg-darkTeal dark:bg-mint" />
                    )}
                  </div>
                  <p className="text-[11px] text-charcoal/70 dark:text-sage leading-relaxed">
                    Tap your shortcut once to start speaking hands-free. Take your time, then tap again when finished to transcribe and paste.
                  </p>
                </div>
                <div className="mt-2.5 pt-2 border-t border-charcoal/10 dark:border-darkTealBorder flex items-center justify-between text-[10px] text-charcoal/60 dark:text-sage font-mono">
                  <span>Best for long dictations</span>
                  <span className="font-bold text-darkTeal dark:text-mint">Tap Once / Tap Again</span>
                </div>
              </button>
            </div>
          </div>
        </div>

        {/* Desktop Overlay Visibility (Pill vs Bot) */}
        <div className="p-5 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-darkTeal dark:text-mint flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5" /> Desktop Overlay Visibility
            </h3>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full border text-darkTeal dark:text-mint bg-darkTeal/10 border-darkTeal/30">
              {overlayMode === 'pill' ? 'Pill Only' : overlayMode === 'robot' ? 'Bot Only' : 'Both Visible'}
            </span>
          </div>
          <p className="text-[11px] text-charcoal/70 dark:text-sage leading-relaxed">
            Choose whether to show both the Floating Pill and VoxBot companion, or only one of them on your desktop.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => handleOverlayModeChange('both')}
              className={`p-3.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                overlayMode === 'both'
                  ? 'border-darkTeal dark:border-mint bg-[#EAF2F1] dark:bg-darkTealElevated'
                  : 'border-[#D1D1C5] dark:border-darkTealBorder bg-[#FAF9F5] dark:bg-darkTealCanvas hover:border-darkTeal/50 hover:bg-[#F3F2EC]'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-bold text-charcoal dark:text-cream flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-darkTeal dark:text-mint" />
                  Both
                </span>
                {overlayMode === 'both' && <span className="w-2 h-2 rounded-full bg-darkTeal dark:bg-mint" />}
              </div>
              <p className="text-[10px] text-charcoal/65 dark:text-sage">Show Floating Pill and VoxBot together.</p>
            </button>

            <button
              type="button"
              onClick={() => handleOverlayModeChange('pill')}
              className={`p-3.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                overlayMode === 'pill'
                  ? 'border-darkTeal dark:border-mint bg-[#EAF2F1] dark:bg-darkTealElevated'
                  : 'border-[#D1D1C5] dark:border-darkTealBorder bg-[#FAF9F5] dark:bg-darkTealCanvas hover:border-darkTeal/50 hover:bg-[#F3F2EC]'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-bold text-charcoal dark:text-cream flex items-center gap-1.5">
                  <PanelBottom className="w-3.5 h-3.5 text-darkTeal dark:text-mint" />
                  Pill Only
                </span>
                {overlayMode === 'pill' && <span className="w-2 h-2 rounded-full bg-darkTeal dark:bg-mint" />}
              </div>
              <p className="text-[10px] text-charcoal/65 dark:text-sage">Minimal floating dictation pill only.</p>
            </button>

            <button
              type="button"
              onClick={() => handleOverlayModeChange('robot')}
              className={`p-3.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                overlayMode === 'robot'
                  ? 'border-darkTeal dark:border-mint bg-[#EAF2F1] dark:bg-darkTealElevated'
                  : 'border-[#D1D1C5] dark:border-darkTealBorder bg-[#FAF9F5] dark:bg-darkTealCanvas hover:border-darkTeal/50 hover:bg-[#F3F2EC]'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-bold text-charcoal dark:text-cream flex items-center gap-1.5">
                  <Bot className="w-3.5 h-3.5 text-darkTeal dark:text-mint" />
                  Bot Only
                </span>
                {overlayMode === 'robot' && <span className="w-2 h-2 rounded-full bg-darkTeal dark:bg-mint" />}
              </div>
              <p className="text-[10px] text-charcoal/65 dark:text-sage">Desktop VoxBot companion only.</p>
            </button>
          </div>
        </div>

        {/* Assistant Wake Word & Voice Persona */}
        <div className="p-5 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-darkTeal dark:text-mint flex items-center gap-1.5">
              <Bot className="w-3.5 h-3.5" /> Assistant Wake Word & Persona
            </h3>
            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
              settings.enable_wake_word
                ? 'text-amber-800 dark:text-amber bg-amber/10 border-amber/30'
                : 'text-darkTeal dark:text-mint bg-darkTeal/10 border-darkTeal/30'
            }`}>
              {settings.enable_wake_word ? 'Always-Listening (Uses Battery)' : 'Battery Saver (Zero Mic Idle)'}
            </span>
          </div>

          <p className="text-[11px] text-charcoal/70 dark:text-sage leading-relaxed">
            Name your voice assistant tool (e.g. <span className="font-semibold text-darkTeal dark:text-mint">"Hey Vox"</span>, <span className="font-semibold text-darkTeal dark:text-mint">"Hey Google"</span>, or your own custom name). Calling this name triggers hands-free listening and automatically strips the wake phrase so only your pure dictated speech is inserted into applications.
          </p>

          <div className="space-y-3 pt-1">
            {/* Toggle Enable Wake Word */}
            <label className="flex items-center justify-between cursor-pointer p-2.5 rounded-xl bg-neutral-50 dark:bg-darkTealCanvas border border-charcoal/10 dark:border-darkTealBorder">
              <div>
                <span className="text-xs font-bold text-charcoal dark:text-cream block">Hands-Free Wake Word Trigger</span>
                <span className="text-[10px] text-charcoal/60 dark:text-sage">
                  {settings.enable_wake_word
                    ? 'Microphone remains continuously open in background (shows macOS orange indicator).'
                    : 'Off (Recommended): Microphone is completely off when idle, saving battery.'}
                </span>
              </div>
              <input
                type="checkbox"
                checked={Boolean(settings.enable_wake_word)}
                onChange={(e) => handleChange('enable_wake_word', e.target.checked)}
                className="w-4 h-4 rounded text-darkTeal focus:ring-darkTeal cursor-pointer"
              />
            </label>

            {/* Custom Wake Word Name Input */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-charcoal dark:text-cream">Assistant Wake Name</label>
                <div className="flex items-center gap-1">
                  {['Hey Vox', 'Hey Google', 'Hey Jarvis', 'Hey Pavan'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleChange('wake_word_name', preset)}
                      className={`text-[9px] font-sans px-2 py-0.5 rounded-full border transition-all cursor-pointer ${
                        (settings.wake_word_name || 'Hey Vox') === preset
                          ? 'bg-darkTeal text-cream border-darkTeal font-bold shadow-xs'
                          : 'bg-white dark:bg-darkTealCanvas text-charcoal/70 dark:text-sage border-charcoal/20 hover:border-darkTeal'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="text"
                value={settings.wake_word_name ?? 'Hey Vox'}
                onChange={(e) => handleChange('wake_word_name', e.target.value)}
                placeholder="e.g. Hey Vox, Hey Google, Hey Jarvis"
                className="w-full px-3 py-2 text-xs font-sans rounded-xl border border-charcoal/20 dark:border-darkTealBorder bg-neutral-50 dark:bg-darkTealCanvas focus:outline-none focus:ring-2 focus:ring-darkTeal/20 dark:focus:ring-mint/20 focus:border-darkTeal dark:focus:border-mint text-charcoal dark:text-cream shadow-xs"
              />
            </div>

            {/* Assistant Voice Response Message */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-charcoal dark:text-cream">Assistant Response Message</label>
              <input
                type="text"
                value={settings.assistant_greeting ?? "I'm at your service! Listening..."}
                onChange={(e) => handleChange('assistant_greeting', e.target.value)}
                placeholder="e.g. I'm at your service! Listening..."
                className="w-full px-3 py-2 text-xs font-sans rounded-xl border border-charcoal/20 dark:border-darkTealBorder bg-neutral-50 dark:bg-darkTealCanvas focus:outline-none focus:ring-2 focus:ring-darkTeal/20 dark:focus:ring-mint/20 focus:border-darkTeal dark:focus:border-mint text-charcoal dark:text-cream shadow-xs"
              />
              <span className="text-[10px] text-charcoal/60 dark:text-sage block">Displayed when the assistant is called alone</span>
            </div>
          </div>
        </div>

        {/* Audio Input Device */}
        <div className="p-5 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-xs space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-darkTeal dark:text-mint flex items-center gap-1.5">
            <Mic className="w-3.5 h-3.5" /> Microphone
          </h3>
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-charcoal dark:text-cream">Selected Microphone</label>
            <select
              value={settings.selected_microphone || 'default'}
              onChange={(e) => handleChange('selected_microphone', e.target.value)}
              className="w-full px-3 py-2 text-xs font-sans rounded-xl border border-charcoal/20 dark:border-darkTealBorder bg-neutral-50 dark:bg-darkTealCanvas focus:outline-none focus:ring-2 focus:ring-darkTeal/20 dark:focus:ring-mint/20 focus:border-darkTeal dark:focus:border-mint text-charcoal dark:text-cream shadow-xs"
            >
              <option value="default">System Default (Intelligent Auto-Select)</option>
              {devices.map((d, i) => {
                const isBuiltin = d.toLowerCase().includes('macbook') || d.toLowerCase().includes('built-in') || d.toLowerCase().includes('internal');
                return (
                  <option key={i} value={d}>
                    {d} {isBuiltin ? '(Recommended — Built-in)' : ''}
                  </option>
                );
              })}
            </select>
            <span className="text-[10px] text-charcoal/60 dark:text-sage block">High-fidelity voice capture for dictation</span>
          </div>
        </div>

        {/* Smart Formatting Options */}
        <div className="p-5 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-xs space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-darkTeal dark:text-mint flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5" /> Smart Formatting
          </h3>

          <div className="space-y-2.5">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.spoken_punctuation}
                onChange={(e) => handleChange('spoken_punctuation', e.target.checked)}
                className="w-4 h-4 rounded text-darkTeal focus:ring-darkTeal"
              />
              <span className="text-xs font-medium text-charcoal dark:text-cream">
                Spoken punctuation (saying "period", "comma", "question mark", "new line")
              </span>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.auto_capitalization}
                onChange={(e) => handleChange('auto_capitalization', e.target.checked)}
                className="w-4 h-4 rounded text-darkTeal focus:ring-darkTeal"
              />
              <span className="text-xs font-medium text-charcoal dark:text-cream">
                Automatic sentence capitalization
              </span>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.conservative_filler_removal}
                onChange={(e) => handleChange('conservative_filler_removal', e.target.checked)}
                className="w-4 h-4 rounded text-darkTeal focus:ring-darkTeal"
              />
              <span className="text-xs font-medium text-charcoal dark:text-cream">
                Clean up hesitation sounds (removes "um", "uh", "er" while preserving your words)
              </span>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.enable_speech_repair ?? true}
                onChange={(e) => handleChange('enable_speech_repair', e.target.checked)}
                className="w-4 h-4 rounded text-darkTeal focus:ring-darkTeal"
              />
              <span className="text-xs font-medium text-charcoal dark:text-cream">
                Real-time speech self-correction (auto-replaces edits like "at 4pm, oh no, 5pm" → "at 5pm")
              </span>
            </label>
          </div>
        </div>

        {/* Dynamic Model Routing */}
        <div className="p-5 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-xs space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-darkTeal dark:text-mint flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5" /> Context-Aware Auto Model Routing
          </h3>

          <div className="space-y-2.5">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.enable_auto_model_routing ?? true}
                onChange={(e) => handleChange('enable_auto_model_routing', e.target.checked)}
                className="w-4 h-4 rounded text-darkTeal focus:ring-darkTeal"
              />
              <span className="text-xs font-medium text-charcoal dark:text-cream">
                Automatic profile switching based on active app (Developer Precision for VS Code & Terminal; General Speed for Slack & Notes)
              </span>
            </label>
            <span className="text-[10px] text-charcoal/60 dark:text-sage block pl-6">
              Dynamically routes speech between low-latency speed profiles and deep precision profiles without requiring manual switching.
            </span>
          </div>
        </div>

        {/* Personal Vocabulary & Self-Learning */}
        <div className="p-5 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-xs space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-darkTeal dark:text-mint flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5" /> Personal Vocabulary & Learning
          </h3>

          <div className="space-y-2.5">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.enable_personal_dictionary ?? true}
                onChange={(e) => handleChange('enable_personal_dictionary', e.target.checked)}
                className="w-4 h-4 rounded text-darkTeal focus:ring-darkTeal"
              />
              <span className="text-xs font-medium text-charcoal dark:text-cream">
                Enable personal dictionary (biases recognition and replaces custom terms)
              </span>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.enable_correction_learning ?? true}
                onChange={(e) => handleChange('enable_correction_learning', e.target.checked)}
                className="w-4 h-4 rounded text-darkTeal focus:ring-darkTeal"
              />
              <span className="text-xs font-medium text-charcoal dark:text-cream">
                Learn from corrections (extracts proper nouns and technical terms when you edit)
              </span>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.auto_approve_corrections ?? false}
                onChange={(e) => handleChange('auto_approve_corrections', e.target.checked)}
                className="w-4 h-4 rounded text-darkTeal focus:ring-darkTeal"
              />
              <span className="text-xs font-medium text-charcoal dark:text-cream">
                Auto-approve unambiguous corrections (when unchecked, requires manual confirmation in Dictionary)
              </span>
            </label>
          </div>

          <div className="pt-3 border-t border-charcoal/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <p className="text-[11px] text-charcoal/60 dark:text-sage leading-snug">
              Active adaptation: local vocabulary biasing &amp; context-scoped correction rules. Acoustic weight fine-tuning is deferred — saving a word does not retrain Whisper model weights.
            </p>
            <button
              type="button"
              onClick={async () => {
                if (!confirmResetProfile) {
                  setConfirmResetProfile(true);
                  setTimeout(() => setConfirmResetProfile(false), 4000);
                  return;
                }
                setConfirmResetProfile(false);
                try {
                  await safeInvoke('reset_personalization');
                  setResetProfileMsg('Learned vocabulary and corrections cleared.');
                  setTimeout(() => setResetProfileMsg(null), 3500);
                } catch (err) {
                  setResetProfileMsg(`Reset failed: ${err}`);
                }
              }}
              className={`shrink-0 px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                confirmResetProfile
                  ? 'bg-terracotta text-white border-terracotta'
                  : 'bg-stone-50 dark:bg-darkTealElevated text-terracotta border-terracotta/30 hover:bg-terracotta/10'
              }`}
            >
              {confirmResetProfile ? 'Confirm Clear Profile?' : 'Reset Learned Profile'}
            </button>
          </div>
          {resetProfileMsg && (
            <p className="text-[11px] font-semibold text-darkTeal dark:text-mint">{resetProfileMsg}</p>
          )}
        </div>

        {/* Reliability & Mic Diagnostics Mini-Panel */}
        <div className="p-5 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-darkTeal dark:text-mint flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5" /> Reliability &amp; Diagnostics
            </h3>
            <button
              type="button"
              onClick={runDiagnostics}
              disabled={isRunningDiag}
              className="px-2.5 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 text-darkTeal text-[10.5px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
            >
              <RefreshCw className={`w-3 h-3 ${isRunningDiag ? 'animate-spin' : ''}`} />
              <span>Run Check</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            <div className="p-2.5 rounded-xl bg-neutral-50 border border-charcoal/10">
              <div className="text-[9.5px] font-bold uppercase text-charcoal/55">Active Model</div>
              <div className="font-mono font-bold text-darkTeal truncate mt-0.5" title={settings.default_model_id}>
                {settings.default_model_id}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-neutral-50 border border-charcoal/10">
              <div className="text-[9.5px] font-bold uppercase text-charcoal/55">Microphone</div>
              <div className={`font-bold mt-0.5 ${sysCaps?.microphone_permission ? 'text-emerald-700' : 'text-amber-700'}`}>
                {sysCaps ? (sysCaps.microphone_permission ? `Ready (${devices.length} dev)` : 'Needs Permission') : `${devices.length} dev`}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-neutral-50 border border-charcoal/10">
              <div className="text-[9.5px] font-bold uppercase text-charcoal/55">Accessibility</div>
              <div className={`font-bold mt-0.5 ${sysCaps?.accessibility_permission ? 'text-emerald-700' : 'text-terracotta'}`}>
                {sysCaps ? (sysCaps.accessibility_permission ? 'Granted' : 'Not Granted') : 'Unknown'}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-neutral-50 border border-charcoal/10">
              <div className="text-[9.5px] font-bold uppercase text-charcoal/55">Focused App (AX)</div>
              <div className="font-bold text-charcoal truncate mt-0.5" title={axDiag?.window_title || ''}>
                {axDiag?.permission_granted ? (axDiag.frontmost_app || 'None') : 'Locked'}
              </div>
            </div>
          </div>

          {axDiag && !axDiag.permission_granted && axDiag.error && (
            <p className="text-[11px] font-medium text-terracotta">{axDiag.error}</p>
          )}
        </div>

        {/* Privacy & Storage */}
        <div className="p-5 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-xs space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-darkTeal dark:text-mint flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5" /> Privacy & Local Storage
          </h3>

          <div className="space-y-2.5">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.retain_history}
                onChange={(e) => handleChange('retain_history', e.target.checked)}
                className="w-4 h-4 rounded text-darkTeal focus:ring-darkTeal"
              />
              <span className="text-xs font-medium text-charcoal dark:text-cream">
                Save dictation history on this Mac
              </span>
            </label>

            <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-darkTealCanvas border border-charcoal/10 dark:border-darkTealBorder text-[11px] text-charcoal/80 dark:text-cream/80 leading-relaxed shadow-xs">
              <strong className="text-darkTeal dark:text-mint">100% Private:</strong> Your speech is processed entirely on your Mac and discarded from memory immediately after transcription. Your voice is never recorded to disk and never leaves your computer.
            </div>
          </div>
        </div>

        {/* Software Updates & System Release */}
        <div className="p-5 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-darkTeal dark:text-mint flex items-center gap-1.5">
              <DownloadCloud className="w-3.5 h-3.5" /> Software Updates & Release Channel
            </h3>
            <span className="text-[10px] font-mono font-bold bg-[#EAF2F1] text-darkTeal border border-[#07514C]/20 px-2 py-0.5 rounded-full">
              v0.1.0
            </span>
          </div>

          <p className="text-xs text-charcoal/80 dark:text-cream/80 leading-relaxed">
            VoxQuest checks for cryptographically signed release updates directly from GitHub. Seamless background installation guarantees zero workflow interruption.
          </p>

          {updateMsg && (
            <div className="p-3 rounded-xl bg-neutral-50 dark:bg-darkTealCanvas border border-charcoal/10 dark:border-darkTealBorder text-xs text-charcoal dark:text-cream font-medium">
              {updateMsg}
            </div>
          )}

          <div className="flex items-center gap-3">
            {updateStatus?.downloaded ? (
              <button
                type="button"
                onClick={relaunchToApplyUpdate}
                className="px-4 py-2 text-xs font-bold rounded-xl bg-darkTeal text-white hover:bg-teal-800 transition-all shadow-xs cursor-pointer active:scale-95 flex items-center gap-2"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Restart to Apply Update</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleCheckUpdate}
                disabled={isCheckingUpdate}
                className="px-4 py-2 text-xs font-bold rounded-xl border border-charcoal/20 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface hover:bg-neutral-50 dark:hover:bg-darkTealElevated text-charcoal dark:text-cream transition-all shadow-xs cursor-pointer active:scale-95 flex items-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-darkTeal ${isCheckingUpdate ? 'animate-spin' : ''}`} />
                <span>{isCheckingUpdate ? 'Checking GitHub...' : 'Check for Updates'}</span>
              </button>
            )}
            <a
              href="https://github.com/PavanKumar-HQ/wispr-flow-2-model/releases"
              target="_blank"
              rel="noreferrer"
              className="text-xs font-semibold text-darkTeal hover:underline flex items-center gap-1"
            >
              <span>View Release Notes</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
