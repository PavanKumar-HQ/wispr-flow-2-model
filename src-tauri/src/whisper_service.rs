use std::path::Path;
use whisper_rs::{WhisperContext, WhisperContextParameters, WhisperState, FullParams, SamplingStrategy};

#[cfg(target_os = "macos")]
extern "C" fn macos_fast_exit_handler() {
    extern "C" {
        fn _exit(status: std::os::raw::c_int) -> !;
    }
    unsafe {
        _exit(0);
    }
}

/// Registers a LIFO `atexit` guard in `setup()` so even if the app quits before
/// loading a Whisper model, any `exit(0)` (including `NSApplication terminate:` or
/// `tauri::process::restart`) skips `ggml-metal` C++ static destructors.
pub fn register_base_fast_exit_guard() {
    #[cfg(target_os = "macos")]
    {
        static BASE_EXIT_ONCE: std::sync::Once = std::sync::Once::new();
        BASE_EXIT_ONCE.call_once(|| {
            extern "C" {
                fn atexit(func: extern "C" fn()) -> std::os::raw::c_int;
            }
            unsafe {
                atexit(macos_fast_exit_handler);
            }
        });
    }
}

/// Registers a LIFO `atexit` guard *after* `ggml-metal` initializes its
/// function-local C++ statics so `_exit(0)` runs before `__cxa_finalize_ranges`
/// reaches `ggml-metal` destructors on any `exit()` path.
fn register_metal_fast_exit_guard() {
    #[cfg(target_os = "macos")]
    {
        static METAL_EXIT_ONCE: std::sync::Once = std::sync::Once::new();
        METAL_EXIT_ONCE.call_once(|| {
            extern "C" {
                fn atexit(func: extern "C" fn()) -> std::os::raw::c_int;
            }
            unsafe {
                atexit(macos_fast_exit_handler);
            }
        });
    }
}

/// Shared local ASR engine abstraction (P2) so multiple runtimes (whisper.cpp, sherpa-onnx, etc.)
/// can plug into the same session, gate, and correction-learning pipeline.
pub trait AsrEngine: Send {
    fn engine_name(&self) -> &'static str;
    fn is_loaded(&self) -> bool;
    fn load_model(&mut self, model_path: &Path) -> Result<(), String>;
    fn unload(&mut self);
    fn transcribe(
        &mut self,
        audio_data: &[f32],
        language: Option<&str>,
        initial_prompt: Option<&str>,
    ) -> Result<String, String>;
}

pub struct WhisperEngine {
    context: Option<WhisperContext>,
    state: Option<WhisperState>,
    current_model_path: Option<String>,
    max_threads: Option<u32>,
    last_used_at: Option<std::time::Instant>,
}

impl WhisperEngine {
    pub fn new() -> Self {
        Self {
            context: None,
            state: None,
            current_model_path: None,
            max_threads: Some(4),
            last_used_at: None,
        }
    }

    pub fn unload(&mut self) {
        self.state = None;
        self.context = None;
        self.last_used_at = None;
    }

    /// Unloads the Whisper model & Metal GPU state if idle for `idle_secs` to save RAM and battery.
    pub fn unload_if_idle(&mut self, idle_secs: u64) -> bool {
        if self.context.is_none() && self.state.is_none() {
            return false;
        }
        if let Some(last) = self.last_used_at {
            if last.elapsed() >= std::time::Duration::from_secs(idle_secs) {
                self.state = None;
                self.context = None;
                self.last_used_at = None;
                println!("[VoxQuest Power] Unloaded idle Whisper model after {}s to save RAM/battery", idle_secs);
                return true;
            }
        }
        false
    }

    pub fn set_max_threads(&mut self, threads: u32) {
        self.max_threads = Some(threads.clamp(2, 4));
    }

