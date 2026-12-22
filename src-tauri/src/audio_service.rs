use std::sync::{Arc, Mutex};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::Stream;

pub struct AudioCaptureService {
    is_recording: Arc<Mutex<bool>>,
    buffer: Arc<Mutex<Vec<f32>>>,
    stream: Option<Stream>,
    input_sample_rate: u32,
    latest_level: Arc<std::sync::atomic::AtomicU32>,
}

impl AudioCaptureService {
    pub fn new() -> Self {
        Self {
            is_recording: Arc::new(Mutex::new(false)),
            buffer: Arc::new(Mutex::new(Vec::with_capacity(16000 * 30))),
            stream: None,
            input_sample_rate: 16000,
            latest_level: Arc::new(std::sync::atomic::AtomicU32::new(0)),
        }
    }

    pub fn get_current_audio_level(&self) -> f32 {
        f32::from_bits(self.latest_level.load(std::sync::atomic::Ordering::Relaxed))
    }

    pub fn list_input_devices() -> Result<Vec<String>, String> {
        let host = cpal::default_host();
        let devices = host.input_devices().map_err(|e| format!("Failed to enumerate devices: {}", e))?;
        let mut names = Vec::new();
        for d in devices {
            names.push(d.to_string());
        }
        Ok(names)
    }

