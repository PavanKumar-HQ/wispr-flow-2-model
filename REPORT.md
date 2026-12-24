# VoxQuest Competitive Matrix

| Competitor | Platforms | Core Capabilities | Evidence / Notes | Limitations | Relevance to VoxQuest |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Wispr Flow** | macOS, Windows, iOS | Context-aware transcription, personal dictionary, auto-corrections, snippets, writing styles, dev terminology, meeting notes | Official product workflow | Requires internet connection (cloud ASR + LLM rewrite) | Benchmark for polish, speed, and zero-gimmick UX; VoxQuest must match its accuracy **offline** |
| **Spokenly** | macOS, iOS, Windows, Linux | Local model choices, custom modes, model comparisons, offline privacy controls, correction/formatting workflows | Official docs | Complex mode configuration | Benchmark for local model choice & offline privacy |
| **Superwhisper** | macOS, iOS | Custom modes, task-specific instructions, multiple language/voice models, app-specific workflows, file transcription | Official docs | Can feel settings-heavy | Shows value of app-specific modes without cluttering UI |
| **Aqua Voice** | macOS, Windows | Dictionary, replacements, custom instructions, screen-context awareness, real-time dictation, voice editing, meetings | Official docs | Cloud dictation requires internet | Benchmark for real-time context handling & voice editing |
| **Handy** | macOS, Windows, Linux | Open-source offline dictation, configurable shortcuts, local Whisper / Parakeet options | GitHub / OSS | Minimal personalization & meeting workflows | Baseline for local-first reliability; VoxQuest differentiates via self-learning & meetings |

## Strategic Differentiation
VoxQuest will not compete on a longer feature checklist. It will differentiate on:
1. **Reliable local-first speech** (zero silent cloud fallback, zero mandatory account).
2. **Correction-driven personalization** (safe self-learning that never breaks common words).
3. **Developer & technical precision** (preserving identifiers, filenames, and terminal commands).
4. **Transparent local context & meeting workflows**.


---

# VoxQuest Platform & Product Specification

## 1. Non-Negotiable Offline & Privacy Contract
- Once the user downloads a local model, VoxQuest **must transcribe offline**.
- **No silent cloud fallback**, no mandatory account for recognition, and no sending voice recordings off-device to train models.

## 2. Platform Capability Matrix
| Capability | macOS (Primary) | Windows | Linux | Android | iOS |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Offline Dictation** | Core (`whisper.cpp` Metal) | Core | Core | Core (`whisper.cpp` / `sherpa-onnx`) | Core (within extension/API limits) |
| **Global Text Insertion** | Accessibility + Paste (`safety_service.rs`) | Native UIA / SendInput | Wayland / X11 adapters | Custom IME (`InputMethodService`) | Custom Keyboard Extension + Companion App |
| **Local Model Management** | Core (`model_manager.rs`) | Core | Core | Device-aware quantized sizes | Device-aware quantized sizes |
| **Correction Learning** | Local SQLite (`history_service.rs`) | Local SQLite | Local SQLite | Local SQLite | Local SQLite (App Group shared) |
| **Technical Context** | Explicit, user-controlled | Explicit, user-controlled | Explicit, user-controlled | Explicit, user-controlled | Explicit, user-controlled |
| **Meeting Recording** | Mic + ScreenCaptureKit audio-only loopback | WASAPI loopback + Mic | PipeWire / PulseAudio | Foreground service + Mic limits | Supported recording APIs + explicit permissions |
| **Speaker Diarization** | Local pipeline (Mic = You, Loopback = Others) | Local pipeline | Local pipeline | Hardware-aware pipeline | Hardware-aware pipeline |
| **Cross-Device Sync** | Optional | Optional | Optional | Optional | Optional |

## 3. Shared Core vs. Platform Adapters
- **Shared Core (Rust)**: `session_state.rs`, `formatter.rs`, `history_service.rs` (SQLite), `settings_service.rs`, `personalization_service.rs`, `meeting_service.rs`, and an `AsrEngine` trait.
- **Platform Adapters**: Audio capture (`cpal` / ScreenCaptureKit / Android AudioRecord / AVAudioEngine), hardware acceleration (Metal / Vulkan / NNAPI / CoreML), and text insertion (AX/CGEvent / IME / Keyboard Extension).


