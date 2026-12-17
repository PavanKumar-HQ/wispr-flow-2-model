import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, Laptop, Clock, Gauge, FileText } from 'lucide-react';
import { InsightsData, HistoryRecord } from '../types';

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

  const totalChars = insights?.total_characters ?? history.reduce((sum, h) => sum + h.formatted_text.length, 0);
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

  // Build calendar-aligned 26-week (6-month) grid (Row 0 = Sun ... Row 6 = Sat)
  const anchorDate = new Date(today);
  anchorDate.setDate(anchorDate.getDate() + monthOffset * 182);
  const anchorSunIdx = anchorDate.getDay(); // Sun=0 .. Sat=6
  const gridEndSaturday = new Date(anchorDate);
  gridEndSaturday.setDate(anchorDate.getDate() + (6 - anchorSunIdx));
  const gridStartSunday = new Date(gridEndSaturday);
  gridStartSunday.setDate(gridEndSaturday.getDate() - (26 * 7 - 1));

  const weeks: Array<{ monthLabel: string | null; days: Date[] }> = [];
  let lastMonthSeen = -1;
  for (let w = 0; w < 26; w++) {
    const days: Date[] = [];
    let monthLabel: string | null = null;
    for (let r = 0; r < 7; r++) {
      const cell = new Date(gridStartSunday);
      cell.setDate(gridStartSunday.getDate() + w * 7 + r);
      days.push(cell);
      if (cell.getDate() === 1 || (w === 0 && r === 0)) {
        const m = cell.getMonth();
        if (m !== lastMonthSeen) {
          monthLabel = cell.toLocaleDateString('default', { month: 'short' });
          lastMonthSeen = m;
        }
      }
    }
    weeks.push({ monthLabel, days });
  }

  return (
    <div className="space-y-6 animate-fadeIn select-none">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-charcoal/15 dark:border-darkTealBorder pb-3">
        <div>
          <h2 className="text-xl font-bold text-darkTeal dark:text-cream tracking-tight">Voice Analytics</h2>
          <p className="text-xs text-charcoal/70 dark:text-cream/80 mt-1">Dictation speed, volume, and daily typing productivity.</p>
        </div>
        <span className="text-xs font-semibold text-darkTeal dark:text-mint bg-darkTeal/10 dark:bg-darkTeal/30 px-3 py-1 rounded-full border border-darkTeal/20 dark:border-darkTealBorder">
          Today: {today.toLocaleDateString('default', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
        </span>
      </div>

      {/* Top 3 Metric Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {/* Card 1: Words Per Minute */}
        <div className="p-5 sm:p-6 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-3xl font-extrabold text-charcoal dark:text-cream tracking-tight font-mono">
                {avgWpm > 0 ? avgWpm : '—'}
              </span>
              <div className="p-2 rounded-xl bg-amber/20 dark:bg-amber/30 border border-amber/30 dark:border-amber/40 shadow-xs">
                <Gauge className="w-5 h-5 text-amber-700 dark:text-amber" />
              </div>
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
        <div className="p-5 sm:p-6 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between">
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
            <p className="text-xs text-charcoal/60 dark:text-cream/80 leading-relaxed mb-4">
              {totalWords > 0
                ? `${totalChars.toLocaleString()} characters recorded across ${totalSessions} dictations.`
                : 'Your spoken words across all applications will appear here.'}
            </p>
          </div>

          <div className="space-y-1.5 pt-2 border-t border-charcoal/10 dark:border-darkTealBorder">
            <div className="flex items-center justify-between text-[11px] text-charcoal/70 dark:text-sage font-medium">
              <span>Volume</span>
              <span className="font-bold text-darkTeal dark:text-cream">{totalSessions} sessions</span>
            </div>
            <div className="w-full h-2 rounded-full bg-stone-100 dark:bg-darkTealElevated overflow-hidden">
              <div
                className="bg-darkTeal dark:bg-[#34A89E] h-full rounded-full transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(8, (totalWords / 500) * 100))}%` }}
              />
            </div>
          </div>
        </div>

        {/* Card 3: Time Saved */}
        <div className="p-5 sm:p-6 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between">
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

      {/* Bottom Row: Desktop App Usage + Activity Heatmap */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Real Desktop Usage Breakdown */}
        <div className="p-5 sm:p-6 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-charcoal dark:text-cream">Desktop Applications Used</h3>
              <span className="text-xs font-semibold text-darkTeal dark:text-cream bg-darkTeal/10 dark:bg-darkTeal/30 px-2.5 py-0.5 rounded-full border border-darkTeal/20 dark:border-darkTealBorder">
                {appUsage.length} {appUsage.length === 1 ? 'App' : 'Apps'}
              </span>
            </div>

            {appUsage.length === 0 ? (
              <div className="py-12 text-center text-xs text-charcoal/50 dark:text-sage flex flex-col items-center justify-center gap-2">
                <Laptop className="w-7 h-7 text-charcoal/30 dark:text-sage/40" />
                <p className="font-bold text-charcoal dark:text-cream">No applications recorded yet</p>
                <p className="text-[11px] text-charcoal/60 dark:text-cream/70">Dictate into WhatsApp, Notes, Slack, or any app to see your breakdown.</p>
              </div>
            ) : (
              <div className="space-y-3.5">
                {appUsage.map((item, idx) => (
                  <div key={idx} className="space-y-1">
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span className="text-charcoal dark:text-cream">{item.app_name}</span>
                      <span className="text-[10px] text-charcoal/70 dark:text-cream/80 font-mono">
                        {item.word_count.toLocaleString()} words ({item.percentage > 0 && item.percentage < 1 ? '<1%' : `${Math.round(item.percentage)}%`})
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-cream dark:bg-darkTealElevated border border-charcoal/15 dark:border-darkTealBorder overflow-hidden">
                      <div
                        className="h-full rounded-full bg-darkTeal dark:bg-[#34A89E] transition-all duration-500"
                        style={{ width: `${Math.max(5, item.percentage)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-charcoal/10 dark:border-darkTealBorder flex items-center justify-between text-xs text-charcoal/60 dark:text-cream/80">
            <span>Primary application: <strong className="text-darkTeal dark:text-cream font-semibold">{appUsage[0]?.app_name || 'None'}</strong></span>
            <span>{totalWords.toLocaleString()} words</span>
          </div>
        </div>

        {/* GitHub-Style Activity Contributions Heatmap */}
        <div className="lg:col-span-2 p-5 sm:p-6 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="font-bold text-base text-charcoal dark:text-cream">
                  Activity Calendar
                </h3>
                <p className="text-xs text-charcoal/60 dark:text-cream/80 mt-0.5">
                  {totalSessions} {totalSessions === 1 ? 'dictation' : 'dictations'} contributed · 6-month view
                </p>
              </div>
              <div className="flex items-center gap-2 self-start sm:self-auto">
                <span className="text-xs font-semibold text-charcoal dark:text-cream bg-cream dark:bg-darkTealElevated px-2.5 py-1 rounded-full border border-charcoal/15 dark:border-darkTealBorder">
                  Today: {today.toLocaleDateString('default', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                </span>
                <span className="text-xs font-semibold text-darkTeal dark:text-mint bg-darkTeal/10 dark:bg-darkTeal/30 px-2.5 py-1 rounded-full border border-darkTeal/20 dark:border-darkTealBorder">
                  {streakDays} Day Streak
                </span>
              </div>
            </div>

            {/* Period navigation */}
            <div className="flex items-center justify-between text-xs text-charcoal/60 dark:text-cream/60 mb-2 pt-1">
              <button
                onClick={() => setMonthOffset((prev) => prev - 1)}
                className="p-1.5 rounded-lg border border-charcoal/20 dark:border-darkTealBorder bg-white dark:bg-darkTealCanvas hover:bg-neutral-50 dark:hover:bg-darkTealElevated text-charcoal dark:text-cream shadow-xs active:scale-95 transition-all cursor-pointer"
                title="Previous 6 months"
                aria-label="Previous 6 months"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="text-xs font-semibold text-charcoal/75 dark:text-cream/80">
                {gridStartSunday.toLocaleDateString('default', { month: 'short', day: 'numeric', year: 'numeric' })} –{' '}
                {gridEndSaturday.toLocaleDateString('default', { month: 'short', day: 'numeric', year: 'numeric' })}
              </span>
              <button
                onClick={() => setMonthOffset((prev) => Math.min(0, prev + 1))}
                disabled={monthOffset >= 0}
                className="p-1.5 rounded-lg border border-charcoal/20 dark:border-darkTealBorder bg-white dark:bg-darkTealCanvas hover:bg-neutral-50 dark:hover:bg-darkTealElevated text-charcoal dark:text-cream shadow-xs active:scale-95 transition-all disabled:opacity-30 disabled:hover:bg-white dark:disabled:hover:bg-darkTealCanvas cursor-pointer"
                title="Next 6 months"
                aria-label="Next 6 months"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Calendar-Synced Activity Heatmap Grid (26 Weeks × 7 Days: Sun–Sat) */}
            <div className="overflow-x-auto py-2">
              <div className="inline-flex flex-col gap-2 min-w-full">
                {/* Column-Aligned Month Labels */}
                <div className="flex items-center gap-1.5 pl-9">
                  {weeks.map((wk, wIdx) => (
                    <div key={wIdx} className="w-[20px] text-[10px] font-bold text-charcoal/70 dark:text-sage shrink-0 whitespace-nowrap overflow-visible">
                      {wk.monthLabel || ''}
                    </div>
                  ))}
                </div>

                <div className="flex gap-2">
                  {/* All 7 Days of Week (Sunday to Saturday) */}
                  <div className="sticky left-0 z-10 bg-white dark:bg-darkTealSurface grid grid-rows-7 gap-1.5 text-[10px] text-charcoal/70 dark:text-sage/90 font-mono font-semibold select-none w-7 shrink-0 pr-1">
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                      <span key={d} className="h-[20px] leading-[20px] text-right">
                        {d}
                      </span>
                    ))}
                  </div>

                  {/* 26 Columns × 7 Rows */}
                  <div className="flex gap-1.5">
                    {weeks.map((wk, wIdx) => (
                      <div key={wIdx} className="grid grid-rows-7 gap-1.5">
                        {wk.days.map((cellDate, rIdx) => {
                          const isFuture = cellDate > today;
                          const isToday = cellDate.getTime() === today.getTime();
                          const dateKey = `${cellDate.getFullYear()}-${String(cellDate.getMonth() + 1).padStart(2, '0')}-${String(cellDate.getDate()).padStart(2, '0')}`;
                          const activity = dailyActivity.get(dateKey);

                          let cellBg = 'bg-[#ebedf0] dark:bg-darkTealElevated text-charcoal/55 dark:text-sage/60';
                          if (isFuture) {
                            cellBg = 'bg-transparent border border-dashed border-charcoal/15 dark:border-darkTealBorder text-charcoal/30 dark:text-sage/30';
                          } else if (activity && activity.count > 0) {
                            if (activity.count >= 8 || activity.words >= 150) {
                              cellBg = 'bg-[#216e39] text-white/95';
                            } else if (activity.count >= 5 || activity.words >= 70) {
                              cellBg = 'bg-[#30a14e] text-white/95';
                            } else if (activity.count >= 2 || activity.words >= 25) {
                              cellBg = 'bg-[#40c463] text-charcoal font-bold';
                            } else {
                              cellBg = 'bg-[#9be9a8] text-charcoal font-semibold';
                            }
                          }

                          const todayRing = isToday
                            ? 'ring-2 ring-amber-500 dark:ring-amber-400 ring-offset-1 dark:ring-offset-darkTealSurface font-extrabold'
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
                              key={rIdx}
                              className={`w-[20px] h-[20px] rounded-[4px] flex items-center justify-center text-[9.5px] font-mono leading-none ${cellBg} ${todayRing} transition-transform hover:scale-115 cursor-pointer`}
                              title={title}
                            >
                              {cellDate.getDate()}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-charcoal/10 flex items-center justify-between text-xs text-charcoal/70">
            <div className="flex items-center gap-1.5 text-[10px] text-charcoal/60 font-medium">
              <span>Less</span>
              <span className="w-[10px] h-[10px] rounded-[2px] bg-[#ebedf0]" />
              <span className="w-[10px] h-[10px] rounded-[2px] bg-[#9be9a8]" />
              <span className="w-[10px] h-[10px] rounded-[2px] bg-[#40c463]" />
              <span className="w-[10px] h-[10px] rounded-[2px] bg-[#30a14e]" />
              <span className="w-[10px] h-[10px] rounded-[2px] bg-[#216e39]" />
              <span>More</span>
            </div>

            <span className="text-[11px] font-medium text-charcoal/60">
              Contribution Activity
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