    pub fn load_model<P: AsRef<Path>>(&mut self, model_path: P) -> Result<(), String> {
        let p_str = model_path.as_ref().to_string_lossy().to_string();
        if let Some(ref current) = self.current_model_path {
            if current == &p_str && self.context.is_some() && self.state.is_some() {
                return Ok(());
            }
        }

        // Explicitly release previous state and context first to prevent Metal GPU and RAM leak
        self.state = None;
        self.context = None;

        let params = WhisperContextParameters::default();
        let ctx = WhisperContext::new_with_params(&p_str, params)
            .map_err(|e| format!("Whisper.cpp native model initialization failed: {:?}", e))?;

        // Register after ggml-metal initializes so LIFO atexit runs before its C++ static destructors.
        register_metal_fast_exit_guard();

        let state = ctx.create_state()
            .map_err(|e| format!("Whisper.cpp persistent state initialization failed: {:?}", e))?;

        self.context = Some(ctx);
        self.state = Some(state);
        self.current_model_path = Some(p_str);
        Ok(())
    }

    pub fn is_loaded(&self) -> bool {
        self.context.is_some() && self.state.is_some()
    }

    pub fn current_model_path(&self) -> Option<&str> {
        self.current_model_path.as_deref()
    }

    pub fn transcribe(&mut self, audio_data: &[f32], language: Option<&str>, initial_prompt: Option<&str>) -> Result<String, String> {
        if self.context.is_none() {
            return Err("Speech engine not initialized. Please install/load a model first.".to_string());
        }

        let gate = crate::audio_service::evaluate_speech_gate(audio_data, 16000);
        if !gate.allowed {
            println!(
                "[VoxQuest Gate] Rejected audio before inference (reason={}, rms={:.5}, peak={:.5}, active_frames={})",
                gate.reason, gate.rms, gate.peak, gate.active_frames
            );
            return Ok(String::new());
        }

        // Gentle AGC for low-tone / quiet speech: normalize weak speech up toward 0.65 peak
        // (only after speech gate has confirmed real speech, so silence is never amplified)
        let normalized_cow = normalize_quiet_speech(audio_data, gate.peak);
        let audio_input: &[f32] = normalized_cow.as_ref();

        // Map regional English variants (en-IN, en-US) to "en", preserve Indic/multilingual codes, and allow "auto" detection
        let lang_code = match language {
            Some("en-IN") | Some("en-US") | Some("en") => "en",
            Some(l) if !l.is_empty() && l != "auto" => l,
            _ => "auto",
        };
        let avail = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
        let n_threads = self.max_threads.unwrap_or(4).max(4).min(avail as u32).clamp(2, 6) as i32;

        // Reuse persistent state to keep Metal GPU shaders and buffers warm across sessions
        if self.state.is_none() {
            let ctx = self.context.as_ref().unwrap();
            let new_state = ctx.create_state()
                .map_err(|e| format!("Whisper state creation failed: {:?}", e))?;
            self.state = Some(new_state);
        }
        let state = self.state.as_mut().unwrap();
        self.last_used_at = Some(std::time::Instant::now());

        // For long dictations (> 28s), split at quiet 120ms energy valleys (~24s chunks) so
        // whisper.cpp never drops 30s windows or bleeds decoder state across long sessions.
        let t_infer_start = std::time::Instant::now();
        let audio_secs = audio_input.len() as f32 / 16000.0;
        let model_tag = self
            .current_model_path
            .as_deref()
            .and_then(|p| Path::new(p).file_name().and_then(|f| f.to_str()))
            .unwrap_or("unknown");

        // Onset/offset safety pad: short clips (< 1.5s) get >= 1.25s centered padding,
        // and longer clips get a 160ms (2560-sample) leading silence cushion so Whisper
        // never clips or hallucinates punctuation (`-`, `'`) on the very first syllable.
        let padded_buf: Vec<f32>;
        let audio_input: &[f32] = if audio_input.len() < 16000 * 3 / 2 {
            let target_len = (16000 * 5 / 4).max(audio_input.len() + 6400); // >= 1.25s, +200ms each side
            let pad_total = target_len.saturating_sub(audio_input.len());
            let pad_left = pad_total / 2;
            let mut buf = vec![0.0f32; target_len];
            buf[pad_left..pad_left + audio_input.len()].copy_from_slice(audio_input);
            padded_buf = buf;
            &padded_buf
        } else {
            let lead_pad = 2560usize; // 160ms at 16kHz
            let mut buf = vec![0.0f32; lead_pad + audio_input.len() + 1600];
            buf[lead_pad..lead_pad + audio_input.len()].copy_from_slice(audio_input);
            padded_buf = buf;
            &padded_buf
        };

        const LONG_THRESHOLD_SAMPLES: usize = 16000 * 28;
        let out = if audio_input.len() <= LONG_THRESHOLD_SAMPLES {
            let text = Self::transcribe_chunk(state, audio_input, lang_code, initial_prompt, n_threads, false, false)?;
            let infer_ms = t_infer_start.elapsed().as_millis();
            let rtf = if audio_secs > 0.0 { (infer_ms as f32 / 1000.0) / audio_secs } else { 0.0 };
            println!(
                "[VoxQuest ASR] audio_s={:.2} chunks=1 lang={} model={} infer_ms={} rtf={:.2}",
                audio_secs, lang_code, model_tag, infer_ms, rtf
            );
            text
        } else {
            let chunks = split_audio_at_silence(audio_input, 16000 * 24, 16000 * 4);
            let chunk_count = chunks.len();
            let mut combined = String::new();
            let mut rolling_prompt = initial_prompt.map(|p| p.to_string());

            for chunk in chunks {
                // The full recording already passed the strict speech gate and AGC.
                // Use only a minimal silence floor per chunk so quiet tail words are never dropped.
                let chunk_rms = (chunk.iter().map(|s| s * s).sum::<f32>() / chunk.len().max(1) as f32).sqrt();
                if chunk.len() < 1200 || chunk_rms < 0.0005 {
                    continue;
                }
                let text = Self::transcribe_chunk(
                    state,
                    chunk,
                    lang_code,
                    rolling_prompt.as_deref(),
                    n_threads,
                    true,
                    false,
                )?;
                if !text.is_empty() {
                    if !combined.is_empty() && !combined.ends_with(' ') {
                        combined.push(' ');
                    }
                    combined.push_str(&text);
                    // Preserve bounded personal vocabulary/domain prompt alongside the last 6 words
                    // so later chunks in long dictations never lose custom names or technical terms.
                    rolling_prompt = merge_chunk_prompt(initial_prompt, &combined, 6, 260);
                }
            }

            let infer_ms = t_infer_start.elapsed().as_millis();
            let rtf = if audio_secs > 0.0 { (infer_ms as f32 / 1000.0) / audio_secs } else { 0.0 };
            println!(
                "[VoxQuest ASR] audio_s={:.2} chunks={} lang={} model={} infer_ms={} rtf={:.2}",
                audio_secs, chunk_count, lang_code, model_tag, infer_ms, rtf
            );

            combined.trim().to_string()
        };

        // Fast-speech / timestamp-skip recovery: if >= 2.5s of confirmed speech yielded <= 2 words
        // (e.g., whisper.cpp hit `single timestamp ending - skip entire chunk`), reset decoder state
        // and retry with Greedy + no_timestamps so fast continuous speech cannot be skipped.
        if is_suspiciously_truncated(audio_secs, &out) {
            if let Some(ctx) = self.context.as_ref() {
                if let Ok(fresh_state) = ctx.create_state() {
                    self.state = Some(fresh_state);
                }
            }
            let retry_state = self.state.as_mut().unwrap();
            let retry_chunks = split_audio_at_silence(audio_input, 16000 * 24, 16000 * 4);
            let mut retry_combined = String::new();
            let mut rolling_prompt = initial_prompt.map(|p| p.to_string());
            for chunk in retry_chunks {
                let chunk_rms = (chunk.iter().map(|s| s * s).sum::<f32>() / chunk.len().max(1) as f32).sqrt();
                if chunk.len() < 1200 || chunk_rms < 0.0005 {
                    continue;
                }
                if let Ok(text) = Self::transcribe_chunk(
                    retry_state,
                    chunk,
                    lang_code,
                    rolling_prompt.as_deref(),
                    n_threads,
                    true,
                    true,
                ) {
                    if !text.is_empty() {
                        if !retry_combined.is_empty() && !retry_combined.ends_with(' ') {
                            retry_combined.push(' ');
                        }
                        retry_combined.push_str(&text);
                        rolling_prompt = merge_chunk_prompt(initial_prompt, &retry_combined, 6, 260);
                    }
                }
            }
            let retry_trimmed = retry_combined.trim().to_string();
            if retry_trimmed.split_whitespace().count() > out.split_whitespace().count() {
                println!(
                    "[VoxQuest ASR] Recovered truncated fast-speech decode ({} -> {} words)",
                    out.split_whitespace().count(),
                    retry_trimmed.split_whitespace().count()
                );
                return Ok(retry_trimmed);
            }
        }

        Ok(out)
    }

