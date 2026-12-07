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