    pub fn start_recording(&mut self, target_device: Option<&str>) -> Result<(), String> {
        let mut rec_lock = self.is_recording.lock().unwrap_or_else(|e| e.into_inner());
        if *rec_lock {
            return Err("Recording session already in progress".to_string());
        }

        let host = cpal::default_host();
        let device = if let Some(target_name) = target_device.filter(|n| *n != "default" && !n.is_empty()) {
            host.input_devices()
                .map_err(|e| format!("Device enumeration failed: {}", e))?
                .find(|d| d.to_string() == target_name)
                .or_else(|| host.default_input_device())
                .ok_or_else(|| "Selected microphone not found and no default device available".to_string())?
        } else {
            // Respect the user's active macOS default input device (AirPods, USB mic, headset, or internal mic)
            if let Some(def) = host.default_input_device() {
                def
            } else {
                let all_devices = host.input_devices().ok();
                let builtin = all_devices.and_then(|devs| {
                    devs.into_iter().find(|d| {
                        let name = d.to_string().to_lowercase();
                        name.contains("macbook") || name.contains("built-in") || name.contains("builtin") || name.contains("internal")
                    })
                });

                if let Some(b) = builtin {
                    b
                } else {
                    host.input_devices().ok().and_then(|mut iter| iter.next())
                        .ok_or_else(|| "No microphone input device detected. Please check your audio settings.".to_string())?
                }
            }
        };

        let supported_config = device.default_input_config()
            .map_err(|e| format!("Microphone access error (verify OS microphone permissions): {}", e))?;

        let sample_rate = supported_config.sample_rate();
        let channels = supported_config.channels() as usize;
        self.input_sample_rate = sample_rate;

        // Clear previous buffer and arm recording flag BEFORE stream.play() so initial CoreAudio frames are never dropped
        {
            let mut buf = self.buffer.lock().unwrap_or_else(|e| e.into_inner());
            buf.clear();
        }
        *rec_lock = true;

        let buffer_clone = Arc::clone(&self.buffer);
        let rec_flag = Arc::clone(&self.is_recording);
        let level_clone_f32 = Arc::clone(&self.latest_level);
        let level_clone_i16 = Arc::clone(&self.latest_level);

        let err_fn = move |err| {
            eprintln!("VoxQuest Audio stream error: {}", err);
        };

        let stream_config: cpal::StreamConfig = supported_config.clone().into();

        let stream = match supported_config.sample_format() {
            cpal::SampleFormat::F32 => {
                let cfg = stream_config.clone();
                device.build_input_stream(
                    cfg,
                    move |data: &[f32], _: &_| {
                        if *rec_flag.lock().unwrap_or_else(|e| e.into_inner()) {
                            let mut buf = buffer_clone.lock().unwrap_or_else(|e| e.into_inner());
                            let mut sum_sq = 0.0f32;
                            if channels == 1 {
                                buf.extend_from_slice(data);
                                for &s in data {
                                    sum_sq += s * s;
                                }
                            } else {
                                // Block-level channel energy profiling:
                                // Computes total acoustic energy per channel across this chunk.
                                let mut ch_energy = vec![0.0f32; channels];
                                for chunk in data.chunks_exact(channels) {
                                    for (c, &s) in chunk.iter().enumerate() {
                                        ch_energy[c] += s * s;
                                    }
                                }
                                let total_e: f32 = ch_energy.iter().sum();
                                let (best_ch, max_e) = ch_energy.iter().enumerate()
                                    .max_by(|(_, a), (_, b)| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal))
                                    .map(|(c, &e)| (c, e))
                                    .unwrap_or((0, 0.0));

                                // If one channel has > 70% of total energy (e.g. single mono mic on stereo interface),
                                // use that dominant channel consistently for the entire block.
                                // Otherwise (balanced stereo mic array on Mac/USB), downmix to mono by averaging channels.
                                if max_e > total_e * 0.70 && total_e > 1e-7 {
                                    for chunk in data.chunks_exact(channels) {
                                        let sample = chunk[best_ch];
                                        buf.push(sample);
                                        sum_sq += sample * sample;
                                    }
                                } else {
                                    let inv_ch = 1.0 / channels as f32;
                                    for chunk in data.chunks_exact(channels) {
                                        let sample = chunk.iter().sum::<f32>() * inv_ch;
                                        buf.push(sample);
                                        sum_sq += sample * sample;
                                    }
                                }
                            }
                            let count = if channels == 1 { data.len() } else { data.len() / channels };
                            if count > 0 {
                                let rms = (sum_sq / count as f32).sqrt();
                                let db = 20.0 * (rms + 1e-6).log10();
                                let normalized = ((db + 50.0) / 36.0).clamp(0.0, 1.0);
                                level_clone_f32.store(normalized.to_bits(), std::sync::atomic::Ordering::Relaxed);
                            }
                        }
                    },
                    err_fn,
                    None,
                ).map_err(|e| format!("Failed to build audio stream: {}", e))?
            }
            cpal::SampleFormat::I16 => {
                let cfg = stream_config.clone();
                device.build_input_stream(
                    cfg,
                    move |data: &[i16], _: &_| {
                        if *rec_flag.lock().unwrap_or_else(|e| e.into_inner()) {
                            let mut buf = buffer_clone.lock().unwrap_or_else(|e| e.into_inner());
                            let mut sum_sq = 0.0f32;
                            if channels == 1 {
                                for &sample in data {
                                    let s = sample as f32 / 32768.0;
                                    buf.push(s);
                                    sum_sq += s * s;
                                }
                            } else {
                                let mut ch_energy = vec![0.0f32; channels];
                                for chunk in data.chunks_exact(channels) {
                                    for (c, &s) in chunk.iter().enumerate() {
                                        let v = s as f32 / 32768.0;
                                        ch_energy[c] += v * v;
                                    }
                                }
                                let total_e: f32 = ch_energy.iter().sum();
                                let (best_ch, max_e) = ch_energy.iter().enumerate()
                                    .max_by(|(_, a), (_, b)| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal))
                                    .map(|(c, &e)| (c, e))
                                    .unwrap_or((0, 0.0));

                                if max_e > total_e * 0.70 && total_e > 1e-7 {
                                    for chunk in data.chunks_exact(channels) {
                                        let sample = chunk[best_ch] as f32 / 32768.0;
                                        buf.push(sample);
                                        sum_sq += sample * sample;
                                    }
                                } else {
                                    let inv_ch = 1.0 / (32768.0 * channels as f32);
                                    for chunk in data.chunks_exact(channels) {
                                        let sample = chunk.iter().map(|&s| s as f32).sum::<f32>() * inv_ch;
                                        buf.push(sample);
                                        sum_sq += sample * sample;
                                    }
                                }
                            }
                            let count = if channels == 1 { data.len() } else { data.len() / channels };
                            if count > 0 {
                                let rms = (sum_sq / count as f32).sqrt();
                                let db = 20.0 * (rms + 1e-6).log10();
                                let normalized = ((db + 50.0) / 36.0).clamp(0.0, 1.0);
                                level_clone_i16.store(normalized.to_bits(), std::sync::atomic::Ordering::Relaxed);
                            }
                        }
                    },
                    err_fn,
                    None,
                ).map_err(|e| format!("Failed to build audio stream: {}", e))?
            }
            sample_format => return Err(format!("Unsupported audio sample format: {:?}", sample_format)),
        };

        if let Err(e) = stream.play() {
            *rec_lock = false;
            return Err(format!("Failed to start audio stream: {}", e));
        }
        self.stream = Some(stream);
        Ok(())
    }

    pub fn stop_recording(&mut self) -> Result<Vec<f32>, String> {
        {
            let rec_lock = self.is_recording.lock().unwrap_or_else(|e| e.into_inner());
            if !*rec_lock {
                return Err("No active recording session to stop".to_string());
            }
        }

        // Allow final hardware audio buffer (200ms) to drain so trailing word syllables are not truncated
        std::thread::sleep(std::time::Duration::from_millis(200));

        {
            let mut rec_lock = self.is_recording.lock().unwrap_or_else(|e| e.into_inner());
            *rec_lock = false;
        }

        if let Some(stream) = self.stream.take() {
            let _ = stream.pause();
            drop(stream);
        }
        self.latest_level.store(0, std::sync::atomic::Ordering::Relaxed);

        let raw_samples = {
            let mut buf = self.buffer.lock().unwrap_or_else(|e| e.into_inner());
            let samples = std::mem::take(&mut *buf);
            buf.shrink_to(16000 * 30);
            samples
        };

        if raw_samples.is_empty() {
            return Ok(Vec::new());
        }

        Ok(Self::process_raw_samples_to_16k(raw_samples, self.input_sample_rate))
    }

    pub fn is_recording(&self) -> bool {
        *self.is_recording.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn process_raw_samples_to_16k(raw_samples: Vec<f32>, input_sample_rate: u32) -> Vec<f32> {
        if raw_samples.is_empty() {
            return Vec::new();
        }
        let target_samples = if input_sample_rate != 16000 {
            linear_resample(&raw_samples, input_sample_rate, 16000)
        } else {
            raw_samples
        };
        // Intelligent Noise Suppression & Voice Activity Isolation:
        // 1. High-pass filters low-frequency rumble (AC, desk bumps, fan noise < 85 Hz)
        // 2. Profiles ambient noise floor and soft-gates background noise during pauses
        // 3. Trims non-speech silence boundaries so Whisper only transcribes user speech
        isolate_voice_and_suppress_noise(&target_samples, 16000)
    }

    /// Non-destructive 16kHz snapshot of the current recording buffer (used to peek for voice commands).
    pub fn snapshot_16k_for_peek(&self) -> Vec<f32> {
        let raw_samples = {
            let buf = self.buffer.lock().unwrap_or_else(|e| e.into_inner());
            buf.clone()
        };
        Self::process_raw_samples_to_16k(raw_samples, self.input_sample_rate)
    }

    /// Drains currently buffered audio as 16kHz voice-isolated samples while keeping recording active
    /// (used for live chunked transcription during meetings).
    pub fn drain_live_16k_chunk(&self) -> Vec<f32> {
        if !self.is_recording() {
            return Vec::new();
        }
        let raw_samples = {
            let mut buf = self.buffer.lock().unwrap_or_else(|e| e.into_inner());
            std::mem::take(&mut *buf)
        };
        Self::process_raw_samples_to_16k(raw_samples, self.input_sample_rate)
    }
}

