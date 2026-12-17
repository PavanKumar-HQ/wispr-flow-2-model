# VoxQuest — Real-Speech Evaluation Corpus Collection & Evaluation Protocol

**Status:** Active Protocol (No audio collected or fabricated)  
**Date:** 2026-12-17  
**Directory Target:** `local_eval_corpus/` (currently absent; gitignored for private audio assets)

---

## 1. Collection Protocol

### 1.1 Scope & Target Conditions
- **Languages & Accents:** English (`en`), Indian English (`en-IN`), and code-switched Indian workplace/technical speech (English + Hindi/regional proper nouns where applicable).
- **Target Use Cases:**
  1. **Dictation:** Technical terms (Kubernetes, PostgreSQL, TypeScript, Tauri, Zerodha, Nifty), proper nouns, numbers, URLs, code identifiers, and spoken punctuation.
  2. **OS & Assistant Commands:** Scheduling meetings, creating reminders, rescheduling/cancelling ("Move that meeting to Friday", "Make it 45 minutes"), opening apps/projects.
  3. **Ambiguous & Negative Examples:**
     - Ambiguous follow-ups ("Cancel it" when two meetings exist) — expected outcome: **clarification prompt**, not execution.
     - Pure silence, keyboard clicks, fan/café background noise, coughs/sighs — expected outcome: **no injected text, no action**.
  4. **Natural Disfluencies:** Fast speech, pauses, self-corrections ("schedule at 3, no 4 PM"), and repetitions.

### 1.2 Speaker & Recording Diversity
- Minimum 3–5 consenting speakers for development/held-out split separation (speaker-disjoint splits so no speaker appears in both dev and held-out eval).
- Mix of quiet desk mic, laptop built-in mic, and moderate ambient noise (~50–65 dB).
- Sample rate captured at native hardware rate and resampled to 16 kHz mono WAV for reproducible evaluation.

---

## 2. Privacy, Consent, and Access Controls

- **Informed Consent:** Every contributor must explicitly consent to: (a) purpose of evaluation, (b) local-only storage, (c) retention period, and (d) right to request deletion.
- **No Covert or Always-On Capture:** Never record third-party meeting attendees without explicit consent; never use private production dictation/meeting logs as evaluation fixtures without explicit redaction and authorization.
- **Repository Hygiene:** Raw `.wav`/`.flac` recordings and personal metadata MUST remain outside git history (`.gitignore`d under `local_eval_corpus/`). Never commit API keys, secrets, or unredacted personal identifiers.
- **Separation:** `local_eval_corpus/` (evaluation) is strictly isolated from `~/Library/Application Support/VoxQuest/` (production user data) and `src-tauri` synthetic unit test fixtures.
- **Deletion:** Deleting a contributor's `speaker_id` removes all associated audio files and manifest rows.

---

## 3. Dataset Format & Reproducibility

Each item in `local_eval_corpus/manifest.jsonl` follows a strict schema (extending `local_eval_corpus.example.json`):

```json
{
  "utt_id": "spk01_cmd_0001",
  "speaker_id": "spk01",
  "split": "dev | eval_heldout",
  "audio_relpath": "audio/spk01/cmd_0001.wav",
  "language": "en-IN",
  "condition": "clean | noisy | fast | silence",
  "reference_transcript": "Schedule a meeting with Sathvik tomorrow at 3 PM.",
  "expected_intent": "CreateMeeting | Dictation | ClarificationRequired | NoAction",
  "expected_entities": { "person": "Sathvik", "relative_time": "tomorrow 15:00" },
  "consent_recorded": true,
  "retention_policy": "local_eval_only",
  "dataset_version": "v1.0"
}
```

- **Immutability:** `reference_transcript` is never overwritten in place; annotation fixes increment `dataset_version`.
- **Split Integrity:** `dev` and `eval_heldout` are disjoint by `speaker_id`.

---

## 4. Evaluation Metrics & Acceptance Gates

Metrics are tracked independently (never averaged into a single opaque score):
1. **Dictation WER / CER:** Word & Character Error Rate on `Dictation` items (clean vs noisy vs technical terms).
2. **Silence Hallucination Rate:** % of `silence`/`noise` items producing non-empty text (target: 0%).
3. **Intent Classification Accuracy:** Exact match on `expected_intent`.
4. **Entity & Reference Resolution Accuracy:** Exact match on resolved entity IDs and deterministic timestamps.
5. **False Action Rate:** % of `Dictation` or `NoAction` items that trigger an unintended OS/database action (target: 0%).
6. **Correct Clarification Rate:** % of ambiguous items returning a clarification prompt instead of guessing.
7. **End-to-End Latency & Memory:** Median / p95 transcription + planning latency and peak RSS on Apple Silicon.

### Corpus Acceptance Gate
A corpus split is accepted for release gating only when:
- All items have `consent_recorded: true` and valid audio files.
- `eval_heldout` speakers are strictly disjoint from `dev`.
- Silence, noisy, fast-speech, technical-vocabulary, and ambiguous-command categories are all represented.
- Synthetic benchmark files (`noisy_speech_benchmark.rs`) are explicitly reported separately as **synthetic latency/regression checks**, never as real-speech WER evidence.
