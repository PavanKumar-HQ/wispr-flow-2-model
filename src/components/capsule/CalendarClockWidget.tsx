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
      if (stored) return JSON.parse(stored);
    } catch (e) {
      console.warn('Failed to load marked dates:', e);
    }
    return [];
  });

  const [newNoteText, setNewNoteText] = useState<string>('');
  const [newReminderTime, setNewReminderTime] = useState<string>('09:00');
  const [reminderEnabled, setReminderEnabled] = useState<boolean>(true);

  // Automatically keep note input and reminder settings synchronized with selected date
  useEffect(() => {
    const existing = markedDates.find((item) => item.dateStr === selectedDateStr);
    setNewNoteText(existing?.label || '');
    setNewReminderTime(existing?.timeStr || '09:00');
    setReminderEnabled(existing?.reminderEnabled !== false);
  }, [selectedDateStr, markedDates]);

  // Sync when voice commands or background reminder checker update localStorage
  useEffect(() => {
    const reload = () => {
      try {
        const stored = localStorage.getItem('voxquest_marked_calendar_dates');
        if (stored) setMarkedDates(JSON.parse(stored));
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

  const handleToggleDateMark = (dateStr: string) => {
    setSelectedDateStr(dateStr);
    const existingIndex = markedDates.findIndex((item) => item.dateStr === dateStr);
    let updated: MarkedDateItem[];
    if (existingIndex >= 0) {
      updated = markedDates.filter((item) => item.dateStr !== dateStr);
    } else {
      updated = [
        ...markedDates,
        {
          dateStr,
          label: newNoteText.trim() || 'Marked Milestone',
          createdAt: Date.now(),
          timeStr: newReminderTime || '09:00',
          reminderEnabled: true,
        },
      ];
    }
    setMarkedDates(updated);
    try {
      localStorage.setItem('voxquest_marked_calendar_dates', JSON.stringify(updated));
    } catch (e) {
      console.warn('Save marked dates failed:', e);
    }
    // Persist active calendar event reminders to SQLite so the background Rust scheduler
    // delivers a real native OS notification even when the Calendar tab is closed.
    if (reminderEnabled && selectedDateStr) {
      const [y, mo, d] = selectedDateStr.split('-').map((n) => parseInt(n, 10));
      const [hh, mm] = (newReminderTime || '09:00').split(':').map((n) => parseInt(n, 10));
      if (!Number.isNaN(y) && !Number.isNaN(mo) && !Number.isNaN(d)) {
        const dueMs = new Date(y, mo - 1, d, Number.isNaN(hh) ? 9 : hh, Number.isNaN(mm) ? 0 : mm, 0, 0).getTime();
        const now = Date.now();
        upsertReminderInSqlite({
          id: `cal_rem_${selectedDateStr}`,
          title: newNoteText.trim() || 'Marked Milestone',
          remind_at_ms: dueMs,
          timezone: 'local',
          status: 'scheduled',
          recurrence: 'none',
          linked_entity_type: 'calendar_date',
          linked_entity_id: selectedDateStr,
          source: 'calendar_ui',
          created_at_ms: now,
          updated_at_ms: now,
          deleted_at_ms: null,
        }).catch((err) => console.warn('SQLite calendar reminder save failed:', err));
      }
    }
  };

  const handleSaveNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDateStr) return;
    const label = newNoteText.trim() || 'Marked Milestone';
    const existingIndex = markedDates.findIndex((item) => item.dateStr === selectedDateStr);
    let updated: MarkedDateItem[];
    if (existingIndex >= 0) {
      updated = markedDates.map((item) =>
        item.dateStr === selectedDateStr
          ? { ...item, label, timeStr: newReminderTime, reminderEnabled, lastNotifiedDate: undefined }
          : item
      );
    } else {
      updated = [
        ...markedDates,
        {
          dateStr: selectedDateStr,
          label,
          createdAt: Date.now(),
          timeStr: newReminderTime,
          reminderEnabled,
        },
      ];
    }
    setMarkedDates(updated);
    try {
      localStorage.setItem('voxquest_marked_calendar_dates', JSON.stringify(updated));
    } catch (e) {
      console.warn('Save marked dates failed:', e);
    }
    // Persist active calendar event reminders to SQLite so the background Rust scheduler
    // delivers a real native OS notification even when the Calendar tab is closed.
    if (reminderEnabled && selectedDateStr) {
      const [y, mo, d] = selectedDateStr.split('-').map((n) => parseInt(n, 10));
      const [hh, mm] = (newReminderTime || '09:00').split(':').map((n) => parseInt(n, 10));
      if (!Number.isNaN(y) && !Number.isNaN(mo) && !Number.isNaN(d)) {
        const dueMs = new Date(y, mo - 1, d, Number.isNaN(hh) ? 9 : hh, Number.isNaN(mm) ? 0 : mm, 0, 0).getTime();
        const now = Date.now();
        upsertReminderInSqlite({
          id: `cal_rem_${selectedDateStr}`,
          title: newNoteText.trim() || 'Marked Milestone',
          remind_at_ms: dueMs,
          timezone: 'local',
          status: 'scheduled',
          recurrence: 'none',
          linked_entity_type: 'calendar_date',
          linked_entity_id: selectedDateStr,
          source: 'calendar_ui',
          created_at_ms: now,
          updated_at_ms: now,
          deleted_at_ms: null,
        }).catch((err) => console.warn('SQLite calendar reminder save failed:', err));
      }
    }
  };

  const handleDeleteMarked = (dateStr: string) => {
    const updated = markedDates.filter((item) => item.dateStr !== dateStr);
    setMarkedDates(updated);
    try {
      localStorage.setItem('voxquest_marked_calendar_dates', JSON.stringify(updated));
    } catch (e) {
      console.warn('Delete marked date failed:', e);
    }
  };

  // Calendar calculations
  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const firstDayOfMonth = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const currentMonthLabel = viewDate.toLocaleString('default', { month: 'long', year: 'numeric' });
  const todayIso = new Date().toISOString().slice(0, 10);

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
                  title={`${cell.iso}${isMarked ? ' (Marked Milestone)' : ''}`}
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
                  value={newReminderTime || '09:00'}
                  onChange={(next) => setNewReminderTime(next)}
                />
                <div className="flex flex-wrap items-center gap-1">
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
                        (newReminderTime || '09:00') === preset.val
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

      {/* Marked Dates List (Upcoming Only) */}
      {(() => {
        const todayIso = new Date().toISOString().slice(0, 10);
        const upcomingDates = markedDates.filter((item) => item.dateStr >= todayIso);
        if (upcomingDates.length === 0) return null;
        return (
        <div className="bg-white dark:bg-darkTealSurface rounded-2xl p-3 border border-charcoal/15 dark:border-darkTealBorder shadow-xs space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-charcoal/50 dark:text-sage flex items-center justify-between">
            <span>Marked Deadlines & Events ({upcomingDates.length})</span>
            <span className="text-[9px] text-charcoal/40 dark:text-sage/70">Synced live</span>
          </div>

          <div className="space-y-1.5 max-h-32 overflow-y-auto no-scrollbar">
            {upcomingDates.map((item) => (
              <div
                key={item.dateStr}
                className="flex items-center justify-between p-2 rounded-xl bg-stone-50 dark:bg-darkTealSurface hover:bg-stone-100/80 dark:hover:bg-darkTealElevated border border-charcoal/10 dark:border-darkTealBorder text-xs transition-all"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-terracotta shrink-0" />
                  <span className="font-mono font-bold text-darkTeal dark:text-[#34A89E] text-[11px] shrink-0">
                    {item.dateStr}
                  </span>
                  <span className="text-charcoal/80 dark:text-cream text-[11px] font-medium truncate max-w-[130px]">
                    {item.label}
                  </span>
                  {item.timeStr && (
                    <span className="text-[9px] font-mono font-bold text-darkTeal/80 dark:text-mint bg-stone-200/70 dark:bg-darkTealSurface px-1.5 py-0.5 rounded flex items-center gap-0.5 shrink-0" title={`Reminder alert at ${item.timeStr}`}>
                      <Bell className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />
                      {item.timeStr}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleDeleteMarked(item.dateStr)}
                  className="text-charcoal/40 dark:text-sage/60 hover:text-terracotta dark:hover:text-[#FF8A65] transition-colors p-1 cursor-pointer"
                  title="Remove marked date"
                >
                  <Trash2 className="w-3 h-3" />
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
