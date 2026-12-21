import React, { useState } from 'react';
import { LayoutGrid, LocateFixed } from 'lucide-react';
import { CalendarClockWidget } from './capsule/CalendarClockWidget';
import { FocusTimerWidget } from './capsule/FocusTimerWidget';
import { MediaWidget } from './capsule/MediaWidget';
import { ClipboardHistoryWidget } from './capsule/ClipboardHistoryWidget';
import { ScheduleWidget } from './capsule/ScheduleWidget';
import { SystemCleanerWidget } from './capsule/SystemCleanerWidget';
import { SessionSnapshot } from '../types';
import { safeInvoke } from '../lib/ipc';

interface UtilitiesTabProps {
  session: SessionSnapshot;
  onCopy: (text: string) => void;
  onSummonPill?: () => void;
}

export const UtilitiesTab: React.FC<UtilitiesTabProps> = ({ session, onCopy, onSummonPill }) => {
  const [section, setSection] = useState<'all' | 'schedule' | 'focus' | 'tasks' | 'cleaner'>('all');
  const show = (key: 'schedule' | 'focus' | 'tasks' | 'cleaner') => section === 'all' || section === key;

  const handleFloatPill = () => {
    if (onSummonPill) {
      onSummonPill();
    } else {
      safeInvoke('center_pill_window').catch(() => {});
    }
  };

  return (
    <div className="space-y-6 w-full max-w-6xl mx-auto select-none animate-fadeIn pb-16 font-sans">
      {/* Hero Header (matches Home design language) */}
      <div className="relative overflow-hidden px-5 py-5 rounded-2xl bg-gradient-to-br from-[#07514C] via-[#085E58] to-[#053D39] text-cream border border-white/15 shadow-lg flex flex-wrap items-center justify-between gap-4">
        <div className="pointer-events-none absolute -top-16 -right-16 w-48 h-48 rounded-full bg-amber/15 blur-3xl" />
        <div className="relative flex items-center gap-3.5">
          <div className="p-2.5 bg-white/12 border border-white/15 rounded-xl shadow-xs">
            <LayoutGrid className="w-5 h-5 text-amber" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-white leading-tight tracking-tight">Utilities</h2>
            <p className="text-xs text-cream/80 mt-0.5">
              Voice-connected calendar, focus timer, commitments, clipboard, and system storage cleaner.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleFloatPill}
          className="relative text-xs font-bold text-charcoal bg-amber hover:bg-amber/90 flex items-center gap-1.5 px-3.5 py-2 rounded-xl shadow-sm transition-all active:scale-95 cursor-pointer shrink-0"
          title="Float mini capsule pill over your active windows"
        >
          <LocateFixed className="w-3.5 h-3.5 text-charcoal" />
          <span>Float on Screen</span>
        </button>
      </div>

      {/* Responsive Section Filter Rail */}
      <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {[
          { id: 'all', label: 'All Tools' },
          { id: 'schedule', label: 'Calendar & Schedule' },
          { id: 'focus', label: 'Focus & Audio' },
          { id: 'tasks', label: 'Clipboard' },
          { id: 'cleaner', label: 'System Cleaner' },
        ].map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setSection(f.id as any)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-all cursor-pointer ${
              section === f.id
                ? 'bg-darkTeal text-white border-darkTeal shadow-xs'
                : 'bg-white dark:bg-darkTealSurface text-charcoal dark:text-cream border-charcoal/15 dark:border-darkTealBorder hover:border-darkTeal/50'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Main Utilities Grid (2-Column Responsive Layout) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        {/* Tool 1: Interactive Calendar & Clock */}
        {show('schedule') && (
        <div className="space-y-2">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-charcoal/60 dark:text-sage flex items-center gap-1.5 px-1">
            <span className="w-2 h-2 rounded-full bg-darkTeal dark:bg-[#34A89E]" />
            <span>Time &amp; Interactive Calendar</span>
          </div>
          <CalendarClockWidget />
        </div>
        )}

        {/* Tool 2: Deep Focus Timer + Schedule */}
        {(show('focus') || show('schedule')) && (
        <div className="space-y-4">
          {show('focus') && (
          <div className="space-y-2">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-charcoal/60 dark:text-sage flex items-center gap-1.5 px-1">
              <span className="w-2 h-2 rounded-full bg-terracotta" />
              <span>Focus &amp; Stopwatch Timer</span>
            </div>
            <FocusTimerWidget />
          </div>
          )}

          {show('schedule') && (
          <div className="space-y-2">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-charcoal/60 dark:text-sage flex items-center gap-1.5 px-1">
              <span className="w-2 h-2 rounded-full bg-amber" />
              <span>Schedule &amp; Commitments</span>
            </div>
            <ScheduleWidget />
          </div>
          )}
        </div>
        )}

        {/* Tool 3: Voice Clipboard History */}
        {show('tasks') && (
        <div className="space-y-2 lg:col-span-2">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-charcoal/60 dark:text-sage flex items-center gap-1.5 px-1">
            <span className="w-2 h-2 rounded-full bg-darkTeal dark:bg-[#34A89E]" />
            <span>Voice Clipboard History</span>
          </div>
          <ClipboardHistoryWidget lastTranscript={session.last_transcript} onCopy={onCopy} />
        </div>
        )}

        {/* Tool 4: YouTube & Focus Audio Station */}
        {show('focus') && (
        <div className="space-y-2">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-charcoal/60 dark:text-sage flex items-center gap-1.5 px-1">
            <span className="w-2 h-2 rounded-full bg-red-600" />
            <span>YouTube &amp; Focus Audio</span>
          </div>
          <MediaWidget />
        </div>
        )}

        {/* Tool 5: System Storage & RAM Cleaner */}
        {show('cleaner') && (
        <div className="space-y-2 lg:col-span-2">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-charcoal/60 dark:text-sage flex items-center gap-1.5 px-1">
            <span className="w-2 h-2 rounded-full bg-darkTeal dark:bg-[#34A89E]" />
            <span>System Storage &amp; RAM Cleaner</span>
          </div>
          <SystemCleanerWidget />
        </div>
        )}
      </div>
    </div>
  );
};
