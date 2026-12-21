import React, { useState, useEffect } from 'react';
import { safeInvoke } from '../lib/ipc';
import {
  ChevronLeft,
  ChevronRight,
  Laptop,
  Clock,
  FileText,
  Code2,
  Terminal,
  Copy,
  MessageCircle,
  MessageSquare,
  Mail,
  Globe,
  Infinity as InfinityIcon,
} from 'lucide-react';

const appIconCache = new Map<string, string | null>();

function FallbackAppIcon({ name }: { name: string }) {
  const n = name.toLowerCase();
  if (/cursor|code|vscode|xcode|zed/.test(n)) return <Code2 className="w-3.5 h-3.5" />;
  if (/terminal|iterm|warp|kitty|alacritty/.test(n)) return <Terminal className="w-3.5 h-3.5" />;
  if (/clipboard/.test(n)) return <Copy className="w-3.5 h-3.5" />;
  if (/whatsapp|telegram|messages|imessage|signal/.test(n)) return <MessageCircle className="w-3.5 h-3.5" />;
  if (/slack|discord|teams|zoom|meet/.test(n)) return <MessageSquare className="w-3.5 h-3.5" />;
  if (/mail|gmail|outlook|superhuman/.test(n)) return <Mail className="w-3.5 h-3.5" />;
  if (/brave|safari|chrome|arc|firefox|edge|browser/.test(n)) return <Globe className="w-3.5 h-3.5" />;
  if (/note|notion|obsidian|doc|word|pages|textedit/.test(n)) return <FileText className="w-3.5 h-3.5" />;
  return <InfinityIcon className="w-3.5 h-3.5" />;
}

function NativeAppIcon({ name }: { name: string }) {
  const key = name.trim().toLowerCase();
  const [src, setSrc] = useState<string | null>(() => appIconCache.get(key) ?? null);

  useEffect(() => {
    if (!key || key === 'clipboard vault' || key === 'clipboard') return;
    if (appIconCache.has(key)) {
      setSrc(appIconCache.get(key) ?? null);
      return;
    }
    let cancelled = false;
    safeInvoke<string | null>('get_app_icon_cmd', { appName: name })
      .then((res) => {
        const val = typeof res === 'string' && res.startsWith('data:image/') ? res : null;
        appIconCache.set(key, val);
        if (!cancelled) setSrc(val);
      })
      .catch(() => {
        appIconCache.set(key, null);
      });
    return () => {
      cancelled = true;
    };
  }, [key, name]);

  if (src) {
    return (
      <img
        src={src}
        alt={name}
        className="w-5 h-5 object-contain rounded-[4px]"
        draggable={false}
      />
    );
  }
  return <FallbackAppIcon name={name} />;
}

function getBarStyle(percentage: number, maxPercentage: number): { bg: string; text: string } {
  const ratio = maxPercentage > 0 ? Math.max(0, Math.min(1, percentage / maxPercentage)) : 0;
  if (ratio >= 0.75) return { bg: '#07514C', text: '#FFFFFF' };
  if (ratio >= 0.45) return { bg: '#1D7C74', text: '#FFFFFF' };
  if (ratio >= 0.25) return { bg: '#2E938A', text: '#FFFFFF' };
  if (ratio >= 0.14) return { bg: '#4AAEA5', text: '#FFFFFF' };
  if (ratio >= 0.06) return { bg: '#79C4BC', text: '#073B37' };
  return { bg: '#B4DDD8', text: '#073B37' };
}

function getWordMilestoneQuip(words: number): string {
  if (words <= 0) return 'Your keyboard is nervously waiting — dictate your first line!';
  if (words < 200) return 'Warming up those vocal cords. Keep talking!';
  if (words < 750) return 'That’s a crisp email thread without touching the keyboard!';
  if (words < 2500) return 'You’ve spoken a full blog post already!';
  if (words < 10000) return `That’s roughly ${Math.max(1, Math.round(words / 300))} pages of notes!`;
  if (words < 50000) return 'You’ve practically written a novella by voice!';
  const books = Math.max(1, Math.floor(words / 50000));
  return `You’ve written ${books} complete book${books === 1 ? '' : 's'}!`;
}
import { InsightsData, HistoryRecord } from '../types';
import { WpmSpeedometer, WordMilestoneBar } from './MetricsVisuals';

