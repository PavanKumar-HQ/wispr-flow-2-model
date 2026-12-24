import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Video,
  Mic,
  Copy,
  Check,
  Download,
  Sparkles,
  Play,
  Square,
  Trash2,
  MessageSquare,
  Search,
  FileAudio,
  Plus,
  ChevronLeft,
  Calendar,
  Users,
  X,
  Highlighter,
} from 'lucide-react';
import { safeInvoke } from '../lib/ipc';
import { upsertTaskInSqlite } from '../lib/sqliteStore';

interface MeetingUtterance {
  id: string;
  speaker: string;
  timestamp_offset_secs: number;
  text: string;
  is_user: boolean;
}

interface MeetingActionItem {
  id: string;
  assignee: string;
  task: string;
  priority: string;
  deadline: string;
  is_completed: boolean;
}

interface MeetingSummary {
  title: string;
  date_str: string;
  duration_minutes: number;
  executive_summary: string[];
  key_decisions: string[];
  action_items: MeetingActionItem[];
  follow_up_email: string;
}

interface MeetingSession {
  id: string;
  title: string;
  platform: string;
  meeting_url: string | null;
  is_recording: boolean;
  start_time_epoch_ms: number;
  duration_seconds: number;
  utterances: MeetingUtterance[];
  summary: MeetingSummary | null;
}

const PLATFORMS = [
  { id: 'google_meet', label: 'Meet' },
  { id: 'zoom', label: 'Zoom' },
  { id: 'teams', label: 'Teams' },
  { id: 'slack', label: 'Slack' },
  { id: 'in_person', label: 'In-Person' },
];

const HIGHLIGHT_RE =
  /\b(decided|decision|launch|deadline|ship|approve|approved|agree|agreed|will\s+\w+|need\s+to|must|tomorrow|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next\s+week|action|priority|important|blocker|budget|date|schedule)\b/i;

function isImportantUtterance(text: string): boolean {
  return HIGHLIGHT_RE.test(text);
}

