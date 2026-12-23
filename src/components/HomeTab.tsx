import React, { useState, useEffect } from 'react';
import {
  Mic,
  Square,
  Copy,
  Check,
  Trash2,
  CornerDownLeft,
  Clock,
  FileText,
  Gauge,
  Flame,
  CheckCircle2,
  Sliders,
  ArrowRight,
  Radio,
  Edit3,
} from 'lucide-react';
import { InsightsData, HistoryRecord, SessionSnapshot } from '../types';
import { AudioWaveform } from './AudioWaveform';
import { VoxQuestLogo } from './VoxQuestLogo';
import { EnhanceReviewCard } from './EnhanceReviewCard';
import { WpmSpeedometer, WordMilestoneBar, SevenDayStreakStrip } from './MetricsVisuals';
import { safeInvoke } from '../lib/ipc';

interface HomeTabProps {
  insights: InsightsData | null;
  history: HistoryRecord[];
  session: SessionSnapshot;
  shortcut: string;
  userName?: string;
  interactionMode?: string;
  onUpdateInteractionMode?: (mode: 'push_to_talk' | 'toggle') => void;
  onCopy: (text: string) => void;
  onDeleteHistory: (id: number) => void;
  onClearHistory: () => void;
  onToggleDictation: () => void;
  onNavigateTab: (tab: 'home' | 'meetings' | 'utilities' | 'train' | 'quests' | 'insights' | 'history' | 'dictionary' | 'models' | 'settings') => void;
  onSummonPill: () => void;
}

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return 'Good night';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  if (hour < 21) return 'Good evening';
  return 'Good night';
}