---

# VoxQuest Implementation Audit

Audit of the current repository checkout (`main` branch). Features are classified strictly by observed code and verification evidence.

| Area | Feature | Status | Code Reference | Evidence / Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Core Dictation** | Session lifecycle & max-duration watchdog | **Verified Working** | `src-tauri/src/session_state.rs`, `src-tauri/src/commands.rs` | `should_watchdog_auto_stop` tested; default raised to `1800s` (30m) |
| **Core Dictation** | Audio capture & noise/silence isolation | **Verified Working** | `src-tauri/src/audio_service.rs` | `cpal` capture, 16kHz resampling, HPF, `trim_audio_silence` |
| **Core Dictation** | Local Whisper inference + Metal + Idle Auto-Unload | **Verified Working** | `src-tauri/src/whisper_service.rs`, `src-tauri/src/lib.rs` | `BeamSearch (beam_size: 2)`, `unload_if_idle(300)` |
| **Core Dictation** | Global text insertion (`Cmd+V` + `original_destination`) | **Verified Working** (requires macOS Accessibility) | `src-tauri/src/safety_service.rs` | Restores original app focus; Accessibility prompt capped to once/session |
| **Recognition** | Fast Indian English & proper noun accuracy | **Partially Working** | `src-tauri/src/commands.rs`, `~/Library/Application Support/VoxQuest/settings.json` | Active model is `whisper-base-en-q5_1` (57 MB); needs `distil-whisper-small-en` / `large-v3-turbo` benchmark |
| **Personalization** | Personal dictionary & correction learning | **Partially Working** | `src-tauri/src/history_service.rs`, `src-tauri/src/personalization_service.rs` | `initial_prompt` biasing exists; deterministic safe post-rewrite not yet wired |
| **Formatting** | Spoken punctuation & ordinal/bullet lists | **Verified Working** | `src-tauri/src/formatter.rs` | `format_spoken_lists` tested (`cargo test format_spoken_lists` passed) |
| **Wake Word** | Hands-free wake word (`"Hey Vox"`) | **Partially Working** | `src-tauri/src/wake_word_service.rs` | Fixed model auto-load & mic selection; needs live user-device verification |
| **Meetings** | Live chunked transcription & dynamic summary | **Verified Working** | `src-tauri/src/meeting_service.rs`, `src/components/MeetingAssistantTab.tsx` | `test_meeting_lifecycle_and_summary` passed; live 4.5s chunking + copy transcript |
| **Meetings** | Automatic "You" vs "Other Speakers" separation | **Missing** | `src-tauri/src/audio_service.rs`, `src/components/MeetingAssistantTab.tsx` | Single mic stream only; requires macOS ScreenCaptureKit audio loopback |
| **Product Quality** | Gimmick/mock cleanup | **Verified Working** | `src/App.tsx`, `src/components/MeetingAssistantTab.tsx` | Removed `Quests & Badges` tab and hardcoded meeting fallback summaries |
| **Mobile** | Android IME & iOS Keyboard Extension | **Missing** | `src/components/MobileModeTab.tsx` | UI/sandbox only; native Android/iOS targets not yet built |


---

# VoxQuest Gap & Roadmap

## Prioritized Execution Order

### Phase 1 — Live Action Card & Risk-Tiered Verified Actions (Completed)
- **Direction locked:** Option A — Accessibility-first, local-first, zero continuous screen streaming, speech engine kept isolated.
- **What was implemented:**
  - Extended `src-tauri/src/typed_action_engine.rs` with explicit `RiskTier` (`auto`, `preview`, `confirm`, `restricted`), `PlannedAction::risk_tier(&self)`, and `PlannedAction::requires_confirmation(&self)`.
    - `auto`: `OpenApplication`, `FindFile`
    - `preview`: `CreateTask`, `CreateReminder`, `CreateMeeting`, `RescheduleMeeting`, `ClarificationRequired`
    - `confirm`: `CancelMeeting`
    - `restricted`: `Unsupported`
  - Added `src/components/LiveActionCard.tsx` — a compact, zero-idle-cost execution status card displaying real stages (`Understanding → Running → Verified / Failed`), risk-tier badge, and **Confirm / Cancel** controls for `awaiting_confirmation` actions.
  - Added unit test `test_phase1_risk_tier_classification` verifying risk-tier mapping and confirmation policy.