    fn transcribe_chunk(
        state: &mut WhisperState,
        chunk: &[f32],
        lang_code: &str,
        prompt: Option<&str>,
        n_threads: i32,
        is_chunked_long: bool,
        no_timestamps: bool,
    ) -> Result<String, String> {
        let strategy = if no_timestamps {
            SamplingStrategy::Greedy { best_of: 1 }
        } else if is_chunked_long {
            // Greedy(best_of=2) keeps multi-chunk dictations fast while improving mid-sentence continuity
            SamplingStrategy::Greedy { best_of: 2 }
        } else {
            SamplingStrategy::BeamSearch {
                beam_size: 4,
                patience: -1.0,
            }
        };
        let mut params = FullParams::new(strategy);
        params.set_print_progress(false);
        params.set_print_special(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);
        params.set_no_timestamps(no_timestamps);
        params.set_translate(false);
        params.set_no_context(true);
        params.set_single_segment(no_timestamps);
        params.set_suppress_blank(true);
        params.set_suppress_nst(true);
        // Permissive thresholds + temperature_inc=0.0 so slow, fast, or low-tone segments are never dropped or re-rolled.
        params.set_no_speech_thold(0.95);
        params.set_logprob_thold(-3.00);
        params.set_entropy_thold(3.20);
        params.set_temperature(0.0);
        params.set_temperature_inc(0.0);
        params.set_n_threads(n_threads);
        if let Some(p) = prompt {
            if !p.trim().is_empty() {
                params.set_initial_prompt(p);
            }
        }
        params.set_language(Some(lang_code));

        state.full(params, chunk)
            .map_err(|e| format!("Whisper inference execution failed: {:?}", e))?;

        let num_segments = state.full_n_segments();
        let mut transcript = String::new();
        let mut last_segment_clean = String::new();
        let mut repeat_run_len: usize = 0;
        for i in 0..num_segments {
            if let Some(segment) = state.get_segment(i) {
                let t0 = segment.start_timestamp();
                let t1 = segment.end_timestamp();
                // Only drop strictly inverted timestamps; keep zero-duration trailing segments
                // that carry real final words.
                if t1 < t0 {
                    continue;
                }
                // Use lossy UTF-8 conversion so a stray byte at a token boundary never silently drops a segment.
                let text = segment.to_str_lossy().unwrap_or_default();
                let clean = text.trim();
                if clean.is_empty() {
                    continue;
                }
                if should_suppress_duplicate_segment(&mut last_segment_clean, &mut repeat_run_len, clean) {
                    continue;
                }
                if !transcript.is_empty() && !transcript.ends_with(' ') {
                    transcript.push(' ');
                }
                transcript.push_str(clean);
            }
        }

        Ok(transcript.trim().to_string())
    }
}

