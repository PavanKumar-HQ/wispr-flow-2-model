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