- **Also completed in this cycle:**
  - Unified `Home`, `Utilities`, `FloatingPill`, and `VoxBot` on a single `nowPlaying.is_playing` state using exact YouTube `video.paused` reporting (`a110ce4`, `82086fa`).
  - Added macOS 14.2+ CoreAudio per-process audio source detection (`WhatsApp`, `Safari`, `Brave`, `Chrome`, `Discord`, `Zoom`, `VLC`, `QuickTime`) without Screen Recording permission (`5bdab35`).
  - Added auto-pause / auto-resume during dictation with native macOS hardware media-key fallback (`0eac9ed`).
  - Cleared stale Now Playing cards immediately when a YouTube tab or media player closes (`21bd7e3`).
  - Throttled background `osascript` media probing to `4.5s` to reduce CPU/heat on MacBook Air (`5314fa6`).
- **Verification:**
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib typed_action_engine`: **8 passed; 0 failed** (`0.06s`)
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib whisper_service`: **4 passed; 0 failed** (`0.01s`)
  - `pnpm build`: exit 0
- **Next step (Phase 2):** Completed below.

### Phase 2 — Live Action Integration, Verified Execution & macOS `AXUIElement` Adapter (Completed)
- **Baseline audit findings (actual checkout vs previous report):**
  - `src/components/LiveActionCard.tsx` existed after Phase 1 but was **unwired** (not imported anywhere).
  - `src-tauri/src/store_service.rs` already persisted `action_executions` with `idempotency_key`, `risk_level`, `status`, `result_message`, and `error_message` (no schema migration required).
  - No macOS `AXUIElement` skill adapter existed yet; `safety_service.rs` only handled `AXIsProcessTrusted()` and text insertion.
- **What was implemented:**
  - **Real IPC/Event Integration (`src-tauri/src/commands.rs`, `src/components/LiveActionCard.tsx`, `src/App.tsx`):**
    - `execute_typed_action_cmd`, `confirm_pending_action_cmd`, and `press_accessibility_control_cmd` now emit real, monotonically sequenced `live-action-update` events (`executionId`, `seq`, `actionType`, `stage`, `riskTier`, `message`, `verified`) to main, `floating-indicator`, and `desktop-companion` windows — always **outside** the `conversation_ctx` mutex lock.
    - Added `applyLiveActionEvent()` pure reducer guard + `useLiveActionEvents()` hook in `src/components/LiveActionCard.tsx` to reject stale/out-of-order events, prevent unrelated finished actions from clobbering an active confirmation card, distinguish **Verified** vs **Done (Unverified)**, and clean up listeners on unmount.
    - Mounted `<LiveActionCard />` in `src/App.tsx` wired to `confirm_pending_action_cmd` (renders nothing when idle — zero idle GPU/CPU cost).
  - **Scoped macOS Accessibility Adapter (`src-tauri/src/accessibility_skill.rs`, registered in `src-tauri/src/lib.rs`):**
    - Checks real `AXIsProcessTrusted()` permission before every operation.
    - `inspect_accessibility_context_cmd`: reads frontmost app title, focused window title, focused role, and bounded selected text (`<= 500` chars) where permitted.
    - `press_accessibility_control_cmd`: locates controls in the focused window matching allowlisted roles (`AXButton`, `AXTab`, `AXRadioButton`, `AXMenuButton`), enforces an **unambiguous single match** (returns `AmbiguousTarget` when multiple match), calls `AXPress`, and truthfully reports `SucceededUnverified` (since post-action UI change is not independently verified).
    - Zero screenshots, zero cloud calls, zero AppleScript/shell fallback.
    - Unit tests cover unique match, ambiguous target rejection, unsupported role rejection, empty/missing labels, and permission-denied remediation message.
  - **Media Detection Hardening (`src-tauri/src/media_commands.rs`, `src/components/capsule/MediaWidget.tsx`):**
    - Replaced the leaky CoreAudio process blocklist with a **strict allowlist** of real media/video/call apps (`WhatsApp`, `Spotify`, `Apple Music`, `Podcasts`, `VLC`, `IINA`, `QuickTime`, `Telegram`, `Discord`, `Zoom`, `Teams`, `Safari`, `Brave`, `Chrome`, `Arc`, `Firefox`) so IDEs (`Antigravity IDE`, `VS Code`, `Cursor`) and macOS daemons (`corespeechd`, etc.) can never trigger a false `Now Playing` card.
    - Bound `NowPlayingBanner` `isPlaying` strictly to `Boolean(nowPlaying?.is_playing)` so the `NOW PLAYING` badge never lights up when nothing is playing.
