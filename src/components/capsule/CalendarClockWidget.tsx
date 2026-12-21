import React, { useState, useEffect } from 'react';
import { TimePicker } from './TimePicker';
import { upsertReminderInSqlite } from '../../lib/sqliteStore';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, Trash2, Tag, Clock, Plus, Check, Bell, BellOff } from 'lucide-react';

interface MarkedDateItem {
  dateStr: string; // YYYY-MM-DD
  label: string;
  createdAt: number;
  timeStr?: string; // HH:mm (e.g. "09:00")
  reminderEnabled?: boolean;
  lastNotifiedDate?: string;
}

function toLocalDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getDeviceTimeHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function formatDisplayTime(hhmm: string, is24h: boolean): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const mm = String(m).padStart(2, '0');
  if (is24h) return `${String(h).padStart(2, '0')}:${mm}`;
  const ampm = h >= 12 ? 'PM' : 'AM';
  return `${h % 12 || 12}:${mm} ${ampm}`;
}

function dedupeMarkedDates(items: MarkedDateItem[]): MarkedDateItem[] {
  const isGeneric = (lbl: string) =>
    lbl === 'marked milestone' || lbl === 'reminder' || lbl === '';

  const byKey = new Map<string, MarkedDateItem>();
  for (const item of items) {
    if (!item?.dateStr) continue;
    const normLabel = (item.label || '').trim().toLowerCase();
    const key = `${item.dateStr}|${normLabel}`;
    const prev = byKey.get(key);
    if (!prev || (item.createdAt || 0) >= (prev.createdAt || 0)) {
      byKey.set(key, item);
    }
  }

  // If a date already has a custom label, drop any generic placeholder ("Marked Milestone" / "Reminder") on that same date.
  const datesWithCustom = new Set<string>();
  for (const item of byKey.values()) {
    if (!isGeneric((item.label || '').trim().toLowerCase())) {
      datesWithCustom.add(item.dateStr);
    }
  }

  return Array.from(byKey.values())
    .filter((item) => {
      const norm = (item.label || '').trim().toLowerCase();
      if (isGeneric(norm) && datesWithCustom.has(item.dateStr)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.dateStr.localeCompare(b.dateStr));
}

export const CalendarClockWidget: React.FC = () => {
  // 12-Hour vs 24-Hour Format
  const [is24Hour, setIs24Hour] = useState<boolean>(() => {
    try {
      return localStorage.getItem('voxquest_clock_is_24h') === 'true';
    } catch {
      return false;
    }
  });

  const [currentTimeStr, setCurrentTimeStr] = useState<string>('');
  const [currentSecondsStr, setCurrentSecondsStr] = useState<string>('');
  const [currentDateStr, setCurrentDateStr] = useState<string>('');

  // Calendar state
  const [viewDate, setViewDate] = useState<Date>(new Date());
  const [selectedDateStr, setSelectedDateStr] = useState<string>(() => toLocalDateStr(new Date()));

  const [markedDates, setMarkedDates] = useState<MarkedDateItem[]>(() => {
    try {
      const stored = localStorage.getItem('voxquest_marked_calendar_dates');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          const deduped = dedupeMarkedDates(parsed);
          if (deduped.length !== parsed.length) {
            localStorage.setItem('voxquest_marked_calendar_dates', JSON.stringify(deduped));
          }
          return deduped;
        }
      }
    } catch (e) {
      console.warn('Failed to load marked dates:', e);
    }
    return [];
  });

  const [newNoteText, setNewNoteText] = useState<string>('');
  const [newReminderTime, setNewReminderTime] = useState<string>(() => getDeviceTimeHHMM());
  const [reminderEnabled, setReminderEnabled] = useState<boolean>(true);

  // Automatically keep note input and reminder settings synchronized with selected date
  useEffect(() => {
    const existing = markedDates.find((item) => item.dateStr === selectedDateStr);
    setNewNoteText(existing?.label || '');
    setNewReminderTime(existing?.timeStr || getDeviceTimeHHMM());
    setReminderEnabled(existing?.reminderEnabled !== false);
  }, [selectedDateStr, markedDates]);

  // Sync when voice commands or background reminder checker update localStorage
  useEffect(() => {
    const reload = () => {
      try {
        const stored = localStorage.getItem('voxquest_marked_calendar_dates');
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed)) setMarkedDates(dedupeMarkedDates(parsed));
        }
      } catch {}
    };
    window.addEventListener('voxquest-utility-updated', reload);
    window.addEventListener('storage', reload);
    return () => {
      window.removeEventListener('voxquest-utility-updated', reload);
      window.removeEventListener('storage', reload);
    };
  }, []);

  // Live ticking clock in clean original format
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const rawHours = now.getHours();
      const minutes = String(now.getMinutes()).padStart(2, '0');
      const seconds = String(now.getSeconds()).padStart(2, '0');

      if (is24Hour) {
        // 24-Hour standard format: HH:mm:ss
        const hours = String(rawHours).padStart(2, '0');
        setCurrentTimeStr(`${hours}:${minutes}`);
        setCurrentSecondsStr(`:${seconds}`);
      } else {
        // 12-Hour standard format: h:mm:ss AM/PM
        const ampm = rawHours >= 12 ? 'PM' : 'AM';
        const hours = rawHours % 12 || 12;
        setCurrentTimeStr(`${hours}:${minutes}`);
        setCurrentSecondsStr(`:${seconds} ${ampm}`);
      }

      setCurrentDateStr(
        new Intl.DateTimeFormat(undefined, {
          weekday: 'long',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        }).format(now)
      );
    };

    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, [is24Hour]);

  const toggleTimeFormat = () => {
    const next = !is24Hour;
    setIs24Hour(next);
    try {
      localStorage.setItem('voxquest_clock_is_24h', String(next));
    } catch (e) {
      console.warn('Save time format failed:', e);
    }
  };

  const handlePrevMonth = () => {
    setViewDate((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    setViewDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
  };

  const handleTodayClick = () => {
    const today = new Date();
    setViewDate(today);
    setSelectedDateStr(toLocalDateStr(today));
  };

  const persistMarkedDates = (items: MarkedDateItem[]) => {
    const deduped = dedupeMarkedDates(items);
    setMarkedDates(deduped);
    try {
      localStorage.setItem('voxquest_marked_calendar_dates', JSON.stringify(deduped));
    } catch (e) {
      console.warn('Save marked dates failed:', e);
    }
    return deduped;
  };

  const syncDateReminderToSqlite = (dateStr: string, label: string, timeStr: string, enabled: boolean) => {
    const [y, mo, d] = dateStr.split('-').map((n) => parseInt(n, 10));
    const [hh, mm] = (timeStr || getDeviceTimeHHMM()).split(':').map((n) => parseInt(n, 10));
    if (Number.isNaN(y) || Number.isNaN(mo) || Number.isNaN(d)) return;
    const dueMs = new Date(y, mo - 1, d, Number.isNaN(hh) ? 9 : hh, Number.isNaN(mm) ? 0 : mm, 0, 0).getTime();
    const now = Date.now();
    upsertReminderInSqlite({
      id: `cal_rem_${dateStr}`,
      title: label,
      remind_at_ms: dueMs,
      timezone: 'local',
      status: enabled ? 'scheduled' : 'cancelled',
      recurrence: 'none',
      linked_entity_type: 'calendar_date',
      linked_entity_id: dateStr,
      source: 'calendar_ui',
      created_at_ms: now,
      updated_at_ms: now,
      deleted_at_ms: enabled ? null : now,
    }).catch((err) => console.warn('SQLite calendar reminder save failed:', err));
  };

  const handleToggleDateMark = (dateStr: string) => {
    setSelectedDateStr(dateStr);
    const existingIndex = markedDates.findIndex((item) => item.dateStr === dateStr);
    const effectiveTime = newReminderTime || getDeviceTimeHHMM();
    const effectiveLabel = newNoteText.trim() || 'Reminder';
    if (existingIndex >= 0) {
      persistMarkedDates(markedDates.filter((item) => item.dateStr !== dateStr));
      syncDateReminderToSqlite(dateStr, markedDates[existingIndex].label, effectiveTime, false);
    } else {
      persistMarkedDates([
        ...markedDates,
        {
          dateStr,
          label: effectiveLabel,
          createdAt: Date.now(),
          timeStr: effectiveTime,
          reminderEnabled: true,
        },
      ]);
      syncDateReminderToSqlite(dateStr, effectiveLabel, effectiveTime, true);
    }
  };

  const handleSaveNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDateStr) return;
    const label = newNoteText.trim() || 'Reminder';
    const effectiveTime = newReminderTime || getDeviceTimeHHMM();
    const existingIndex = markedDates.findIndex((item) => item.dateStr === selectedDateStr);
    let updated: MarkedDateItem[];
    if (existingIndex >= 0) {
      updated = markedDates.map((item) =>
        item.dateStr === selectedDateStr
          ? { ...item, label, timeStr: effectiveTime, reminderEnabled, lastNotifiedDate: undefined }
          : item
      );
    } else {
      updated = [
        ...markedDates,
        {
          dateStr: selectedDateStr,
          label,
          createdAt: Date.now(),
          timeStr: effectiveTime,
          reminderEnabled,
        },
      ];
    }
    persistMarkedDates(updated);
    syncDateReminderToSqlite(selectedDateStr, label, effectiveTime, reminderEnabled);
  };

  const handleDeleteMarked = (dateStr: string, label?: string) => {
    const updated = markedDates.filter((item) =>
      label ? !(item.dateStr === dateStr && item.label === label) : item.dateStr !== dateStr
    );
    persistMarkedDates(updated);
    syncDateReminderToSqlite(dateStr, label || 'Reminder', getDeviceTimeHHMM(), false);
  };

  // Calendar calculations
  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const firstDayOfMonth = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const currentMonthLabel = viewDate.toLocaleString('default', { month: 'long', year: 'numeric' });
  const todayIso = toLocalDateStr(new Date());

  const calendarDays = [];
  for (let i = 0; i < firstDayOfMonth; i++) {
    calendarDays.push(null);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    calendarDays.push({ dayNumber: d, iso });
  }

  const selectedMarkedItem = markedDates.find((item) => item.dateStr === selectedDateStr);

  return (
    <div data-tauri-no-drag className="space-y-3 font-sans select-none text-charcoal">
      {/* Clean Original Format Clock Card */}
      <div className="bg-white dark:bg-darkTealSurface rounded-2xl p-4 border border-charcoal/15 dark:border-darkTealBorder shadow-xs flex items-center justify-between">
        <div className="space-y-0.5">
          <div className="flex items-baseline gap-1.5 font-mono">
            <span className="text-2xl sm:text-3xl font-extrabold tracking-tight text-darkTeal dark:text-cream">
              {currentTimeStr}
            </span>
            <span className="text-xs font-bold font-mono text-terracotta">
              {currentSecondsStr}
            </span>
          </div>
          <div className="text-xs font-medium text-charcoal/70 dark:text-sage">
            {currentDateStr}
          </div>
        </div>

        {/* 12h / 24h Clean Toggle Button (Zero railway logo) */}
        <button
          type="button"
          onClick={toggleTimeFormat}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all shadow-2xs active:scale-95 cursor-pointer border ${
            is24Hour
              ? 'bg-darkTeal dark:bg-darkTealAccent text-white border-darkTeal dark:border-mint/40'
              : 'bg-stone-50 dark:bg-darkTealSurface hover:bg-stone-100 dark:hover:bg-darkTealElevated text-charcoal/80 dark:text-cream border-charcoal/20 dark:border-darkTealBorder'
          }`}
          title="Toggle between 12-hour and 24-hour format"
        >
          <Clock className="w-3.5 h-3.5" />
          <span>{is24Hour ? '24-Hour' : '12-Hour'}</span>
        </button>
      </div>

      {/* Interactive Calendar Card */}
      <div className="bg-white dark:bg-darkTealSurface rounded-2xl p-3.5 border border-charcoal/15 dark:border-darkTealBorder shadow-xs space-y-3">
        {/* Month Navigation */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <CalendarIcon className="w-4 h-4 text-darkTeal dark:text-cream" />
            <span className="text-xs font-bold text-darkTeal dark:text-cream">{currentMonthLabel}</span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleTodayClick}
              className="px-2.5 py-1 text-[10px] font-bold rounded-lg bg-stone-50 dark:bg-darkTealSurface hover:bg-stone-100 hover:border-darkTeal dark:hover:bg-darkTealElevated text-darkTeal dark:text-cream transition-all cursor-pointer border border-charcoal/20 dark:border-darkTealBorder shadow-2xs"
            >
              Today
            </button>
            <button
              type="button"
              onClick={handlePrevMonth}
              className="p-1.5 rounded-lg bg-stone-50 dark:bg-darkTealSurface border border-charcoal/20 dark:border-darkTealBorder hover:border-darkTeal hover:bg-stone-100 dark:hover:bg-darkTealElevated text-charcoal/80 dark:text-cream transition-all cursor-pointer shadow-2xs"
              aria-label="Previous Month"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleNextMonth}
              className="p-1.5 rounded-lg bg-stone-50 dark:bg-darkTealSurface border border-charcoal/20 dark:border-darkTealBorder hover:border-darkTeal hover:bg-stone-100 dark:hover:bg-darkTealElevated text-charcoal/80 dark:text-cream transition-all cursor-pointer shadow-2xs"
              aria-label="Next Month"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Calendar Grid */}
        <div className="space-y-1.5">
          {/* Day of Week Header */}
          <div className="grid grid-cols-7 text-center text-[10px] font-extrabold tracking-wider text-charcoal/55 dark:text-sage uppercase py-1 border-b border-charcoal/10 dark:border-darkTealBorder">
            <span>Sun</span>
            <span>Mon</span>
            <span>Tue</span>
            <span>Wed</span>
            <span>Thu</span>
            <span>Fri</span>
            <span>Sat</span>
          </div>

          {/* Days */}
          <div className="grid grid-cols-7 gap-1.5 text-center pt-0.5">
            {calendarDays.map((cell, idx) => {
              if (!cell) {
                return <div key={`empty-${idx}`} className="h-9" />;
              }
              const isToday = cell.iso === todayIso;
              const isSelected = cell.iso === selectedDateStr;
              const isMarked = markedDates.some((m) => m.dateStr === cell.iso);

              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => setSelectedDateStr(cell.iso)}
                  className={`h-9 rounded-xl text-xs font-bold transition-all relative flex flex-col items-center justify-center cursor-pointer border ${
                    isSelected
                      ? 'bg-darkTeal dark:bg-darkTealAccent text-white border-darkTeal shadow-sm font-extrabold ring-2 ring-darkTeal/25'
                      : isMarked
                      ? 'bg-terracotta/15 dark:bg-terracotta/25 text-terracotta dark:text-[#FF8A65] font-extrabold border-terracotta/45'
                      : isToday
                      ? 'bg-darkTeal/10 dark:bg-darkTealElevated text-darkTeal dark:text-amber border-darkTeal/40 font-extrabold'
                      : 'bg-stone-50/70 dark:bg-darkTealCanvas/40 border-charcoal/10 dark:border-darkTealBorder hover:bg-stone-100 hover:border-darkTeal/40 text-charcoal dark:text-cream'
                  }`}
                  title={`${cell.iso}${isMarked ? ' (Marked event)' : ''}`}
                >
                  <span>{cell.dayNumber}</span>
                  {isMarked && (
                    <span className={`w-1.5 h-1.5 rounded-full absolute bottom-0.5 ${isSelected ? 'bg-amber' : 'bg-terracotta'}`} />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Date Action Header & Note Field (Clear UI Pattern) */}
        <div className="pt-2.5 border-t border-charcoal/10 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-stone-100 border border-charcoal/15 font-mono text-xs font-bold text-darkTeal">
              <CalendarIcon className="w-3.5 h-3.5 text-darkTeal shrink-0" />
              <span>{selectedDateStr}</span>
            </div>

            <button
              type="button"
              onClick={() => handleToggleDateMark(selectedDateStr)}
              className={`flex items-center gap-1 px-3 py-1 rounded-xl text-xs font-bold transition-all shadow-2xs active:scale-95 cursor-pointer border ${
                selectedMarkedItem
                  ? 'bg-terracotta text-white border-terracotta hover:bg-terracotta/90'
                  : 'bg-stone-50 hover:bg-stone-100 text-charcoal/80 border-charcoal/20'
              }`}
              title={selectedMarkedItem ? 'Unmark this date' : 'Mark this date'}
            >
              {selectedMarkedItem ? (
                <>
                  <Check className="w-3 h-3 text-white" />
                  <span>Marked</span>
                </>
              ) : (
                <>
                  <Plus className="w-3 h-3 text-darkTeal" />
                  <span>Mark Date</span>
                </>
              )}
            </button>
          </div>

          {/* Note & Task Input Bar with Reminder Settings */}
          <form onSubmit={handleSaveNote} className="space-y-2">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Tag className="w-3.5 h-3.5 text-charcoal/40 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={newNoteText}
                  onChange={(e) => setNewNoteText(e.target.value)}
                  placeholder="Task or reminder (e.g. Call Client, Sprint Review)..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-xl border border-charcoal/20 bg-stone-50 focus:outline-none focus:border-darkTeal font-medium"
                />
              </div>
              <button
                type="submit"
                className="px-3 py-1.5 bg-darkTeal hover:bg-darkTeal/90 text-white rounded-xl text-xs font-bold transition-all shadow-2xs active:scale-95 cursor-pointer shrink-0"
                title="Save task note"
              >
                Save
              </button>
            </div>

            {/* Notification Reminder Time Settings */}
            <div className="pt-2 border-t border-charcoal/10 flex items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Clock className="w-3.5 h-3.5 text-darkTeal shrink-0" />
                <span className="text-[11px] text-charcoal/80 font-bold">Time:</span>
                <TimePicker
                  value={newReminderTime || getDeviceTimeHHMM()}
                  onChange={(next) => setNewReminderTime(next)}
                />
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setNewReminderTime(getDeviceTimeHHMM())}
                    className="px-2 py-1 rounded-lg border text-[10px] font-bold transition-all cursor-pointer active:scale-95 bg-amber/20 text-charcoal border-amber/50 hover:bg-amber/30"
                    title="Use current device time"
                  >
                    Now
                  </button>
                  {[
                    { label: '9 AM', val: '09:00' },
                    { label: '12 PM', val: '12:00' },
                    { label: '3 PM', val: '15:00' },
                    { label: '6 PM', val: '18:00' },
                    { label: '9 PM', val: '21:00' },
                  ].map((preset) => (
                    <button
                      key={preset.val}
                      type="button"
                      onClick={() => setNewReminderTime(preset.val)}
                      className={`px-2 py-1 rounded-lg border text-[10px] font-bold transition-all cursor-pointer active:scale-95 ${
                        (newReminderTime || getDeviceTimeHHMM()) === preset.val
                          ? 'bg-darkTeal text-white border-darkTeal'
                          : 'bg-stone-50 dark:bg-darkTealCanvas text-charcoal/75 dark:text-sage border-charcoal/15 dark:border-darkTealBorder hover:border-darkTeal/50 hover:text-darkTeal'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setReminderEnabled(!reminderEnabled)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-xl text-[10px] font-bold border transition-all cursor-pointer ${
                  reminderEnabled
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                    : 'bg-stone-50 text-charcoal/50 border-charcoal/20'
                }`}
                title={reminderEnabled ? 'Reminder notifications are active' : 'Reminder notifications are off'}
              >
                {reminderEnabled ? (
                  <>
                    <Bell className="w-3 h-3 text-emerald-600" />
                    <span>Active</span>
                  </>
                ) : (
                  <>
                    <BellOff className="w-3 h-3 text-charcoal/40" />
                    <span>Off</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Marked Dates List (Upcoming Only, deduplicated, device-timezone aware) */}
      {(() => {
        const localToday = toLocalDateStr(new Date());
        const upcomingDates = dedupeMarkedDates(markedDates).filter((item) => item.dateStr >= localToday);
        if (upcomingDates.length === 0) return null;
        return (
        <div className="bg-white dark:bg-darkTealSurface rounded-2xl p-4 border border-charcoal/15 dark:border-darkTealBorder shadow-xs space-y-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-charcoal/55 dark:text-sage flex items-center justify-between gap-2 px-0.5">
            <span>Marked Deadlines &amp; Events ({upcomingDates.length})</span>
            <div className="flex items-center gap-2">
              <span className="text-[9px] text-charcoal/45 dark:text-sage/70">Device time synced</span>
              <button
                type="button"
                onClick={() => {
                  persistMarkedDates([]);
                  upcomingDates.forEach((u) => syncDateReminderToSqlite(u.dateStr, u.label, getDeviceTimeHHMM(), false));
                }}
                className="text-[9.5px] font-bold uppercase tracking-wide text-terracotta hover:underline cursor-pointer"
                title="Remove all marked deadlines"
              >
                Clear all
              </button>
            </div>
          </div>

          <div className="space-y-1.5 max-h-40 overflow-y-auto no-scrollbar">
            {upcomingDates.map((item) => (
              <div
                key={`${item.dateStr}-${item.label}`}
                onClick={() => setSelectedDateStr(item.dateStr)}
                className="flex items-center justify-between p-2.5 rounded-xl bg-stone-50 dark:bg-darkTealSurface hover:bg-stone-100/80 dark:hover:bg-darkTealElevated border border-charcoal/10 dark:border-darkTealBorder text-xs transition-all cursor-pointer"
                title="Click to edit this date and reminder time"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-terracotta shrink-0" />
                  <span className="font-mono font-bold text-darkTeal dark:text-[#34A89E] text-[11px] shrink-0">
                    {item.dateStr}
                  </span>
                  <span className="text-charcoal/80 dark:text-cream text-[11px] font-medium truncate max-w-[160px]">
                    {item.label}
                  </span>
                  {item.timeStr && (
                    <span className="text-[9.5px] font-mono font-bold text-darkTeal/85 dark:text-mint bg-stone-200/70 dark:bg-darkTealSurface px-1.5 py-0.5 rounded-md flex items-center gap-1 shrink-0" title={`Reminder alert at ${formatDisplayTime(item.timeStr, is24Hour)}`}>
                      <Bell className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />
                      {formatDisplayTime(item.timeStr, is24Hour)}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteMarked(item.dateStr, item.label);
                  }}
                  className="text-charcoal/40 dark:text-sage/60 hover:text-terracotta dark:hover:text-[#FF8A65] transition-colors p-1 cursor-pointer"
                  title="Remove marked date"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
        );
      })()}
    </div>
  );
};
