import { useState, useEffect, lazy, Suspense } from 'react';
import { safeInvoke, safeListen, isNativeTauri } from './lib/ipc';
import { APP_VERSION } from './lib/updater';
import { Mascot } from './components/Mascot';
import { VoxQuestLogo } from './components/VoxQuestLogo';
import { FloatingPill } from './components/FloatingPill';
import { DesktopCompanion } from './components/DesktopCompanion';
import { HomeTab } from './components/HomeTab';
import { InsightsTab } from './components/InsightsTab';
import { ModelManagerTab } from './components/ModelManagerTab';
import { HistoryTab } from './components/HistoryTab';
import { SettingsTab } from './components/SettingsTab';
import { DictionaryTab } from './components/DictionaryTab';
import { TrainModelTab } from './components/TrainModelTab';
import { UtilitiesTab } from './components/UtilitiesTab';
import { MeetingAssistantTab } from './components/MeetingAssistantTab';
import { ModelInfo, AppSettings, HistoryRecord, SessionSnapshot, InsightsData } from './types';
import { Home, Layers, History, Settings as SettingsIcon, BookA, BarChart2, LocateFixed, GraduationCap, LayoutGrid, Video, Bot, Bell, RotateCcw, AlertTriangle, X, Menu, HelpCircle, Mic, ChevronRight } from 'lucide-react';
import { UserGuideModal } from './components/UserGuideModal';
import { AppSplash } from './components/AppSplash';
import { LiveActionCard, useLiveActionEvents } from './components/LiveActionCard';
import { ChristmasEffect, getActiveHolidaySeason, isSeasonalEffectsEnabled } from './components/ChristmasEffect';

const SaralApp = lazy(() => import('./saral/App'));
import { applyTheme, getStoredTheme } from './lib/theme';
import {
  listCommitmentsFromSqlite,
  upsertCommitmentInSqlite,
  deleteCommitmentInSqlite,
} from './lib/sqliteStore';
import {
  Commitment,
  findScheduleConflicts,
  getLocalDayKey,
  parseTimeToMinutes,
  formatMinutesToHHMM,
  getCommitmentWindow,
} from './lib/schedule';