- **Speech Recognition & Performance Gate (Honest Status):**
  - Automated regression suite passed (`whisper_service`, `audio_service`, `formatter`, `history_service`, `context_engine`, `store_service`, `typed_action_engine`, `accessibility_skill`: **59 passed; 0 failed**, `0.44s`).
  - Short single-word silence padding (`>= 1.25s`, `+200ms` each side) and `150ms` minimum duration floor are active (`3e30e2c`).
  - Active default model in `~/Library/Application Support/VoxQuest/settings.json` is still `whisper-base-en-q5_1` (57 MB), while `ggml-small.en-q5_1.bin` (181 MB) and `ggml-distil-small.en.bin` (321 MB) are already downloaded locally.
  - **Open Release Gate:** Real-world Indian English / fast-speech / proper-noun WER & CER benchmarking remains **blocked** because the authorized local audio evaluation corpus (`local_eval_corpus/`) is not yet populated. No fabricated WER/CER figures are claimed.
- **Manual macOS Checks Remaining:**
  1. Confirm `Antigravity IDE` and system sounds never show a `Now Playing` card.
  2. Start dictation during music playback and verify auto-pause/resume and responsiveness.
  3. Trigger a `CancelMeeting` confirmation and verify `LiveActionCard` shows `Needs Confirmation` with `Cancel` / `Confirm`.
  4. Test `inspect_accessibility_context_cmd` / `press_accessibility_control_cmd` both with Accessibility granted and denied.
  5. Switch to `small.en` or `distil-small.en` in **Models** to evaluate expressive/fast speech accuracy.

### Layer 1 & Layer 2 — Vocabulary, Names & Correction Learning (Hardened)
- **Bug found & fixed in `src/components/HomeTab.tsx`:** Clicking **Teach** on a multi-word dictation previously saved the entire sentence into `personal_vocabulary` instead of the changed word/name. Now `handleSaveTeach` calls `propose_correction_rules(originalText, correctedText)` (`extract_correction_candidates`) first and stores the clean word-level pairs (`original_span` → `preferred_span`, e.g., `satvik` → `Sathvik`), keeping Whisper's `initial_prompt` bounded and preserving `original_text` immutably.
- **End-to-end regression test added (`test_layer1_say_it_once_fix_it_once_sathvik_flow` in `src-tauri/src/history_service.rs`):** Verifies word-level candidate extraction, `personal_vocabulary` persistence, immutable `original_text`, bounded Whisper `initial_prompt` inclusion, boundary-safe rewrite (`satvik` → `Sathvik` without corrupting `satviks`), and full reversal on disable.
- **Verification:** `cargo test --manifest-path src-tauri/Cargo.toml --lib -- history_service personalization_service whisper_service audio_service formatter context_engine typed_action_engine accessibility_skill store_service` (**68 passed; 0 failed**, `0.46s`) + `pnpm build` (exit 0, `567ms`).