/// Returns true when a >= 2.5s confirmed-speech recording yields <= 2 words,
/// indicating a truncated decode (e.g. whisper.cpp `single timestamp ending - skip entire chunk`).
pub fn is_suspiciously_truncated(audio_secs: f32, transcript: &str) -> bool {
    audio_secs >= 2.5 && transcript.split_whitespace().count() <= 2
}

/// Normalizes quiet speech (peak between 0.0008 and 0.45) up toward 0.65 peak
/// so Whisper receives clear vocal energy from low-gain mics or soft speech without amplifying silence.
pub fn normalize_quiet_speech(audio_data: &[f32], gate_peak: f32) -> std::borrow::Cow<'_, [f32]> {
    if gate_peak > 0.0008 && gate_peak < 0.45 {
        let gain = (0.65 / gate_peak).min(24.0);
        let boosted: Vec<f32> = audio_data.iter().map(|&s| (s * gain).clamp(-1.0, 1.0)).collect();
        std::borrow::Cow::Owned(boosted)
    } else {
        std::borrow::Cow::Borrowed(audio_data)
    }
}

/// Allows legitimate repeated utterances (e.g. "Yes. Yes.") while suppressing
/// Whisper hallucination loops (3+ identical consecutive segments).
pub fn should_suppress_duplicate_segment(
    last_clean: &mut String,
    repeat_run_len: &mut usize,
    current_clean: &str,
) -> bool {
    if !last_clean.is_empty() && current_clean.eq_ignore_ascii_case(last_clean) {
        *repeat_run_len += 1;
        return *repeat_run_len >= 3;
    }
    *last_clean = current_clean.to_string();
    *repeat_run_len = 1;
    false
}