function formatMeetingDateTime(epochMs: number): string {
  if (!epochMs) return 'Draft';
  const d = new Date(epochMs);
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getPlatformLabel(platformId: string): string {
  return PLATFORMS.find((p) => p.id === platformId)?.label ?? platformId.replace(/_/g, ' ');
}

function summarizeSpeakers(utterances: MeetingUtterance[]): string {
  const unique = Array.from(new Set(utterances.map((u) => u.speaker.trim()).filter(Boolean)));
  if (unique.length === 0) return 'No speakers yet';
  if (unique.length <= 2) return unique.join(', ');
  return `${unique.slice(0, 2).join(', ')} + ${unique.length - 2}`;
}

export const MeetingAssistantTab: React.FC = () => {
  const [fileTranscript, setFileTranscript] = useState<string | null>(null);
  const [transcriptQuery, setTranscriptQuery] = useState('');
  const [selectedSpeakerFilter, setSelectedSpeakerFilter] = useState<string>('all');
  const [highlightsOnly, setHighlightsOnly] = useState(false);
  const [highlightedUttId, setHighlightedUttId] = useState<string | null>(null);
  const [libraryQuery, setLibraryQuery] = useState('');
  const [isTranscribingFile, setIsTranscribingFile] = useState(false);
  const [activePlatform, setActivePlatform] = useState<string>('google_meet');
  const [meetingTitle, setMeetingTitle] = useState<string>('Product & Engineering Sync');
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [durationSecs, setDurationSecs] = useState<number>(0);
  const [currentSession, setCurrentSession] = useState<MeetingSession | null>(null);
  const [pastMeetings, setPastMeetings] = useState<MeetingSession[]>([]);
  const [activeTab, setActiveTab] = useState<'transcript' | 'notes' | 'summary' | 'actions' | 'email'>('transcript');
  const [myNotes, setMyNotes] = useState('');
  const [askOpen, setAskOpen] = useState(false);
  const [askQuery, setAskQuery] = useState('');
  const [askSubmittedQuery, setAskSubmittedQuery] = useState<string | null>(null);
  const [askResults, setAskResults] = useState<MeetingUtterance[] | null>(null);
  const [copiedSection, setCopiedSection] = useState<string | null>(null);
  const [sentTaskIds, setSentTaskIds] = useState<Record<string, boolean>>({});
  const [taskError, setTaskError] = useState<string | null>(null);
  const [mobileShowNote, setMobileShowNote] = useState(true);
  const [liveSpeaker, setLiveSpeaker] = useState<string>('You');
  const [customSpeakers, setCustomSpeakers] = useState<string[]>([]);
  const [newSpeakerName, setNewSpeakerName] = useState<string>('');

  const liveSpeakerRef = useRef<string>('You');
  const transcriptContainerRef = useRef<HTMLDivElement>(null);
  const prevUtteranceCountRef = useRef<number>(0);

  const loadPersistedMeetings = async () => {
    try {
      const list = await safeInvoke<MeetingSession[]>('list_persisted_meetings_cmd');
      if (Array.isArray(list)) {
        setPastMeetings(list);
        setCurrentSession((prev) => {
          if (prev) return prev;
          const first = list[0];
          if (first) {
            setMeetingTitle(first.title);
            setActivePlatform(first.platform);
            setDurationSecs(first.duration_seconds);
            return first;
          }
          return null;
        });
      }
    } catch {
      // ignore if unavailable
    }
  };

  useEffect(() => {
    loadPersistedMeetings();
  }, [isRecording]);

  useEffect(() => {
    const key = `voxquest_meeting_notes_${currentSession?.id ?? 'draft'}`;
    try {
      setMyNotes(localStorage.getItem(key) ?? '');
    } catch {
      setMyNotes('');
    }
  }, [currentSession?.id]);

  const handleNotesChange = (val: string) => {
    setMyNotes(val);
    const key = `voxquest_meeting_notes_${currentSession?.id ?? 'draft'}`;
    try {
      localStorage.setItem(key, val);
    } catch {}
  };

  useEffect(() => {
    async function fetchActive() {
      try {
        const res = await safeInvoke<MeetingSession | null>('get_active_meeting_cmd');
        if (res) {
          setCurrentSession(res);
          setMeetingTitle(res.title);
          setActivePlatform(res.platform);
          setIsRecording(res.is_recording);
          setDurationSecs(res.duration_seconds);
        }
      } catch (err) {
        console.warn('Failed to load active meeting', err);
      }
    }
    fetchActive();
  }, []);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    let liveInterval: ReturnType<typeof setInterval> | null = null;
    let chunkInFlight = false;

    if (isRecording) {
      interval = setInterval(() => {
        setDurationSecs((prev) => prev + 1);
      }, 1000);

      liveInterval = setInterval(async () => {
        if (chunkInFlight) return;
        chunkInFlight = true;
        try {
          const spk = liveSpeakerRef.current || 'You';
          const updated = await safeInvoke<MeetingSession | null>('transcribe_live_meeting_chunk_cmd', {
            speaker: spk,
            isUser: spk === 'You',
          });
          if (updated && updated.utterances.length !== prevUtteranceCountRef.current) {
            setCurrentSession(updated);
          }
        } catch (err) {
          console.warn('Live meeting chunk transcription failed:', err);
        } finally {
          chunkInFlight = false;
        }
      }, 6500);
    }
    return () => {
      if (interval) clearInterval(interval);
      if (liveInterval) clearInterval(liveInterval);
    };
  }, [isRecording]);

  useEffect(() => {
    const count = currentSession?.utterances?.length ?? 0;
    const prevCount = prevUtteranceCountRef.current;
    prevUtteranceCountRef.current = count;
    if (count > prevCount && transcriptContainerRef.current) {
      const el = transcriptContainerRef.current;
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 100) {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      }
    }
  }, [currentSession?.utterances?.length]);

  const formatTimer = (totalSecs: number) => {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const handleCopy = (text: string, section: string) => {
    navigator.clipboard.writeText(text);
    setCopiedSection(section);
    setTimeout(() => setCopiedSection(null), 1800);
  };

  const handleStartMeeting = async () => {
    try {
      const res = await safeInvoke<MeetingSession>('start_meeting_recording_cmd', {
        title: meetingTitle.trim() || 'Untitled Meeting',
        platform: activePlatform,
        meetingUrl: null,
      });
      if (res) {
        setCurrentSession(res);
        setIsRecording(true);
        setDurationSecs(0);
        setActiveTab('transcript');
        setMobileShowNote(true);
      }
    } catch (err) {
      console.error('Failed to start meeting session', err);
      setIsRecording(false);
    }
  };

  const handleStopMeeting = async () => {
    try {
      const spk = liveSpeakerRef.current || 'You';
      const res = await safeInvoke<MeetingSession>('stop_meeting_recording_cmd', {
        speaker: spk,
        isUser: spk === 'You',
      });
      if (res) {
        setCurrentSession(res);
        setIsRecording(false);
        setActiveTab('summary');
      }
    } catch (err) {
      console.error('Failed to stop meeting', err);
      setIsRecording(false);
    }
  };

  const handleTranscribeFile = async () => {
    try {
      const picked = await safeInvoke<string | null>('pick_audio_file_cmd');
      if (!picked) return;
      setIsTranscribingFile(true);
      const text = await safeInvoke<string>('transcribe_audio_file_cmd', { path: picked });
      setFileTranscript(text || 'No speech detected in audio file.');
      setActiveTab('transcript');
      setMobileShowNote(true);
    } catch (err) {
      setFileTranscript(`Transcription failed: ${err}`);
    } finally {
      setIsTranscribingFile(false);
    }
  };

  const handleReassignUtteranceSpeaker = async (utteranceId: string, newSpeaker: string) => {
    if (!currentSession) return;
    const oldSpeaker = currentSession.utterances.find((u) => u.id === utteranceId)?.speaker;
    const isUser = newSpeaker === 'You';
    try {
      const updated = await safeInvoke<MeetingSession>('update_meeting_utterance_speaker_cmd', {
        sessionId: currentSession.id,
        utteranceId,
        speaker: newSpeaker,
        isUser,
      });
      // Also bulk-rename other auto-labeled segments from the same Speaker N / Attendee in this session
      if (oldSpeaker && oldSpeaker !== newSpeaker && (oldSpeaker === 'Attendee' || oldSpeaker.startsWith('Speaker '))) {
        const siblings = currentSession.utterances.filter(
          (u) => u.id !== utteranceId && u.speaker === oldSpeaker
        );
        let latest = updated;
        for (const sib of siblings) {
          try {
            latest = await safeInvoke<MeetingSession>('update_meeting_utterance_speaker_cmd', {
              sessionId: currentSession.id,
              utteranceId: sib.id,
              speaker: newSpeaker,
              isUser,
            });
          } catch {}
        }
        if (latest) {
          setCurrentSession(latest);
          return;
        }
      }
      if (updated) {
        setCurrentSession(updated);
        return;
      }
    } catch (err) {
      console.warn('Failed to persist utterance speaker change', err);
    }
    setCurrentSession((prev) =>
      prev
        ? {
            ...prev,
            utterances: prev.utterances.map((u) =>
              u.id === utteranceId || (oldSpeaker && (oldSpeaker === 'Attendee' || oldSpeaker.startsWith('Speaker ')) && u.speaker === oldSpeaker)
                ? { ...u, speaker: newSpeaker, is_user: isUser }
                : u
            ),
          }
        : null
    );
  };

  const handleGenerateSummary = async () => {
    if (!currentSession) return;
    try {
      const summary = await safeInvoke<MeetingSummary>('generate_meeting_summary_cmd', {
        sessionId: currentSession.id,
      });
      if (summary) {
        setCurrentSession((prev) => (prev ? { ...prev, summary } : null));
        setActiveTab('summary');
      }
    } catch (err) {
      console.warn('Summary synthesis failed:', err);
    }
  };

  const handleExportMarkdown = async () => {
    if (!currentSession) return;
    try {
      const md = await safeInvoke<string>('export_meeting_notes_cmd', {
        sessionId: currentSession.id,
      });
      if (md) {
        const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${currentSession.title.toLowerCase().replace(/\s+/g, '-')}-minutes.md`;
        link.click();
        URL.revokeObjectURL(url);
      }
    } catch {}
  };

  const filteredPastMeetings = pastMeetings.filter((m) => {
    const q = libraryQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      m.title.toLowerCase().includes(q) ||
      m.platform.toLowerCase().includes(q) ||
      m.utterances.some((u) => u.text.toLowerCase().includes(q) || u.speaker.toLowerCase().includes(q))
    );
  });

  const importantCount = useMemo(
    () => (currentSession?.utterances ?? []).filter((u) => isImportantUtterance(u.text)).length,
    [currentSession?.utterances]
  );

  const uniqueSpeakers = useMemo(
    () => Array.from(new Set((currentSession?.utterances ?? []).map((u) => u.speaker.trim()).filter(Boolean))),
    [currentSession?.utterances]
  );

  const visibleUtterances = (currentSession?.utterances ?? []).filter((u) => {
    if (selectedSpeakerFilter !== 'all' && u.speaker !== selectedSpeakerFilter) return false;
    if (highlightsOnly && !isImportantUtterance(u.text)) return false;
    const q = transcriptQuery.trim().toLowerCase();
    if (!q) return true;
    return u.text.toLowerCase().includes(q) || u.speaker.toLowerCase().includes(q);
  });

  const runAsk = () => {
    if (!currentSession) return;
    const trimmed = askQuery.trim();
    if (!trimmed) return;
    setAskSubmittedQuery(trimmed);
    const stop = new Set(['what', 'when', 'where', 'who', 'why', 'how', 'are', 'is', 'we', 'the', 'a', 'an', 'did', 'about', 'for', 'to', 'of', 'in', 'on']);
    const terms = trimmed
      .toLowerCase()
      .split(/\s+/)
      .map((w) => w.replace(/[^a-z0-9]/g, ''))
      .filter((w) => w.length >= 2 && !stop.has(w));
    const hits =
      terms.length === 0
        ? currentSession.utterances.filter((u) => isImportantUtterance(u.text))
        : currentSession.utterances.filter((u) =>
            terms.some((t) => u.text.toLowerCase().includes(t) || u.speaker.toLowerCase().includes(t))
          );
    setAskResults(hits.slice(0, 5));
  };

  const sessionDateLabel = currentSession?.start_time_epoch_ms
    ? new Date(currentSession.start_time_epoch_ms).toLocaleDateString([], { month: 'short', day: 'numeric' })
    : 'Today';

  return (
    <div className="relative flex flex-col xl:flex-row gap-4 max-w-6xl mx-auto w-full min-w-0 min-h-[calc(100vh-8rem)] pb-16 md:pb-6 font-sans select-none animate-fadeIn">
      {/* LEFT PANE: Meetings Library (side-by-side on wide screens; toggled full view on narrow windows) */}
      <aside
        className={`${
          mobileShowNote ? 'hidden xl:flex' : 'flex'
        } w-full xl:w-64 shrink-0 flex-col bg-white dark:bg-darkTealSurface rounded-2xl border border-charcoal/15 dark:border-darkTealBorder p-3.5 gap-3 shadow-sm`}
      >
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-charcoal/10 dark:border-darkTealBorder">
          <div className="flex items-center gap-1.5 min-w-0">
            <h2 className="text-sm font-bold text-darkTeal dark:text-cream tracking-tight whitespace-nowrap">
              Meetings
            </h2>
            <span className="px-1.5 py-0.5 rounded-md bg-darkTeal/10 dark:bg-darkTealElevated text-[10px] font-mono font-bold text-darkTeal dark:text-amber shrink-0">
              {pastMeetings.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setCurrentSession(null);
              setMeetingTitle('New Meeting');
              setFileTranscript(null);
              setAskResults(null);
              setMobileShowNote(true);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-darkTealElevated border border-charcoal/20 dark:border-darkTealBorder hover:border-darkTeal hover:bg-darkTeal/5 text-[11px] font-bold text-darkTeal dark:text-cream shadow-xs cursor-pointer transition-all active:scale-[0.97] shrink-0 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New</span>
          </button>
        </div>

        {!isRecording ? (
          <button
            type="button"
            onClick={handleStartMeeting}
            className="w-full py-2.5 px-3.5 rounded-xl bg-darkTeal hover:bg-[#0D6E67] border border-darkTeal text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-all active:scale-[0.98]"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>Start recording</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={handleStopMeeting}
            className="w-full py-2.5 px-3.5 rounded-xl bg-terracotta hover:bg-terracotta/90 border border-terracotta text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-all"
          >
            <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
            <Square className="w-3 h-3 fill-current" />
            <span>Stop · {formatTimer(durationSecs)}</span>
          </button>
        )}

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-charcoal/45 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={libraryQuery}
            onChange={(e) => setLibraryQuery(e.target.value)}
            placeholder="Search meetings..."
            className="w-full pl-8 pr-8 py-2 rounded-xl text-xs bg-stone-50 dark:bg-darkTealElevated border border-charcoal/15 dark:border-darkTealBorder text-charcoal dark:text-cream focus:outline-none focus:border-darkTeal focus:bg-white transition-colors"
          />
          {libraryQuery && (
            <button
              type="button"
              onClick={() => setLibraryQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded-md text-charcoal/45 hover:text-darkTeal cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto space-y-2 pr-0.5 min-h-[180px] flex flex-col md:max-h-[calc(100vh-19rem)]">
          {filteredPastMeetings.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-10 px-4 text-center space-y-2 rounded-xl border border-dashed border-charcoal/15 bg-stone-50/50 dark:bg-darkTealElevated/30">
              <Video className="w-6 h-6 text-charcoal/30 dark:text-sage/50 mx-auto" />
              <p className="text-xs font-semibold text-charcoal/70 dark:text-sage">
                {pastMeetings.length === 0 ? 'Your notes will show up here' : 'No matching meetings'}
              </p>
              <p className="text-[11px] text-charcoal/50 dark:text-sage/60">
                Dual-stream local audio transcription runs 100% on-device.
              </p>
            </div>
          ) : (
            filteredPastMeetings.map((m) => {
              const selected = currentSession?.id === m.id;
              return (
                <div
                  key={m.id}
                  onClick={() => {
                    setCurrentSession(m);
                    setMeetingTitle(m.title);
                    setActivePlatform(m.platform);
                    setIsRecording(m.is_recording);
                    setDurationSecs(m.duration_seconds);
                    setAskResults(null);
                    setHighlightedUttId(null);
                    setSelectedSpeakerFilter('all');
                    setMobileShowNote(true);
                  }}
                  className={`group p-3 rounded-xl cursor-pointer transition-all border flex items-start justify-between gap-2 ${
                    selected
                      ? 'bg-darkTeal/10 dark:bg-darkTealElevated border-darkTeal shadow-xs ring-1 ring-darkTeal/20'
                      : 'bg-stone-50/80 dark:bg-darkTealElevated/40 border-charcoal/12 dark:border-darkTealBorder hover:bg-white dark:hover:bg-darkTealElevated/80 hover:border-darkTeal/40'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className={`text-xs font-bold truncate ${selected ? 'text-darkTeal dark:text-amber' : 'text-charcoal dark:text-cream'}`}>
                      {m.title}
                    </div>
                    <div className="text-[10px] font-medium text-charcoal/60 dark:text-sage">
                      {formatMeetingDateTime(m.start_time_epoch_ms)}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded-md bg-white dark:bg-darkTealSurface border border-charcoal/12 text-[10px] font-mono font-semibold text-darkTeal dark:text-amber">
                        {formatTimer(m.duration_seconds)}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-md bg-white dark:bg-darkTealSurface border border-charcoal/12 text-[10px] font-semibold text-charcoal/70 dark:text-cream">
                        {getPlatformLabel(m.platform)}
                      </span>
                      <span className="text-[10px] font-mono text-charcoal/50 dark:text-sage truncate">
                        {summarizeSpeakers(m.utterances)} · {m.utterances.length} lines
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    title="Delete meeting"
                    onClick={async (e) => {
                      e.stopPropagation();
                      await safeInvoke('delete_persisted_meeting_cmd', { id: m.id }).catch(() => {});
                      if (currentSession?.id === m.id) setCurrentSession(null);
                      loadPersistedMeetings();
                    }}
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 rounded-lg bg-white dark:bg-darkTealSurface border border-charcoal/15 dark:border-darkTealBorder text-charcoal/50 hover:text-terracotta hover:border-terracotta/50 hover:bg-terracotta/10 cursor-pointer shrink-0 transition-all"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* RIGHT PANE: Calm Document-Style Note, Speakers & Transcript Workspace */}
      <section
        className={`${
          !mobileShowNote ? 'hidden xl:flex' : 'flex'
        } relative flex-1 min-w-0 flex-col bg-white dark:bg-darkTealSurface rounded-2xl border border-charcoal/15 dark:border-darkTealBorder shadow-sm overflow-hidden`}
      >
        <div className="px-5 pt-4 pb-3 border-b border-charcoal/12 dark:border-darkTealBorder bg-stone-50/40 dark:bg-darkTealElevated/20 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setMobileShowNote(false)}
              className="xl:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-darkTealElevated border border-charcoal/15 text-xs font-bold text-darkTeal dark:text-amber cursor-pointer shadow-xs"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Meetings ({pastMeetings.length})</span>
            </button>
            <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-mono font-semibold ${
              isRecording
                ? 'bg-terracotta/10 border-terracotta/30 text-terracotta'
                : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/40 text-emerald-700 dark:text-emerald-300'
            }`}>
              <span className={`w-2 h-2 rounded-full ${isRecording ? 'bg-terracotta animate-pulse' : 'bg-emerald-600'}`} />
              <span>{isRecording ? `Recording · ${formatTimer(durationSecs)}` : 'Dual-Stream Audio Ready'}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setAskOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[11px] font-bold shadow-xs cursor-pointer transition-all active:scale-[0.97] ${
                  askOpen
                    ? 'bg-darkTeal text-white border-darkTeal'
                    : 'bg-white dark:bg-darkTealElevated border-charcoal/20 text-darkTeal dark:text-cream hover:border-darkTeal hover:bg-darkTeal/5'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Ask</span>
              </button>
              <button
                type="button"
                onClick={handleTranscribeFile}
                disabled={isTranscribingFile}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-darkTealElevated hover:border-darkTeal hover:bg-darkTeal/5 border border-charcoal/20 text-[11px] font-bold text-charcoal dark:text-cream shadow-xs cursor-pointer transition-all active:scale-[0.97] disabled:opacity-50"
              >
                <FileAudio className="w-3.5 h-3.5 text-darkTeal dark:text-amber" />
                <span>{isTranscribingFile ? 'Transcribing...' : 'Import'}</span>
              </button>
              {currentSession && (
                <>
                  <button
                    type="button"
                    onClick={handleGenerateSummary}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-darkTealElevated hover:border-darkTeal hover:bg-darkTeal/5 border border-charcoal/20 text-[11px] font-bold text-charcoal dark:text-cream shadow-xs cursor-pointer transition-all active:scale-[0.97]"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber" />
                    <span>Summarize</span>
                  </button>
                  <button
                    type="button"
                    title="Export Markdown"
                    onClick={handleExportMarkdown}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-darkTealElevated hover:border-darkTeal hover:bg-darkTeal/5 border border-charcoal/20 text-[11px] font-bold text-charcoal dark:text-cream shadow-xs cursor-pointer transition-all active:scale-[0.97]"
                  >
                    <Download className="w-3.5 h-3.5 text-darkTeal dark:text-amber" />
                  </button>
                </>
              )}
            </div>
          </div>

          <input
            type="text"
            value={meetingTitle}
            onChange={(e) => setMeetingTitle(e.target.value)}
            disabled={isRecording}
            placeholder="Meeting title..."
            className="w-full text-xl sm:text-2xl font-bold text-darkTeal dark:text-cream bg-transparent border border-transparent hover:border-charcoal/15 focus:border-darkTeal focus:bg-white dark:focus:bg-darkTealElevated rounded-lg px-2 py-1 -mx-2 focus:outline-none placeholder:text-charcoal/30 transition-colors"
          />

          {/* Metadata Chips (Date · Speakers · Platform) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-darkTealElevated border border-charcoal/12 text-[11px] font-semibold text-charcoal/80 dark:text-cream shadow-xs whitespace-nowrap">
              <Calendar className="w-3 h-3 text-darkTeal dark:text-amber" />
              {sessionDateLabel}
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-darkTealElevated border border-charcoal/12 text-[11px] font-semibold text-charcoal/80 dark:text-cream shadow-xs whitespace-nowrap">
              <Users className="w-3 h-3 text-terracotta" />
              {summarizeSpeakers(currentSession?.utterances ?? [])}
            </span>
            <span className="hidden sm:inline-block w-px h-4 bg-charcoal/15 mx-0.5" />
            <div className="flex flex-wrap items-center gap-1">
              {PLATFORMS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={isRecording}
                  onClick={() => setActivePlatform(p.id)}
                  className={`px-2 py-1 rounded-lg border text-[10.5px] font-bold cursor-pointer transition-all whitespace-nowrap ${
                    activePlatform === p.id
                      ? 'bg-darkTeal border-darkTeal text-white shadow-xs'
                      : 'bg-white dark:bg-darkTealElevated border-charcoal/15 text-charcoal/70 dark:text-sage hover:border-darkTeal/50 hover:text-darkTeal'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Single-row 5-tab underline bar (clean, uncluttered, never wraps) */}
          <div className="flex items-center gap-1 border-b border-charcoal/12 dark:border-darkTealBorder -mb-3 overflow-x-auto no-scrollbar">
            {[
              { id: 'transcript', label: 'Transcript', count: currentSession?.utterances.length || 0 },
              { id: 'notes', label: 'Notes', count: 0 },
              { id: 'summary', label: 'Summary', count: 0 },
              { id: 'actions', label: 'Actions', count: currentSession?.summary?.action_items?.length || 0 },
              { id: 'email', label: 'Email', count: 0 },
            ].map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as any)}
                  className={`relative px-3.5 py-2.5 text-xs font-bold whitespace-nowrap transition-colors cursor-pointer flex items-center gap-1.5 ${
                    active
                      ? 'text-darkTeal dark:text-amber'
                      : 'text-charcoal/60 dark:text-sage hover:text-darkTeal dark:hover:text-cream'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.count > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-mono font-bold ${
                        active
                          ? 'bg-darkTeal/12 text-darkTeal dark:bg-amber/20 dark:text-amber'
                          : 'bg-charcoal/8 text-charcoal/60 dark:bg-white/10 dark:text-sage'
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                  {active && (
                    <span className="absolute left-2 right-2 bottom-0 h-[2.5px] rounded-t-full bg-darkTeal dark:bg-amber" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Reading Canvas */}
        <div ref={transcriptContainerRef} className="flex-1 overflow-y-auto p-5 space-y-4">
          {activeTab === 'transcript' && (
            <div className="space-y-3">
              {(currentSession?.utterances.length || 0) > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[160px]">
                    <Search className="w-3.5 h-3.5 text-charcoal/40 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={transcriptQuery}
                      onChange={(e) => setTranscriptQuery(e.target.value)}
                      placeholder="Filter transcript or speaker..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl text-xs bg-stone-50 dark:bg-darkTealElevated border border-charcoal/12 text-charcoal dark:text-cream"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setHighlightsOnly((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                      highlightsOnly
                        ? 'bg-amber/20 border-amber text-charcoal dark:text-amber'
                        : 'bg-stone-50 dark:bg-darkTealElevated border-charcoal/12 text-charcoal dark:text-cream'
                    }`}
                  >
                    <Highlighter className="w-3.5 h-3.5 text-amber" />
                    <span>Key points ({importantCount})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(
                        (currentSession?.utterances ?? [])
                          .map((u) => `[${formatTimer(u.timestamp_offset_secs)}] ${u.speaker}: ${u.text}`)
                          .join('\n'),
                        'transcript'
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-stone-50 dark:bg-darkTealElevated border border-charcoal/12 text-xs font-semibold text-charcoal dark:text-cream cursor-pointer"
                  >
                    {copiedSection === 'transcript' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSection === 'transcript' ? 'Copied' : 'Copy'}</span>
                  </button>
                  {uniqueSpeakers.length > 1 && (
                    <div className="w-full flex flex-wrap items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setSelectedSpeakerFilter('all')}
                        className={`px-2.5 py-1 rounded-lg border text-[10.5px] font-bold cursor-pointer transition-all ${
                          selectedSpeakerFilter === 'all'
                            ? 'bg-darkTeal text-white border-darkTeal'
                            : 'bg-white dark:bg-darkTealElevated text-charcoal/70 dark:text-sage border-charcoal/15 hover:border-darkTeal/50'
                        }`}
                      >
                        All speakers ({currentSession?.utterances.length || 0})
                      </button>
                      {Array.from(new Set(['You', ...uniqueSpeakers, ...customSpeakers])).map((spk) => (
                        <button
                          key={spk}
                          type="button"
                          onClick={() => {
                            if (isRecording) {
                              setLiveSpeaker(spk);
                              liveSpeakerRef.current = spk;
                            } else {
                              setSelectedSpeakerFilter(spk);
                            }
                          }}
                          className={`px-2.5 py-1 rounded-lg border text-[10.5px] font-bold cursor-pointer transition-all ${
                            (isRecording ? liveSpeaker === spk : selectedSpeakerFilter === spk)
                              ? 'bg-terracotta text-white border-terracotta'
                              : 'bg-white dark:bg-darkTealElevated text-charcoal/75 dark:text-cream border-charcoal/15 hover:border-terracotta/50'
                          }`}
                          title={isRecording ? `Active speaker: ${spk} (auto-detected by voice when remote)` : `Filter by ${spk}`}
                        >
                          {spk}
                        </button>
                      ))}
                      {isRecording && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const trimmed = newSpeakerName.trim();
                            if (!trimmed) return;
                            setCustomSpeakers((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
                            setLiveSpeaker(trimmed);
                            liveSpeakerRef.current = trimmed;
                            setNewSpeakerName('');
                          }}
                          className="inline-flex items-center gap-1"
                        >
                          <input
                            type="text"
                            value={newSpeakerName}
                            onChange={(e) => setNewSpeakerName(e.target.value)}
                            placeholder="+ Speaker name"
                            className="w-28 px-2 py-0.5 rounded-lg border border-charcoal/15 bg-white dark:bg-darkTealElevated text-[10.5px] text-charcoal dark:text-cream placeholder:text-charcoal/40 focus:outline-none focus:border-darkTeal"
                          />
                          <button
                            type="submit"
                            className="px-2 py-0.5 rounded-lg bg-darkTeal/10 hover:bg-darkTeal/20 text-darkTeal dark:text-cream text-[10.5px] font-bold cursor-pointer"
                          >
                            Add
                          </button>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              )}

              {fileTranscript && (
                <div className="p-4 rounded-xl bg-stone-50 dark:bg-darkTealElevated border border-charcoal/10 text-sm text-charcoal dark:text-cream leading-relaxed whitespace-pre-wrap">
                  {fileTranscript}
                </div>
              )}

              {visibleUtterances.length === 0 ? (
                <div className="py-10 sm:py-14 px-4 max-w-xl mx-auto space-y-6 text-center">
                  <div className="w-14 h-14 rounded-2xl bg-darkTeal/10 dark:bg-darkTealElevated border border-darkTeal/20 flex items-center justify-center mx-auto shadow-2xs">
                    <Mic className={`w-6 h-6 text-darkTeal dark:text-amber ${isRecording ? 'animate-pulse' : ''}`} />
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-lg font-extrabold text-darkTeal dark:text-cream tracking-tight">
                      {isRecording ? 'Listening to you + meeting audio...' : 'Ready to capture your next meeting'}
                    </p>
                    <p className="text-xs text-charcoal/65 dark:text-sage max-w-md mx-auto leading-relaxed">
                      Transcribed and organized privately on your device with speaker labels, highlighted decisions, and action items — no bot joins your call.
                    </p>
                  </div>
                  {!isRecording && (
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={handleStartMeeting}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-darkTeal hover:bg-[#0D6E67] text-white text-xs font-bold shadow-sm cursor-pointer transition-all active:scale-[0.98]"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>Start recording</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleTranscribeFile}
                        disabled={isTranscribingFile}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white dark:bg-darkTealElevated border border-charcoal/20 hover:border-darkTeal text-darkTeal dark:text-cream text-xs font-bold shadow-2xs cursor-pointer transition-all active:scale-[0.98] disabled:opacity-50"
                      >
                        <FileAudio className="w-3.5 h-3.5" />
                        <span>{isTranscribingFile ? 'Transcribing...' : 'Import audio file'}</span>
                      </button>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 pt-2 text-[11px] font-medium text-charcoal/55 dark:text-sage">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-darkTeal" />
                      Dual-stream audio
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-terracotta" />
                      Editable speaker labels
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber" />
                      Auto decisions & tasks
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5 max-w-3xl">
                  {visibleUtterances.map((u) => {
                    const important = isImportantUtterance(u.text);
                    const cited = highlightedUttId === u.id;
                    const initials = u.speaker
                      .split(/\s+/)
                      .map((w) => w[0] || '')
                      .join('')
                      .slice(0, 2)
                      .toUpperCase() || '?';
                    return (
                      <div
                        key={u.id}
                        className={`flex gap-3 items-start p-3 rounded-2xl border transition-all ${
                          cited
                            ? 'bg-darkTeal/10 border-darkTeal ring-1 ring-darkTeal/20'
                            : important
                            ? 'bg-amber/10 border-amber/60 border-l-4 border-l-amber'
                            : u.is_user
                            ? 'bg-darkTeal/[0.04] dark:bg-darkTealElevated/50 border-darkTeal/15'
                            : 'bg-white dark:bg-darkTealElevated/30 border-charcoal/12'
                        }`}
                      >
                        <div
                          className={`w-8 h-8 rounded-xl text-[11px] font-extrabold flex items-center justify-center shrink-0 border ${
                            u.is_user
                              ? 'bg-darkTeal text-white border-darkTeal'
                              : 'bg-terracotta/15 text-terracotta border-terracotta/30'
                          }`}
                        >
                          {initials}
                        </div>
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              defaultValue={u.speaker}
                              title="Click to rename speaker"
                              onBlur={(e) => {
                                const next = e.target.value.trim();
                                if (next && next !== u.speaker) {
                                  handleReassignUtteranceSpeaker(u.id, next);
                                }
                              }}
                              className={`text-xs font-bold px-2 py-0.5 rounded-lg border bg-white/80 dark:bg-darkTealSurface focus:outline-none focus:border-darkTeal w-32 ${
                                u.is_user
                                  ? 'text-darkTeal dark:text-amber border-darkTeal/20'
                                  : 'text-terracotta border-terracotta/25'
                              }`}
                            />
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-stone-100 dark:bg-darkTealSurface border border-charcoal/10 text-charcoal/55 dark:text-sage">
                              {formatTimer(u.timestamp_offset_secs)}
                            </span>
                            {important && (
                              <span className="text-[9.5px] font-mono font-bold uppercase px-2 py-0.5 rounded-full bg-amber/25 border border-amber/40 text-charcoal dark:text-amber">
                                ★ Key point
                              </span>
                            )}
                          </div>
                          <p className="text-[13.5px] text-charcoal/90 dark:text-cream leading-relaxed select-text">{u.text}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'notes' && (
            <textarea
              value={myNotes}
              onChange={(e) => handleNotesChange(e.target.value)}
              placeholder="Write your own notes here while the meeting runs..."
              className="w-full min-h-[340px] p-4 rounded-2xl bg-stone-50/70 dark:bg-darkTealElevated/40 border border-charcoal/15 dark:border-darkTealBorder focus:border-darkTeal focus:bg-white text-sm text-charcoal dark:text-cream leading-relaxed focus:outline-none resize-y max-w-3xl transition-colors"
            />
          )}

          {activeTab === 'summary' && (
            <div className="space-y-4 max-w-3xl">
              {currentSession?.summary ? (
                <>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy(
                          [
                            'Executive Summary:',
                            ...currentSession.summary!.executive_summary.map((i) => `- ${i}`),
                            '',
                            'Key Decisions:',
                            ...currentSession.summary!.key_decisions.map((d) => `- ${d}`),
                          ].join('\n'),
                          'summary'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-darkTealElevated border border-charcoal/20 text-xs font-bold text-darkTeal dark:text-cream shadow-2xs cursor-pointer hover:border-darkTeal"
                    >
                      {copiedSection === 'summary' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedSection === 'summary' ? 'Copied summary' : 'Copy Summary'}</span>
                    </button>
                  </div>
                  <div className="p-4 rounded-2xl bg-stone-50/80 dark:bg-darkTealElevated/50 border border-charcoal/15 dark:border-darkTealBorder space-y-2.5">
                    <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-darkTeal dark:text-amber">
                      Executive Summary
                    </h3>
                    <ul className="space-y-2 text-sm text-charcoal/90 dark:text-cream leading-relaxed list-disc pl-5">
                      {currentSession.summary.executive_summary.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  {currentSession.summary.key_decisions.length > 0 && (
                    <div className="p-4 rounded-2xl bg-amber/10 border border-amber/40 space-y-2.5">
                      <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-charcoal dark:text-amber">
                        ★ Key Decisions
                      </h3>
                      <ul className="space-y-1.5 text-sm text-charcoal/90 dark:text-cream list-disc pl-5">
                        {currentSession.summary.key_decisions.map((d, idx) => (
                          <li key={idx}>{d}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              ) : (
                <div className="py-12 px-4 rounded-2xl border border-dashed border-charcoal/20 bg-stone-50/50 text-center space-y-2">
                  <Sparkles className="w-6 h-6 text-amber mx-auto" />
                  <p className="text-xs font-semibold text-charcoal/70 dark:text-sage">
                    Stop recording or click <strong>Summarize</strong> to synthesize notes from this meeting.
                  </p>
                </div>
              )}
            </div>
          )}

          {activeTab === 'actions' && (
            <div className="space-y-3 max-w-3xl">
              {taskError && (
                <div className="text-xs text-terracotta bg-terracotta/10 border border-terracotta/25 rounded-xl px-3 py-2">
                  {taskError}
                </div>
              )}
              {currentSession?.summary?.action_items?.length ? (
                currentSession.summary.action_items.map((act) => {
                  const stableId = `meeting-act-${currentSession.id}-${act.id}`;
                  const isHigh = act.priority.toLowerCase() === 'high';
                  return (
                    <div
                      key={act.id}
                      className="p-4 rounded-2xl bg-white dark:bg-darkTealElevated border border-charcoal/15 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-extrabold text-darkTeal dark:text-cream">
                            {act.assignee || 'Unassigned'}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              isHigh
                                ? 'bg-terracotta/15 text-terracotta border-terracotta/30'
                                : 'bg-amber/20 text-charcoal dark:text-amber border-amber/40'
                            }`}
                          >
                            {act.priority}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-stone-100 dark:bg-darkTealSurface text-charcoal/70 dark:text-sage border border-charcoal/10">
                            Due: {act.deadline}
                          </span>
                        </div>
                        <p className="text-sm text-charcoal/90 dark:text-cream leading-snug">{act.task}</p>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          setTaskError(null);
                          try {
                            await upsertTaskInSqlite({
                              id: stableId,
                              title: act.assignee ? `[${act.assignee}] ${act.task}` : act.task,
                              entity_type: 'task',
                              status: act.is_completed ? 'completed' : 'pending',
                              priority: act.priority.toLowerCase() === 'high' ? 'high' : act.priority.toLowerCase() === 'low' ? 'low' : 'medium',
                              due_date: null,
                              recurrence: 'none',
                              category: 'meeting',
                              amount_minor: null,
                              subtasks_json: '[]',
                              source: 'meeting_action_item',
                              created_at_ms: Date.now(),
                              updated_at_ms: Date.now(),
                              completed_at_ms: null,
                              deleted_at_ms: null,
                            });
                            setSentTaskIds((prev) => ({ ...prev, [stableId]: true }));
                            window.dispatchEvent(new Event('voxquest-utility-updated'));
                          } catch (err) {
                            setTaskError(err instanceof Error ? err.message : String(err));
                          }
                        }}
                        className="shrink-0 px-3 py-1.5 rounded-lg bg-darkTeal text-white text-xs font-bold cursor-pointer hover:bg-[#0D6E67] inline-flex items-center gap-1"
                      >
                        {sentTaskIds[stableId] ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Saved to Tasks</span>
                          </>
                        ) : (
                          <span>+ Send to Tasks</span>
                        )}
                      </button>
                    </div>
                  );
                })
              ) : (
                <p className="text-xs text-charcoal/50 dark:text-sage italic py-10 text-center">
                  No action items synthesized yet.
                </p>
              )}
            </div>
          )}

          {activeTab === 'email' && (
            <div className="space-y-3 max-w-3xl">
              {currentSession?.summary?.follow_up_email ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleCopy(currentSession.summary!.follow_up_email, 'email')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-100 dark:bg-darkTealElevated text-xs font-semibold text-darkTeal dark:text-amber cursor-pointer"
                  >
                    {copiedSection === 'email' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSection === 'email' ? 'Copied' : 'Copy Follow-up'}</span>
                  </button>
                  <div className="p-4 rounded-xl bg-stone-50 dark:bg-darkTealElevated text-sm font-mono text-charcoal/90 dark:text-cream whitespace-pre-wrap leading-relaxed">
                    {currentSession.summary.follow_up_email}
                  </div>
                </>
              ) : (
                <p className="text-xs text-charcoal/50 dark:text-sage italic py-10 text-center">
                  Summarize the meeting to draft a follow-up email.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Floating Ask Popover with Cited Moments */}
        {askOpen && (
          <div className="absolute right-4 bottom-4 z-20 w-[min(92%,380px)] rounded-2xl bg-white dark:bg-[#1E1E22] border border-charcoal/15 dark:border-white/15 shadow-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-darkTeal dark:text-cream truncate">
                {askSubmittedQuery || `Ask ${meetingTitle}`}
              </span>
              <button
                type="button"
                onClick={() => setAskOpen(false)}
                className="p-1 rounded-lg hover:bg-stone-100 dark:hover:bg-white/10 text-charcoal/60 dark:text-cream/60 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {askResults !== null && (
              <div className="space-y-2 max-h-48 overflow-y-auto text-sm">
                {askResults.length === 0 ? (
                  <p className="text-xs text-charcoal/50 dark:text-sage italic">
                    No matching moments found in this meeting.
                  </p>
                ) : (
                  askResults.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => {
                        setActiveTab('transcript');
                        setHighlightsOnly(false);
                        setHighlightedUttId(u.id);
                      }}
                      className="block w-full text-left text-charcoal/90 dark:text-cream hover:bg-stone-50 dark:hover:bg-white/5 rounded-lg p-1.5 cursor-pointer"
                    >
                      <span className="underline decoration-dotted underline-offset-4">
                        {u.text}
                      </span>
                      <span className="block text-[10px] font-mono text-charcoal/45 dark:text-sage mt-0.5">
                        [{formatTimer(u.timestamp_offset_secs)}] {u.speaker}
                      </span>
                    </button>
                  ))
                )}
                {askResults.length > 0 && (
                  <div className="flex items-center justify-between pt-2 border-t border-charcoal/10 text-[10px] font-mono text-charcoal/50 dark:text-sage">
                    <button
                      type="button"
                      onClick={() => handleCopy(askResults.map((r) => r.text).join(' '), 'ask')}
                      className="inline-flex items-center gap-1 hover:text-darkTeal cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>{copiedSection === 'ask' ? 'Copied' : 'Copy'}</span>
                    </button>
                    <span>Searched {currentSession?.title || meetingTitle}</span>
                  </div>
                )}
              </div>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                value={askQuery}
                onChange={(e) => setAskQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && runAsk()}
                placeholder="When are we launching? Who owns..."
                className="flex-1 px-3 py-1.5 rounded-xl text-xs bg-stone-50 dark:bg-white/10 border border-charcoal/12 text-charcoal dark:text-cream focus:outline-none focus:border-darkTeal"
              />
              <button
                type="button"
                onClick={runAsk}
                className="px-3 py-1.5 rounded-xl bg-darkTeal text-white text-xs font-bold cursor-pointer hover:bg-[#0D6E67]"
              >
                Ask
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
