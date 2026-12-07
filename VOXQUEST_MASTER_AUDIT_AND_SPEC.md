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

