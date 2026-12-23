import React, { useState, useEffect } from 'react';
import { Calendar, Link2, ExternalLink, Trash2, Clock, AlertTriangle, Mic } from 'lucide-react';
import { TimePicker } from './TimePicker';
import {
  listCommitmentsFromSqlite,
  upsertCommitmentInSqlite,
  deleteCommitmentInSqlite,
  upsertReminderInSqlite,
  type SqliteCommitmentRecord,
} from '../../lib/sqliteStore';
import {
  Commitment,
  findScheduleConflicts,
  getLocalDayKey,
  parseTimeToMinutes,
  formatMinutesToHHMM,
  getCommitmentWindow,
  isCommitmentExpired,
} from '../../lib/schedule';

export const ScheduleWidget: React.FC = () => {
  const [scheduleMode, setScheduleMode] = useState<'relative' | 'exact'>('relative');
  const [selectedDuration, setSelectedDuration] = useState<number>(30);
  const [customClockTime, setCustomClockTime] = useState<string>(() => {
    const d = new Date(Date.now() + 30 * 60000);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  });
  const [selectedDayKey, setSelectedDayKey] = useState<string>(() => getLocalDayKey(0));
  const [urlInput, setUrlInput] = useState<string>('');
  const [slotPreviewTime, setSlotPreviewTime] = useState<string>('');
  const [showKeywords, setShowKeywords] = useState<boolean>(false);

  const [commitments, setCommitments] = useState<Commitment[]>(() => {
    try {
      const stored = localStorage.getItem('voxquest_saved_commitments');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          return parsed.filter((c: Commitment) => c.id !== 'slot-auto' && !isCommitmentExpired(c));
        }
      }
    } catch (e) {
      console.warn('Load commitments failed:', e);
    }
    return [];
  });

  const toSqliteCommitment = (c: Commitment): SqliteCommitmentRecord => ({
    id: c.id,
    title: c.title,
    platform: c.platform,
    meeting_url: c.url ?? null,
    start_at_ms: c.startAtMs ?? null,
    duration_mins: c.durationMins,
    day_key: c.dayKey ?? null,
    time_str: c.timeStr ?? null,
    status: 'scheduled',
    source: 'voxquest_ui',
    created_at_ms: c.createdAtMs ?? Date.now(),
    updated_at_ms: Date.now(),
    deleted_at_ms: null,
  });

  useEffect(() => {
    const pruneExpired = (list: Commitment[]) => {
      const now = new Date();
      const active: Commitment[] = [];
      for (const c of list) {
        if (isCommitmentExpired(c, now)) {
          deleteCommitmentInSqlite(c.id).catch(() => {});
        } else {
          active.push(c);
        }
      }
      return active;
    };

    const loadFromSqlite = () => {
      listCommitmentsFromSqlite()
        .then((rows) => {
          if (!Array.isArray(rows)) return;
          const mapped: Commitment[] = rows.map((r) => {
            const rawTitle = r.title || '';
            // Also recover time from title if time_str was saved without it
            const parsedStart =
              parseTimeToMinutes(r.time_str ?? '') ??
              parseTimeToMinutes(rawTitle) ??
              undefined;
            return {
              id: r.id,
              title: rawTitle,
              platform: (r.platform === 'Zoom' || r.platform === 'Focus Slot' ? r.platform : 'Google Meet') as Commitment['platform'],
              url: r.meeting_url ?? '',
              durationMins: r.duration_mins,
              timeStr: r.time_str ?? 'Scheduled',
              dayKey: r.day_key ?? undefined,
              startMinutes: parsedStart,
              startAtMs: r.start_at_ms ?? undefined,
              createdAtMs: r.created_at_ms ?? undefined,
            };
          });
          setCommitments(pruneExpired(mapped));
        })
        .catch((e) => console.warn('SQLite commitments load failed:', e));
    };

    loadFromSqlite();
    const timer = setInterval(() => {
      setCommitments((prev) => pruneExpired(prev));
    }, 30000);
    window.addEventListener('voxquest-utility-updated', loadFromSqlite);
    return () => {
      clearInterval(timer);
      window.removeEventListener('voxquest-utility-updated', loadFromSqlite);
    };
  }, []);

  const getDayLabel = (dayKey: string) => {
    const today = getLocalDayKey(0);
    const tomorrow = getLocalDayKey(1);
    if (dayKey === today) return 'Today';
    if (dayKey === tomorrow) return 'Tomorrow';
    const [y, m, d] = dayKey.split('-').map(Number);
    if (!y || !m || !d) return dayKey;
    return new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  };

  useEffect(() => {
    if (scheduleMode === 'relative') {
      const target = new Date(Date.now() + selectedDuration * 60000);
      setSlotPreviewTime(target.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
      setCustomClockTime(`${String(target.getHours()).padStart(2, '0')}:${String(target.getMinutes()).padStart(2, '0')}`);
      setSelectedDayKey(getLocalDayKey(target.getDate() === new Date().getDate() ? 0 : 1));
    } else {
      const [hStr, mStr] = customClockTime.split(':');
      const h = parseInt(hStr, 10);
      const m = parseInt(mStr, 10);
      if (!Number.isNaN(h) && !Number.isNaN(m)) {
        const [y, mo, d] = selectedDayKey.split('-').map(Number);
        const dt = new Date(y, (mo || 1) - 1, d || 1, h, m, 0, 0);
        const tLabel = dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        setSlotPreviewTime(`${getDayLabel(selectedDayKey)} • ${tLabel}`);
      }
    }
  }, [scheduleMode, selectedDuration, customClockTime, selectedDayKey]);

  const handleSave = () => {
    if (!urlInput.trim()) return;
    const url = urlInput.trim();
    const isZoom = url.toLowerCase().includes('zoom');
    const now = new Date();

    let dayKey: string;
    let startMinutes: number;
    let meetingStartMs: number;
    let durationMins: number;

    if (scheduleMode === 'exact') {
      const [hStr, mStr] = customClockTime.split(':');
      const h = parseInt(hStr, 10);
      const m = parseInt(mStr, 10);
      const [y, mo, d] = selectedDayKey.split('-').map(Number);
      const target = new Date(y, (mo || 1) - 1, d || 1, Number.isNaN(h) ? now.getHours() : h, Number.isNaN(m) ? now.getMinutes() : m, 0, 0);
      dayKey = selectedDayKey;
      startMinutes = target.getHours() * 60 + target.getMinutes();
      meetingStartMs = target.getTime();
      durationMins = 30;
    } else {
      const target = new Date(now.getTime() + selectedDuration * 60000);
      dayKey = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
      startMinutes = target.getHours() * 60 + target.getMinutes();
      meetingStartMs = target.getTime();
      durationMins = selectedDuration;
    }

    const hhmm = formatMinutesToHHMM(startMinutes);
    const dayLabel = getDayLabel(dayKey);
    const newCommitment: Commitment = {
      id: Date.now().toString(),
      title: isZoom ? 'Zoom Meeting' : 'Google Meet Sync',
      platform: isZoom ? 'Zoom' : 'Google Meet',
      url,
      durationMins,
      timeStr: `${dayLabel} • ${hhmm}`,
      dayKey,
      startMinutes,
      startAtMs: meetingStartMs,
      createdAtMs: now.getTime(),
    };
    const updated = [newCommitment, ...commitments];
    setCommitments(updated);
    setUrlInput('');
    upsertCommitmentInSqlite(toSqliteCommitment(newCommitment)).catch((e) =>
      console.warn('SQLite commitment upsert failed:', e)
    );
    // Automatically schedule a linked 15-minute-before native OS reminder in SQLite.
    const remindAtMs = Math.max(Date.now() + 30000, meetingStartMs - 15 * 60000);
    upsertReminderInSqlite({
      id: `rem_for_${newCommitment.id}`,
      title: `15 min before: ${newCommitment.title} (${newCommitment.timeStr})`,
      remind_at_ms: remindAtMs,
      timezone: 'local',
      status: 'scheduled',
      recurrence: 'none',
      linked_entity_type: 'commitment',
      linked_entity_id: newCommitment.id,
      source: 'auto_meeting_reminder',
      created_at_ms: Date.now(),
      updated_at_ms: Date.now(),
      deleted_at_ms: null,
    }).catch((e) => console.warn('SQLite auto-reminder save failed:', e));
    if (localStorage.getItem('voxquest_sqlite_v2_migrated') !== '1') {
      try {
        localStorage.setItem('voxquest_saved_commitments', JSON.stringify(updated));
      } catch (e) {
        console.warn('Save commitments failed:', e);
      }
    }
  };

  const handleShiftAfterConflict = (target: Commitment, conflictWith: Commitment) => {
    const win = getCommitmentWindow(conflictWith);
    const nextStart = win ? win.end : (target.startMinutes ?? 720) + 30;
    const nextHHMM = formatMinutesToHHMM(nextStart);
    const dayLabel = target.timeStr.includes('Tomorrow') ? 'Tomorrow' : 'Today';
    const shifted = { ...target, startMinutes: nextStart, timeStr: `${dayLabel} • ${nextHHMM}` };
    const updated = commitments.map((c) => (c.id === target.id ? shifted : c));
    setCommitments(updated);
    upsertCommitmentInSqlite(toSqliteCommitment(shifted)).catch((e) =>
      console.warn('SQLite shift commitment failed:', e)
    );
    if (localStorage.getItem('voxquest_sqlite_v2_migrated') !== '1') {
      try {
        localStorage.setItem('voxquest_saved_commitments', JSON.stringify(updated));
      } catch {}
    }
    window.dispatchEvent(new Event('voxquest-utility-updated'));
  };

  const handleDelete = (id: string) => {
    const updated = commitments.filter((c) => c.id !== id);
    setCommitments(updated);
    deleteCommitmentInSqlite(id).catch((e) => console.warn('SQLite commitment delete failed:', e));
    if (localStorage.getItem('voxquest_sqlite_v2_migrated') !== '1') {
      try {
        localStorage.setItem('voxquest_saved_commitments', JSON.stringify(updated));
      } catch (e) {
        console.warn('Save commitments failed:', e);
      }
    }
  };

  const handleOpenLink = (url: string) => {
    if (typeof window !== 'undefined') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div
      data-tauri-no-drag
      className="bg-white dark:bg-darkTealSurface rounded-2xl p-3.5 border border-charcoal/15 dark:border-darkTealBorder shadow-sm space-y-2.5"
    >
      <div className="flex items-center justify-between text-xs gap-2">
        <div className="flex items-center gap-1.5 font-bold text-darkTeal dark:text-cream">
          <Calendar className="w-3.5 h-3.5 text-terracotta" />
          <span>Schedule & Commitments</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowKeywords((v) => !v)}
            className={`px-2 py-0.5 rounded-lg border text-[10px] font-semibold flex items-center gap-1 transition-all active:scale-95 cursor-pointer ${
              showKeywords
                ? 'bg-darkTeal text-cream border-darkTeal dark:bg-darkTealAccent'
                : 'bg-stone-100 dark:bg-darkTealCanvas text-darkTeal dark:text-mint border-charcoal/15 dark:border-darkTealBorder hover:bg-stone-200'
            }`}
            title="Show supported voice scheduling keywords"
          >
            <Mic className="w-2.5 h-2.5" />
            <span>Keywords</span>
          </button>
          <div className="flex items-center gap-1 text-[10px] text-charcoal/60 dark:text-sage font-medium">
            <Clock className="w-3 h-3 text-charcoal/40 dark:text-sage/60" />
            <span>Slot: {slotPreviewTime}</span>
          </div>
        </div>
      </div>

      {showKeywords && (
        <div className="p-2.5 rounded-xl bg-[#F6F6F2] dark:bg-darkTealCanvas border border-charcoal/15 dark:border-darkTealBorder text-[10px] text-charcoal/80 dark:text-cream/85 space-y-1">
          <div className="font-bold text-darkTeal dark:text-mint">Supported Voice Scheduling Keywords</div>
          <ul className="space-y-0.5 list-disc list-inside font-mono text-[9.5px]">
            <li>&ldquo;Schedule my meeting at 3 p.m. on Dec 20&rdquo;</li>
            <li>&ldquo;Set a time for team sync at 11:15 am tomorrow&rdquo;</li>
            <li>&ldquo;Remind me to call Alex on 20th Dec at 9 a.m.&rdquo;</li>
            <li>&ldquo;Schedule a call in 3 days at 2 pm&rdquo; / &ldquo;Set timer for 10 min&rdquo;</li>
          </ul>
        </div>
      )}

      {/* Two-mode time selector: Countdown OR Exact Time + Live Reminder Preview */}
      <div className="space-y-2.5 py-2 border-y border-charcoal/10 dark:border-darkTealBorder">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-stone-100 dark:bg-darkTealCanvas border border-charcoal/12 dark:border-darkTealBorder">
            <button
              type="button"
              onClick={() => setScheduleMode('relative')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                scheduleMode === 'relative'
                  ? 'bg-darkTeal text-white shadow-2xs'
                  : 'text-charcoal/70 dark:text-sage hover:text-darkTeal'
              }`}
            >
              In X min
            </button>
            <button
              type="button"
              onClick={() => setScheduleMode('exact')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                scheduleMode === 'exact'
                  ? 'bg-darkTeal text-white shadow-2xs'
                  : 'text-charcoal/70 dark:text-sage hover:text-darkTeal'
              }`}
            >
              At Time
            </button>
          </div>
          <span className="px-2 py-1 rounded-lg bg-amber/15 border border-amber/35 text-[10px] font-mono font-bold text-charcoal dark:text-amber">
            Alert 15m before
          </span>
        </div>

        {scheduleMode === 'relative' ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedDuration(Math.max(1, selectedDuration - 5))}
                aria-label="Decrease minutes"
                className="w-8 h-8 rounded-lg bg-stone-100 dark:bg-darkTealCanvas border border-charcoal/20 dark:border-darkTealBorder text-sm font-bold text-charcoal dark:text-cream hover:bg-stone-200 hover:border-darkTeal/40 cursor-pointer flex items-center justify-center shadow-2xs"
              >
                −
              </button>
              <input
                type="number"
                min={1}
                max={720}
                value={selectedDuration}
                onChange={(e) => {
                  const v = Math.max(1, Math.min(720, parseInt(e.target.value || '1', 10) || 1));
                  setSelectedDuration(v);
                }}
                aria-label="Duration in minutes"
                title="Type exact minutes"
                className="w-14 py-1.5 text-center bg-white dark:bg-darkTealCanvas border border-charcoal/25 dark:border-darkTealBorder focus:border-darkTeal rounded-lg text-xs font-mono font-bold text-darkTeal dark:text-cream focus:outline-none shadow-2xs [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
              <button
                type="button"
                onClick={() => setSelectedDuration(Math.min(720, selectedDuration + 5))}
                aria-label="Increase minutes"
                className="w-8 h-8 rounded-lg bg-stone-100 dark:bg-darkTealCanvas border border-charcoal/20 dark:border-darkTealBorder text-sm font-bold text-charcoal dark:text-cream hover:bg-stone-200 hover:border-darkTeal/40 cursor-pointer flex items-center justify-center shadow-2xs"
              >
                +
              </button>
              <span className="text-[11px] font-semibold text-charcoal/70 dark:text-sage">min</span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-medium">
              {[15, 30, 45, 60].map((dur) => (
                <button
                  key={dur}
                  type="button"
                  onClick={() => setSelectedDuration(dur)}
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold transition-all active:scale-95 cursor-pointer ${
                    selectedDuration === dur
                      ? 'bg-darkTeal text-cream border-darkTeal shadow-xs'
                      : 'bg-stone-50 dark:bg-darkTealCanvas text-charcoal/75 dark:text-sage border-charcoal/15 dark:border-darkTealBorder hover:border-darkTeal/40 hover:text-darkTeal'
                  }`}
                >
                  {dur}m
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TimePicker
                value={customClockTime}
                onChange={(nextHHMM) => {
                  setCustomClockTime(nextHHMM);
                  const [hStr, mStr] = nextHHMM.split(':');
                  const h = parseInt(hStr, 10);
                  const m = parseInt(mStr, 10);
                  if (Number.isNaN(h) || Number.isNaN(m)) return;
                  const now = new Date();
                  const todayTarget = new Date(now);
                  todayTarget.setHours(h, m, 0, 0);
                  // Auto-select Today if that AM/PM time is still ahead, or Tomorrow if it has already passed today.
                  setSelectedDayKey(todayTarget.getTime() > now.getTime() ? getLocalDayKey(0) : getLocalDayKey(1));
                }}
              />
              <span className="text-[11px] font-mono font-bold text-darkTeal dark:text-mint">
                {slotPreviewTime}
              </span>
            </div>

            {/* Day selector (auto-picked from AM/PM, and user-adjustable) */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setSelectedDayKey(getLocalDayKey(0))}
                className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition-all ${
                  selectedDayKey === getLocalDayKey(0)
                    ? 'bg-darkTeal text-white border-darkTeal shadow-2xs'
                    : 'bg-stone-50 dark:bg-darkTealCanvas text-charcoal/75 dark:text-sage border-charcoal/15 dark:border-darkTealBorder hover:border-darkTeal/50'
                }`}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setSelectedDayKey(getLocalDayKey(1))}
                className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition-all ${
                  selectedDayKey === getLocalDayKey(1)
                    ? 'bg-darkTeal text-white border-darkTeal shadow-2xs'
                    : 'bg-stone-50 dark:bg-darkTealCanvas text-charcoal/75 dark:text-sage border-charcoal/15 dark:border-darkTealBorder hover:border-darkTeal/50'
                }`}
              >
                Tomorrow
              </button>
              <input
                type="date"
                min={getLocalDayKey(0)}
                value={selectedDayKey}
                onChange={(e) => {
                  if (e.target.value) setSelectedDayKey(e.target.value);
                }}
                aria-label="Select commitment date"
                className="px-2 py-1 rounded-lg border border-charcoal/20 dark:border-darkTealBorder bg-stone-50 dark:bg-darkTealCanvas text-[11px] font-mono font-bold text-darkTeal dark:text-cream focus:outline-none focus:border-darkTeal"
              />
            </div>
          </div>
        )}
      </div>

      {/* Meeting URL input with Save action */}
      <div className="flex items-center gap-1.5 bg-[#F6F6F2] dark:bg-darkTealCanvas rounded-xl px-2.5 py-1.5 border border-charcoal/20 dark:border-darkTealBorder">
        <Link2 className="w-3.5 h-3.5 text-charcoal/40 dark:text-sage/60 shrink-0" />
        <input
          type="text"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSave()}
          placeholder="Paste Google Meet or Zoom URL..."
          className="w-full text-xs bg-transparent dark:bg-transparent focus:outline-none placeholder:text-charcoal/40 dark:placeholder:text-sage/50 text-charcoal dark:text-cream font-medium"
        />
        <button
          onClick={handleSave}
          disabled={!urlInput.trim()}
          className="shrink-0 px-2.5 py-1 rounded-md bg-darkTeal dark:bg-darkTealAccent text-cream text-[10px] font-bold hover:bg-darkTeal/90 dark:hover:bg-darkTealAccent/90 disabled:opacity-40 transition-all active:scale-95 shadow-xs cursor-pointer"
        >
          Save
        </button>
      </div>

      {/* Active commitments with live conflict detection */}
      {commitments.length > 0 && (
        <div className="space-y-1.5 pt-0.5 max-h-[140px] overflow-y-auto no-scrollbar">
          {commitments.map((c) => {
            const conflicts = findScheduleConflicts(c, commitments);
            const hasConflict = conflicts.length > 0;
            return (
              <div
                key={c.id}
                className={`flex items-center justify-between px-2.5 py-2 rounded-xl border text-xs transition-all ${
                  hasConflict
                    ? 'bg-terracotta/5 dark:bg-terracotta/15 border-terracotta/40'
                    : 'bg-[#F8F8F5] dark:bg-darkTealSurface border-charcoal/15 dark:border-darkTealBorder hover:border-darkTeal/30 dark:hover:border-mint/40'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${hasConflict ? 'bg-terracotta animate-pulse' : 'bg-darkTeal dark:bg-mint'}`} />
                  <div className="truncate">
                    <div className="flex items-center gap-1.5 font-semibold text-charcoal dark:text-cream truncate">
                      <span className="truncate">{c.title}</span>
                      {hasConflict && (
                        <span
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-terracotta/15 text-terracotta text-[9px] font-bold shrink-0"
                          title={`Overlaps with ${conflicts[0].title} (${conflicts[0].timeStr})`}
                        >
                          <AlertTriangle className="w-2.5 h-2.5" />
                          <span>Conflict</span>
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-charcoal/60 dark:text-sage flex items-center gap-1">
                      <span>{c.platform}</span>
                      <span>•</span>
                      <span>{c.timeStr}</span>
                      <span>({c.durationMins}m)</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0 ml-2">
                  {hasConflict && (
                    <button
                      type="button"
                      onClick={() => handleShiftAfterConflict(c, conflicts[0])}
                      className="px-1.5 py-0.5 rounded bg-darkTeal text-white text-[9px] font-bold hover:bg-darkTeal/90 cursor-pointer"
                      title={`Shift right after ${conflicts[0].title}`}
                    >
                      Shift
                    </button>
                  )}
                  <button
                    onClick={() => handleOpenLink(c.url)}
                    className="p-1 rounded-md text-darkTeal hover:bg-darkTeal/10 transition-colors cursor-pointer"
                    title="Open Meeting Link"
                    aria-label="Open Meeting Link"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => handleDelete(c.id)}
                    className="p-1 rounded-md text-charcoal/40 hover:text-terracotta hover:bg-terracotta/10 transition-colors cursor-pointer"
                    title="Remove Commitment"
                    aria-label="Remove Commitment"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