### Smart Dictation & Reliability Additions (Items 2, 3, 5, 6)
- **2. Smart Spoken Lists & Formatting (`src-tauri/src/formatter.rs`):** Added Pattern D (`"next point"`) to `format_spoken_lists` so spoken `"next point ..."` transitions cleanly into bullet points alongside `"point one/two"`, `"bullet point"`, and `"first/second"`, with auto-capitalization preserved.
- **3. Writing Modes on Dictation (`src/components/HomeTab.tsx`, `src/App.tsx`, `src/types.ts`):** Added a 1-click **Writing Mode** pill switcher (`Verbatim`, `Clean`, `Email`, `Notes`) inside the Home hero card wired to `settings.enhancement_default_mode`.
- **5. Voice Snippets & Macros (`src-tauri/src/action_engine.rs`):** Extended `try_expand_dynamic_snippet` with `"project update"` / `"status update"` structured template expansion alongside existing `"standup"`, `"zoom"`, `"calendly"`, and `"signature"` macros.
- **6. Reliability & Diagnostics Mini-Panel (`src/components/SettingsTab.tsx`):** Added an on-demand **Reliability & Diagnostics** card in Settings showing `Active Model`, `Microphone` readiness and device count, `Accessibility` permission status, and `Focused App (AX)` via `inspect_accessibility_context_cmd`, with a `Run Check` button (runs on mount and on click; zero background polling).
- **Verification:** `cargo test --manifest-path src-tauri/Cargo.toml --lib -- formatter action_engine history_service personalization_service whisper_service audio_service context_engine typed_action_engine accessibility_skill store_service` (**79 passed; 0 failed; 101 filtered out**, `3.51s`) + `pnpm build` (`tsc && vite build`, exit 0).

### Stage 1 — Recognition Benchmark & Model Upgrade (macOS)
- **Gap**: `whisper-base-en-q5_1` (57 MB) mishears fast Indian English and proper nouns (*"Zerodha"*, *"Varsity"*).
- **Action**: Benchmark `whisper-base-en-q5_1` vs `distil-whisper-small-en` vs `whisper-large-v3-turbo` on identical Indian English & technical audio clips (WER, latency, RAM, battery).
- **Release Gate**: Measurable WER improvement on Indian English & technical terms with `< 1.0s` median latency on Apple Silicon.

### Stage 2 — Shared Core & Safe Self-Learning
- **Gap**: Corrections are not yet safely auto-rewriting unambiguous mishearings without risking common words (`"time"` vs `"Tim"`).
- **Action**:
  1. Define a clean `AsrEngine` trait in Rust decoupling `whisper_service.rs` from `commands.rs`.
  2. Add common-word-guarded `(misheard -> corrected)` post-Whisper rewrite + automatic `initial_prompt` promotion.
- **Release Gate**: Unit tests proving `"zero the" -> "Zerodha"` succeeds while `"what time is it"` never becomes `"what Tim is it"`.

### Stage 3 — Dual-Stream Meeting Capture (macOS)
- **Gap**: Single mic stream cannot separate `You` vs `Other Participants`.
- **Action**: Add macOS `ScreenCaptureKit` audio-only loopback stream (`Participant`) alongside mic stream (`You`), active only during meetings.
- **Release Gate**: Verified separate `You` and `Participant` utterances in a live call with headphones.

### Stage 4 — Mobile Feasibility Prototypes (Android & iOS)
- **Gap**: No native mobile builds yet.
- **Action**: Prototype Android `InputMethodService` + `whisper.cpp` / `sherpa-onnx` (`Qwen3-ASR 0.6B`), and iOS Companion App + Keyboard Extension.
- **Release Gate**: Verified offline dictation on physical Android and iOS devices within thermal/battery limits.



---

# Addendum: Engineering Corrections, Expanded Benchmark & P0–P6 Execution Rules

## 1. Required Corrections Before Implementation
- **Self-learning is NOT global find-and-replace**: Never apply blind single-correction rewrites (e.g. `"zero the" -> "Zerodha"`) to arbitrary speech. Learn approved vocabulary, use supported model hints, and apply deterministic corrections only when context is unambiguous — protecting common words, negations, numbers, and technical identifiers.
- **Latency & Resource Gates**: Measure **median and p95 latency**, real-time factor (RTF), cold vs. warm model startup, memory, and energy over repeated runs per device tier.
- **Separate Audio Streams != Guaranteed Speaker Identity**: On macOS, `ScreenCaptureKit` system audio + microphone can still contain acoustic leakage or routing overlap; never auto-label `"You"` and `"Others"` without validation.
- **iOS Keyboard Feasibility**: Without Full Access, an iOS custom keyboard has no microphone access; even with Full Access, extension memory/execution limits apply. Treat iOS keyboard + companion app as a feasibility prototype.

