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

