import React from 'react';
import {
  X,
  Mic,
  Video,
  BookA,
  Calendar,
  ShieldCheck,
  Smartphone,
  Keyboard,
  Sparkles,
} from 'lucide-react';

interface UserGuideModalProps {
  open: boolean;
  onClose: () => void;
}

const SECTIONS = [
  {
    icon: Mic,
    title: 'Offline Voice Dictation',
    body: 'Press your global shortcut (or tap the floating Mic button) to dictate into any app. Audio is transcribed locally via Whisper and inserted safely into the app where you started speaking.',
    examples: ['Hold or tap shortcut (default: ⌘K)', 'Switch apps safely — text saves to History instead of pasting in the wrong window'],
  },
  {
    icon: Sparkles,
    title: 'Voice Commands (Not Just Dictation)',
    body: 'Explicit action commands are routed to the local action engine instead of pasted as text. Consequential actions (like canceling a meeting) always pause for your confirmation.',
    examples: [
      '"Schedule a meeting with Sathvik tomorrow at 3 PM"',
      '"Make it 45 minutes" / "Move it to Friday"',
      '"Remind me to call the client tomorrow at 10 AM"',
      '"Cancel it" → Confirm or Cancel popup',
    ],
  },
  {
    icon: Video,
    title: 'Meetings (Dual-Stream Audio)',
    body: 'Captures your mic ("You") and remote system audio ("Attendee / Speaker N") locally on your device. Key decisions, dates, and deadlines are highlighted automatically, and speaker renames and summaries are saved locally.',
    examples: [
      'Click any speaker name in Transcript to rename it',
      'Use "Key points" filter or "Ask" to jump to cited moments',
      'Click "+ Send to Tasks" on any action item',
    ],
  },
  {
    icon: BookA,
    title: 'Self-Learning Dictionary',
    body: 'Whenever you edit a transcript in History, Recovery, or a synced destination app, VoxQuest learns the correction, biases Whisper for future dictations in that domain, and lists every rule under Learned Candidates with one-click Revert.',
    examples: ['Domain-scoped: code terms do not leak into meeting prompts', 'Toggle Personal Dictionary off anytime in Settings'],
  },
  {
    icon: Calendar,
    title: 'Utilities, Timer & Calendar',
    body: 'Includes a drift-resistant Focus & Stopwatch timer, Calendar with AM/PM TimePicker and quick presets, and Schedule & Commitments with conflict detection and automatic 15-minute reminders.',
    examples: ['Use exact Hour / Minute boxes and one-click AM | PM toggle', 'Preset buttons: 5m, 10m, 15m, 25m, 45m, 60m'],
  },
  {
    icon: ShieldCheck,
    title: 'Required macOS Permissions',
    body: 'VoxQuest stays local-first. Grant only what you use in System Settings → Privacy & Security:',
    examples: [
      'Microphone — required for dictation and meeting capture',
      'Accessibility — required for safe text insertion into other apps',
      'Screen & System Audio Recording — required for remote meeting audio',
      'Notifications — optional for timer and reminder alerts',
    ],
  },
  {
    icon: Smartphone,
    title: 'Mobile & Cross-Platform Support',
    body: 'The UI adapts automatically to narrow mobile screens with a bottom navigation bar, slide-up drawer, safe-area padding, and a floating Mic button. Current native desktop build target is macOS Apple Silicon; Windows, Android, and iOS native packages require platform-specific builds and signing.',
    examples: ['Mobile FAB: tap the bottom-right Mic button to start/stop dictation'],
  },
];

export const UserGuideModal: React.FC<UserGuideModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 backdrop-blur-xs p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="VoxQuest User Guide"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl bg-cream dark:bg-darkTealSurface border border-charcoal/20 dark:border-darkTealBorder shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-white dark:bg-darkTealElevated border-b border-charcoal/15 dark:border-darkTealBorder flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-darkTeal text-white flex items-center justify-center shrink-0">
              <Keyboard className="w-4 h-4 text-amber" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-darkTeal dark:text-cream truncate">
                VoxQuest User Guide
              </h2>
              <p className="text-[11px] text-charcoal/65 dark:text-sage truncate">
                Everything VoxQuest does, how to use it, and what permissions it needs.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guide"
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-stone-100 dark:bg-darkTealSurface border border-charcoal/20 dark:border-darkTealBorder hover:border-darkTeal text-xs font-bold text-charcoal dark:text-cream cursor-pointer shadow-2xs"
          >
            <X className="w-3.5 h-3.5" />
            <span>Close</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {SECTIONS.map((sec) => {
            const Icon = sec.icon;
            return (
              <div
                key={sec.title}
                className="p-4 rounded-2xl bg-white dark:bg-darkTealElevated/60 border border-charcoal/15 dark:border-darkTealBorder shadow-2xs space-y-2"
              >
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-darkTeal/10 dark:bg-darkTealSurface border border-darkTeal/20 flex items-center justify-center text-darkTeal dark:text-amber shrink-0">
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                  <h3 className="text-xs font-extrabold text-darkTeal dark:text-cream">
                    {sec.title}
                  </h3>
                </div>
                <p className="text-[11.5px] leading-relaxed text-charcoal/80 dark:text-cream/85">
                  {sec.body}
                </p>
                <ul className="space-y-1 pt-1 border-t border-charcoal/10 dark:border-darkTealBorder">
                  {sec.examples.map((ex) => (
                    <li
                      key={ex}
                      className="text-[10.5px] font-mono text-charcoal/70 dark:text-sage leading-snug"
                    >
                      • {ex}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-white dark:bg-darkTealElevated border-t border-charcoal/15 dark:border-darkTealBorder flex items-center justify-between gap-3">
          <span className="text-[10.5px] font-mono text-charcoal/60 dark:text-sage">
            100% local-first · On-device storage & transcription
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-darkTeal hover:bg-[#0D6E67] border border-darkTeal text-white text-xs font-bold shadow-xs cursor-pointer active:scale-95"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