## 2. Expanded Model Benchmark Candidates
Compare identical audio files and reference transcripts, keeping **raw model output separate from formatted output**, reporting WER, CER, technical-term accuracy, omissions, repetitions, silence hallucinations, median/p95 latency, memory, and energy:
1. Currently installed `whisper-base-en-q5_1` quantization
2. `Whisper Small` or `Distil-Whisper Small` (after verifying checkpoint, language support, and runtime)
3. `Whisper Large-v3 Turbo` (measuring resource footprint before any default change)
4. `Qwen3-ASR 0.6B` and `1.7B` (validated on target device)
5. Compact low-memory / Android-appropriate alternative (e.g., `Moonshine` / `Whisper Tiny`)

## 3. Approved Implementation Sequence (P0–P6)
| Priority | Workstream | Completion Condition |
| :--- | :--- | :--- |
| **P0** | Verify current repository & test claims | Reproducible audit with source references and test output |
| **P1** | Build recognition benchmark | Same audio, reference transcripts, and metrics for all candidates |
| **P2** | Select local ASR abstraction | Model loading, inference, cancellation, errors, and resource reporting tested |
| **P3** | Improve correction learning | Approved vocabulary, safe contextual application, reversibility, regression tests |
| **P4** | Fix core dictation reliability | Exactly-once finalization and insertion, with safe recovery |
| **P5** | Prototype meeting capture | Validated audio capture, timestamps, and diarization with explicit uncertainty |
| **P6** | Validate other platforms | Physical-device tests and packaged builds for each supported OS |

## 4. Explicit Prohibitions for Next Tasks
- No replacing the current model before benchmark results exist.
- No automatic correction rules that rewrite ordinary words from a single correction.
- No simulated meeting speakers or fake accuracy statistics.
- No claiming Android, iOS, Windows, or Linux support from shared Rust code alone.
- No cloud inference, transcript telemetry, or silent network fallback.
- No installer creation, DMG mounting, login-item configuration, or startup changes during this phase.
- No broad architectural rewrite before P0 audit and P1 benchmark are complete.

---

# VoxQuest P1.1 Recognition Benchmark Report

- **Hardware / OS**: Apple M4, 16 GB RAM, macOS 27.2.1
- **Runtime / Decoding**: `whisper-rs` (`whisper.cpp` Metal GPU), `BeamSearch { beam_size: 2, patience: -1.0 }`, `no_speech_thold: 0.65`, `logprob_thold: -1.20`
- **Reproducible Command**: `cd src-tauri && cargo test noisy_speech_benchmark -- --nocapture`
- **Machine-Readable Results**: `p1_1_benchmark_results.json`

## Measured Results (10 Warm Runs, 4 Silence/Noise Conditions)
| Model | Status | Size | Cold Load | Median (3s) | P95 (3s) | RTF | Silence Hallucinations |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `ggml-base.en-q5_1.bin` | Measured | 57.0 MB | 57 ms | 94 ms | 99 ms | 0.031 | 3/4 (75%) |
| `distil-whisper-small-en` | Pending (not installed) | — | — | — | — | — | — |
| `whisper-small-en-q5_1` | Pending (not installed) | — | — | — | — | — | — |
| `whisper-large-v3-turbo` | Pending (not installed) | — | — | — | — | — | — |
| `qwen3-asr-0.6b` / `1.7b` | Pending (not installed) | — | — | — | — | — | — |

## Limitations & Next Steps
- **Audio Corpus**: Current automated tests use synthetic 16 kHz signals + silence/low-energy noise; real recorded Indian English & technical-term WAVs should be added locally (out of git) for true WER/CER comparison.
- **Key Finding**: `ggml-base.en-q5_1.bin` is fast (`RTF 0.031`) but hallucinated on `3/4` silence/low-noise buffers (`" you"` / `"Thank you."`), confirming the need for a real VAD gate and larger candidate evaluation.


---

## P1.2 — Silence Safety & Real-Speech Evaluation
- **Root Cause**: `WhisperEngine::transcribe` ran `whisper.cpp` directly on `0.0f32` silence, emitting `" you"` / `"Thank you."`.
- **Fix**: Added conservative `evaluate_speech_gate` (`rms >= 0.0004 || peak >= 0.0025`) in `audio_service.rs` + `whisper_service.rs`.
- **Results**: `cargo test noisy_speech_benchmark -- --nocapture` -> **8 passed; 0 failed**; silence hallucinations reduced from **3/4 (75%)** to **0/4 (0%)**; quiet speech false rejections: **0**.


