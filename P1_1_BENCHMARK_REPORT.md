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