export default function App() {
  const isPillOnlyWindow = typeof window !== 'undefined' && window.location.hash.includes('pill');
  const isCompanionWindow = typeof window !== 'undefined' && window.location.hash.includes('companion');
  const isOverlayWindow = isPillOnlyWindow || isCompanionWindow;

  useEffect(() => {
    if (isOverlayWindow) {
      document.documentElement.classList.add('pill-window');
      document.body.classList.add('pill-window');
      document.body.classList.remove('bg-vq-cream');
      document.body.style.backgroundColor = 'transparent';
      document.body.style.background = 'transparent';
      if (document.documentElement) {
        document.documentElement.style.backgroundColor = 'transparent';
        document.documentElement.style.background = 'transparent';
      }
      if (isPillOnlyWindow) {
        safeInvoke('show_pill_window');
        safeInvoke('clamp_pill_position_cmd');
      } else if (isCompanionWindow) {
        safeInvoke('show_companion_window');
      }
    }
  }, [isOverlayWindow, isPillOnlyWindow, isCompanionWindow]);

  const [activeTab, setActiveTab] = useState<'home' | 'meetings' | 'utilities' | 'saral' | 'train' | 'quests' | 'insights' | 'models' | 'dictionary' | 'history' | 'settings'>('home');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [insights, setInsights] = useState<InsightsData | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    default_model_id: 'whisper-base-en-q5_1',
    language: 'auto',
    shortcut: 'CommandOrControl+Shift+Space',
    insertion_policy: 'original_destination',
    interaction_mode: 'push_to_talk',
    spoken_punctuation: true,
    conservative_filler_removal: false,
    auto_capitalization: true,
    retain_history: true,
    play_sound_effects: true,
    max_duration_secs: 1800,
    theme: getStoredTheme(),
  });

  // Apply stored theme & saved desktop overlay mode on startup
  useEffect(() => {
    applyTheme(settings.theme || getStoredTheme());
    if (!isOverlayWindow) {
      try {
        const mode = localStorage.getItem('voxquest_desktop_overlay_mode');
        if (mode === 'robot' || mode === 'pill' || mode === 'both') {
          safeInvoke('set_overlay_mode_cmd', { mode });
        }
      } catch {}
    }
  }, [isOverlayWindow]);
  const [history, setHistory] = useState<HistoryRecord[]>([]);
  const [christmasEffect, setChristmasEffect] = useState<boolean>(() => isSeasonalEffectsEnabled());

  useEffect(() => {
    const season = christmasEffect && !isOverlayWindow ? getActiveHolidaySeason() : 'none';
    document.documentElement.classList.toggle('christmas-snow-cards', season === 'christmas');
    document.documentElement.classList.toggle('new-year-cards', season === 'new_year');
  }, [christmasEffect, isOverlayWindow]);

  useEffect(() => {
    const syncChristmas = () => {
      setChristmasEffect(isSeasonalEffectsEnabled());
    };
    window.addEventListener('voxquest-christmas-changed', syncChristmas);
    window.addEventListener('storage', syncChristmas);
    return () => {
      window.removeEventListener('voxquest-christmas-changed', syncChristmas);
      window.removeEventListener('storage', syncChristmas);
    };
  }, []);
  const [liveAction, setLiveAction] = useLiveActionEvents();
  const [devices, setDevices] = useState<string[]>([]);
  const [session, setSession] = useState<SessionSnapshot>({
    session_id: '',
    state: 'idle',
    message: 'Ready to dictate. Press shortcut or click pill.',
    elapsed_seconds: 0.0,
    last_transcript: null,
    target_app: null,
    recovery_id: null,
  });
  const [downloadProgress, setDownloadProgress] = useState<{ [id: string]: { percent: number; downloaded: number; total: number } }>({});
  const [smokeTestLog, setSmokeTestLog] = useState<string | null>(null);
  const [updateAvailableVersion, setUpdateAvailableVersion] = useState<string | null>(null);
  const [updateProgress, setUpdateProgress] = useState<string | null>(null);
  const [updateDownloaded, setUpdateDownloaded] = useState<boolean>(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [reminderAlert, setReminderAlert] = useState<{ title: string; message: string } | null>(null);

  const [activeReminder, setActiveReminder] = useState<{ label: string; timeStr?: string; dateStr?: string } | null>(() => {
    try {
      const s = localStorage.getItem('voxquest_active_reminder_alert');
      if (s) return JSON.parse(s);
    } catch {}
    return null;
  });
  const [scheduleConflict, setScheduleConflict] = useState<{
    newItem: Commitment;
    conflictingWith: Commitment;
  } | null>(null);
  const [pendingTypedAction, setPendingTypedAction] = useState<{
    execution_id: string;
    status: string;
    action_type: string;
    target_id: string | null;
    message: string;
    verified: boolean;
    clarification_candidates: Array<{ kind: string; id: string; title: string }>;
  } | null>(null);

  // Repeating Alarm Safety: if a due reminder has not been snoozed or marked Done,
  // re-ring the macOS alarm chime & notification every 45 seconds so it is never missed.
  useEffect(() => {
    if (isOverlayWindow || !activeReminder) return;
    const repeatTimer = setInterval(() => {
      safeInvoke('send_system_notification_cmd', {
        title: 'Reminder Still Due',
        message: `${activeReminder.label} — Click Remind in 15m or Done`,
      });
    }, 45000);
    return () => clearInterval(repeatTimer);
  }, [isOverlayWindow, activeReminder]);

  const handleSnoozeReminder = (mins: number) => {
    const rawLabel =
      activeReminder?.label ||
      reminderAlert?.message
        ?.replace('Task Due Today: ', '')
        .replace('Task Due: ', '')
        .replace(' — Click Remind in 15m or Done', '') ||
      'Reminder';
    const taskLabel = rawLabel.trim();
    const triggerAtMs = Date.now() + mins * 60000;
    const now = new Date(triggerAtMs);
    const newTimeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    let matchedInCalendar = false;
    try {
      const stored = localStorage.getItem('voxquest_marked_calendar_dates');
      if (stored) {
        const list = JSON.parse(stored);
        const updated = list.map((item: any) => {
          if (item.label?.trim() === taskLabel || item.label?.includes(taskLabel) || taskLabel.includes(item.label)) {
            matchedInCalendar = true;
            return {
              ...item,
              timeStr: newTimeStr,
              triggerAtMs,
              lastNotifiedDate: undefined,
            };
          }
          return item;
        });
        if (!matchedInCalendar) {
          updated.push({
            dateStr: todayStr,
            label: taskLabel,
            createdAt: Date.now(),
            timeStr: newTimeStr,
            triggerAtMs,
            reminderEnabled: true,
          });
        }
        localStorage.setItem('voxquest_marked_calendar_dates', JSON.stringify(updated));
      } else {
        localStorage.setItem(
          'voxquest_marked_calendar_dates',
          JSON.stringify([
            {
              dateStr: todayStr,
              label: taskLabel,
              createdAt: Date.now(),
              timeStr: newTimeStr,
              triggerAtMs,
              reminderEnabled: true,
            },
          ])
        );
      }
      localStorage.removeItem('voxquest_active_reminder_alert');
      localStorage.setItem(
        'voxquest_active_timer',
        JSON.stringify({ endAt: triggerAtMs, label: taskLabel })
      );
      window.dispatchEvent(new Event('voxquest-timer-sync'));
    } catch {}

    setActiveReminder(null);
    setReminderAlert(null);
    window.dispatchEvent(new Event('voxquest-utility-updated'));
  };

  const handleDismissReminder = () => {
    const rawLabel =
      activeReminder?.label ||
      reminderAlert?.message
        ?.replace('Task Due Today: ', '')
        .replace('Task Due: ', '')
        .replace(' — Click Remind in 15m or Done', '') ||
      '';
    const taskLabel = rawLabel.trim();
    try {
      if (taskLabel) {
        const stored = localStorage.getItem('voxquest_marked_calendar_dates');
        if (stored) {
          const list = JSON.parse(stored);
          const updated = list.map((item: any) => {
            if (item.label?.trim() === taskLabel || item.label?.includes(taskLabel) || taskLabel.includes(item.label)) {
              return {
                ...item,
                reminderEnabled: false,
              };
            }
            return item;
          });
          localStorage.setItem('voxquest_marked_calendar_dates', JSON.stringify(updated));
        }
      }
      localStorage.removeItem('voxquest_active_reminder_alert');
      localStorage.removeItem('voxquest_active_timer');
      window.dispatchEvent(new Event('voxquest-timer-sync'));
    } catch {}

    setActiveReminder(null);
    setReminderAlert(null);
    window.dispatchEvent(new Event('voxquest-utility-updated'));
  };

  // Global Background Reminder Checker & Voice Utility Sync (runs even when Utilities tab is closed)
  useEffect(() => {
    if (isOverlayWindow) return;

    const toLocalYmd = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    const onUtilSync = () => {
      try {
        const s = localStorage.getItem('voxquest_active_reminder_alert');
        setActiveReminder(s ? JSON.parse(s) : null);
      } catch {}
    };
    window.addEventListener('voxquest-utility-updated', onUtilSync);
    window.addEventListener('storage', onUtilSync);

    const checkReminders = () => {
      try {
        const stored = localStorage.getItem('voxquest_marked_calendar_dates');
        if (!stored) return;
        const items: Array<{
          dateStr: string;
          label: string;
          timeStr?: string;
          triggerAtMs?: number;
          reminderEnabled?: boolean;
          lastNotifiedDate?: string;
        }> = JSON.parse(stored);
        const now = new Date();
        const nowMs = now.getTime();
        const todayStr = toLocalYmd(now);
        const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        let changed = false;
        const remaining: typeof items = [];
        for (const item of items) {
          if (!item?.dateStr || !item?.label?.trim()) {
            changed = true;
            continue;
          }
          // Auto-delete past-day reminders/events
          if (item.dateStr < todayStr) {
            changed = true;
            continue;
          }
          if (item.dateStr === todayStr) {
            const targetTime = item.timeStr || '09:00';
            const isDue = item.triggerAtMs ? nowMs >= item.triggerAtMs : currentTime >= targetTime;
            if (isDue) {
              if (item.reminderEnabled !== false && item.lastNotifiedDate !== todayStr) {
                const alertData = {
                  title: 'VoxQuest Task Reminder',
                  message: `Task Due: ${item.label}`,
                  label: item.label,
                  timeStr: item.timeStr || targetTime,
                  dateStr: item.dateStr,
                };
                setActiveReminder(alertData);
                try {
                  localStorage.setItem('voxquest_active_reminder_alert', JSON.stringify(alertData));
                } catch {}
                safeInvoke('send_system_notification_cmd', {
                  title: 'VoxQuest Task Reminder',
                  message: `Task Due: ${item.label}`,
                });
              }
              // Auto-delete reminder once its scheduled time has passed
              changed = true;
              continue;
            }
          }
          remaining.push(item);
        }
        if (changed) {
          localStorage.setItem('voxquest_marked_calendar_dates', JSON.stringify(remaining));
          window.dispatchEvent(new Event('voxquest-utility-updated'));
        }
      } catch {}
    };

    checkReminders();
    const timer = setInterval(checkReminders, 5000);

    let unlistenUtility: (() => void) | undefined;
    safeListen<{
      kind: 'reminder' | 'schedule' | 'timer' | 'system_clean' | 'system_scan' | 'navigate' | 'language';
      label: string;
      time_str?: string | null;
      offset_minutes?: number | null;
      day_offset?: number | null;
      duration_min?: number | null;
      duration_sec?: number | null;
      target_date?: string | null;
    }>('voxquest-voice-utility', async (e) => {
      const payload = e.payload;
      if (!payload) return;
      try {
        const now = new Date();
        if (payload.kind === 'reminder') {
          const offsetMs = payload.duration_sec
            ? payload.duration_sec * 1000
            : payload.offset_minutes
            ? payload.offset_minutes * 60000
            : 0;
          const triggerAtMs =
            offsetMs > 0
              ? now.getTime() + offsetMs
              : !payload.time_str && !payload.target_date && !payload.day_offset
              ? now.getTime() + 15 * 60000
              : undefined;
          const targetDate = triggerAtMs ? new Date(triggerAtMs) : new Date(now.getTime());
          if (payload.target_date) {
            const [y, m, d] = payload.target_date.split('-').map(Number);
            if (y && m && d) targetDate.setFullYear(y, m - 1, d);
          } else if (payload.day_offset && payload.day_offset > 0) {
            targetDate.setDate(targetDate.getDate() + payload.day_offset);
          }
          const dateStr = payload.target_date || toLocalYmd(targetDate);
          const timeStr =
            payload.time_str ||
            `${String(targetDate.getHours()).padStart(2, '0')}:${String(targetDate.getMinutes()).padStart(2, '0')}`;
          const stored = localStorage.getItem('voxquest_marked_calendar_dates');
          const rawList: Array<{
            dateStr: string;
            label: string;
            createdAt?: number;
            timeStr?: string;
            triggerAtMs?: number;
            reminderEnabled?: boolean;
          }> = stored ? JSON.parse(stored) : [];
          const normLabel = payload.label.trim().toLowerCase();
          const list = rawList.filter(
            (x) =>
              !(
                x.dateStr === dateStr &&
                ((x.label || '').trim().toLowerCase() === normLabel ||
                  (x.label || '').trim().toLowerCase() === 'marked milestone')
              )
          );
          list.push({
            dateStr,
            label: payload.label,
            createdAt: Date.now(),
            timeStr,
            triggerAtMs,
            reminderEnabled: true,
          });
          localStorage.setItem('voxquest_marked_calendar_dates', JSON.stringify(list));
          if (offsetMs > 0) {
            localStorage.setItem(
              'voxquest_active_timer',
              JSON.stringify({
                endAt: Date.now() + offsetMs,
                label: payload.label,
              })
            );
            window.dispatchEvent(new Event('voxquest-timer-sync'));
            if (offsetMs <= 86400000) {
              setTimeout(() => {
                const alertData = {
                  title: 'VoxQuest Task Reminder',
                  message: `Task Due: ${payload.label}`,
                  label: payload.label,
                  timeStr,
                  dateStr,
                };
                setActiveReminder(alertData);
                try {
                  localStorage.setItem('voxquest_active_reminder_alert', JSON.stringify(alertData));
                } catch {}
                safeInvoke('send_system_notification_cmd', {
                  title: 'VoxQuest Task Reminder',
                  message: `Task Due: ${payload.label}`,
                });
                window.dispatchEvent(new Event('voxquest-utility-updated'));
              }, offsetMs);
            }
          }
          window.dispatchEvent(new Event('voxquest-utility-updated'));
          safeInvoke('send_system_notification_cmd', {
            title: 'Reminder Set',
            message: `${payload.label} (${dateStr} at ${timeStr})`,
          });
        } else if (payload.kind === 'schedule') {
          const durationMins = payload.duration_min || 30;
          const rawTimeStr =
            payload.time_str ||
            `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
          const isZoom = payload.label.toLowerCase().includes('zoom');
          const dayOffset = typeof payload.day_offset === 'number' && payload.day_offset > 0 ? payload.day_offset : 0;
          const dayKey = payload.target_date || getLocalDayKey(dayOffset);
          const dayPrefix = payload.target_date
            ? payload.target_date
            : dayOffset === 0
            ? 'Today'
            : dayOffset === 1
            ? 'Tomorrow'
            : `In ${dayOffset}d`;
          const startMinutes =
            parseTimeToMinutes(rawTimeStr) ?? now.getHours() * 60 + now.getMinutes();

          const newCommitment: Commitment = {
            id: `voice-${Date.now()}`,
            title: payload.label,
            platform: isZoom ? 'Zoom' : 'Google Meet',
            url: isZoom ? 'https://zoom.us/new' : 'https://meet.google.com/new',
            durationMins,
            timeStr: `${dayPrefix} • ${rawTimeStr}`,
            dayKey,
            startMinutes,
          };

          const existingRows = await listCommitmentsFromSqlite().catch(() => []);
          const list: Commitment[] = existingRows.map((r) => ({
            id: r.id,
            title: r.title,
            platform: (r.platform === 'Zoom' || r.platform === 'Focus Slot' ? r.platform : 'Google Meet') as Commitment['platform'],
            url: r.meeting_url ?? '',
            durationMins: r.duration_mins,
            timeStr: r.time_str ?? 'Scheduled',
            dayKey: r.day_key ?? undefined,
            startMinutes: parseTimeToMinutes(r.time_str ?? '') ?? undefined,
          }));
          const conflicts = findScheduleConflicts(newCommitment, list);
          await upsertCommitmentInSqlite({
            id: newCommitment.id,
            title: newCommitment.title,
            platform: newCommitment.platform,
            meeting_url: newCommitment.url,
            start_at_ms: null,
            duration_mins: newCommitment.durationMins,
            day_key: newCommitment.dayKey ?? null,
            time_str: newCommitment.timeStr,
            status: 'scheduled',
            source: 'voice',
            created_at_ms: Date.now(),
            updated_at_ms: Date.now(),
            deleted_at_ms: null,
          }).catch((e) => console.warn('SQLite voice commitment upsert failed:', e));
          window.dispatchEvent(new Event('voxquest-utility-updated'));

          if (conflicts.length > 0) {
            setScheduleConflict({ newItem: newCommitment, conflictingWith: conflicts[0] });
            safeInvoke('send_system_notification_cmd', {
              title: 'Schedule Conflict Detected',
              message: `"${payload.label}" (${rawTimeStr}) overlaps with "${conflicts[0].title}" (${conflicts[0].timeStr})`,
            });
          } else {
            safeInvoke('send_system_notification_cmd', {
              title: 'Schedule Added',
              message: `${payload.label} (${dayPrefix} at ${rawTimeStr})`,
            });
          }
        } else if (payload.kind === 'timer') {
          const action = payload.label === 'pause' || payload.label === 'reset' ? payload.label : 'start';
          const totalSecs =
            payload.duration_sec ??
            (payload.duration_min ? payload.duration_min * 60 : undefined);
          if (action === 'start') {
            const effectiveSecs = totalSecs || 25 * 60;
            localStorage.setItem(
              'voxquest_active_timer',
              JSON.stringify({ endAt: Date.now() + effectiveSecs * 1000, label: 'Timer' })
            );
            window.dispatchEvent(new Event('voxquest-timer-sync'));
          } else {
            localStorage.removeItem('voxquest_active_timer');
            window.dispatchEvent(new Event('voxquest-timer-sync'));
          }
          window.dispatchEvent(
            new CustomEvent('voxquest-timer-command', {
              detail: {
                action,
                minutes: payload.duration_min || undefined,
                seconds: totalSecs,
              },
            })
          );
          safeInvoke('send_system_notification_cmd', {
            title: 'Focus Timer',
            message:
              action === 'start'
                ? totalSecs && totalSecs < 60
                  ? `Started (${totalSecs}s)`
                  : payload.duration_min
                  ? `Started (${payload.duration_min}m)`
                  : 'Started'
                : action === 'pause'
                ? 'Paused'
                : 'Reset',
          });
        } else if (payload.kind === 'system_clean') {
          localStorage.setItem('voxquest_cleaning_active', 'true');
          try {
            const res = await safeInvoke<{ ram_reclaimed_mb: number; disk_cache_cleared_mb: number }>('run_system_clean_and_boost_cmd');
            safeInvoke('send_system_notification_cmd', {
              title: 'System Boost Complete',
              message: `+${res.ram_reclaimed_mb} MB RAM · +${res.disk_cache_cleared_mb} MB Cache cleared`,
            });
          } finally {
            setTimeout(() => localStorage.removeItem('voxquest_cleaning_active'), 2600);
          }
        } else if (payload.kind === 'system_scan') {
          const findings = await safeInvoke<Array<{ size_mb: number }>>('scan_mac_storage_cmd');
          const totalMb = findings.reduce((sum, f) => sum + (f.size_mb || 0), 0);
          safeInvoke('send_system_notification_cmd', {
            title: 'Storage Scan Complete',
            message: `${totalMb} MB reclaimable cache detected`,
          });
        } else if (payload.kind === 'navigate') {
          const tab = payload.label as 'home' | 'meetings' | 'utilities' | 'train' | 'quests' | 'insights' | 'models' | 'dictionary' | 'history' | 'settings';
          setActiveTab(tab);
          await safeInvoke('show_main_window');
        } else if (payload.kind === 'language') {
          setSettings((prev) => {
            const updated = { ...prev, language: payload.label };
            safeInvoke('save_settings_cmd', { newSettings: updated });
            return updated;
          });
          safeInvoke('send_system_notification_cmd', {
            title: 'Language Updated',
            message: `Switched to ${payload.label}`,
          });
        }
      } catch {}
    }).then((fn) => {
      unlistenUtility = fn;
    });

    let unlistenTyped: (() => void) | undefined;
    safeListen<{
      execution_id: string;
      status: string;
      action_type: string;
      target_id: string | null;
      message: string;
      verified: boolean;
      clarification_candidates: Array<{ kind: string; id: string; title: string }>;
    }>('voxquest-typed-action-result', async (e) => {
      const res = e.payload;
      if (!res) return;

      if (res.status === 'AwaitingConfirmation' || (res.clarification_candidates && res.clarification_candidates.length > 0)) {
        setPendingTypedAction(res);
        return;
      }

      if (res.status === 'Succeeded' && res.verified) {
        setPendingTypedAction(null);
        window.dispatchEvent(new Event('voxquest-utility-updated'));

        if (res.action_type === 'CreateMeeting' || res.action_type === 'RescheduleMeeting') {
          const rows = await listCommitmentsFromSqlite().catch(() => []);
          const mapped: Commitment[] = rows.map((r) => ({
            id: r.id,
            title: r.title,
            platform: (r.platform === 'Zoom' || r.platform === 'Focus Slot' ? r.platform : 'Google Meet') as Commitment['platform'],
            url: r.meeting_url ?? '',
            durationMins: r.duration_mins,
            timeStr: r.time_str ?? 'Scheduled',
            dayKey: r.day_key ?? undefined,
            startMinutes: parseTimeToMinutes(r.time_str ?? '') ?? undefined,
          }));
          const created = mapped.find((c) => c.id === res.target_id);
          const others = mapped.filter((c) => c.id !== res.target_id);
          const conflicts = created ? findScheduleConflicts(created, others) : [];
          if (created && conflicts.length > 0) {
            setScheduleConflict({ newItem: created, conflictingWith: conflicts[0] });
            safeInvoke('send_system_notification_cmd', {
              title: 'Schedule Conflict Detected',
              message: `"${created.title}" (${created.timeStr}) overlaps with "${conflicts[0].title}" (${conflicts[0].timeStr})`,
            });
          } else {
            safeInvoke('send_system_notification_cmd', {
              title: 'Schedule Verified',
              message: res.message,
            });
          }
        } else {
          safeInvoke('send_system_notification_cmd', {
            title: 'Action Verified',
            message: res.message,
          });
        }
      }
    }).then((fn) => {
      unlistenTyped = fn;
    });

    let unlistenAlert: (() => void) | undefined;
    safeListen<{ title: string; message: string }>('voxquest-reminder-alert', (e) => {
      if (!e.payload) return;
      const t = e.payload.title || '';
      const isDueOrComplete =
        t.includes('Task Reminder') ||
        t.includes('Reminder Still Due') ||
        t.includes('Timer Complete') ||
        e.payload.message?.includes('Task Due');
      if (!isDueOrComplete) return;
      setReminderAlert(e.payload);
      // Stays visible persistently until user snoozes or dismisses
    }).then((fn) => {
      unlistenAlert = fn;
    });

    return () => {
      clearInterval(timer);
      window.removeEventListener('voxquest-utility-updated', onUtilSync);
      window.removeEventListener('storage', onUtilSync);
      if (unlistenUtility) unlistenUtility();
      if (unlistenTyped) unlistenTyped();
      if (unlistenAlert) unlistenAlert();
    };
  }, [isOverlayWindow]);

  useEffect(() => {
    if (isOverlayWindow) return;
    const runUpdateCheck = async () => {
      try {
        const { checkForAppUpdates } = await import('./lib/updater');
        const res = await checkForAppUpdates(
          (progressText) => setUpdateProgress(progressText),
          (detectedVersion) => {
            setUpdateAvailableVersion(detectedVersion);
            setUpdateError(null);
          }
        );
        if (res.available && res.version) {
          setUpdateAvailableVersion(res.version);
          setUpdateDownloaded(res.downloaded);
          if (res.error) setUpdateError(res.error);
        }
      } catch {
        // Offline or updater unavailable
      }
    };
    const timer = setTimeout(runUpdateCheck, 300);
    const interval = setInterval(runUpdateCheck, 15 * 60 * 1000);
    let lastFocusCheck = Date.now();
    const onFocus = () => {
      if (Date.now() - lastFocusCheck > 2 * 60 * 1000) {
        lastFocusCheck = Date.now();
        runUpdateCheck();
      }
    };
    window.addEventListener('focus', onFocus);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [isOverlayWindow]);

  useEffect(() => {
    if (isOverlayWindow) {
      document.body.style.backgroundColor = 'transparent';
      document.documentElement.style.backgroundColor = 'transparent';
    }
  }, [isOverlayWindow]);

  // Elapsed timer ticker during recording
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    if (session.state === 'recording' && session.session_id && session.session_id.length > 0) {
      interval = setInterval(() => {
        setSession((prev) => {
          if (prev.state === 'recording') {
            return { ...prev, elapsed_seconds: prev.elapsed_seconds + 1 };
          }
          return prev;
        });
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [session.state, session.session_id]);

  useEffect(() => {
    if (isOverlayWindow) {
      // In dedicated overlay windows (pill / desktop companion), only listen to push session updates
      const sessionPromise = safeListen<SessionSnapshot>('dictation-session-changed', (e) => {
        setSession(e.payload);
      });
      return () => {
        sessionPromise.then((fn) => fn && fn());
      };
    }

    loadAllData();

    // Listen to native download events
    const progPromise = safeListen<{ model_id: string; downloaded: number; total: number; percent: number }>('model-download-progress', (e) => {
      setDownloadProgress((prev) => ({
        ...prev,
        [e.payload.model_id]: {
          percent: e.payload.percent,
          downloaded: e.payload.downloaded,
          total: e.payload.total,
        },
      }));
    });

    const compPromise = safeListen<{ model_id: string; path: string }>('model-download-complete', (e) => {
      setDownloadProgress((prev) => {
        const next = { ...prev };
        delete next[e.payload.model_id];
        return next;
      });
      loadModels();
    });

    // Authoritative backend session state changes
    const sessionPromise = safeListen<SessionSnapshot>('dictation-session-changed', (e) => {
      setSession(e.payload);
      if (e.payload.state === 'completed' || e.payload.state === 'recovery_required') {
        loadHistory();
        loadInsights();
      }
      if (e.payload.state === 'completed') {
        setTimeout(() => {
          setSession((prev) => {
            if (prev.session_id === e.payload.session_id && prev.state === 'completed') {
              return {
                ...prev,
                state: 'idle',
                message: 'Ready to dictate. Press shortcut or click pill.',
                last_transcript: null,
              };
            }
            return prev;
          });
        }, 1200);
      }
    });

    // Listen for automatic external edits synced back from destination apps (e.g. TextEdit)
    const destSyncPromise = safeListen<{ history_id: number; app_name: string; updated_text: string }>('destination-edit-synced', (_e) => {
      loadHistory();
      loadInsights();
    });

    return () => {
      progPromise.then((fn) => fn && fn());
      compPromise.then((fn) => fn && fn());
      sessionPromise.then((fn) => fn && fn());
      destSyncPromise.then((fn) => fn && fn());
    };
  }, [isPillOnlyWindow]);

  useEffect(() => {
    if (activeTab === 'insights') {
      loadInsights();
    }
  }, [activeTab]);

  const loadAllData = async () => {
    const loadedSettings = await loadSettings();
    await loadModels(loadedSettings);
    await loadHistory();
    await loadInsights();
    await loadDevices();
    try {
      const snap = await safeInvoke<SessionSnapshot>('get_session_snapshot');
      if (snap) setSession(snap);
    } catch {
      // Ignored in browser preview
    }
  };

  const loadInsights = async () => {
    try {
      const res = await safeInvoke<InsightsData>('get_insights');
      if (res) {
        setInsights(res);
      }
    } catch (e) {
      console.error('Failed to load insights:', e);
    }
  };

  const loadModels = async (currentSettings?: AppSettings) => {
    try {
      const res = await safeInvoke<ModelInfo[]>('get_models');
      setModels(res);
      const activeSettings = currentSettings || settings;
      const downloaded = res.filter(m => m.is_downloaded);
      if (downloaded.length > 0 && !res.find(m => m.id === activeSettings.default_model_id)?.is_downloaded) {
        const fallback = downloaded.find(m => m.id === 'whisper-base-en-q5_1') || downloaded[0];
        if (fallback) {
          handleSelectActiveModel(fallback.id);
        }
      }
    } catch (e) {
      console.error(e);
    }
  };

  const loadSettings = async (): Promise<AppSettings | undefined> => {
    try {
      const res = await safeInvoke<AppSettings>('get_settings');
      if (res) {
        setSettings(res);
        applyTheme(res.theme || getStoredTheme());
        return res;
      }
    } catch (e) {
      console.error(e);
    }
    return undefined;
  };

  const loadHistory = async () => {
    try {
      const res = await safeInvoke<HistoryRecord[]>('get_history', { limit: 1000 });
      setHistory(res);
    } catch (e) {
      console.error(e);
    }
  };

  const loadDevices = async () => {
    try {
      const res = await safeInvoke<string[]>('get_audio_devices');
      setDevices(res);
    } catch (e) {
      console.error(e);
    }
  };

  const handleDownload = async (modelId: string) => {
    try {
      await safeInvoke('download_model', { modelId });
    } catch (e) {
      alert(`Download trigger error: ${e}`);
    }
  };

  const handleSelectActiveModel = async (modelId: string) => {
    const updated = { ...settings, default_model_id: modelId };
    setSettings(updated);
    try {
      await safeInvoke('save_settings_cmd', { newSettings: updated });
      await safeInvoke('switch_speech_profile', { profile: modelId });
    } catch (e) {
      alert(`Save error: ${e}`);
    }
  };

  const handleUpdateSettings = async (updated: AppSettings) => {
    setSettings(updated);
    applyTheme(updated.theme || getStoredTheme());
    try {
      await safeInvoke('save_settings_cmd', { newSettings: updated });
    } catch (e) {
      alert(`Save error: ${e}`);
    }
  };

  const handleSmokeTest = async (modelId: string) => {
    setSmokeTestLog('Executing local voice engine diagnostic with acoustic probe...');
    try {
      const out = await safeInvoke<string>('smoke_test_transcription', { modelId });
      setSmokeTestLog(out);
    } catch (e) {
      setSmokeTestLog(`Smoke test error: ${e}`);
    }
  };

  const handleToggleDictation = async () => {
    if (session.state === 'idle' || session.state === 'completed') {
      setSession((prev) => ({
        ...prev,
        state: 'recording',
        message: 'Listening naturally across all windows... Press shortcut or click pill to finish.',
        elapsed_seconds: 0.0,
      }));
    }
    try {
      const snap = await safeInvoke<SessionSnapshot>('toggle_dictation');
      if (snap) setSession(snap);
    } catch (e) {
      setSession((prev) => ({
        ...prev,
        state: 'failed',
        message: String(e),
      }));
    }
  };

  const handleCancelDictation = async () => {
    try {
      const snap = await safeInvoke<SessionSnapshot>('cancel_dictation');
      if (snap) setSession(snap);
    } catch (e) {
      console.error(e);
    }
  };

  const handleRetryInsertion = async () => {
    if (session.recovery_id) {
      try {
        await safeInvoke('retry_insertion', { historyId: session.recovery_id });
        await loadHistory();
      } catch (e) {
        alert(`Retry failed: ${e}`);
      }
    }
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
  };

  const handleDeleteHistory = async (id: number) => {
    try {
      await safeInvoke('delete_history_item', { id });
      await Promise.all([loadHistory(), loadInsights()]);
    } catch (e) {
      console.warn('Delete history item error:', e);
    }
  };

  const handleClearHistory = async () => {
    try {
      await safeInvoke('clear_history');
      setHistory([]);
      setSession((prev) => ({
        ...prev,
        last_transcript: null,
        recovery_id: null,
        message: 'Ready to dictate. Press shortcut or click pill.',
      }));
      await Promise.all([loadHistory(), loadInsights()]);
    } catch (e) {
      console.warn('Clear history error:', e);
    }
  };

  if (isCompanionWindow) {
    return (
      <DesktopCompanion
        status={session}
        onToggleDictation={handleToggleDictation}
      />
    );
  }

  if (isPillOnlyWindow) {
    return (
      <div className="w-screen h-screen flex flex-col items-center justify-center bg-transparent select-none overflow-visible">
        <FloatingPill
          status={session}
          onToggle={handleToggleDictation}
          onCancel={handleCancelDictation}
          onRetry={handleRetryInsertion}
          onCopyLast={(text) => handleCopy(text || session.last_transcript || '')}
          compact
        />
      </div>
    );
  }

  const pendingRecoveryCount = history.filter(
    (h) => h.status === 'recovery_required' || h.status === 'uncertain' || h.status === 'failed'
  ).length;

  const isFullWorkspace = activeTab === 'saral';

  const navItems = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'meetings', label: 'Meetings', icon: Video },
    { id: 'utilities', label: 'Utilities', icon: LayoutGrid },
    { id: 'train', label: 'Train the Model', icon: GraduationCap },
    { id: 'insights', label: 'Insights', icon: BarChart2 },
    { id: 'history', label: 'History', icon: History, badge: pendingRecoveryCount > 0 ? `${pendingRecoveryCount}` : null },
    { id: 'dictionary', label: 'Dictionary', icon: BookA },
    { id: 'models', label: 'Dictation Modes', icon: Layers },
    { id: 'settings', label: 'Settings', icon: SettingsIcon },
  ];

  const navGroups = [
    {
      heading: 'Workspace',
      ids: ['home', 'meetings', 'utilities'],
    },
    {
      heading: 'Intelligence',
      ids: ['train', 'dictionary', 'models'],
    },
    {
      heading: 'Activity',
      ids: ['insights', 'history', 'settings'],
    },
  ];

  const mobilePrimaryIds = ['home', 'meetings', 'utilities', 'dictionary'];

  return (
    <div className="flex flex-col md:flex-row h-screen bg-transparent dark:bg-darkTealCanvas text-[#212121] dark:text-cream overflow-hidden font-sans">
      {!isOverlayWindow && !isPillOnlyWindow && !isCompanionWindow && <AppSplash />}
      {/* Desktop Left Sidebar — breathes on narrow windows, widens on large monitors */}
      {!isFullWorkspace && (
      <aside className="hidden md:flex relative z-50 w-48 lg:w-52 xl:w-60 bg-[#EBEBE4] dark:bg-darkTealSurface border-r border-[#D1D1C5] dark:border-darkTealBorder flex-col justify-between p-3 lg:p-3.5 select-none shrink-0 h-full transition-all">
        <div className="space-y-4 overflow-y-auto no-scrollbar min-h-0 flex-1">
          {/* Brand Wordmark */}
          <div className="flex items-center justify-between px-1.5 pt-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <VoxQuestLogo size={32} className="drop-shadow-[0_4px_10px_rgba(7,81,76,0.22)]" />
              <span className="text-[14px] font-extrabold text-darkTeal dark:text-white tracking-[0.1em] truncate">
                VOXQUEST
              </span>
            </div>
            <span className="w-2 h-2 rounded-full bg-emerald-600 shrink-0" title="100% Offline" />
          </div>

          {/* Grouped Editorial Navigation */}
          <nav className="space-y-3.5">
            {navGroups.map((group) => (
              <div key={group.heading} className="space-y-1">
                <div className="px-2.5 pb-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-[#6B6F6B] dark:text-sage/70">
                  {group.heading}
                </div>
                {group.ids.map((gid) => {
                  const item = navItems.find((n) => n.id === gid);
                  if (!item) return null;
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => setActiveTab(item.id as any)}
                      title={item.label}
                      aria-current={isActive ? 'page' : undefined}
                      className={`w-full flex items-center justify-between px-3 py-2 lg:py-2.5 rounded-xl text-[12.5px] transition-all relative cursor-pointer border ${
                        isActive
                          ? 'bg-darkTeal text-white font-bold border-darkTeal shadow-sm ring-1 ring-darkTeal/20'
                          : 'border-transparent text-[#333633] hover:text-darkTeal hover:bg-black/[0.045] font-medium dark:text-[#DFDFD4] dark:hover:text-white dark:hover:bg-white/10'
                      }`}
                    >
                      {isActive && (
                        <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-amber" />
                      )}
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-amber' : 'text-[#5C5F5C] dark:text-[#DFDFD4]/80'}`} />
                        <span className="truncate">{item.label}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.badge && (
                          <span className="px-1.5 py-0.5 rounded-full text-[9.5px] font-mono bg-amber text-charcoal font-bold">
                            {item.badge}
                          </span>
                        )}
                        {isActive && <ChevronRight className="w-3.5 h-3.5 text-amber" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>

        {/* Sidebar Footer */}
        <div className="space-y-1.5 pt-2.5 mt-2 border-t border-[#D1D1C5] dark:border-darkTealBorder shrink-0">
          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-[#DFDDD4] dark:border-darkTealBorder bg-white dark:bg-darkTealElevated text-[#1A1D1B] dark:text-cream hover:border-darkTeal/40 hover:text-darkTeal transition-all shadow-[0_1px_2px_rgba(26,29,27,0.04)] cursor-pointer"
            title="Open VoxQuest User Guide"
          >
            <HelpCircle className="w-3.5 h-3.5 shrink-0 text-darkTeal" />
            <span>User Guide</span>
          </button>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => safeInvoke('center_pill_window')}
              className="flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-semibold rounded-xl border border-[#DFDDD4] dark:border-darkTealBorder bg-white dark:bg-darkTealElevated text-[#1A1D1B] dark:text-cream hover:border-darkTeal/40 hover:text-darkTeal transition-all cursor-pointer"
              title="Summon the floating pill to the front of your screen"
            >
              <LocateFixed className="w-3.5 h-3.5 shrink-0" />
              <span>Pill</span>
            </button>

            <button
              onClick={() => safeInvoke('show_companion_window')}
              className="flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-semibold rounded-xl border border-[#DFDDD4] dark:border-darkTealBorder bg-white dark:bg-darkTealElevated text-[#1A1D1B] dark:text-cream hover:border-darkTeal/40 hover:text-darkTeal transition-all cursor-pointer"
              title="Summon VoxBot desktop companion"
            >
              <Bot className="w-3.5 h-3.5 shrink-0 text-amber" />
              <span>VoxBot</span>
            </button>
          </div>

          <div className="flex px-1 pt-0.5 items-center justify-between text-[10px] text-[#7A7F7A] dark:text-sage font-medium">
            <span className="flex items-center gap-1 font-semibold text-darkTeal dark:text-cream">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" /> On-device
            </span>
            <span className="font-mono">v{APP_VERSION}</span>
          </div>
        </div>
      </aside>
      )}

      {/* Mobile Top Bar (hidden on desktop and inside full-bleed Saral workspace) */}
      {!isFullWorkspace && (
        <header className="md:hidden shrink-0 h-13 px-4 bg-[#EBEBE4] dark:bg-darkTealSurface border-b border-[#D1D1C5] dark:border-darkTealBorder flex items-center justify-between gap-2 select-none">
          <div className="flex items-center gap-2 min-w-0">
            <VoxQuestLogo size={28} />
            <span className="font-extrabold text-sm text-darkTeal dark:text-white tracking-[0.08em] truncate">
              VOXQUEST
            </span>
            <span className="text-[11px] font-semibold text-charcoal/60 dark:text-sage truncate">
              · {navItems.find((n) => n.id === activeTab)?.label ?? 'Home'}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              aria-label="Open User Guide"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white dark:bg-darkTealElevated border border-charcoal/20 text-[11px] font-bold text-darkTeal dark:text-cream shadow-2xs cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>Guide</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileMoreOpen(true)}
              aria-label="Open navigation menu"
              className="p-2 rounded-xl bg-white dark:bg-darkTealElevated border border-charcoal/20 text-darkTeal dark:text-cream shadow-2xs cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
          </div>
        </header>
      )}

      {/* Main Tab Content (Full-bleed in Saral workspace; fluid padded container otherwise) */}
      <main className={isFullWorkspace ? 'flex-1 min-w-0 flex flex-col overflow-hidden bg-[#DFDFD4] dark:bg-darkTealCanvas' : 'flex-1 min-w-0 overflow-y-auto overflow-x-hidden px-3.5 py-4 pb-20 sm:px-5 sm:py-5 lg:px-7 lg:py-6 md:pb-8 bg-[#DFDFD4] dark:bg-darkTealCanvas'}>
        {isFullWorkspace && (
          <header className="shrink-0 h-10 px-4 bg-[#EBEBE4] dark:bg-darkTealSurface border-b border-[#D1D1C5] dark:border-darkTealBorder flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-darkTeal text-white text-xs font-bold hover:bg-[#0D6E67] focus:outline-none focus-visible:ring-2 focus-visible:ring-amber cursor-pointer"
            >
              <span>← Back to VoxQuest</span>
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveTab('saral')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                  activeTab === 'saral'
                    ? 'bg-darkTeal text-white border-darkTeal'
                    : 'bg-[#F5F5F0] dark:bg-darkTealElevated text-charcoal dark:text-cream border-charcoal/20 dark:border-darkTealBorder hover:border-darkTeal'
                }`}
              >
                Saral Tasks OS
              </button>
            </div>
          </header>
        )}
        <div className={isFullWorkspace ? 'flex-1 min-h-0 overflow-hidden w-full' : 'max-w-6xl mx-auto w-full'}>
          {!isFullWorkspace && (() => {
            const activeItem = navItems.find((n) => n.id === activeTab);
            const activeGroup = navGroups.find((g) => g.ids.includes(activeTab));
            const ActiveIcon = activeItem?.icon ?? Home;
            return (
              <div className="hidden md:flex items-center justify-between gap-3 mb-4 pb-2.5 border-b border-charcoal/10 dark:border-darkTealBorder select-none">
                <div className="flex items-center gap-2 text-xs min-w-0">
                  <span className="text-charcoal/50 dark:text-sage font-medium">
                    {activeGroup?.heading ?? 'Workspace'}
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-charcoal/35 shrink-0" />
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/85 dark:bg-darkTealSurface border border-darkTeal/15 font-bold text-darkTeal dark:text-cream shadow-2xs">
                    <ActiveIcon className="w-3.5 h-3.5 text-amber" />
                    {activeItem?.label ?? 'Home'}
                  </span>
                </div>
                <div className="text-[11px] font-medium text-charcoal/55 dark:text-sage font-mono">
                  {new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                </div>
              </div>
            );
          })()}
          {updateAvailableVersion && (
            <div className="fixed inset-0 z-[9999] bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
              <div className="w-full max-w-md rounded-2xl bg-white dark:bg-darkTealSurface border border-darkTeal/20 dark:border-darkTealBorder p-6 shadow-2xl space-y-4 text-charcoal dark:text-cream">
                <div className="flex items-center gap-2.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber animate-pulse" />
                  <h2 className="text-base font-bold">
                    Update Required — VoxQuest v{updateAvailableVersion}
                  </h2>
                </div>
                <p className="text-xs text-charcoal/75 dark:text-sage leading-relaxed">
                  A newer version of VoxQuest is available. Please update to continue using the application.
                </p>
                {updateProgress && (
                  <div className="p-2.5 rounded-lg bg-darkTeal/10 dark:bg-black/30 text-xs font-mono text-darkTeal dark:text-cream">
                    {updateProgress}
                  </div>
                )}
                {updateError && (
                  <div className="p-2.5 rounded-lg bg-amber/15 border border-amber/30 text-[11px] text-charcoal dark:text-cream space-y-1.5">
                    <div>{updateError}</div>
                    <code className="block p-1.5 rounded bg-black/10 dark:bg-black/40 text-[10px] font-mono break-all select-all">
                      curl -fsSL https://raw.githubusercontent.com/PavanKumar-HQ/wispr-flow-2-model/main/install.sh | bash
                    </code>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  {updateDownloaded ? (
                    <button
                      type="button"
                      onClick={() => import('./lib/updater').then((m) => m.relaunchToApplyUpdate())}
                      className="px-4 py-2 bg-darkTeal text-white rounded-xl text-xs font-bold hover:opacity-90 transition-all cursor-pointer"
                    >
                      Restart to Apply Update
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(
                            'curl -fsSL https://raw.githubusercontent.com/PavanKumar-HQ/wispr-flow-2-model/main/install.sh | bash'
                          );
                          setUpdateProgress('Update command copied! Paste and run it in Terminal.');
                        }}
                        className="px-3.5 py-2 rounded-xl border border-charcoal/20 dark:border-white/20 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/10 transition-all cursor-pointer"
                      >
                        Copy Update Command
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setUpdateError(null);
                          const { checkForAppUpdates } = await import('./lib/updater');
                          const res = await checkForAppUpdates(
                            (p) => setUpdateProgress(p),
                            (v) => setUpdateAvailableVersion(v)
                          );
                          setUpdateDownloaded(res.downloaded);
                          if (res.error) setUpdateError(res.error);
                        }}
                        className="px-4 py-2 bg-darkTeal text-white rounded-xl text-xs font-bold hover:opacity-90 transition-all cursor-pointer"
                      >
                        Retry Auto-Update
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'home' && (
            <HomeTab
              insights={insights}
              history={history}
              session={session}
              shortcut={settings.shortcut}
              userName={settings.user_name}
              interactionMode={settings.interaction_mode}
              writingMode={settings.enhancement_default_mode}
              onUpdateInteractionMode={(mode) => handleUpdateSettings({ ...settings, interaction_mode: mode })}
              onUpdateWritingMode={(mode) => handleUpdateSettings({ ...settings, enhancement_default_mode: mode })}
              onCopy={handleCopy}
              onDeleteHistory={handleDeleteHistory}
              onClearHistory={handleClearHistory}
              onToggleDictation={handleToggleDictation}
              onNavigateTab={(tab) => setActiveTab(tab)}
              onSummonPill={() => safeInvoke('center_pill_window')}
              christmasEffect={christmasEffect}
            />
          )}

          {activeTab === 'meetings' && <MeetingAssistantTab />}

          {activeTab === 'saral' && (
            <div className="h-full w-full overflow-hidden relative" style={{ transform: 'translateZ(0)' }}>
              <Suspense fallback={<div className="p-6 text-sm opacity-70">Loading workspace...</div>}>
                <SaralApp />
              </Suspense>
            </div>
          )}

          {activeTab === 'utilities' && (
            <UtilitiesTab
              session={session}
              onCopy={handleCopy}
              onSummonPill={() => safeInvoke('center_pill_window')}
            />
          )}

          {activeTab === 'insights' && (
            <InsightsTab
              insights={insights}
              history={history}
              shortcut={settings.shortcut}
              onCopy={handleCopy}
              onStartTest={handleToggleDictation}
            />
          )}

          {activeTab === 'models' && (
            <ModelManagerTab
              models={models}
              activeModelId={settings.default_model_id}
              downloadProgress={downloadProgress}
              onDownload={handleDownload}
              onSelectActive={handleSelectActiveModel}
              onSmokeTest={handleSmokeTest}
              onDismissSmokeTest={() => setSmokeTestLog(null)}
              smokeTestLog={smokeTestLog}
              autoRoutingEnabled={settings.enable_auto_model_routing ?? true}
              onToggleAutoRouting={(val) => handleUpdateSettings({ ...settings, enable_auto_model_routing: val })}
            />
          )}

          {activeTab === 'train' && (
            <TrainModelTab
              session={session}
              onToggleDictation={handleToggleDictation}
              onNavigateTab={(tab) => setActiveTab(tab as any)}
            />
          )}

          {activeTab === 'dictionary' && <DictionaryTab />}

          {activeTab === 'history' && (
            <HistoryTab
              history={history}
              onCopy={handleCopy}
              onDelete={handleDeleteHistory}
              onClearAll={handleClearHistory}
              onReload={loadHistory}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsTab
              settings={settings}
              devices={devices}
              onUpdate={async (newSettings) => {
                setSettings(newSettings);
                applyTheme(newSettings.theme || getStoredTheme());
                await safeInvoke('save_settings_cmd', { newSettings });
              }}
            />
          )}
        </div>
      </main>

      {/* Global In-App Reminder / Schedule Notification Card (Persistent until user acts) */}
      {!isOverlayWindow && (reminderAlert || activeReminder) && (
        <div className="fixed top-5 right-5 z-50 w-80 bg-[#FFFDF7] dark:bg-[#1A2628] border-2 border-amber dark:border-mint/50 rounded-2xl shadow-2xl p-4 flex flex-col gap-2.5 animate-fadeIn select-none">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-darkTeal dark:text-cream min-w-0">
              <div className="w-7 h-7 rounded-lg bg-amber/30 text-charcoal dark:text-amber flex items-center justify-center shrink-0">
                <Bell className="w-4 h-4 text-terracotta animate-bounce" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold truncate">
                  {(reminderAlert?.message || activeReminder?.label || 'Task Due').replace('Task Due Today: ', '').replace('Task Due: ', '')}
                </div>
                <div className="text-[10px] text-charcoal/60 dark:text-sage">
                  {reminderAlert?.title || (activeReminder?.timeStr ? `Due at ${activeReminder.timeStr}` : 'Action required')}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setReminderAlert(null);
                handleDismissReminder();
              }}
              className="text-charcoal/40 hover:text-charcoal dark:text-sage dark:hover:text-cream p-1 cursor-pointer"
              title="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-2 pt-2 border-t border-charcoal/10 dark:border-darkTealBorder">
            <button
              type="button"
              onClick={() => {
                setReminderAlert(null);
                handleSnoozeReminder(15);
              }}
              className="flex-1 py-1.5 px-2.5 rounded-xl bg-darkTeal hover:bg-darkTeal/90 text-white text-xs font-bold flex items-center justify-center gap-1 shadow-xs cursor-pointer active:scale-95 transition-all"
              title="Snooze and remind again in 15 minutes"
            >
              <RotateCcw className="w-3 h-3 text-amber" />
              <span>Remind in 15m</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setReminderAlert(null);
                handleSnoozeReminder(5);
              }}
              className="py-1.5 px-2 rounded-xl bg-stone-100 dark:bg-darkTealElevated hover:bg-stone-200 text-charcoal dark:text-cream text-xs font-bold border border-charcoal/15 dark:border-darkTealBorder cursor-pointer transition-all"
              title="Snooze for 5 minutes"
            >
              +5m
            </button>
            <button
              type="button"
              onClick={() => {
                setReminderAlert(null);
                handleDismissReminder();
              }}
              className="py-1.5 px-3 rounded-xl bg-terracotta/15 hover:bg-terracotta/25 text-terracotta text-xs font-bold border border-terracotta/20 cursor-pointer transition-all"
              title="Mark Done"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Typed Action Confirmation / Clarification Popup (only shown when voice action needs input) */}
      {!isOverlayWindow && pendingTypedAction && (
        <div
          data-tauri-no-drag
          className="fixed bottom-5 right-5 z-50 w-96 bg-[#FFFDF7] dark:bg-[#1A2628] rounded-2xl border-2 border-amber shadow-2xl p-4 space-y-3 animate-fadeIn select-none"
        >
          <div className="text-xs font-bold text-darkTeal dark:text-cream">
            {pendingTypedAction.status === 'AwaitingConfirmation'
              ? 'Confirm Voice Action'
              : 'Clarification Needed'}
          </div>
          <p className="text-xs text-charcoal/85 dark:text-sage leading-relaxed">
            {pendingTypedAction.message}
          </p>
          {pendingTypedAction.status === 'AwaitingConfirmation' && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const out = await safeInvoke<{ status: string; verified: boolean; message: string }>('confirm_pending_action_cmd', {
                      proposalId: pendingTypedAction.execution_id,
                      approve: true,
                    });
                    setPendingTypedAction(null);
                    if (out?.status === 'Succeeded' && out?.verified) {
                      window.dispatchEvent(new Event('voxquest-utility-updated'));
                      safeInvoke('send_system_notification_cmd', {
                        title: 'Action Verified',
                        message: out.message,
                      });
                    }
                  } catch {
                    setPendingTypedAction(null);
                  }
                }}
                className="flex-1 py-1.5 px-3 rounded-xl bg-terracotta hover:bg-terracotta/90 text-white text-xs font-bold cursor-pointer"
              >
                Confirm Action
              </button>
              <button
                type="button"
                onClick={async () => {
                  await safeInvoke('confirm_pending_action_cmd', {
                    proposalId: pendingTypedAction.execution_id,
                    approve: false,
                  }).catch(() => {});
                  setPendingTypedAction(null);
                }}
                className="py-1.5 px-3 rounded-xl bg-stone-100 dark:bg-darkTealElevated text-charcoal dark:text-cream text-xs font-bold border border-charcoal/15 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
          {pendingTypedAction.clarification_candidates.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {pendingTypedAction.clarification_candidates.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={async () => {
                    const out = await safeInvoke<typeof pendingTypedAction>('execute_typed_action_cmd', {
                      utterance: `Cancel ${c.title}`,
                      idempotencyKey: `clarify-${Date.now()}`,
                    }).catch(() => null);
                    setPendingTypedAction(out);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-stone-50 dark:bg-darkTealElevated border border-darkTeal/30 text-[11px] font-medium text-darkTeal dark:text-amber cursor-pointer"
                >
                  {c.title}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPendingTypedAction(null)}
                className="px-2.5 py-1 rounded-lg text-[11px] text-charcoal/60 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      {/* Interactive Schedule Conflict Warning Card */}
      {!isOverlayWindow && scheduleConflict && (
        <div className="fixed bottom-5 right-5 z-50 w-84 bg-[#FFFDF7] dark:bg-[#1A2628] border-2 border-terracotta rounded-2xl shadow-2xl p-4 flex flex-col gap-2.5 animate-fadeIn select-none">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-charcoal dark:text-cream min-w-0">
              <div className="w-7 h-7 rounded-lg bg-terracotta/15 text-terracotta flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-terracotta">Schedule Conflict Detected</div>
                <div className="text-[11px] text-charcoal/80 dark:text-sage leading-snug mt-0.5">
                  <strong>{scheduleConflict.newItem.title}</strong> ({scheduleConflict.newItem.timeStr}) overlaps with{' '}
                  <strong>{scheduleConflict.conflictingWith.title}</strong> ({scheduleConflict.conflictingWith.timeStr}).
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setScheduleConflict(null)}
              className="text-charcoal/40 hover:text-charcoal dark:text-sage dark:hover:text-cream p-1 cursor-pointer"
              title="Close"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-2 pt-2 border-t border-charcoal/10 dark:border-darkTealBorder">
            <button
              type="button"
              onClick={() => {
                const win = getCommitmentWindow(scheduleConflict.conflictingWith);
                const nextStart = win ? win.end : (scheduleConflict.newItem.startMinutes ?? 720) + 30;
                const nextHHMM = formatMinutesToHHMM(nextStart);
                const dayLabel = scheduleConflict.newItem.timeStr.includes('Tomorrow') ? 'Tomorrow' : 'Today';
                const shifted = scheduleConflict.newItem;
                upsertCommitmentInSqlite({
                  id: shifted.id,
                  title: shifted.title,
                  platform: shifted.platform,
                  meeting_url: shifted.url ?? null,
                  start_at_ms: null,
                  duration_mins: shifted.durationMins,
                  day_key: shifted.dayKey ?? null,
                  time_str: `${dayLabel} • ${nextHHMM}`,
                  status: 'scheduled',
                  source: 'voice',
                  created_at_ms: Date.now(),
                  updated_at_ms: Date.now(),
                  deleted_at_ms: null,
                })
                  .then(() => window.dispatchEvent(new Event('voxquest-utility-updated')))
                  .catch(() => {});
                setScheduleConflict(null);
              }}
              className="flex-1 py-1.5 px-2.5 rounded-xl bg-darkTeal hover:bg-darkTeal/90 text-white text-xs font-bold shadow-xs cursor-pointer active:scale-95 transition-all"
            >
              Shift After
            </button>
            <button
              type="button"
              onClick={() => setScheduleConflict(null)}
              className="py-1.5 px-2.5 rounded-xl bg-stone-100 dark:bg-darkTealElevated hover:bg-stone-200 text-charcoal dark:text-cream text-xs font-bold border border-charcoal/15 dark:border-darkTealBorder cursor-pointer"
            >
              Keep Both
            </button>
            <button
              type="button"
              onClick={() => {
                deleteCommitmentInSqlite(scheduleConflict.newItem.id)
                  .then(() => window.dispatchEvent(new Event('voxquest-utility-updated')))
                  .catch(() => {});
                setScheduleConflict(null);
              }}
              className="py-1.5 px-2.5 rounded-xl bg-terracotta/15 hover:bg-terracotta/25 text-terracotta text-xs font-bold border border-terracotta/20 cursor-pointer"
            >
              Remove
            </button>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar */}
      {!isFullWorkspace && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 inset-x-0 z-40 h-16 bg-[#EBEBE4]/95 dark:bg-darkTealSurface/95 backdrop-blur border-t border-[#D1D1C5] dark:border-darkTealBorder flex items-center justify-around px-1 select-none"
        >
          {navItems
            .filter((item) => mobilePrimaryIds.includes(item.id))
            .map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id as any);
                    setMobileMoreOpen(false);
                  }}
                  className={`flex flex-col items-center justify-center gap-0.5 flex-1 h-12 rounded-xl text-[10px] font-semibold transition-all cursor-pointer ${
                    isActive
                      ? 'text-darkTeal dark:text-amber bg-darkTeal/10 dark:bg-white/10'
                      : 'text-charcoal/70 dark:text-sage'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span className="truncate max-w-[64px]">
                    {item.label}
                  </span>
                </button>
              );
            })}
          <button
            type="button"
            onClick={() => setMobileMoreOpen(true)}
            className={`flex flex-col items-center justify-center gap-0.5 flex-1 h-12 rounded-xl text-[10px] font-semibold transition-all cursor-pointer ${
              !mobilePrimaryIds.includes(activeTab)
                ? 'text-darkTeal dark:text-amber bg-darkTeal/10 dark:bg-white/10'
                : 'text-charcoal/70 dark:text-sage'
            }`}
          >
            <LayoutGrid className="w-4 h-4" />
            <span>More</span>
          </button>
        </nav>
      )}

      {/* Mobile Slide-Up More Drawer */}
      {mobileMoreOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-end"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="w-full bg-cream dark:bg-darkTealSurface rounded-t-3xl border-t border-charcoal/15 dark:border-darkTealBorder p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-extrabold uppercase tracking-wider text-darkTeal dark:text-cream">
                All VoxQuest Tools
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    setGuideOpen(true);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-darkTealElevated border border-charcoal/20 text-[11px] font-bold text-darkTeal dark:text-cream cursor-pointer shadow-2xs"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>User Guide</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileMoreOpen(false)}
                  className="p-1.5 rounded-lg bg-stone-200/70 dark:bg-darkTealElevated border border-charcoal/15 text-charcoal dark:text-cream cursor-pointer"
                  aria-label="Close menu"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id as any);
                      setMobileMoreOpen(false);
                    }}
                    className={`flex flex-col items-center justify-center gap-1.5 p-3 rounded-2xl border text-[11px] font-semibold cursor-pointer ${
                      isActive
                        ? 'bg-darkTeal text-white border-darkTeal'
                        : 'bg-white dark:bg-darkTealElevated text-charcoal dark:text-cream border-charcoal/10'
                    }`}
                  >
                    <Icon className={`w-4 h-4 ${isActive ? 'text-amber' : 'text-darkTeal dark:text-amber'}`} />
                    <span className="text-center leading-tight">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Mobile / Narrow-Viewport Floating Dictation Button (safe-area aware for iOS & Android) */}
      {!isFullWorkspace && (
        <button
          type="button"
          onClick={handleToggleDictation}
          aria-label="Toggle voice dictation"
          title={session.state === 'recording' ? 'Stop dictation' : 'Start dictation'}
          className={`md:hidden fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 w-13 h-13 rounded-full border-2 shadow-xl flex items-center justify-center cursor-pointer transition-all active:scale-95 ${
            session.state === 'recording'
              ? 'bg-terracotta border-white text-white animate-pulse'
              : 'bg-darkTeal border-white/80 text-white hover:bg-[#0D6E67]'
          }`}
        >
          <Mic className="w-5 h-5" />
        </button>
      )}

      <UserGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />

      {/* Phase 2 Live Action Card — renders only when a real typed/AX action is active */}
      {liveAction && !isOverlayWindow && !isPillOnlyWindow && !isCompanionWindow && (
        <div className="fixed bottom-4 right-4 z-[160]">
          <LiveActionCard
            action={liveAction}
            onConfirm={(id) => {
              safeInvoke('confirm_pending_action_cmd', { proposalId: id, approve: true }).catch(() => {});
            }}
            onCancel={(id) => {
              safeInvoke('confirm_pending_action_cmd', { proposalId: id, approve: false }).catch(() => {});
            }}
            onDismiss={() => setLiveAction(null)}
          />
        </div>
      )}

      {/* Floating preview pill only rendered in web browser preview mode (in native Tauri desktop mode, the dedicated floating-indicator window renders the pill) */}
      {!isNativeTauri() && (
        <FloatingPill
          status={session}
          onToggle={handleToggleDictation}
          onCancel={handleCancelDictation}
          onRetry={handleRetryInsertion}
          onCopyLast={(text) => handleCopy(text || session.last_transcript || '')}
        />
      )}

      <ChristmasEffect enabled={christmasEffect && !isOverlayWindow} />
    </div>
  );
}