---

## P1.3 — Fake Data Removal & Calendar/Meeting UI Polish
- **Calendar & Reminders (`CalendarClockWidget.tsx`)**: Removed seeded `'Sprint Review & Demo'` fallback, replaced broken `9 : 0` number inputs with native `<input type="time">`, and filtered deadlines to upcoming dates (`>= today`).
- **Meeting Assistant (`MeetingAssistantTab.tsx`)**: Removed `Interactive Meeting Simulator` card, preset fake utterance buttons, and hardcoded fallback summaries; live chunked transcription defaults to neutral `"Speaker"` with inline speaker reassignment and full-transcript copy.
- **Verification**: `npm run build` (`tsc && vite build`) and `cd src-tauri && cargo build` exited with code `0`; `cargo test noisy_speech_benchmark -- --nocapture` passed (`8 passed; 0 failed`).

---

## P1.3 — Real-World Audio Gate Validation
- **Gate Audit & Hardening (`audio_service.rs`)**:
  - `evaluate_speech_gate` uses `20 ms` frames (`sample_rate / 50`), computing per-frame RMS (`>= 0.0004`) and peak (`>= 0.0025`).
  - Added non-finite (`NaN`/`Inf`) rejection (`non_finite_samples`) and required `active_frames >= 2` (`>= 40 ms` speech energy) so isolated single-frame keyboard/mouse clicks are rejected.
- **Test Results (`cargo test noisy_speech_benchmark -- --nocapture`)**: **9 passed; 0 failed** (including `test_p1_3_gate_edge_cases_clicks_clipping_and_nan`).
- **False Acceptance / Rejection**: `0/4 (0%)` silence/hum/click false emissions; `0` false rejections on quiet (`0.015`), paused (`3s silence + 0.5s 0.012`), padded, and clipped speech.
- **Local Corpus Schema (`local_eval_corpus/manifest.json`, gitignored)**: JSON array of `{ "wav_path": "...", "reference_text": "...", "category": "..." }`.

---

## P1.4 — Real-Speech Accuracy Evaluation
- **WAV Parser & Corpus Interface (`noisy_speech_benchmark.rs`, `local_eval_corpus.example.json`)**:
  - Added `parse_wav_pcm16_to_16k_mono` supporting 16-bit PCM WAV (mono/stereo downmix + 16 kHz resampling) with explicit errors for missing files, invalid RIFF/WAVE headers, or unsupported encodings.
  - Private `local_eval_corpus/` remains gitignored; `local_eval_corpus.example.json` documents the schema with placeholders.
- **Test Results (`cargo test noisy_speech_benchmark -- --nocapture`)**: **10 passed; 0 failed**.
- **Real-Speech Status**: **Blocked on corpus** — `local_eval_corpus/manifest.json` is not yet populated with authorized real-speech WAVs, so no real-speech WER/CER scores are claimed or fabricated.

---

## P2 — Local `AsrEngine` Trait Abstraction
- **Trait (`whisper_service.rs`)**: Added `pub trait AsrEngine: Send` (`engine_name`, `is_loaded`, `load_model`, `unload`, `transcribe`) and implemented it for `WhisperEngine`.
- **Verification**: `cd src-tauri && cargo test whisper_service` passed (`1 passed; 0 failed`).

---

## P3 — Safe Self-Learning & Correction History
- **Storage & Schema (`history_service.rs`, `personalization_service.rs`)**:
  - Uses local SQLite (`HistoryService`) with parameterized queries for `raw_transcript` (immutable), `formatted_transcript`, `CorrectionEvent`, and `PersonalVocabularyEntry` (`candidate`, `active`, `disabled`, `rejected`).
- **Conservative Learning Rules**:
  - `extract_correction_candidates` + `is_blacklisted_common_word` + `apply_vocabulary_rules` protect common words, punctuation-only edits, numbers, negations, URLs, file paths, and identifiers; candidates require explicit approval (`active`) before application.