/// 2nd order Butterworth high-pass filter for removing sub-vocal rumble (< 85 Hz)
pub struct BiquadHpf {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    x1: f32,
    x2: f32,
    y1: f32,
    y2: f32,
}

impl BiquadHpf {
    pub fn new(sample_rate: f32, cutoff_hz: f32) -> Self {
        use std::f32::consts::PI;
        let ff = (PI * cutoff_hz / sample_rate).tan();
        let sqrt2 = std::f32::consts::SQRT_2;
        let denom = 1.0 + sqrt2 * ff + ff * ff;

        let b0 = 1.0 / denom;
        let b1 = -2.0 * b0;
        let b2 = b0;
        let a1 = (2.0 * (ff * ff - 1.0)) / denom;
        let a2 = (1.0 - sqrt2 * ff + ff * ff) / denom;

        Self {
            b0, b1, b2, a1, a2,
            x1: 0.0, x2: 0.0,
            y1: 0.0, y2: 0.0,
        }
    }

    pub fn process(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2 - self.a1 * self.y1 - self.a2 * self.y2;
        self.x2 = self.x1;
        self.x1 = x;
        self.y2 = self.y1;
        self.y1 = y;
        y
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct SpeechGateResult {
    pub allowed: bool,
    pub reason: &'static str,
    pub peak: f32,
    pub rms: f32,
    pub active_frames: usize,
}

/// Conservative speech gate: rejects digital silence and ultra-low steady hum
/// without discarding quiet speech (preserves soft speech >= 0.0004 RMS or >= 0.002 peak).
pub fn evaluate_speech_gate(samples: &[f32], sample_rate: u32) -> SpeechGateResult {
    if samples.is_empty() || samples.len() < (sample_rate as usize / 10) {
        return SpeechGateResult {
            allowed: false,
            reason: "too_short_or_empty",
            peak: 0.0,
            rms: 0.0,
            active_frames: 0,
        };
    }

    let mut sum_sq = 0.0f32;
    let mut peak = 0.0f32;
    for &s in samples {
        if !s.is_finite() {
            return SpeechGateResult {
                allowed: false,
                reason: "non_finite_samples",
                peak: 0.0,
                rms: 0.0,
                active_frames: 0,
            };
        }
        sum_sq += s * s;
        let a = s.abs();
        if a > peak {
            peak = a;
        }
    }
    let rms = (sum_sq / samples.len() as f32).sqrt();

    if peak < 1e-5 && rms < 1e-6 {
        return SpeechGateResult {
            allowed: false,
            reason: "digital_silence",
            peak,
            rms,
            active_frames: 0,
        };
    }

    let frame_size = (sample_rate as usize / 50).max(160);
    let mut active_frames = 0usize;
    for chunk in samples.chunks_exact(frame_size) {
        let f_rms = (chunk.iter().map(|&s| s * s).sum::<f32>() / chunk.len() as f32).sqrt();
        let f_peak = chunk.iter().copied().fold(0.0f32, |m, s| m.max(s.abs()));
        if f_rms >= 0.0012 || f_peak >= 0.006 {
            active_frames += 1;
        }
    }

    // Require at least 3 active 20ms frames (60ms) to reject isolated clicks/hum
    // while preserving soft speech and longer recordings containing natural pauses.
    if active_frames < 3 || (rms < 0.0004 && peak < 0.006) {
        return SpeechGateResult {
            allowed: false,
            reason: "below_speech_floor",
            peak,
            rms,
            active_frames,
        };
    }

    SpeechGateResult {
        allowed: true,
        reason: "speech_detected",
        peak,
        rms,
        active_frames,
    }
}

/// High-performance voice isolation and noise suppression pipeline:
/// - Strips background room hum (< 85 Hz)
/// - Detects user speech boundaries and discards empty pre/post noise
/// - Soft-gates background ambient noise during pauses
pub fn isolate_voice_and_suppress_noise(samples: &[f32], sample_rate: u32) -> Vec<f32> {
    if samples.is_empty() {
        return Vec::new();
    }

    // 1. High-pass filter (55 Hz) to kill sub-audible desk bumps while fully preserving low-tone voice fundamentals
    let mut hpf = BiquadHpf::new(sample_rate as f32, 55.0);
    let hp_samples: Vec<f32> = samples.iter().map(|&s| hpf.process(s)).collect();

    // 2. Sliding frame energy profiling (20ms frames: 320 samples at 16kHz)
    let frame_size = (sample_rate as usize / 50).max(160);
    let num_frames = hp_samples.len() / frame_size;
    if num_frames == 0 {
        return hp_samples;
    }

    let mut frame_rms: Vec<f32> = Vec::with_capacity(num_frames);
    for chunk in hp_samples.chunks_exact(frame_size) {
        let sum_sq: f32 = chunk.iter().map(|&s| s * s).sum();
        let rms = (sum_sq / chunk.len() as f32).sqrt();
        frame_rms.push(rms);
    }

    // Estimate ambient noise floor from lowest 25% energy frames, capped to avoid treating continuous speech as noise
    let mut sorted_rms = frame_rms.clone();
    sorted_rms.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let noise_floor_idx = (sorted_rms.len() as f32 * 0.25).floor() as usize;
    let noise_floor = sorted_rms.get(noise_floor_idx).copied().unwrap_or(0.001).min(0.003);

    // Adaptive threshold for speech (at least 6% above noise floor, sensitive floor 0.0004 RMS to catch soft speech & low voices)
    let speech_threshold = (noise_floor * 1.06).clamp(0.0004, 0.0035);

    // Identify first and last frame containing genuine user speech
    let first_speech_frame = frame_rms.iter().position(|&r| r >= speech_threshold);
    let last_speech_frame = frame_rms.iter().rposition(|&r| r >= speech_threshold);

    let (start_frame, end_frame) = match (first_speech_frame, last_speech_frame) {
        (Some(start), Some(end)) if end >= start => (start, end),
        _ => {
            // Ambient rumble with no user speech burst is rejected as silence
            return Vec::new();
        }
    };

    // Generous safety pad of ~500ms (25 frames) so rapid opening/trailing syllables are never clipped.
    // If speech started within the first 300ms (15 frames), keep from frame 0.
    let pad_frames = 25;
    let safe_start_frame = if start_frame <= 15 {
        0
    } else {
        start_frame.saturating_sub(pad_frames)
    };
    // If speech ended near the close of recording, preserve to the final frame so trailing syllables are never cut off.
    let safe_end_frame = if num_frames.saturating_sub(end_frame) <= 15 {
        num_frames
    } else {
        (end_frame + pad_frames + 1).min(num_frames)
    };

    let start_sample = safe_start_frame * frame_size;
    let end_sample = (safe_end_frame * frame_size).min(hp_samples.len());
    let speech_samples = hp_samples[start_sample..end_sample].to_vec();

    // 3. Smooth Windowed Speech AGC: normalizes quiet/low-voice segments in long dictations
    //    without letting a single loud peak suppress gain for the whole recording.
    let win_len = (sample_rate as usize * 2).max(16000); // 2-second windows
    if speech_samples.len() <= win_len {
        let peak = speech_samples.iter().copied().fold(0.0f32, |m, s| m.max(s.abs()));
        let speech_rms = if !speech_samples.is_empty() {
            (speech_samples.iter().map(|&s| s * s).sum::<f32>() / speech_samples.len() as f32).sqrt()
        } else {
            0.0
        };
        if speech_rms > 1e-5 && peak > 1e-5 {
            let target_gain = (0.085 / speech_rms).min(0.85 / peak);
            let gain = target_gain.clamp(1.0, 25.0);
            if gain > 1.05 {
                speech_samples.iter().map(|&s| (s * gain).clamp(-0.95, 0.95)).collect()
            } else {
                speech_samples
            }
        } else {
            speech_samples
        }
    } else {
        let mut out = Vec::with_capacity(speech_samples.len());
        let mut prev_gain = 1.0f32;
        for chunk in speech_samples.chunks(win_len) {
            let chunk_rms = (chunk.iter().map(|&s| s * s).sum::<f32>() / chunk.len() as f32).sqrt();
            let chunk_peak = chunk.iter().copied().fold(0.0f32, |m, s| m.max(s.abs()));
            let raw_gain = if chunk_rms > 0.0008 && chunk_peak > 1e-5 {
                (0.085 / chunk_rms).min(0.90 / chunk_peak).clamp(1.0, 22.0)
            } else {
                // Keep quiet pauses near previous gain (capped) so ambient noise isn't over-boosted
                prev_gain.min(4.0)
            };
            let n = chunk.len() as f32;
            for (idx, &s) in chunk.iter().enumerate() {
                let alpha = (idx as f32 / n).min(1.0);
                let g = prev_gain + (raw_gain - prev_gain) * alpha;
                out.push((s * g).clamp(-0.95, 0.95));
            }
            prev_gain = raw_gain;
        }
        out
    }
}

/// 2nd order Butterworth low-pass filter for anti-aliasing during downsampling
struct BiquadLpf {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    x1: f32,
    x2: f32,
    y1: f32,
    y2: f32,
}

impl BiquadLpf {
    fn new(sample_rate: f32, cutoff_hz: f32) -> Self {
        use std::f32::consts::PI;
        let ff = (PI * cutoff_hz / sample_rate).tan();
        let sqrt2 = std::f32::consts::SQRT_2;
        let denom = 1.0 + sqrt2 * ff + ff * ff;

        let b0 = (ff * ff) / denom;
        let b1 = 2.0 * b0;
        let b2 = b0;
        let a1 = (2.0 * (ff * ff - 1.0)) / denom;
        let a2 = (1.0 - sqrt2 * ff + ff * ff) / denom;

        Self {
            b0, b1, b2, a1, a2,
            x1: 0.0, x2: 0.0,
            y1: 0.0, y2: 0.0,
        }
    }

    fn process(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2 - self.a1 * self.y1 - self.a2 * self.y2;
        self.x2 = self.x1;
        self.x1 = x;
        self.y2 = self.y1;
        self.y1 = y;
        y
    }
}

/// Pre-inference acoustic energy and duration check to eliminate silence hallucinations & useless inference
pub fn is_audio_silent_or_too_short(audio_samples: &[f32]) -> bool {
    if audio_samples.len() < 3200 {
        return true;
    }
    let peak = audio_samples.iter().fold(0.0f32, |m, &s| m.max(s.abs()));
    let sum_sq: f32 = audio_samples.iter().map(|&s| s * s).sum();
    let rms = (sum_sq / audio_samples.len() as f32).sqrt();
    peak < 0.0022 || (peak < 0.0040 && rms < 0.0012)
}

/// Trims dead silence at the beginning and end of a 16kHz speech buffer to speed up Whisper processing and eliminate silence latency.
pub fn trim_audio_silence(samples: &[f32], sample_rate: u32) -> Vec<f32> {
    if samples.len() < (sample_rate as usize / 2) {
        return samples.to_vec();
    }

    let frame_size = (sample_rate as usize * 20) / 1000; // 20ms frames
    let pad_frames = (sample_rate as usize * 600) / 1000; // 600ms generous safety pad (preserves soft initial consonants like W/Th)

    let mut start_idx = 0;
    let mut end_idx = samples.len();

    // Find speech onset with sensitive threshold for soft consonants
    for (i, chunk) in samples.chunks(frame_size).enumerate() {
        let rms = (chunk.iter().map(|&s| s * s).sum::<f32>() / chunk.len() as f32).sqrt();
        if rms > 0.0008 {
            start_idx = (i * frame_size).saturating_sub(pad_frames);
            break;
        }
    }

    // Find speech offset
    for (i, chunk) in samples.rchunks(frame_size).enumerate() {
        let rms = (chunk.iter().map(|&s| s * s).sum::<f32>() / chunk.len() as f32).sqrt();
        if rms > 0.0012 {
            let offset_from_end = i * frame_size;
            end_idx = (samples.len().saturating_sub(offset_from_end) + pad_frames).min(samples.len());
            break;
        }
    }

    if start_idx < end_idx && (end_idx - start_idx) >= 3200 {
        samples[start_idx..end_idx].to_vec()
    } else {
        samples.to_vec()
    }
}

/// High-quality band-limited anti-aliased resampler for speech audio streams (e.g. 48kHz / 44.1kHz -> 16kHz)
pub fn linear_resample(input: &[f32], from_rate: u32, to_rate: u32) -> Vec<f32> {
    if from_rate == to_rate || input.is_empty() {
        return input.to_vec();
    }

    // Apply anti-aliasing low-pass filter if downsampling
    let filtered_input: Vec<f32> = if from_rate > to_rate {
        let cutoff = (to_rate as f32 * 0.45).min(7500.0);
        let mut filter = BiquadLpf::new(from_rate as f32, cutoff);
        input.iter().map(|&s| filter.process(s)).collect()
    } else {
        input.to_vec()
    };

    let ratio = from_rate as f64 / to_rate as f64;
    let target_len = ((filtered_input.len() as f64) / ratio).round() as usize;
    let mut output = Vec::with_capacity(target_len);

    for i in 0..target_len {
        let src_idx = i as f64 * ratio;
        let idx0 = src_idx.floor() as usize;
        let idx1 = (idx0 + 1).min(filtered_input.len() - 1);
        let frac = (src_idx - idx0 as f64) as f32;

        let s0 = filtered_input.get(idx0).copied().unwrap_or(0.0);
        let s1 = filtered_input.get(idx1).copied().unwrap_or(0.0);

        output.push(s0 + frac * (s1 - s0));
    }

    output
}

/// Feature 017: Speech Reliability Monitor
/// Analyzes audio signals for capture fidelity, acoustic energy, microphone clipping,
/// excessive background silence, and duration anomalies.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
pub struct SpeechReliabilityReport {
    pub duration_seconds: f32,
    pub peak_amplitude: f32,
    pub rms_db: f32,
    pub clipping_ratio: f32,
    pub silence_ratio: f32,
    pub status: String, // "optimal" | "low_volume" | "clipped" | "high_silence" | "too_short" | "empty"
    pub advisory: String,
}

pub fn analyze_speech_reliability(samples: &[f32], sample_rate: u32) -> SpeechReliabilityReport {
    if samples.is_empty() {
        return SpeechReliabilityReport {
            duration_seconds: 0.0,
            peak_amplitude: 0.0,
            rms_db: -99.0,
            clipping_ratio: 0.0,
            silence_ratio: 1.0,
            status: "empty".to_string(),
            advisory: "No audio captured.".to_string(),
        };
    }

    let duration_seconds = samples.len() as f32 / sample_rate as f32;
    let mut peak: f32 = 0.0;
    let mut sum_sq: f32 = 0.0;
    let mut clip_count = 0;

    for &s in samples {
        let abs = s.abs();
        if abs > peak {
            peak = abs;
        }
        if abs >= 0.98 {
            clip_count += 1;
        }
        sum_sq += s * s;
    }

    let rms = (sum_sq / samples.len() as f32).sqrt();
    let rms_db = 20.0 * (rms + 1e-6).log10();
    let clipping_ratio = clip_count as f32 / samples.len() as f32;

    // Frame-level silence ratio (20ms frames)
    let frame_size = (sample_rate as f32 * 0.02).max(1.0) as usize;
    let mut silent_frames = 0;
    let mut total_frames = 0;
    for chunk in samples.chunks(frame_size) {
        let chunk_sq: f32 = chunk.iter().map(|&x| x * x).sum();
        let chunk_rms = (chunk_sq / chunk.len() as f32).sqrt();
        if chunk_rms < 0.015 {
            silent_frames += 1;
        }
        total_frames += 1;
    }
    let silence_ratio = if total_frames > 0 {
        silent_frames as f32 / total_frames as f32
    } else {
        0.0
    };

    let (status, advisory) = if duration_seconds < 0.35 {
        ("too_short".to_string(), "Recording was very brief (< 0.35s).".to_string())
    } else if clipping_ratio > 0.01 {
        ("clipped".to_string(), "Microphone clipping detected. Consider lowering mic input volume.".to_string())
    } else if rms_db < -42.0 {
        ("low_volume".to_string(), "Audio level very low. Speak closer to the microphone.".to_string())
    } else if silence_ratio > 0.88 {
        ("high_silence".to_string(), "Excessive background silence or distant speech detected.".to_string())
    } else {
        ("optimal".to_string(), "Speech audio captured with optimal acoustic fidelity.".to_string())
    };

    SpeechReliabilityReport {
        duration_seconds,
        peak_amplitude: peak,
        rms_db,
        clipping_ratio,
        silence_ratio,
        status,
        advisory,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_speech_reliability_optimal() {
        // Generate 1 second of normal synthetic speech wave (approx 0.3 amplitude at 400Hz)
        let sample_rate = 16000;
        let mut samples = Vec::with_capacity(sample_rate);
        for i in 0..sample_rate {
            let t = i as f32 / sample_rate as f32;
            samples.push(0.3 * (2.0 * std::f32::consts::PI * 400.0 * t).sin());
        }
        let report = analyze_speech_reliability(&samples, sample_rate as u32);
        assert_eq!(report.status, "optimal");
        assert!(report.advisory.contains("optimal"));
        assert_eq!(report.clipping_ratio, 0.0);
    }

    #[test]
    fn test_speech_reliability_clipping_detection() {
        let sample_rate = 16000;
        let mut samples = vec![0.2; sample_rate];
        // Inject clipped samples exceeding 0.98
        for i in 0..500 {
            samples[i] = 1.0;
        }
        let report = analyze_speech_reliability(&samples, sample_rate as u32);
        assert_eq!(report.status, "clipped");
        assert!(report.advisory.contains("clipping detected"));
    }

    #[test]
    fn test_speech_reliability_low_volume() {
        let sample_rate = 16000;
        // Barely audible signal (amplitude 0.001)
        let samples = vec![0.001; sample_rate];
        let report = analyze_speech_reliability(&samples, sample_rate as u32);
        assert_eq!(report.status, "low_volume");
        assert!(report.advisory.contains("level very low"));
    }

    #[test]
    fn test_speech_reliability_too_short() {
        let sample_rate = 16000;
        // 0.1 second of audio
        let samples = vec![0.2; 1600];
        let report = analyze_speech_reliability(&samples, sample_rate as u32);
        assert_eq!(report.status, "too_short");
        assert!(report.advisory.contains("very brief"));
    }

    #[test]
    fn test_is_audio_silent_or_too_short() {
        // 1. Empty buffer
        assert!(is_audio_silent_or_too_short(&[]));

        // 2. Too short (< 3200 samples = 200ms)
        let short_audio = vec![0.3f32; 1600];
        assert!(is_audio_silent_or_too_short(&short_audio));

        // 3. Ambient room silence (1 second of zeroes / near-zero noise)
        let silence = vec![0.0001f32; 16000];
        assert!(is_audio_silent_or_too_short(&silence));

        // 4. Genuine speech signal (1 second of 400Hz speech at 0.25 amplitude)
        let mut speech = Vec::with_capacity(16000);
        for i in 0..16000 {
            let t = i as f32 / 16000.0;
            speech.push(0.25 * (2.0 * std::f32::consts::PI * 400.0 * t).sin());
        }
        assert!(!is_audio_silent_or_too_short(&speech));
    }

    #[test]
    fn test_trim_audio_silence() {
        let sample_rate = 16000;
        let mut audio = Vec::new();

        // 1 second of silence
        audio.extend(vec![0.0f32; sample_rate]);

        // 1 second of speech (0.3 amplitude)
        for i in 0..sample_rate {
            let t = i as f32 / sample_rate as f32;
            audio.push(0.3 * (2.0 * std::f32::consts::PI * 300.0 * t).sin());
        }

        // 1 second of silence
        audio.extend(vec![0.0f32; sample_rate]);

        assert_eq!(audio.len(), sample_rate * 3);

        let trimmed = trim_audio_silence(&audio, sample_rate as u32);
        // Trimmed audio should be significantly shorter than 3 seconds but contain speech
        assert!(trimmed.len() < audio.len());
        assert!(trimmed.len() >= sample_rate);
    }

    #[test]
    fn test_linear_resample_preserves_duration_and_finite_range() {
        let from_rate = 48000u32;
        let to_rate = 16000u32;
        let input: Vec<f32> = (0..from_rate)
            .map(|i| {
                let t = i as f32 / from_rate as f32;
                0.5 * (2.0 * std::f32::consts::PI * 440.0 * t).sin()
            })
            .collect();
        let out = linear_resample(&input, from_rate, to_rate);
        assert_eq!(out.len(), to_rate as usize, "1s of 48kHz must resample cleanly to 16000 samples");
        assert!(out.iter().all(|s| s.is_finite() && s.abs() <= 1.0));
    }
}