/// Combines the bounded personal vocabulary/domain `base_prompt` with the trailing
/// `tail_words` from the previous chunk so long dictations retain custom names across chunks.
pub fn merge_chunk_prompt(
    base_prompt: Option<&str>,
    combined_so_far: &str,
    tail_words: usize,
    max_chars: usize,
) -> Option<String> {
    let tail_vec: Vec<&str> = combined_so_far.split_whitespace().rev().take(tail_words).collect();
    let tail_hint = tail_vec.into_iter().rev().collect::<Vec<_>>().join(" ");
    let base = base_prompt.map(|s| s.trim()).filter(|s| !s.is_empty());

    let merged = match (base, tail_hint.is_empty()) {
        (Some(b), true) => b.to_string(),
        (Some(b), false) => {
            let sep = " ";
            let avail_for_base = max_chars.saturating_sub(tail_hint.len() + sep.len());
            if avail_for_base >= 16 {
                let b_trunc: String = b.chars().take(avail_for_base).collect();
                format!("{}{}{}", b_trunc.trim_end(), sep, tail_hint)
            } else {
                tail_hint
            }
        }
        (None, false) => tail_hint,
        (None, true) => return None,
    };

    let bounded: String = merged.chars().take(max_chars).collect();
    let trimmed = bounded.trim().to_string();
    if trimmed.is_empty() { None } else { Some(trimmed) }
}

/// Splits long 16kHz audio near `target_chunk_len` by finding the quietest 120ms valley
/// within `±search_radius` samples so splits land on real pauses instead of unvoiced consonants.
pub fn split_audio_at_silence(samples: &[f32], target_chunk_len: usize, search_radius: usize) -> Vec<&[f32]> {
    if samples.len() <= target_chunk_len || target_chunk_len < 1920 {
        return vec![samples];
    }

    const FRAME_LEN: usize = 320; // 20ms hop at 16kHz
    const VALLEY_LEN: usize = 1920; // 120ms window avoids splitting inside brief unvoiced consonants
    let mut chunks = Vec::new();
    let mut start = 0usize;

    while start < samples.len() {
        let remaining = samples.len() - start;
        if remaining <= target_chunk_len + search_radius {
            chunks.push(&samples[start..]);
            break;
        }

        let nominal = start + target_chunk_len;
        let win_start = nominal.saturating_sub(search_radius).max(start + VALLEY_LEN);
        let win_end = (nominal + search_radius).min(samples.len().saturating_sub(VALLEY_LEN));

        let mut best_split = nominal;
        let mut min_energy = f32::MAX;
        let mut pos = win_start;
        while pos + VALLEY_LEN <= win_end {
            let energy: f32 = samples[pos..pos + VALLEY_LEN].iter().map(|&s| s * s).sum();
            if energy < min_energy {
                min_energy = energy;
                best_split = pos + VALLEY_LEN / 2;
            }
            pos += FRAME_LEN;
        }

        chunks.push(&samples[start..best_split]);
        start = best_split;
    }

    chunks
}