export const HomeTab: React.FC<HomeTabProps> = ({
  insights,
  history,
  session,
  shortcut,
  userName,
  interactionMode = 'push_to_talk',
  onUpdateInteractionMode,
  onCopy,
  onDeleteHistory,
  onClearHistory: _onClearHistory,
  onToggleDictation,
  onNavigateTab,
  onSummonPill: _onSummonPill,
}) => {
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [activeTeachId, setActiveTeachId] = useState<number | null>(null);
  const [teachTexts, setTeachTexts] = useState<{ [id: number]: string }>({});
  const [teachLearnedId, setTeachLearnedId] = useState<number | null>(null);

  const handleSaveTeach = async (id: number, origText: string) => {
    const newText = teachTexts[id];
    if (newText !== undefined && newText.trim() && newText.trim() !== origText.trim()) {
      try {
        await safeInvoke('update_recovery_text', { id, newText: newText.trim() });
        await safeInvoke('add_personal_vocabulary_entry', {
          original: origText.trim(),
          preferred: newText.trim(),
          entry_type: 'tech',
          status: 'active',
        });
        setTeachLearnedId(id);
        setActiveTeachId(null);
        setTimeout(() => setTeachLearnedId(null), 3000);
      } catch (err) {
        console.warn('Failed to teach vocabulary:', err);
      }
    } else {
      setActiveTeachId(null);
    }
  };
  const [enhanceHistoryItemId, setEnhanceHistoryItemId] = useState<number | null>(null);

  const isRecording = session.state === 'recording';
  const isTranscribing = session.state === 'transcribing' || session.state === 'formatting';
  const [transcribeSecs, setTranscribeSecs] = useState<number>(0);
  useEffect(() => {
    if (!isTranscribing) {
      setTranscribeSecs(0);
      return;
    }
    const startedAt = Date.now();
    const timer = setInterval(() => {
      setTranscribeSecs(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => clearInterval(timer);
  }, [isTranscribing]);

  const formatSeconds = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const formatShortcut = (sc: string) => {
    return sc
      .replace('CommandOrControl', '⌘')
      .replace('Shift', '⇧')
      .replace('Space', 'Space');
  };

  const handleCopyItem = (id: number, text: string) => {
    onCopy(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleInsertHistoryItem = async (id: number, text: string) => {
    try {
      await safeInvoke('insert_into_selected_field', { id, text });
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch (e) {
      console.warn('Insert history item error:', e);
      handleCopyItem(id, text);
    }
  };

  const totalWords = insights?.total_words ?? history.reduce(
    (acc, h) => acc + h.formatted_text.trim().split(/\s+/).filter(Boolean).length,
    0
  );
  const avgWpm = insights?.average_wpm ?? (history.length > 0 ? Math.round(totalWords / Math.max(1, history.reduce((acc, h) => acc + h.duration_seconds, 0) / 60)) : 0);
  const streakDays = insights?.streak_days ?? (history.length > 0 ? 1 : 0);

  // Recent 3 dictations for clean home overview
  const recentHistory = history.slice(0, 3);

  const cleanUserName = (userName || '').trim();
  const greetingText = cleanUserName
    ? `${getTimeGreeting()}, ${cleanUserName}`
    : getTimeGreeting();

  return (
    <div className="space-y-5 animate-fadeIn select-none w-full max-w-6xl mx-auto">
      {/* 1. Unified Hero Banner: Greeting + Mascot + Status + Dictation CTA + Activation Mode */}
      <div
        className="text-cream rounded-2xl p-5 sm:p-6 shadow-lg relative overflow-hidden space-y-5"
        style={{
          background: 'linear-gradient(135deg, #095C56 0%, #07514C 52%, #043834 100%)',
          border: '1px solid rgba(255, 255, 255, 0.14)',
        }}
      >
        <div
          className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full blur-3xl"
          style={{ background: 'radial-gradient(circle, rgba(221, 164, 77, 0.18) 0%, transparent 70%)' }}
        />

        <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="shrink-0">
              <VoxQuestLogo size={54} className="drop-shadow-[0_8px_16px_rgba(0,0,0,0.3)]" />
            </div>
            <div className="min-w-0 space-y-1">
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white truncate leading-tight">
                {greetingText}
              </h1>
              <p className="text-xs text-cream/85 font-sans leading-relaxed flex flex-wrap items-center gap-1.5">
                {isRecording ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-terracotta/25 text-[#FFB49A] border border-terracotta/40">
                      <span className="w-1.5 h-1.5 rounded-full bg-terracotta animate-ping" />
                      Listening
                    </span>
                    <span>Speak your thoughts, notes, or commands naturally...</span>
                  </>
                ) : isTranscribing ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber/20 text-amber border border-amber/35">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber animate-pulse" />
                      Processing
                    </span>
                    <span>Turning your voice into clean formatted text...</span>
                  </>
                ) : (
                  <>
                    <span
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider"
                      style={{
                        backgroundColor: 'rgba(52, 211, 153, 0.14)',
                        color: '#6EE7B7',
                        border: '1px solid rgba(52, 211, 153, 0.28)',
                      }}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      Ready
                    </span>
                    <span>Press</span>
                    <kbd
                      className="px-1.5 py-0.5 rounded font-mono text-[11px] font-bold text-amber"
                      style={{
                        backgroundColor: 'rgba(0, 0, 0, 0.28)',
                        border: '1px solid rgba(255, 255, 255, 0.18)',
                      }}
                    >
                      {formatShortcut(shortcut)}
                    </kbd>
                    <span>anywhere or tap to dictate.</span>
                  </>
                )}
              </p>
            </div>
          </div>

          {/* Main Action Button */}
          <button
            onClick={onToggleDictation}
            className={`tactile-btn w-full sm:w-auto justify-center px-6 py-3.5 text-xs font-bold transition-all shadow-md active:scale-95 shrink-0 ${
              isRecording
                ? 'tactile-btn-danger animate-pulse'
                : isTranscribing
                ? 'tactile-btn-primary opacity-90 cursor-wait'
                : 'tactile-btn-primary'
            }`}
          >
            {isRecording ? (
              <>
                <Square className="w-4 h-4 fill-current" />
                <span>Stop &amp; Paste ({formatSeconds(session.elapsed_seconds)})</span>
              </>
            ) : isTranscribing ? (
              <>
                <span className="w-4 h-4 border-2 border-charcoal border-t-transparent rounded-full animate-spin" />
                <span>
                  {session.state === 'formatting'
                    ? 'Formatting...'
                    : transcribeSecs > 0
                    ? `Transcribing (${transcribeSecs}s)...`
                    : 'Transcribing...'}
                </span>
              </>
            ) : (
              <>
                <Mic className="w-4 h-4 text-charcoal fill-charcoal/20" />
                <span>Tap to Speak</span>
              </>
            )}
          </button>
        </div>

        {/* Proactive Adaptive Model Shifting Suggestion */}
        {session.technical_suggestion && (
          <div
            className="relative rounded-xl p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-fadeIn"
            style={{
              backgroundColor: 'rgba(0, 0, 0, 0.24)',
              border: '1px solid rgba(221, 164, 77, 0.35)',
            }}
          >
            <div className="flex items-start gap-2.5">
              <Gauge className="w-4 h-4 text-amber shrink-0 mt-0.5" />
              <div className="text-xs text-cream">
                <span className="font-bold text-amber mr-1.5">Adaptive Mode:</span>
                {session.technical_suggestion}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
              <button
                type="button"
                onClick={async () => {
                  const targetProfile = session.technical_suggestion?.includes('Developer') ? 'developer' : 'balanced';
                  await safeInvoke('switch_speech_profile', { profile: targetProfile });
                }}
                className="px-3 py-1 rounded-lg bg-amber text-charcoal text-[11px] font-bold cursor-pointer"
              >
                Switch
              </button>
              <button
                type="button"
                onClick={async () => {
                  await safeInvoke('dismiss_technical_suggestion');
                }}
                className="px-2.5 py-1 rounded-lg bg-white/10 text-cream text-[11px] font-bold cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Activation Mode Selector: Push-to-Talk vs Toggle */}
        <div
          className="relative pt-3.5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs"
          style={{ borderTop: '1px solid rgba(255, 255, 255, 0.12)' }}
        >
          <div className="flex items-center gap-2 text-cream/80 text-[11px]">
            <span className="font-bold text-amber">Activation:</span>
            <span>{interactionMode === 'push_to_talk' ? 'Hold shortcut while speaking, release to paste' : 'Tap shortcut once to speak hands-free, tap again to paste'}</span>
          </div>

          <div
            className="flex items-center p-1 rounded-xl shrink-0"
            style={{
              backgroundColor: 'rgba(0, 0, 0, 0.28)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
            }}
          >
            <button
              type="button"
              onClick={() => onUpdateInteractionMode && onUpdateInteractionMode('push_to_talk')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                interactionMode === 'push_to_talk'
                  ? 'bg-amber text-charcoal shadow-sm'
                  : 'text-cream/75 hover:text-white hover:bg-white/10'
              }`}
              title="Hold key to talk, release key to paste"
            >
              <Mic className="w-3.5 h-3.5" />
              <span>Hold to Talk</span>
            </button>
            <button
              type="button"
              onClick={() => onUpdateInteractionMode && onUpdateInteractionMode('toggle')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                interactionMode !== 'push_to_talk'
                  ? 'bg-amber text-charcoal shadow-sm'
                  : 'text-cream/75 hover:text-white hover:bg-white/10'
              }`}
              title="Tap shortcut once to speak, tap again to paste"
            >
              <Radio className="w-3.5 h-3.5" />
              <span>Tap to Toggle</span>
            </button>
          </div>
        </div>

        {/* Live Audio Visualizer when speaking */}
        {isRecording && (
          <div
            className="relative p-3.5 rounded-xl flex items-center justify-center animate-fadeIn"
            style={{
              backgroundColor: 'rgba(0, 0, 0, 0.22)',
              border: '1px solid rgba(255, 255, 255, 0.1)',
            }}
          >
            <AudioWaveform isRecording={true} isTranscribing={false} liveLevel={0.5} barCount={23} theme="dark" />
          </div>
        )}
      </div>

      {/* 3. Visual Progress Ribbon: Word Milestone + WPM Speedometer + 7-Day Streak */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {/* Words Dictated + Milestone Meter */}
        <div
          onClick={() => onNavigateTab('insights')}
          className="bg-white dark:bg-darkTealSurface hover:border-darkTeal/40 border border-[#E6E4DC] dark:border-darkTealBorder rounded-2xl p-4 shadow-[0_1px_2px_rgba(26,29,27,0.035)] hover:shadow-md hover:-translate-y-0.5 transition-all cursor-pointer flex flex-col justify-between gap-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[10px] font-bold text-[#7A7F7A] uppercase tracking-[0.08em]">Words</div>
              <div className="text-2xl font-extrabold text-[#1A1D1B] dark:text-cream font-mono leading-tight mt-0.5">
                {totalWords.toLocaleString()}
              </div>
            </div>
            <div className="p-2 rounded-xl bg-darkTeal/10 text-darkTeal border border-darkTeal/15">
              <FileText className="w-4 h-4" />
            </div>
          </div>
          <p className="text-[11px] font-medium text-charcoal/70 dark:text-cream/80 leading-snug">
            {totalWords <= 0
              ? 'Your keyboard is nervously waiting — say hi!'
              : totalWords < 1000
              ? 'Warming up! That’s already a solid email thread.'
              : totalWords < 10000
              ? 'Rolling fast — already a full essay by voice!'
              : totalWords < 50000
              ? 'Basically a novella. Keep speaking!'
              : totalWords < 100000
              ? 'You’re on track to write a whole book!'
              : `${Math.floor(totalWords / 50000)} complete books — legend!`}
          </p>
          <WordMilestoneBar totalWords={totalWords} />
        </div>

        {/* Speedometer Gauge */}
        <div
          onClick={() => onNavigateTab('insights')}
          className="bg-white dark:bg-darkTealSurface hover:border-darkTeal/40 border border-[#E6E4DC] dark:border-darkTealBorder rounded-2xl p-4 shadow-[0_1px_2px_rgba(26,29,27,0.035)] hover:shadow-md hover:-translate-y-0.5 transition-all cursor-pointer flex flex-col justify-between gap-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[10px] font-bold text-[#7A7F7A] uppercase tracking-[0.08em]">Speed</div>
              <div className="text-2xl font-extrabold text-[#1A1D1B] dark:text-cream font-mono leading-tight mt-0.5">
                {avgWpm > 0 ? avgWpm : '—'}
                <span className="text-xs font-medium text-[#666B66] ml-1">WPM</span>
              </div>
              <div className="text-[10.5px] font-bold text-amber-700 dark:text-amber mt-1">
                {avgWpm > 0 ? `${(avgWpm / 40).toFixed(1)}× vs typing` : '40 WPM baseline'}
              </div>
            </div>
            <WpmSpeedometer wpm={avgWpm} size={88} />
          </div>
          <p className="text-[11px] font-medium text-charcoal/70 dark:text-cream/80 leading-snug">
            {avgWpm <= 0
              ? 'Speak a line to rev up your speedometer!'
              : avgWpm < 60
              ? 'Cruising nicely — already beating typing.'
              : avgWpm < 110
              ? 'Nice pace! Your fingers are taking a break.'
              : avgWpm < 160
              ? 'Whoa — leaving your keyboard in the dust!'
              : 'Turbo mode! Are you even breathing?'}
          </p>
        </div>

        {/* 7-Day Streak Strip */}
        <div
          onClick={() => onNavigateTab('insights')}
          className="bg-white dark:bg-darkTealSurface hover:border-darkTeal/40 border border-[#E6E4DC] dark:border-darkTealBorder rounded-2xl p-4 shadow-[0_1px_2px_rgba(26,29,27,0.035)] hover:shadow-md hover:-translate-y-0.5 transition-all cursor-pointer flex flex-col justify-between gap-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[10px] font-bold text-[#7A7F7A] uppercase tracking-[0.08em]">Streak</div>
              <div className="text-2xl font-extrabold text-[#1A1D1B] dark:text-cream font-mono leading-tight mt-0.5">
                {streakDays}
                <span className="text-xs font-medium text-[#666B66] ml-1">day{streakDays === 1 ? '' : 's'}</span>
              </div>
            </div>
            <div className="p-2 rounded-xl bg-terracotta/12 text-terracotta border border-terracotta/25">
              <Flame className="w-4 h-4 fill-terracotta" />
            </div>
          </div>
          <p className="text-[11px] font-medium text-charcoal/70 dark:text-cream/80 leading-snug">
            {streakDays <= 0
              ? 'One quick sentence starts the streak!'
              : streakDays < 3
              ? 'Day by day — nice spark going!'
              : streakDays < 7
              ? 'Heating up! Keep the flame alive.'
              : streakDays < 30
              ? 'Habit locked in. Keyboard is jealous.'
              : 'Unstoppable streak — pure voice legend!'}
          </p>
          <SevenDayStreakStrip history={history} streakDays={streakDays} />
        </div>
      </div>

      {/* 4. Recent Dictations (Clean, modern & seamless) */}
      <div className="bg-white dark:bg-darkTealSurface border border-charcoal/10 dark:border-darkTealBorder rounded-2xl p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between pb-1">
          <h2 className="text-sm font-bold text-charcoal dark:text-cream">Recent Dictations</h2>

          <button
            type="button"
            onClick={() => onNavigateTab('history')}
            className="px-3 py-1.5 rounded-xl border border-charcoal/20 dark:border-darkTealBorder bg-white dark:bg-darkTealElevated hover:bg-neutral-50 dark:hover:bg-darkTealCanvas hover:border-darkTeal/40 text-darkTeal dark:text-cream font-semibold text-xs shadow-xs transition-all active:scale-95 flex items-center gap-1.5 cursor-pointer"
            title="Open complete dictation history"
          >
            <span>View all in History</span>
            <ArrowRight className="w-3.5 h-3.5 text-darkTeal dark:text-cream" />
          </button>
        </div>

        {recentHistory.length === 0 ? (
          <div className="text-center py-8 border border-dashed border-charcoal/15 dark:border-darkTealBorder rounded-xl bg-sage/5 dark:bg-darkTealCanvas space-y-1.5">
            <Clock className="w-6 h-6 mx-auto text-charcoal/30 dark:text-sage/40" />
            <p className="text-xs font-bold text-charcoal dark:text-cream">No dictations yet</p>
            <p className="text-[11px] text-charcoal/60 dark:text-sage max-w-xs mx-auto">
              Hold <kbd className="font-mono font-bold text-darkTeal dark:text-mint">{formatShortcut(shortcut)}</kbd> in WhatsApp, Notes, or your browser to dictate.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-charcoal/10 dark:divide-darkTealBorder">
            {recentHistory.map((item) => {
              const date = new Date(item.timestamp_ms);
              const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
              const isCopied = copiedId === item.id;
              const wordCount = item.formatted_text.trim().split(/\s+/).filter(Boolean).length;
              const isVault = !item.target_app || item.target_app === 'Clipboard Vault';

              return (
                <div
                  key={item.id}
                  className="py-3 first:pt-0 last:pb-0 space-y-2 group transition-colors"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      <span
                        className={`px-2 py-0.5 rounded-md font-bold text-[10px] shrink-0 whitespace-nowrap ${
                          isVault
                            ? 'bg-sage/30 dark:bg-darkTealElevated text-darkTeal dark:text-mint'
                            : 'bg-darkTeal/10 dark:bg-darkTealElevated text-darkTeal dark:text-mint'
                        }`}
                      >
                        {isVault ? 'Clipboard' : item.target_app}
                      </span>
                      <span className="text-[11px] font-mono text-charcoal/60 dark:text-sage shrink-0 whitespace-nowrap">
                        {timeStr} • {wordCount} words
                      </span>
                    </div>

                    <div className="flex items-center gap-1 flex-wrap sm:justify-end">
                      {/* 1. Paste - Single clear accent button */}
                      <button
                        type="button"
                        onClick={() => handleInsertHistoryItem(item.id, item.formatted_text)}
                        className="tactile-btn tactile-btn-xs tactile-btn-teal shrink-0"
                        title="Paste directly into your active app at cursor position"
                        aria-label="Paste to App"
                      >
                        <CornerDownLeft className="w-3 h-3" />
                        <span>Paste</span>
                      </button>

                      {/* 2. Enhance - Ghost action */}
                      <button
                        type="button"
                        onClick={() => setEnhanceHistoryItemId(enhanceHistoryItemId === item.id ? null : item.id)}
                        className={`ghost-action-btn shrink-0 ${
                          enhanceHistoryItemId === item.id
                            ? 'bg-amber/20 dark:bg-amber/30 text-charcoal dark:text-amber font-bold border-amber/40'
                            : ''
                        }`}
                        title="Refine grammar, clarity, and phrasing"
                        aria-label="Enhance dictation"
                      >
                        <Sliders className="w-3.5 h-3.5 text-amber-700 dark:text-amber" />
                        <span>Enhance</span>
                      </button>

                      {/* 3. Copy - Icon-only */}
                      <button
                        type="button"
                        onClick={() => handleCopyItem(item.id, item.formatted_text)}
                        className="ghost-action-btn p-1.5 text-charcoal/70 dark:text-[#DFDFD4] hover:text-darkTeal dark:hover:text-[#34A89E] shrink-0"
                        title={isCopied ? 'Copied to clipboard!' : 'Copy to clipboard'}
                        aria-label="Copy text"
                      >
                        {isCopied ? <Check className="w-3.5 h-3.5 text-darkTeal dark:text-amber" /> : <Copy className="w-3.5 h-3.5 text-darkTeal dark:text-[#34A89E]" />}
                      </button>

                      {/* 4. Teach - Ghost action */}
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTeachId(activeTeachId === item.id ? null : item.id);
                          if (teachTexts[item.id] === undefined) {
                            setTeachTexts((prev) => ({ ...prev, [item.id]: item.formatted_text }));
                          }
                        }}
                        className="ghost-action-btn shrink-0"
                        title="Teach preferred spelling"
                        aria-label="Teach vocabulary"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-darkTeal dark:text-[#34A89E]" />
                        <span>Teach</span>
                      </button>

                      {/* 5. Delete - Ghost action */}
                      <button
                        type="button"
                        onClick={() => onDeleteHistory(item.id)}
                        className="ghost-action-btn ghost-action-btn-danger p-1 text-charcoal/40 dark:text-sage/70 hover:text-terracotta dark:hover:text-[#FF8A65] shrink-0"
                        title="Delete item"
                        aria-label="Delete item"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {activeTeachId === item.id ? (
                    <div className="space-y-2 mt-2 bg-[#F6F6F2] dark:bg-darkTealCanvas p-2.5 rounded-xl border border-charcoal/15 dark:border-darkTealBorder">
                      <input
                        type="text"
                        value={teachTexts[item.id] !== undefined ? teachTexts[item.id] : item.formatted_text}
                        onChange={(e) => setTeachTexts((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        className="w-full text-xs font-mono p-2 rounded-lg border border-charcoal/20 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface text-charcoal dark:text-cream focus:outline-none focus:ring-2 focus:ring-darkTeal/20 focus:border-darkTeal"
                        placeholder="Corrected spelling or phrase..."
                      />
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] text-charcoal/70 dark:text-sage">
                          Teaches VoxQuest preferred phrasing for future dictations.
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setActiveTeachId(null)}
                            className="px-2.5 py-1 text-xs font-medium text-charcoal/70 dark:text-sage hover:text-charcoal dark:hover:text-cream"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveTeach(item.id, item.formatted_text)}
                            className="tactile-btn tactile-btn-xs tactile-btn-teal"
                          >
                            <Check className="w-3 h-3" />
                            <span>Save & Teach</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[13px] font-semibold text-charcoal dark:text-cream leading-relaxed select-text">
                      "{item.formatted_text}"
                    </p>
                  )}

                  {teachLearnedId === item.id && (
                    <div className="mt-1.5 text-[11px] font-bold text-darkTeal bg-darkTeal/10 px-2.5 py-0.5 rounded-lg border border-darkTeal/20 inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-darkTeal" />
                      <span>Correction saved to Personal Vocabulary!</span>
                    </div>
                  )}

                  {enhanceHistoryItemId === item.id && (
                    <div className="pt-2">
                      <EnhanceReviewCard
                        originalText={item.formatted_text}
                        historyId={item.id}
                        onAccept={(enhanced) => {
                          setEnhanceHistoryItemId(null);
                          item.formatted_text = enhanced;
                          onCopy(enhanced);
                        }}
                        onInsert={(text) => handleInsertHistoryItem(item.id, text)}
                        onCopy={(text) => onCopy(text)}
                        onDiscard={() => setEnhanceHistoryItemId(null)}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
