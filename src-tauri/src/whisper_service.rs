use std::path::Path;
use whisper_rs::{WhisperContext, WhisperContextParameters, WhisperState, FullParams, SamplingStrategy};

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
        let normalized_buf: Vec<f32>;
        let audio_input: &[f32] = if gate.peak > 0.015 && gate.peak < 0.35 {
            let gain = (0.65 / gate.peak).min(6.0);
            normalized_buf = audio_data.iter().map(|&s| (s * gain).clamp(-1.0, 1.0)).collect();
            &normalized_buf
        } else {
            audio_data
        };

        // Reuse persistent state to keep Metal GPU shaders and buffers warm across sessions
        let state = if let Some(ref mut s) = self.state {
            s
        } else {
            let ctx = self.context.as_ref().unwrap();
            let new_state = ctx.create_state()
                .map_err(|e| format!("Whisper state creation failed: {:?}", e))?;
            self.state = Some(new_state);
            self.state.as_mut().unwrap()
        };

        // Balanced BeamSearch (beam_size: 2) for accurate fast speech & Indian English cadence
        // while keeping Apple Silicon Metal latency low
        let mut params = FullParams::new(SamplingStrategy::BeamSearch {
            beam_size: 2,
            patience: -1.0,
        });
        params.set_print_progress(false);
        params.set_print_special(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);
        params.set_translate(false);
        // Isolate short sessions & wake-word checks (no [_PREV_] bleed), while preserving
        // intra-session context for long dictations (>30s) that span multiple 30s chunks.
        let is_long_audio = audio_data.len() > 16000 * 30;
        params.set_no_context(!is_long_audio);
        params.set_single_segment(false);
        params.set_suppress_blank(true);
        params.set_suppress_nst(true);
        // Balanced thresholds: capture clear speech while rejecting low-volume noise/hallucinations
        params.set_no_speech_thold(0.65);
        params.set_logprob_thold(-1.20);
        params.set_entropy_thold(2.40);
        params.set_temperature(0.0);
        // Allow standard temperature fallback so borderline 30s chunks aren't skipped
        params.set_temperature_inc(0.2);
        // "Race to sleep" threading: use optimal cores (up to 4) so inference finishes rapidly and returns CPU/GPU to low-power idle
        let avail = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
        let n_threads = self.max_threads.unwrap_or(4).min(avail as u32).clamp(2, 4);
        params.set_n_threads(n_threads as i32);

        if let Some(prompt) = initial_prompt {
            if !prompt.trim().is_empty() {
                params.set_initial_prompt(prompt);
            }
        }

        // Map regional English variants (en-IN, en-US) to "en", preserve Indic/multilingual codes, and allow "auto" detection
        let lang_code = match language {
            Some("en-IN") | Some("en-US") | Some("en") => "en",
            Some(l) if !l.is_empty() && l != "auto" => l,
            _ => "auto",
        };
        params.set_language(Some(lang_code));

        // Run local native whisper.cpp inference using persistent reusable state
        self.last_used_at = Some(std::time::Instant::now());
        state.full(params, audio_input)
            .map_err(|e| format!("Whisper inference execution failed: {:?}", e))?;

        let num_segments = state.full_n_segments();

        let mut transcript = String::new();
        let mut last_segment_clean = String::new();
        for i in 0..num_segments {
            if let Some(segment) = state.get_segment(i) {
                let t0 = segment.start_timestamp();
                let t1 = segment.end_timestamp();
                if t1 <= t0 && t0 > 0 {
                    continue; // Skip degenerate zero-duration segment
                }
                if let Ok(text) = segment.to_str() {
                    let clean = text.trim();
                    if clean.is_empty() {
                        continue;
                    }
                    // Whisper decoding loop detection:
                    // If the current segment's text is identical to the previous segment, it is a loop artifact. Skip it!
                    if !last_segment_clean.is_empty() && clean.eq_ignore_ascii_case(&last_segment_clean) {
                        continue;
                    }
                    last_segment_clean = clean.to_string();
                    if !transcript.is_empty() && !transcript.ends_with(' ') {
                        transcript.push(' ');
                    }
                    transcript.push_str(clean);
                }
            }
        }

        Ok(transcript.trim().to_string())
    }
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
        self.state = None;
        self.context = None;
        self.last_used_at = None;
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
}