impl AsrEngine for WhisperEngine {
    fn engine_name(&self) -> &'static str {
        "whisper.cpp"
    }

    fn is_loaded(&self) -> bool {
        WhisperEngine::is_loaded(self)
    }

    fn load_model(&mut self, model_path: &Path) -> Result<(), String> {
        WhisperEngine::load_model(self, model_path)
    }

    fn unload(&mut self) {
        WhisperEngine::unload(self);
    }

    fn transcribe(
        &mut self,
        audio_data: &[f32],
        language: Option<&str>,
        initial_prompt: Option<&str>,
    ) -> Result<String, String> {
        WhisperEngine::transcribe(self, audio_data, language, initial_prompt)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_p2_asr_engine_trait_contract() {
        let mut engine = WhisperEngine::new();
        let dyn_engine: &mut dyn AsrEngine = &mut engine;
        assert_eq!(dyn_engine.engine_name(), "whisper.cpp");
        assert!(!dyn_engine.is_loaded());
        let err = dyn_engine.transcribe(&[0.0f32; 1600], Some("en"), None);
        assert!(err.is_err(), "Unloaded engine must return Err");
        dyn_engine.unload();
        assert!(!dyn_engine.is_loaded());
    }

    #[test]
    fn test_split_audio_at_silence_long_recording() {
        let mut audio = vec![0.1f32; 16000 * 65];
        for i in (16000 * 24)..(16000 * 24 + 3200) {
            audio[i] = 0.0;
        }
        for i in (16000 * 49)..(16000 * 49 + 3200) {
            audio[i] = 0.0;
        }
        let chunks = split_audio_at_silence(&audio, 16000 * 25, 16000 * 3);
        assert!(chunks.len() >= 2);
        let total_len: usize = chunks.iter().map(|c| c.len()).sum();
        assert_eq!(total_len, audio.len(), "Splitting must preserve 100% of samples");
        assert!(chunks[0].len() >= 16000 * 24 && chunks[0].len() <= 16000 * 24 + 3200);
    }

    #[test]
    fn test_should_suppress_duplicate_segment_allows_natural_repeats() {
        let mut last = String::new();
        let mut run = 0usize;
        assert!(!should_suppress_duplicate_segment(&mut last, &mut run, "Okay."));
        assert!(!should_suppress_duplicate_segment(&mut last, &mut run, "Okay."), "Two legitimate repeats must be preserved");
        assert!(should_suppress_duplicate_segment(&mut last, &mut run, "Okay."), "Third identical segment is a loop hallucination");
        assert!(!should_suppress_duplicate_segment(&mut last, &mut run, "Next thought."));
    }

    #[test]
    fn test_merge_chunk_prompt_preserves_vocab_and_bounds_size() {
        let base = Some("Sathvik, VoxQuest, Kubernetes");
        let combined = "we talked about deploying the cluster yesterday with the team and finished";
        let merged = merge_chunk_prompt(base, combined, 6, 120).unwrap();
        assert!(merged.contains("Sathvik"), "Personal vocabulary must survive into later chunks: {}", merged);
        assert!(merged.contains("finished"), "Trailing continuity words must be retained: {}", merged);
        assert!(merged.chars().count() <= 120);
    }

    #[test]
    fn test_normalize_quiet_speech_boosts_low_peak_audio() {
        let quiet = vec![0.005f32, -0.005f32, 0.0025f32];
        let boosted = normalize_quiet_speech(&quiet, 0.005);
        let new_peak = boosted.iter().copied().fold(0.0f32, |m, s| m.max(s.abs()));
        assert!(
            new_peak >= 0.05,
            "Quiet 0.005-peak speech must be boosted for Whisper (got peak={})",
            new_peak
        );
    }

    #[test]
    fn test_is_suspiciously_truncated() {
        assert!(is_suspiciously_truncated(14.89, "The"));
        assert!(is_suspiciously_truncated(10.98, ""));
        assert!(is_suspiciously_truncated(4.2, "Oh, right."));
        assert!(!is_suspiciously_truncated(1.2, "Check it."));
        assert!(!is_suspiciously_truncated(14.89, "I am planning to allow students to post blogs"));
    }
}
