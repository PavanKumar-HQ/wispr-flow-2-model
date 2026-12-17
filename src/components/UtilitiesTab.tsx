import React from 'react';
import { LayoutGrid, LocateFixed } from 'lucide-react';
import { CalendarClockWidget } from './capsule/CalendarClockWidget';
import { FocusTimerWidget } from './capsule/FocusTimerWidget';
import { MediaWidget } from './capsule/MediaWidget';
import { ClipboardHistoryWidget } from './capsule/ClipboardHistoryWidget';
import { ScheduleWidget } from './capsule/ScheduleWidget';
import { ToneRewriterWidget } from './capsule/ToneRewriterWidget';
import { VoicePaintWidget } from './capsule/VoicePaintWidget';
import { TodoWidget } from './capsule/TodoWidget';
import { AssistantCommandBar } from './AssistantCommandBar';
import { SessionSnapshot } from '../types';
import { safeInvoke } from '../lib/ipc';

interface UtilitiesTabProps {
  session: SessionSnapshot;
  onCopy: (text: string) => void;
  onSummonPill?: () => void;
}

export const UtilitiesTab: React.FC<UtilitiesTabProps> = ({ session, onCopy, onSummonPill }) => {
  const handleFloatPill = () => {
    if (onSummonPill) {
      onSummonPill();
    } else {
      safeInvoke('center_pill_window').catch(() => {});
    }
  };

  return (
    <div className="space-y-6 w-full max-w-5xl mx-auto select-none animate-fadeIn pb-16 font-sans">
      {/* Header */}
      <div className="px-5 py-4 rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface shadow-xs flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-darkTeal dark:bg-[#0D6E67] text-white rounded-xl shadow-xs">
            <LayoutGrid className="w-5 h-5 text-amber" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-darkTeal dark:text-cream leading-tight">Utilities</h2>
            <p className="text-xs text-charcoal/65 dark:text-sage">
              Voice-connected calendar, focus timer, commitments, tasks, and smart rewriter.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleFloatPill}
          className="text-xs font-bold text-darkTeal dark:text-cream hover:text-deepTeal dark:hover:text-white flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-stone-50 hover:bg-stone-100 dark:bg-darkTealSurface dark:hover:bg-darkTealElevated border border-charcoal/15 dark:border-darkTealBorder shadow-2xs transition-all active:scale-95 cursor-pointer shrink-0"
          title="Float mini capsule pill over your active windows"
        >
          <LocateFixed className="w-3.5 h-3.5 text-terracotta" />
          <span>Float on Screen</span>
        </button>
      </div>

      {/* Assistant Command Bar */}
      <AssistantCommandBar />

      {/* Main Utilities Grid (2-Column Responsive Layout) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Tool 1: Interactive Calendar & Clock */}
        <div className="space-y-2">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-charcoal/60 dark:text-sage flex items-center gap-1.5 px-1">
            <span className="w-2 h-2 rounded-full bg-darkTeal dark:bg-[#34A89E]" />
            <span>Time &amp; Interactive Calendar</span>
          </div>
          <CalendarClockWidget />
        </div>

        {/* Tool 2: Deep Focus Timer + Schedule */}
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-charcoal/60 dark:text-sage flex items-center gap-1.5 px-1">
              <span className="w-2 h-2 rounded-full bg-terracotta" />
              <span>Focus &amp; Stopwatch Timer</span>
            </div>
            <FocusTimerWidget />
          </div>

          <div className="space-y-2">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-charcoal/60 dark:text-sage flex items-center gap-1.5 px-1">
              <span className="w-2 h-2 rounded-full bg-amber" />
              <span>Schedule &amp; Commitments</span>
            </div>
            <ScheduleWidget />
          </div>
        </div>

        {/* Tool 3: Saral Tasks & To-Do */}
        <div className="space-y-2">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-charcoal/60 dark:text-sage flex items-center gap-1.5 px-1">
            <span className="w-2 h-2 rounded-full bg-darkTeal" />
            <span>Saral Tasks &amp; To-Do</span>
          </div>
          <TodoWidget />
        </div>

        {/* Tool 4: Voice Clipboard History */}
        <div className="space-y-2">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-charcoal/60 dark:text-sage flex items-center gap-1.5 px-1">
            <span className="w-2 h-2 rounded-full bg-darkTeal dark:bg-[#34A89E]" />
            <span>Voice Clipboard History</span>
          </div>
          <ClipboardHistoryWidget lastTranscript={session.last_transcript} onCopy={onCopy} />
        </div>

        {/* Tool 5: YouTube & Focus Audio Station */}
        <div className="space-y-2">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-charcoal/60 dark:text-sage flex items-center gap-1.5 px-1">
            <span className="w-2 h-2 rounded-full bg-red-600" />
            <span>YouTube &amp; Focus Audio</span>
          </div>
          <MediaWidget />
        </div>

        {/* Tool 6: Voice Paint Canvas */}
        <div className="space-y-2">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-charcoal/60 dark:text-sage flex items-center gap-1.5 px-1">
            <span className="w-2 h-2 rounded-full bg-darkTeal" />
            <span>Voice Paint Canvas</span>
          </div>
          <VoicePaintWidget />
        </div>

        {/* Tool 7: AI Multi-Tone & Voice Rewriter */}
        <div className="space-y-2 lg:col-span-2">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-charcoal/60 dark:text-sage flex items-center gap-1.5 px-1">
            <span className="w-2 h-2 rounded-full bg-darkTeal dark:bg-[#34A89E]" />
            <span>AI Multi-Tone &amp; Smart Voice Rewriter</span>
          </div>
          <ToneRewriterWidget lastTranscript={session.last_transcript} onCopy={onCopy} />
        </div>
      </div>
    </div>
  );
};
