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

