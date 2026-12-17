use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CorpusEntry {
    pub utt_id: String,
    pub speaker_id: String,
    pub split: String, // "dev" | "eval_heldout"
    pub audio_relpath: String,
    pub language: String,
    pub condition: String, // "clean" | "noisy" | "fast" | "silence"
    pub reference_transcript: String,
    pub expected_intent: String,
    pub consent_recorded: bool,
    pub dataset_version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CorpusValidationReport {
    pub corpus_present: bool,
    pub valid: bool,
    pub total_entries: usize,
    pub dev_speakers: usize,
    pub heldout_speakers: usize,
    pub speaker_overlap: Vec<String>,
    pub missing_consent_count: usize,
    pub missing_conditions: Vec<String>,
    pub errors: Vec<String>,
}

pub fn validate_corpus_manifest(corpus_dir: &Path) -> CorpusValidationReport {
    let manifest_path = corpus_dir.join("manifest.jsonl");
    if !corpus_dir.exists() || !manifest_path.exists() {
        return CorpusValidationReport {
            corpus_present: false,
            valid: false,
            total_entries: 0,
            dev_speakers: 0,
            heldout_speakers: 0,
            speaker_overlap: Vec::new(),
            missing_consent_count: 0,
            missing_conditions: vec!["clean".into(), "noisy".into(), "fast".into(), "silence".into()],
            errors: vec![format!("Real-speech corpus manifest not found at {}", manifest_path.display())],
        };
    }

    let raw = match std::fs::read_to_string(&manifest_path) {
        Ok(s) => s,
        Err(e) => {
            return CorpusValidationReport {
                corpus_present: true,
                valid: false,
                total_entries: 0,
                dev_speakers: 0,
                heldout_speakers: 0,
                speaker_overlap: Vec::new(),
                missing_consent_count: 0,
                missing_conditions: Vec::new(),
                errors: vec![format!("Failed to read manifest: {}", e)],
            };
        }
    };

    validate_manifest_lines(
        raw.lines().filter(|l| !l.trim().is_empty()),
        Some(corpus_dir),
    )
}

pub fn validate_manifest_lines<'a, I>(lines: I, corpus_dir: Option<&Path>) -> CorpusValidationReport
where
    I: Iterator<Item = &'a str>,
{
    let mut entries = Vec::new();
    let mut errors = Vec::new();
    let mut dev_speakers = HashSet::new();
    let mut heldout_speakers = HashSet::new();
    let mut seen_conditions = HashSet::new();
    let mut missing_consent_count = 0usize;

    for (idx, line) in lines.enumerate() {
        match serde_json::from_str::<CorpusEntry>(line) {
            Ok(e) => {
                if !e.consent_recorded {
                    missing_consent_count += 1;
                    errors.push(format!("Line {}: consent_recorded is false for {}", idx + 1, e.utt_id));
                }
                if e.split == "dev" {
                    dev_speakers.insert(e.speaker_id.clone());
                } else if e.split == "eval_heldout" {
                    heldout_speakers.insert(e.speaker_id.clone());
                } else {
                    errors.push(format!("Line {}: invalid split '{}'", idx + 1, e.split));
                }
                if let Some(dir) = corpus_dir {
                    if !dir.join(&e.audio_relpath).exists() {
                        errors.push(format!("Line {}: missing audio file {}", idx + 1, e.audio_relpath));
                    }
                }
                seen_conditions.insert(e.condition.clone());
                entries.push(e);
            }
            Err(err) => {
                errors.push(format!("Line {}: invalid JSON ({})", idx + 1, err));
            }
        }
    }

    let speaker_overlap: Vec<String> = dev_speakers
        .intersection(&heldout_speakers)
        .cloned()
        .collect();
    if !speaker_overlap.is_empty() {
        errors.push(format!("Speaker leakage between dev and eval_heldout: {:?}", speaker_overlap));
    }

    let required = ["clean", "noisy", "fast", "silence"];
    let missing_conditions: Vec<String> = required
        .iter()
        .filter(|c| !seen_conditions.contains(**c))
        .map(|c| (*c).to_string())
        .collect();

    let valid = !entries.is_empty()
        && errors.is_empty()
        && missing_consent_count == 0
        && speaker_overlap.is_empty()
        && missing_conditions.is_empty();

    CorpusValidationReport {
        corpus_present: true,
        valid,
        total_entries: entries.len(),
        dev_speakers: dev_speakers.len(),
        heldout_speakers: heldout_speakers.len(),
        speaker_overlap,
        missing_consent_count,
        missing_conditions,
        errors,
    }
}

/// Standard word-level Levenshtein WER (0.0 = exact match).
pub fn compute_word_error_rate(reference: &str, hypothesis: &str) -> f64 {
    let ref_words: Vec<String> = reference
        .split_whitespace()
        .map(|w| w.trim_matches(|c: char| c.is_ascii_punctuation()).to_lowercase())
        .filter(|w| !w.is_empty())
        .collect();
    let hyp_words: Vec<String> = hypothesis
        .split_whitespace()
        .map(|w| w.trim_matches(|c: char| c.is_ascii_punctuation()).to_lowercase())
        .filter(|w| !w.is_empty())
        .collect();

    if ref_words.is_empty() {
        return if hyp_words.is_empty() { 0.0 } else { 1.0 };
    }

    let n = ref_words.len();
    let m = hyp_words.len();
    let mut dp = vec![vec![0usize; m + 1]; n + 1];
    for i in 0..=n {
        dp[i][0] = i;
    }
    for j in 0..=m {
        dp[0][j] = j;
    }
    for i in 1..=n {
        for j in 1..=m {
            let cost = if ref_words[i - 1] == hyp_words[j - 1] { 0 } else { 1 };
            dp[i][j] = (dp[i - 1][j] + 1)
                .min(dp[i][j - 1] + 1)
                .min(dp[i - 1][j - 1] + cost);
        }
    }
    dp[n][m] as f64 / n as f64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_detects_missing_real_eval_corpus() {
        let report = validate_corpus_manifest(Path::new("/nonexistent/local_eval_corpus"));
        assert!(!report.corpus_present);
        assert!(!report.valid);
    }

    #[test]
    fn test_synthetic_manifest_validation_rejects_speaker_leakage_and_missing_consent() {
        let lines = [
            r#"{"utt_id":"u1","speaker_id":"spk1","split":"dev","audio_relpath":"a/1.wav","language":"en","condition":"clean","reference_transcript":"hello world","expected_intent":"Dictation","consent_recorded":true,"dataset_version":"v1"}"#,
            r#"{"utt_id":"u2","speaker_id":"spk1","split":"eval_heldout","audio_relpath":"a/2.wav","language":"en","condition":"noisy","reference_transcript":"test","expected_intent":"Dictation","consent_recorded":false,"dataset_version":"v1"}"#,
        ];
        let rep = validate_manifest_lines(lines.into_iter(), None);
        assert!(!rep.valid);
        assert_eq!(rep.speaker_overlap, vec!["spk1".to_string()]);
        assert_eq!(rep.missing_consent_count, 1);
        assert!(rep.missing_conditions.contains(&"silence".to_string()));
    }

    #[test]
    fn test_wer_calculation() {
        assert_eq!(compute_word_error_rate("hello world", "Hello, world!"), 0.0);
        assert!((compute_word_error_rate("schedule meeting tomorrow", "schedule meeting today") - (1.0 / 3.0)).abs() < 1e-6);
        assert_eq!(compute_word_error_rate("", "hallucinated words"), 1.0);
        assert_eq!(compute_word_error_rate("", ""), 0.0);
    }
}