interface InsightsTabProps {
  insights: InsightsData | null;
  history: HistoryRecord[];
  shortcut: string;
  onCopy: (text: string) => void;
  onStartTest: () => void;
}

export const InsightsTab: React.FC<InsightsTabProps> = ({
  insights,
  history,
}) => {
  const [monthOffset, setMonthOffset] = useState<number>(0);

  // Real calculations directly from SQLite insights or fallback to history
  const totalWords = insights?.total_words ?? history.reduce((sum, h) => {
    return sum + h.formatted_text.trim().split(/\s+/).filter(Boolean).length;
  }, 0);

  const totalDurationSecs = insights?.total_duration_seconds ?? history.reduce((sum, h) => sum + (h.duration_seconds || 0), 0);
  const totalSessions = insights?.total_sessions ?? history.length;

  const avgWpm = insights?.average_wpm ?? (totalDurationSecs > 0 && totalWords > 0
    ? Math.round(totalWords / (totalDurationSecs / 60))
    : 0);

  // Real time saved (Manual typing is ~40 WPM)
  const rawTimeSaved = insights?.time_saved_minutes ?? (totalWords > 0 && avgWpm > 0
    ? Math.max(0, totalWords / 40 - totalWords / avgWpm)
    : 0);
  const timeSavedMinutes = Math.round(Number(rawTimeSaved) || 0);

  // Real app usage breakdown from insights or fallback to history
  const appUsage = (insights?.app_usage && insights.app_usage.length > 0)
    ? insights.app_usage
    : (() => {
        const appMap = new Map<string, number>();
        for (const h of history) {
          const app = h.target_app && h.target_app.trim() ? h.target_app.trim() : 'Clipboard Vault';
          const words = h.formatted_text.trim().split(/\s+/).filter(Boolean).length;
          appMap.set(app, (appMap.get(app) || 0) + words);
        }
        return Array.from(appMap.entries())
          .map(([app_name, word_count]) => ({
            app_name,
            word_count,
            percentage: totalWords > 0 ? (word_count / totalWords) * 100 : 0,
          }))
          .sort((a, b) => b.word_count - a.word_count);
      })();

  // Real daily activity map (dateKey -> { count, words })
  const dailyActivity = new Map<string, { count: number; words: number }>();
  for (const h of history) {
    const d = new Date(h.timestamp_ms);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const words = h.formatted_text.trim().split(/\s+/).filter(Boolean).length;
    const prev = dailyActivity.get(key) || { count: 0, words: 0 };
    dailyActivity.set(key, { count: prev.count + 1, words: prev.words + words });
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const computeFallbackStreak = () => {
    const fmt = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const cursor = new Date(today);
    if (!dailyActivity.has(fmt(cursor))) {
      cursor.setDate(cursor.getDate() - 1);
      if (!dailyActivity.has(fmt(cursor))) return 0;
    }
    let count = 0;
    while (dailyActivity.has(fmt(cursor))) {
      count += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return count;
  };

  const streakDays = insights?.streak_days ?? computeFallbackStreak();

  // Build exact 1-month calendar grid (Row 0 = Sun ... Col 6 = Sat)
  const viewMonthDate = new Date(today.getFullYear(), today.getMonth() + monthOffset, 1);
  const viewYear = viewMonthDate.getFullYear();
  const viewMonth = viewMonthDate.getMonth();
  const firstWeekday = viewMonthDate.getDay(); // 0=Sun..6=Sat
  const daysInViewMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const viewMonthLabel = viewMonthDate.toLocaleDateString('default', { month: 'long', year: 'numeric' });
  const monthCells: Array<Date | null> = [];
  for (let i = 0; i < firstWeekday; i++) monthCells.push(null);
  for (let d = 1; d <= daysInViewMonth; d++) monthCells.push(new Date(viewYear, viewMonth, d));
  const monthStats = monthCells.reduce(
    (acc, d) => {
      if (!d) return acc;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const a = dailyActivity.get(key);
      if (a) {
        acc.sessions += a.count;
        acc.words += a.words;
        acc.activeDays += 1;
      }
      return acc;
    },
    { sessions: 0, words: 0, activeDays: 0 }
  );

  return (
    <div className="space-y-6 animate-fadeIn select-none">
      {/* Hero Header (matches Home design language) */}
      <div className="relative overflow-hidden px-5 py-5 rounded-2xl bg-gradient-to-br from-[#07514C] via-[#085E58] to-[#053D39] text-cream border border-white/15 shadow-lg flex flex-wrap items-center justify-between gap-3">
        <div className="pointer-events-none absolute -top-16 -right-16 w-48 h-48 rounded-full bg-amber/15 blur-3xl" />
        <div className="relative">
          <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">Voice Analytics</h2>
          <p className="text-xs text-cream/80 mt-0.5">Dictation speed, volume, app usage, and daily productivity.</p>
        </div>
        <span className="relative text-xs font-bold text-amber bg-black/30 px-3 py-1.5 rounded-full border border-amber/30 font-mono">
          Today: {today.toLocaleDateString('default', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
        </span>
      </div>

      {/* Top 3 Metric Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {/* Card 1: Words Per Minute */}
        <div className="p-5 sm:p-6 rounded-2xl border border-charcoal/15 border-t-2 border-t-amber dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-sm hover:shadow-md hover:-translate-y-0.5 transition-all flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="text-3xl font-extrabold text-charcoal dark:text-cream tracking-tight font-mono">
                {avgWpm > 0 ? avgWpm : '—'}
              </span>
              <WpmSpeedometer wpm={avgWpm} size={88} />
            </div>
            <div className="text-xs font-semibold text-charcoal/70 dark:text-sage mb-2">
              Words Per Minute
            </div>
            <p className="text-xs text-charcoal/60 dark:text-cream/80 leading-relaxed mb-4">
              {avgWpm > 0
                ? `~${(avgWpm / 40).toFixed(1)}× faster than manual keyboard typing.`
                : 'Dictate speech into any app to calculate your speed.'}
            </p>
          </div>

          <div className="space-y-1.5 pt-2 border-t border-charcoal/10 dark:border-darkTealBorder">
            <div className="flex items-center justify-between text-[11px] text-charcoal/70 dark:text-sage font-medium">
              <span>Benchmark (40 WPM)</span>
              <span className="font-bold text-darkTeal dark:text-cream">{avgWpm > 0 ? `${avgWpm} WPM` : 'Baseline'}</span>
            </div>
            <div className="w-full h-2 rounded-full bg-stone-100 dark:bg-darkTealElevated overflow-hidden">
              <div
                className="bg-darkTeal dark:bg-[#34A89E] h-full rounded-full transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(10, (avgWpm / 150) * 100))}%` }}
              />
            </div>
          </div>
        </div>

        {/* Card 2: Total Words & Characters */}
        <div className="p-5 sm:p-6 rounded-2xl border border-charcoal/15 border-t-2 border-t-darkTeal dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-sm hover:shadow-md hover:-translate-y-0.5 transition-all flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-3xl font-extrabold text-charcoal dark:text-cream tracking-tight font-mono">
                {totalWords.toLocaleString()}
              </span>
              <div className="p-2 rounded-xl bg-[#EAF2F1] dark:bg-darkTealElevated border border-[#07514C]/20 dark:border-darkTealBorder shadow-xs">
                <FileText className="w-5 h-5 text-[#07514C] dark:text-mint" />
              </div>
            </div>
            <div className="text-xs font-semibold text-charcoal/70 dark:text-sage mb-2">
              Total Words Dictated
            </div>
            <p className="text-xs text-charcoal/70 dark:text-cream/85 font-medium leading-relaxed mb-4">
              {getWordMilestoneQuip(totalWords)}
            </p>
          </div>

          <div className="pt-2 border-t border-charcoal/10 dark:border-darkTealBorder">
            <WordMilestoneBar totalWords={totalWords} />
          </div>
        </div>

        {/* Card 3: Time Saved */}
        <div className="p-5 sm:p-6 rounded-2xl border border-charcoal/15 border-t-2 border-t-emerald-600 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-sm hover:shadow-md hover:-translate-y-0.5 transition-all flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-3xl font-extrabold text-charcoal dark:text-cream tracking-tight font-mono">
                {timeSavedMinutes >= 60 ? (
                  <>
                    {(timeSavedMinutes / 60).toFixed(1)} <span className="text-base font-normal">hrs</span>
                  </>
                ) : (
                  <>
                    {timeSavedMinutes} <span className="text-base font-normal">mins</span>
                  </>
                )}
              </span>
              <div className="p-2 rounded-xl bg-[#E8F0EE] dark:bg-darkTealElevated border border-darkTeal/20 dark:border-darkTealBorder shadow-xs">
                <Clock className="w-5 h-5 text-[#07514C] dark:text-mint" />
              </div>
            </div>
            <div className="text-xs font-semibold text-charcoal/70 dark:text-sage mb-2">
              Estimated Time Saved
            </div>
            <p className="text-xs text-charcoal/60 dark:text-cream/80 leading-relaxed mb-4">
              {timeSavedMinutes > 0
                ? `Saved ~${timeSavedMinutes.toLocaleString()} minutes compared to manual typing.`
                : 'Speaking saves ~60% of physical typing time.'}
            </p>
          </div>

          <div className="space-y-1.5 pt-2 border-t border-charcoal/10 dark:border-darkTealBorder">
            <div className="flex items-center justify-between text-[11px] text-charcoal/70 dark:text-sage font-medium">
              <span>Time saved</span>
              <span className="font-bold text-darkTeal dark:text-cream">{timeSavedMinutes}m</span>
            </div>
            <div className="w-full h-2 rounded-full bg-stone-100 dark:bg-darkTealElevated overflow-hidden">
              <div
                className="bg-darkTeal dark:bg-[#34A89E] h-full rounded-full transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(8, timeSavedMinutes * 10))}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Desktop Usage + Activity Calendar side-by-side */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Real Desktop Usage Breakdown */}
        <div className="lg:col-span-6 p-5 sm:p-6 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4 pb-2.5 border-b border-charcoal/10 dark:border-darkTealBorder">
              <div>
                <h3 className="font-bold text-base text-darkTeal dark:text-cream">Desktop usage</h3>
                <p className="text-[11px] text-charcoal/55 dark:text-sage mt-0.5">Words dictated per application</p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-darkTeal/10 dark:bg-darkTealElevated border border-darkTeal/15 text-[10px] font-mono font-bold uppercase tracking-wider text-darkTeal dark:text-mint">
                {appUsage.length} {appUsage.length === 1 ? 'app' : 'apps'}
              </span>
            </div>

            {appUsage.length === 0 ? (
              <div className="py-12 text-center text-xs text-charcoal/50 dark:text-sage flex flex-col items-center justify-center gap-2">
                <Laptop className="w-7 h-7 text-charcoal/30 dark:text-sage/40" />
                <p className="font-bold text-charcoal dark:text-cream">No applications recorded yet</p>
                <p className="text-[11px] text-charcoal/60 dark:text-cream/70">Dictate into Antigravity, WhatsApp, Notes, or Slack to see your breakdown.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {(() => {
                  const maxPct = Math.max(...appUsage.map((a) => a.percentage), 1);
                  return appUsage.slice(0, 7).map((item) => {
                    const { bg, text } = getBarStyle(item.percentage, maxPct);
                    const pctLabel = item.percentage > 0 && item.percentage < 1 ? '<1%' : `${Math.round(item.percentage)}%`;
                    const relWidth = Math.max(1.5, Math.min(100, item.percentage));
                    const labelInside = relWidth >= 14;
                    return (
                      <div key={item.app_name} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <div
                              className="w-7 h-7 rounded-lg bg-stone-50 dark:bg-darkTealElevated border border-charcoal/12 flex items-center justify-center text-darkTeal dark:text-mint shrink-0 shadow-2xs overflow-hidden"
                              title={item.app_name}
                            >
                              <NativeAppIcon name={item.app_name} />
                            </div>
                            <span className="font-bold text-charcoal dark:text-cream truncate">
                              {item.app_name}
                            </span>
                          </div>
                          <span className="text-[11px] font-mono font-semibold text-charcoal/65 dark:text-sage shrink-0">
                            {item.word_count.toLocaleString()} words
                          </span>
                        </div>
                        <div className="w-full h-5 rounded-lg bg-stone-100 dark:bg-darkTealElevated overflow-hidden p-0.5 flex items-center gap-1.5">
                          <div
                            className="h-full rounded-md flex items-center justify-end pr-2 text-[9.5px] font-mono font-bold transition-all duration-500 shrink-0"
                            style={{
                              width: `${relWidth}%`,
                              minWidth: labelInside ? '38px' : '10px',
                              backgroundColor: bg,
                              color: text,
                            }}
                            title={`${item.app_name}: ${item.word_count.toLocaleString()} words (${pctLabel})`}
                          >
                            {labelInside ? pctLabel : null}
                          </div>
                          {!labelInside && (
                            <span className="text-[9.5px] font-mono font-bold text-darkTeal/80 dark:text-mint">
                              {pctLabel}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            )}
          </div>

          <div className="mt-5 pt-3 border-t border-charcoal/10 dark:border-darkTealBorder flex items-center justify-between text-xs text-charcoal/60 dark:text-cream/80">
            <span>Top app: <strong className="text-darkTeal dark:text-cream font-bold">{appUsage[0]?.app_name || 'None'}</strong></span>
            <span className="font-mono font-semibold">{totalWords.toLocaleString()} total words</span>
          </div>
        </div>

        {/* Single-Month Activity Calendar */}
        <div className="lg:col-span-6 p-5 sm:p-6 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-2.5 border-b border-charcoal/10 dark:border-darkTealBorder">
              <div>
                <h3 className="font-bold text-base text-darkTeal dark:text-cream">
                  Activity Calendar
                </h3>
                <p className="text-[11px] text-charcoal/60 dark:text-cream/80 mt-0.5">
                  {monthStats.sessions} {monthStats.sessions === 1 ? 'dictation' : 'dictations'} · {monthStats.words.toLocaleString()} words · {monthStats.activeDays} active {monthStats.activeDays === 1 ? 'day' : 'days'}
                </p>
              </div>
              <span className="text-xs font-bold text-darkTeal dark:text-mint bg-amber/20 dark:bg-darkTeal/30 px-2.5 py-1 rounded-full border border-amber/40 dark:border-darkTealBorder">
                {streakDays}d streak
              </span>
            </div>

            {/* Single-month navigation */}
            <div className="flex items-center justify-between gap-2 text-xs mb-3">
              <button
                type="button"
                onClick={() => setMonthOffset((prev) => prev - 1)}
                className="p-1.5 rounded-lg border border-charcoal/20 dark:border-darkTealBorder bg-stone-50 dark:bg-darkTealCanvas hover:border-darkTeal hover:bg-stone-100 text-charcoal dark:text-cream shadow-2xs active:scale-95 transition-all cursor-pointer"
                title="Previous month"
                aria-label="Previous month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="flex items-center gap-2">
                <span className="text-sm font-extrabold text-darkTeal dark:text-cream">
                  {viewMonthLabel}
                </span>
                {monthOffset !== 0 && (
                  <button
                    type="button"
                    onClick={() => setMonthOffset(0)}
                    className="px-2 py-0.5 rounded-lg border border-charcoal/20 bg-stone-50 hover:border-darkTeal text-[10px] font-bold text-darkTeal cursor-pointer"
                  >
                    Today
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setMonthOffset((prev) => Math.min(0, prev + 1))}
                disabled={monthOffset >= 0}
                className="p-1.5 rounded-lg border border-charcoal/20 dark:border-darkTealBorder bg-stone-50 dark:bg-darkTealCanvas hover:border-darkTeal hover:bg-stone-100 text-charcoal dark:text-cream shadow-2xs active:scale-95 transition-all disabled:opacity-30 cursor-pointer"
                title="Next month"
                aria-label="Next month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Clean 1-Month Activity Grid (Sun–Sat, teal ramp matching app palette) */}
            <div className="space-y-1.5">
              <div className="grid grid-cols-7 gap-1.5 text-center text-[10px] font-extrabold uppercase tracking-wider text-charcoal/55 dark:text-sage pb-1 border-b border-charcoal/10 dark:border-darkTealBorder">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1.5">
                {monthCells.map((cellDate, idx) => {
                  if (!cellDate) {
                    return <div key={`empty-${idx}`} className="h-9 rounded-lg" />;
                  }
                  const isFuture = cellDate > today;
                  const isToday = cellDate.getTime() === today.getTime();
                  const dateKey = `${cellDate.getFullYear()}-${String(cellDate.getMonth() + 1).padStart(2, '0')}-${String(cellDate.getDate()).padStart(2, '0')}`;
                  const activity = dailyActivity.get(dateKey);

                  let cellBg = 'bg-stone-50 dark:bg-darkTealElevated border-charcoal/12 text-charcoal/70 dark:text-sage';
                  if (isFuture) {
                    cellBg = 'bg-transparent border-dashed border-charcoal/15 dark:border-darkTealBorder text-charcoal/30 dark:text-sage/30';
                  } else if (activity && activity.count > 0) {
                    if (activity.count >= 8 || activity.words >= 150) {
                      cellBg = 'bg-[#07514C] border-[#07514C] text-white';
                    } else if (activity.count >= 5 || activity.words >= 70) {
                      cellBg = 'bg-[#1D7C74] border-[#1D7C74] text-white';
                    } else if (activity.count >= 2 || activity.words >= 25) {
                      cellBg = 'bg-[#68C1B8] border-[#4AAEA5]/60 text-charcoal font-extrabold';
                    } else {
                      cellBg = 'bg-[#C7EAE6] border-[#83CFC7]/60 text-darkTeal font-bold';
                    }
                  }

                  const todayRing = isToday
                    ? 'ring-2 ring-amber dark:ring-amber font-extrabold'
                    : '';

                  const formattedDate = cellDate.toLocaleDateString('default', {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  });
                  const title = isFuture
                    ? `${formattedDate}`
                    : activity && activity.count > 0
                    ? `${isToday ? 'Today · ' : ''}${activity.count} dictation${activity.count > 1 ? 's' : ''} (${activity.words.toLocaleString()} words) on ${formattedDate}`
                    : `${isToday ? 'Today · ' : ''}No dictations on ${formattedDate}`;

                  return (
                    <div
                      key={dateKey}
                      className={`h-9 rounded-lg border flex flex-col items-center justify-center leading-none transition-transform hover:scale-105 cursor-pointer ${cellBg} ${todayRing}`}
                      title={title}
                    >
                      <span className="text-[11px] font-mono font-bold">{cellDate.getDate()}</span>
                      {activity && activity.count > 0 && (
                        <span className="text-[8px] font-mono opacity-85 mt-0.5">
                          {activity.count}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-charcoal/10 flex items-center justify-between text-xs text-charcoal/70">
            <div className="flex items-center gap-1.5 text-[10px] text-charcoal/60 font-medium">
              <span>Less</span>
              <span className="w-[10px] h-[10px] rounded-[2px] bg-stone-200" />
              <span className="w-[10px] h-[10px] rounded-[2px] bg-[#C7EAE6]" />
              <span className="w-[10px] h-[10px] rounded-[2px] bg-[#68C1B8]" />
              <span className="w-[10px] h-[10px] rounded-[2px] bg-[#1D7C74]" />
              <span className="w-[10px] h-[10px] rounded-[2px] bg-[#07514C]" />
              <span>More</span>
            </div>

            <span className="text-[11px] font-medium text-charcoal/60">
              {totalSessions} {totalSessions === 1 ? 'session' : 'sessions'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