- **Verification**: `cargo test personalization_service` and `cargo test history_service` passed (`4 passed; 0 failed` in `history_service`).
- **Limitation**: Post-Whisper vocabulary rules improve text output after decoding and do not retrain or alter Whisper's acoustic weights.

---

## P2 — Local `AsrEngine` Trait Abstraction
- **Trait (`whisper_service.rs`)**: Added `pub trait AsrEngine: Send` (`engine_name`, `is_loaded`, `load_model`, `unload`, `transcribe`) and implemented it for `WhisperEngine`.
- **Verification**: `cd src-tauri && cargo test whisper_service` passed (`1 passed; 0 failed`).

---

## P3 — Safe Self-Learning & Correction History
- **Storage & Schema (`history_service.rs`, `personalization_service.rs`)**:
  - Uses local SQLite (`HistoryService`) with parameterized queries for `raw_transcript` (immutable), `formatted_transcript`, `CorrectionEvent`, and `PersonalVocabularyEntry` (`candidate`, `active`, `disabled`, `rejected`).
- **Conservative Learning Rules**:
  - `extract_correction_candidates` + `is_blacklisted_common_word` + `apply_vocabulary_rules` protect common words, punctuation-only edits, numbers, negations, URLs, file paths, and identifiers; candidates require explicit approval (`active`) before application.
- **Verification**: `cargo test personalization_service` and `cargo test history_service` passed (`4 passed; 0 failed` in `history_service`).
- **Limitation**: Post-Whisper vocabulary rules improve text output after decoding and do not retrain or alter Whisper's acoustic weights.

---

## P3 Acceptance Audit
- **Implemented & Integration-Tested**:
  - `commands.rs` (`L1848-1850`, `L2487`) and `destination_sync_service.rs` (`L210`) invoke `HistoryService::record_correction_event` using parameterized SQLite queries.
  - `commands.rs` (`L2362`) exposes `restore_record_original_text` (immutable `raw_transcript` preserved).
  - `history_service.rs` (`L1496`) invokes `personalization_service::apply_vocabulary_rules`.
  - `cargo test personalization_service`, `cargo test history_service`, `cargo test whisper_service`, `cargo test noisy_speech_benchmark` (`10 passed; 0 failed`), and `npm run build` all exited with code `0`.
- **Unit-Tested Only**: `AsrEngine` trait contract (`test_p2_asr_engine_trait_contract`), `apply_vocabulary_rules` edge cases.
- **Untested**: Live end-to-end UI click-through on `DictionaryTab.tsx` candidate approval/rejection & real-speech WAV WER/CER (blocked on `local_eval_corpus/`).
- **Known Limitations**: Post-Whisper vocabulary rules do not retrain Whisper acoustic weights.

---

## P4 — Core Dictation Reliability
- **Verified Mechanisms**:
  - **Exactly-once finalization & insertion**: `SessionState` lifecycle + `should_watchdog_auto_stop` + `safety_service.rs` `original_destination` focus restoration + recovery records in `HistoryService`.
  - **Verification**: `npm run build` (`tsc && vite build`), `cargo test correctness_verification_tests`, `cargo test smoke_tests`, and `cargo build` all exited with code `0`.
  - **Remaining Parallel Gate**: Populate `local_eval_corpus/` with authorized real-speech WAVs + `manifest.json` to measure real-world Indian English WER/CER.

---

## Full-Project Audit & Remediation Summary
- **Baseline Regression Fixed (`formatter.rs`)**: `format_spoken_lists_inner` Pattern D previously matched `"First sentence. Second sentence"`; tightened to require `,` / `:` pause or `-ly` ordinal (`firstly`, `secondly`, etc.).
- **Full Test Suite (`cd src-tauri && cargo test --lib`)**: **129 passed; 0 failed** (`1 ignored`), exit code `0`.
- **Frontend Build (`npm run build`)**: `tsc && vite build` passed, exit code `0`.
- **Remaining Blockers**:
  - Real-speech Indian English & technical-term WER/CER (`local_eval_corpus/manifest.json` not yet populated).
  - macOS `ScreenCaptureKit` dual-stream meeting loopback (currently single-mic).
  - Native Android IME / iOS Keyboard Extension targets (desktop-only today).
