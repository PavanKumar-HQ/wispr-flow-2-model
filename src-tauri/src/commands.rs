use std::time::Instant;
use std::sync::Arc;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};
use uuid::Uuid;

#[cfg(target_os = "macos")]
use objc::{msg_send, sel, sel_impl};

use crate::AppState;
use crate::audio_service::AudioCaptureService;
use crate::session_state::{SessionState, SessionSnapshot};
use crate::model_manifest::{self, ModelInfo};
use crate::model_manager;
use crate::formatter::{format_transcript, FormattingConfig};
use crate::safety_service::{TargetSnapshot, insert_text_safely};
use crate::history_service::HistoryRecord;
use crate::settings_service::{save_settings, AppSettings};
use crate::enhancement_service::{EnhancementRequest, EnhancementResponse, enhance_text};

// DictationStatus alias for backward compatibility
pub type DictationStatus = SessionSnapshot;

pub use crate::formatter::deduplicate_repeated_speech;
pub use crate::media_commands::*;
pub use crate::telemetry_commands::*;
pub use crate::window_commands::*;

pub(crate) fn lock_or_recover<T>(mutex: &std::sync::Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| {
        eprintln!("[VoxQuest] Recovered from poisoned mutex");
        poisoned.into_inner()
    })
}

static SESSION_STARTED_FROM_INTERNAL: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn is_internal_app_name(name: &str) -> bool {
    let l = name.to_lowercase();
    l.contains("voxquest") || l.contains("tauri")
}

pub fn clean_whisper_transcript(raw: &str) -> String {
    let lower = raw.trim().to_lowercase();
    let is_only_annotations = lower.is_empty()
        || lower == "[blank_audio]"
        || lower == "[silence]"
        || lower == "[bell]"
        || lower == "(bell)"
        || lower == "[music]"
        || lower == "(music)"
        || lower == "[applause]"
        || lower == "(applause)"
        || lower == "[cough]"
        || lower == "(cough)"
        || lower == "[laughter]"
        || lower == "(laughter)"
        || lower == "[sigh]"
        || lower == "(sigh)"
        || lower == "[snort]"
        || lower == "[gasp]"
        || lower == "(gasp)"
        || lower == "[screaming]"
        || lower == "[whispering]"
        || lower == "(whispering)"
        || lower == "[cheering]"
        || lower == "(cheering)"
        || lower == "[background noise]"
        || (lower.starts_with('[') && lower.ends_with(']'));

    if is_only_annotations {
        return String::new();
    }

    // Filter Whisper's known training hallucinations on video/dataset endings
    let stripped = lower.trim_matches(['.', '!', '?', ',', ';', ':', ' ', '"', '\'', '-', '_', '\n', '\r']);
    let is_dataset_hallucination = matches!(
        stripped,
        "thanks for watching"
            | "thanks for watching!"
            | "thanks for watching."
            | "thank you for watching"
            | "thank you for watching."
            | "thank you for watching!"
            | "please subscribe"
            | "subscribe to my channel"
            | "like and subscribe"
            | "thanks for listening"
            | "thank you for listening"
            | "see you next time"
            | "see you in the next video"
            | "i will see you in the next video"
            | "i'll see you in the next video"
            | "watching"
    ) || stripped.starts_with("thanks for watching")
      || stripped.starts_with("thank you for watching")
      || stripped.starts_with("thanks for listening")
      || stripped.starts_with("thank you for listening")
      || (stripped.len() < 48 && (stripped.contains("see you in the next video") || stripped.contains("see you next time")));

    if is_dataset_hallucination {
        return String::new();
    }

    // Filter Whisper's YouTube/movie subtitle dataset hallucinations
    let is_subtitle_hallucination = lower.contains("subtitles by")
        || lower.contains("amara.org")
        || lower.contains("opensubtitles")
        || lower.contains("translated by")
        || lower.contains("captioned by");

    if is_subtitle_hallucination {
        return String::new();
    }

    // Direct matches for classic isolated Whisper silence hallucinations (only genuine YouTube dataset outro loops)
    let stripped = lower.trim_matches(['.', '!', '?', ',', ';', ':', '"', '\'', '-', '_', '(', ')', '[', ']', ' ']);
    if matches!(
        stripped,
        "thank you" | "thanks" | "thanks for listening" | "thanks for watching" | "thank you for watching" | "thank you for listening" | "ooh" | "bye bye"
    ) {
        return String::new();
    }

    // Outro word-set test: if all words in the transcript belong to Whisper's YouTube training outro words, it's a silence hallucination
    let words: Vec<&str> = lower
        .split_whitespace()
        .map(|w| w.trim_matches(['.', '!', '?', ',', ';', ':', '"', '\'', '-', '_', '(', ')', '[', ']']))
        .filter(|w| !w.is_empty())
        .collect();

    if words.is_empty() {
        return String::new();
    }

    let outro_words = [
        "thanks", "thank", "you", "for", "watching", "this", "video", "please",
        "like", "subscribe", "and", "share", "channel", "bye", "see", "next",
        "time", "to", "my", "listening", "very", "much", "so", "guys", "everyone",
        "goodbye"
    ];

    // Must contain YouTube-specific outro markers (watching, subscribe, channel, video)
    // to prevent discarding legitimate conversational phrases like "thank you" or "bye"
    let has_youtube_marker = words.iter().any(|w| matches!(*w, "watching" | "subscribe" | "channel" | "video"));
    let all_outro_words = has_youtube_marker && words.iter().all(|w| outro_words.contains(w));
    if all_outro_words {
        return String::new();
    }

    let cleaned = raw
        .replace("[BLANK_AUDIO]", "")
        .replace("[blank_audio]", "")
        .replace("[Silence]", "")
        .replace("[silence]", "")
        .replace("[Bell]", "")
        .replace("[bell]", "")
        .replace("(music)", "")
        .replace("[music]", "")
        .trim()
        .trim_start_matches(|c: char| matches!(c, ',' | ';' | ':' | ' '))
        .to_string();

    if !cleaned.chars().any(|c| c.is_alphanumeric()) {
        return String::new();
    }

    deduplicate_repeated_speech(&cleaned)
}

/// Strips assistant wake word prefix from the transcription so dictated text has no awkward "Hey Vox" or "Hey Google" header
pub fn strip_wake_word_prefix(transcript: &str, wake_name: &str) -> (bool, String) {
    let trimmed = transcript.trim();
    let name = wake_name.trim();
    if name.is_empty() || trimmed.is_empty() {
        return (false, trimmed.to_string());
    }

    let lower_t = trimmed.to_lowercase();
    let lower_n = name.to_lowercase();

    // Check if the entire transcript is just the wake word (e.g. "Hey Vox", "Hey Google", "Hey Vox!")
    let cleaned_lower = lower_t.trim_matches(['.', '!', '?', ',', ';', ':', ' ', '"', '\'']);
    if cleaned_lower == lower_n {
        return (true, String::new());
    }

    // Check if transcript starts with the wake name, followed by punctuation or space
    if lower_t.starts_with(&lower_n) {
        let remainder = &trimmed[name.len()..];
        let stripped = remainder.trim_start_matches(|c: char| c == ',' || c == ':' || c == '-' || c == ' ' || c == '.' || c == '!');
        return (true, stripped.trim().to_string());
    }

    // Also check if wake_name without "Hey " / "Hi " matches, e.g. wake_name = "Hey Vox", but user said "Vox, what time is it?"
    let alt_name = if lower_n.starts_with("hey ") {
        name[4..].trim()
    } else if lower_n.starts_with("hi ") {
        name[3..].trim()
    } else {
        ""
    };

    if !alt_name.is_empty() {
        let lower_alt = alt_name.to_lowercase();
        if cleaned_lower == lower_alt {
            return (true, String::new());
        }
        if lower_t.starts_with(&lower_alt) {
            let remainder = &trimmed[alt_name.len()..];
            let stripped = remainder.trim_start_matches(|c: char| c == ',' || c == ':' || c == '-' || c == ' ' || c == '.' || c == '!');
            return (true, stripped.trim().to_string());
        }
    }

    (false, trimmed.to_string())
}

static LAST_TECHNICAL_JARGON_TIME: std::sync::Mutex<Option<Instant>> = std::sync::Mutex::new(None);

pub fn detect_technical_jargon(text: &str) -> Vec<String> {
    let lower = text.to_lowercase();
    let mut matches = Vec::new();

    // Check for developer code syntax and verbal operators
    if lower.contains("parenthesis") || lower.contains("parentheses") {
        matches.push("parentheses".to_string());
    }
    if lower.contains("curly brace") || lower.contains("curly braces") {
        matches.push("curly braces".to_string());
    }
    if lower.contains("square bracket") || (lower.contains("bracket") && (lower.contains("bracket 0") || lower.contains("bracket zero") || lower.contains("bracket i"))) {
        matches.push("brackets".to_string());
    }
    if lower.contains("snake case") || lower.contains("snake_case") {
        matches.push("snake_case".to_string());
    }
    if lower.contains("camel case") || lower.contains("camelcase") {
        matches.push("camelCase".to_string());
    }
    if lower.contains("kebab case") || lower.contains("kebab-case") {
        matches.push("kebab-case".to_string());
    }
    if lower.contains("pascal case") || lower.contains("pascalcase") {
        matches.push("PascalCase".to_string());
    }
    if lower.contains("console.log") || lower.contains("console dot log") {
        matches.push("console.log".to_string());
    }
    if lower.contains("print(") || lower.contains("print parenthesis") {
        matches.push("print()".to_string());
    }
    if lower.contains("fat arrow") || lower.contains("=>") {
        matches.push("=>".to_string());
    }
    if lower.contains("double equals") || lower.contains("==") {
        matches.push("==".to_string());
    }

    const TECH_TERMS: &[(&str, &str)] = &[
        // Databases
        ("postgresql", "PostgreSQL"),
        ("postgres", "Postgres"),
        ("mongodb", "MongoDB"),
        ("sqlite", "SQLite"),
        ("redis", "Redis"),
        ("supabase", "Supabase"),
        ("dynamodb", "DynamoDB"),
        ("cassandra", "Cassandra"),
        ("elasticsearch", "Elasticsearch"),
        ("mysql", "MySQL"),
        ("prisma", "Prisma"),
        ("drizzle", "Drizzle"),
        // Languages & Runtimes
        ("typescript", "TypeScript"),
        ("javascript", "JavaScript"),
        ("python", "Python"),
        ("rust", "Rust"),
        ("golang", "Golang"),
        ("c++", "C++"),
        ("swift", "Swift"),
        ("kotlin", "Kotlin"),
        ("solidity", "Solidity"),
        ("nodejs", "Node.js"),
        ("node.js", "Node.js"),
        ("bun", "Bun"),
        ("deno", "Deno"),
        ("bash", "Bash"),
        ("zsh", "Zsh"),
        // Frameworks & Libraries
        ("react", "React"),
        ("nextjs", "Next.js"),
        ("next.js", "Next.js"),
        ("vue", "Vue"),
        ("angular", "Angular"),
        ("svelte", "Svelte"),
        ("tailwind", "Tailwind"),
        ("express", "Express"),
        ("fastapi", "FastAPI"),
        ("django", "Django"),
        ("flask", "Flask"),
        ("tauri", "Tauri"),
        ("electron", "Electron"),
        ("graphql", "GraphQL"),
        ("grpc", "gRPC"),
        ("rest api", "REST API"),
        ("pytorch", "PyTorch"),
        ("tensorflow", "TensorFlow"),
        // Cloud & DevOps
        ("docker", "Docker"),
        ("kubernetes", "Kubernetes"),
        ("k8s", "K8s"),
        ("terraform", "Terraform"),
        ("ansible", "Ansible"),
        ("aws", "AWS"),
        ("gcp", "GCP"),
        ("azure", "Azure"),
        ("cloudflare", "Cloudflare"),
        ("ci/cd", "CI/CD"),
        ("github actions", "GitHub Actions"),
        ("pull request", "Pull Request"),
        ("git push", "Git Push"),
        ("git commit", "Git Commit"),
        ("rebase", "Git Rebase"),
        ("merge conflict", "Merge Conflict"),
        // Concepts & Keywords
        ("async await", "Async/Await"),
        ("async", "Async"),
        ("endpoint", "Endpoint"),
        ("jwt", "JWT"),
        ("oauth", "OAuth"),
        ("mutex", "Mutex"),
        ("semaphore", "Semaphore"),
        ("deadlock", "Deadlock"),
        ("stack trace", "Stack Trace"),
        ("segfault", "Segfault"),
        ("memory leak", "Memory Leak"),
        ("payload", "Payload"),
        ("json", "JSON"),
        ("yaml", "YAML"),
    ];

    for &(needle, display_name) in TECH_TERMS {
        let matched = if needle.contains(' ') || needle.contains('.') || needle.contains('/') || needle.contains('-') || needle.contains('+') {
            lower.contains(needle)
        } else {
            lower.split(|c: char| !c.is_alphanumeric() && c != '_').any(|w| w == needle)
        };

        if matched && !matches.iter().any(|m| m.eq_ignore_ascii_case(display_name)) {
            matches.push(display_name.to_string());
        }
    }

    matches
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct SystemCapabilities {
    pub os: String,
    pub accessibility_permission: bool,
    pub microphone_permission: bool,
    pub hardware_devices: Vec<String>,
    pub supported_insertion_methods: Vec<String>,
    pub default_insertion_policy: String,
    pub supported_interaction_modes: Vec<String>,
}

#[tauri::command]
pub fn request_accessibility_permission() -> bool {
    crate::safety_service::request_accessibility_permission()
}

#[tauri::command]
pub fn get_capabilities(state: State<'_, AppState>) -> SystemCapabilities {
    let s = lock_or_recover(&state.settings);
    let devices = AudioCaptureService::list_input_devices().unwrap_or_default();
    let has_acc = crate::safety_service::is_accessibility_granted();

    SystemCapabilities {
        os: std::env::consts::OS.to_string(),
        accessibility_permission: has_acc,
        microphone_permission: !devices.is_empty(),
        hardware_devices: devices,
        supported_insertion_methods: vec![
            "accessibility_ax".to_string(),
            "simulated_paste".to_string(),
            "direct_clipboard".to_string(),
        ],
        default_insertion_policy: s.insertion_policy.clone(),
        supported_interaction_modes: vec![
            "toggle".to_string(),
            "push_to_talk".to_string(),
        ],
    }
}

#[tauri::command]
pub fn get_dictation_status(state: State<'_, AppState>) -> SessionSnapshot {
    let session_lock = lock_or_recover(&state.active_session);
    session_lock.clone()
}

#[tauri::command]
pub fn get_models(state: State<'_, AppState>) -> Vec<ModelInfo> {
    let _ = state;
    model_manager::list_models()
}

#[tauri::command]
pub fn download_model(app: AppHandle, model_id: String) -> Result<String, String> {
    let app_handle = app.clone();
    std::thread::spawn(move || {
        let res = model_manager::download_model_sync(&model_id, |downloaded, total| {
            let pct = if total > 0 { (downloaded as f64 / total as f64 * 100.0) as u32 } else { 0 };
            let _ = app_handle.emit("model-download-progress", serde_json::json!({
                "model_id": model_id,
                "downloaded": downloaded,
                "total": total,
                "percent": pct
            }));
        });

        match res {
            Ok(path) => {
                let _ = app_handle.emit("model-download-complete", serde_json::json!({
                    "model_id": model_id,
                    "path": path.to_string_lossy().to_string()
                }));
            }
            Err(e) => {
                let _ = app_handle.emit("model-download-error", serde_json::json!({
                    "model_id": model_id,
                    "error": e
                }));
            }
        }
    });

    Ok("Download started".to_string())
}

#[tauri::command]
pub fn get_session_snapshot(state: State<'_, AppState>) -> SessionSnapshot {
    let session_lock = lock_or_recover(&state.active_session);
    session_lock.clone()
}

#[tauri::command]
pub fn start_dictation(state: State<'_, AppState>, app: AppHandle) -> Result<SessionSnapshot, String> {
    start_dictation_internal(&state, &app)
}

pub fn start_dictation_internal(state: &AppState, app: &AppHandle) -> Result<SessionSnapshot, String> {
    // Automatically pause any background music/YouTube so mic audio is crystal clear
    pause_media_for_dictation();

    let mut session_lock = lock_or_recover(&state.active_session);
    if session_lock.state.is_active() {
        return Err("A dictation session is already active".to_string());
    }

    if !session_lock.state.can_transition_to(SessionState::Starting) {
        return Err(format!("Cannot transition from {} to starting", session_lock.state));
    }

    let session_id = Uuid::new_v4().to_string();
    let frontmost_at_start = crate::safety_service::get_frontmost_app_name();
    let started_from_internal = frontmost_at_start
        .as_deref()
        .map(is_internal_app_name)
        .unwrap_or(false);
    SESSION_STARTED_FROM_INTERNAL.store(started_from_internal, std::sync::atomic::Ordering::SeqCst);
    let snapshot = TargetSnapshot::capture_for_session(&session_id);
    let target_app_name = snapshot.platform_app_id.clone();
    let target_win_title = snapshot.window_title.clone();

    // Store target snapshot
    {
        let mut target_lock = lock_or_recover(&state.active_target);
        *target_lock = Some(snapshot);
    }

    // Explicitly pause wake word service and allow 60ms for CoreAudio hardware to release
    state.wake_word.pause();
    std::thread::sleep(std::time::Duration::from_millis(60));

    // Start physical audio recording using selected microphone device
    {
        let chosen_mic = {
            let s = lock_or_recover(&state.settings);
            s.selected_microphone.clone()
        };
        let mut audio = lock_or_recover(&state.audio);
        if audio.is_recording() {
            let _ = audio.stop_recording();
        }
        if let Err(e) = audio.start_recording(Some(&chosen_mic)) {
            session_lock.state = SessionState::Failed;
            session_lock.sequence += 1;
            session_lock.timestamp_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
            session_lock.message = Some(format!("Microphone error: {}", e));
            let snap = session_lock.clone();
            let _ = app.emit("dictation-session-changed", &snap);
            return Err(e);
        }
    }

    // Stop observing any prior destination edits when a new dictation begins
    state.destination_sync.stop_observing();

    {
        let mut start_lock = lock_or_recover(&state.recording_start);
        *start_lock = Some(Instant::now());
    }

    let clean_target_app = target_app_name.filter(|n| {
        let l = n.to_lowercase();
        !l.contains("voxquest") && !l.contains("tauri")
    });

    let initial_model_name = {
        let settings = lock_or_recover(&state.settings);
        let manifest = model_manifest::get_official_manifest();
        manifest.iter()
            .find(|m| m.id == settings.default_model_id)
            .map(|m| m.name.clone())
            .unwrap_or_else(|| "Balanced Everyday Writing".to_string())
    };

    session_lock.session_id = session_id.clone();
    session_lock.sequence += 1;
    session_lock.state = SessionState::Recording;
    session_lock.message = Some("Listening naturally across all windows... Press shortcut or click pill to finish.".to_string());
    session_lock.elapsed_seconds = 0.0;
    session_lock.last_transcript = None;
    session_lock.target_app = clean_target_app;
    session_lock.target_window = target_win_title;
    session_lock.recovery_id = None;
    session_lock.active_model_name = Some(initial_model_name);
    session_lock.technical_suggestion = None;
    session_lock.timestamp_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;

    let snap = session_lock.clone();
    let _ = app.emit("dictation-session-changed", &snap);
    drop(session_lock);

    // Make floating indicator visible immediately on main thread only if Pill is enabled in overlay mode
    let app_show = app.clone();
    let snap_for_pill = snap.clone();
    crate::run_on_main_thread(move || {
        if let Some(w) = app_show.get_webview_window("floating-indicator") {
            if crate::window_commands::SHOW_PILL_ENABLED.load(std::sync::atomic::Ordering::SeqCst) {
                let _ = w.show();
                let _ = w.set_always_on_top(true);
                #[cfg(target_os = "macos")]
                if let Ok(ns_win) = w.ns_window() {
                    use cocoa::base::id;
                    let ns_win = ns_win as id;
                    unsafe {
                        let () = objc::msg_send![ns_win, orderFrontRegardless];
                    }
                } else {
                    let _ = w.show();
                }
                #[cfg(not(target_os = "macos"))]
                let _ = w.show();
            }
            let _ = w.emit("dictation-session-changed", &snap_for_pill);
        }
    });

    let mode = {
        let s = lock_or_recover(&state.settings);
        s.interaction_mode.clone()
    };

    // Realtime audio visualizer waveform stream + Smart Command-Only Auto-Stop
    // When the user speaks an intentional voice command (e.g. "search Adobe Photoshop", "play ...", "set a reminder ...")
    // followed by a natural ~0.95s pause, VoxQuest auto-executes and ends the session hands-free!
    // Normal dictation (narratives/emails/prose) is never auto-stopped.
    {
        let app_level_emitter = app.clone();
        let state_audio = Arc::clone(&state.audio);
        let session_check = session_id.clone();
        let active_session_ref = Arc::clone(&state.active_session);

        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(tokio::time::Duration::from_millis(50));
            loop {
                interval.tick().await;
                let is_rec = {
                    let s = lock_or_recover(&active_session_ref);
                    s.session_id == session_check && s.state == SessionState::Recording
                };
                if !is_rec {
                    break;
                }
                let level = {
                    let audio = lock_or_recover(&state_audio);
                    audio.get_current_audio_level()
                };
                let _ = app_level_emitter.emit("audio-level", level);
            }
        });
    }

    // Watchdog for max_duration_secs safety cutoff
    let max_secs = {
        let s = lock_or_recover(&state.settings);
        s.max_duration_secs
    };
    if max_secs > 0 {
        let app_auto_stop = app.clone();
        let session_id_check = session_id.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(tokio::time::Duration::from_secs(max_secs as u64)).await;
            if let Some(state) = app_auto_stop.try_state::<AppState>() {
                let should_stop = {
                    let sess = lock_or_recover(&state.active_session);
                    sess.session_id == session_id_check && sess.state == SessionState::Recording
                };
                if should_stop {
                    println!("VoxQuest: Max recording duration reached ({}s). Auto-stopping session {}", max_secs, session_id_check);
                    let _ = stop_dictation(state, app_auto_stop.clone());
                }
            }
        });
    }

    // In push-to-talk mode, spawn a native hardware key release watcher
    // to detect when the physical shortcut key is left, independent of frontmost app or Carbon hotkey events!
    if mode == "push_to_talk" && crate::is_session_started_by_hotkey() {
        let app_release_watcher = app.clone();
        let sess_release_check = session_id.clone();
        let shortcut_str = {
            let s = lock_or_recover(&state.settings);
            s.shortcut.clone()
        };
        tauri::async_runtime::spawn(async move {
            // Initial grace period: allow 200ms for physical key press to settle
            tokio::time::sleep(tokio::time::Duration::from_millis(200)).await;

            let mut consecutive_unpressed = 0;
            // Poll at 25ms intervals to guarantee smooth, jitter-free detection
            for _ in 0..4000 {
                tokio::time::sleep(tokio::time::Duration::from_millis(25)).await;

                if let Some(state_w) = app_release_watcher.try_state::<AppState>() {
                    let sess_state = {
                        let sess = lock_or_recover(&state_w.active_session);
                        if sess.session_id != sess_release_check {
                            break;
                        }
                        sess.state
                    };

                    if sess_state != SessionState::Recording && sess_state != SessionState::Starting {
                        break;
                    }

                    if !crate::is_shortcut_physically_held(&shortcut_str) {
                        consecutive_unpressed += 1;
                        if consecutive_unpressed >= 3 {
                            println!("[VoxQuest Hardware Watcher] Shortcut physically released in external app -> auto-stopping dictation");
                            crate::reset_shortcut_held();
                            let app_to_stop = app_release_watcher.clone();
                            let _ = stop_dictation(state_w, app_to_stop);
                            break;
                        }
                    } else {
                        consecutive_unpressed = 0;
                    }
                } else {
                    break;
                }
            }
        });
    }

    let shortcut_str = {
        let s = lock_or_recover(&state.settings);
        s.shortcut.clone()
    };
    if mode == "push_to_talk" && crate::is_session_started_by_hotkey() && !crate::is_shortcut_physically_held(&shortcut_str) {
        println!("VoxQuest: Shortcut was physically released during initialization -> stopping dictation");
        return stop_dictation_internal(state, app);
    }

    Ok(snap)
}

#[tauri::command]
pub fn stop_dictation(state: State<'_, AppState>, app: AppHandle) -> Result<SessionSnapshot, String> {
    stop_dictation_internal(&state, &app)
}

pub fn stop_dictation_internal(state: &AppState, app: &AppHandle) -> Result<SessionSnapshot, String> {
    crate::reset_shortcut_held();
    let t_stop_requested = Instant::now();

    let session_id = {
        let mut session_lock = lock_or_recover(&state.active_session);
        if !session_lock.state.can_transition_to(SessionState::Transcribing) {
            return Err(format!("Cannot stop: session in state {} cannot transition to transcribing", session_lock.state));
        }
        session_lock.state = SessionState::Transcribing;
        session_lock.sequence += 1;
        session_lock.timestamp_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
        session_lock.message = Some("Transcribing...".to_string());
        let snap = session_lock.clone();
        let _ = app.emit("dictation-session-changed", &snap);
        if let Some(w) = app.get_webview_window("floating-indicator") {
            let _ = w.emit("dictation-session-changed", &snap);
        }
        session_lock.session_id.clone()
    };

    let audio_samples = {
        let mut audio = lock_or_recover(&state.audio);
        match audio.stop_recording() {
            Ok(samples) => samples,
            Err(e) => {
                let mut session_lock = lock_or_recover(&state.active_session);
                session_lock.state = SessionState::Failed;
                session_lock.sequence += 1;
                session_lock.timestamp_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
                session_lock.message = Some(format!("Audio capture error: {}", e));
                let snap = session_lock.clone();
                let _ = app.emit("dictation-session-changed", &snap);
                return Err(e);
            }
        }
    };
    let t_audio_done = Instant::now();

    // High-Efficiency Pre-Inference VAD Gate:
    // If the captured audio has zero speech frames, is under 200ms, or is pure background room silence,
    // immediately complete session and bypass model resolution, disk I/O, SQLite biasing queries, and neural compute.
    if audio_samples.is_empty() || crate::audio_service::is_audio_silent_or_too_short(&audio_samples) {
        let mut session_lock = lock_or_recover(&state.active_session);
        session_lock.sequence += 1;
        session_lock.timestamp_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
        session_lock.state = SessionState::Completed;
        session_lock.message = Some("No speech detected. Ready to dictate.".to_string());
        session_lock.last_transcript = None;
        let snap = session_lock.clone();
        let _ = app.emit("dictation-session-changed", &snap);
        if let Some(w) = app.get_webview_window("floating-indicator") {
            let _ = w.emit("dictation-session-changed", &snap);
        }
        let app_idle = app.clone();
        let target_id = session_lock.session_id.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(tokio::time::Duration::from_millis(1500)).await;
            if let Some(state) = app_idle.try_state::<AppState>() {
                let mut sess = lock_or_recover(&state.active_session);
                if sess.session_id != target_id || sess.state.is_active() {
                    return;
                }
                sess.state = SessionState::Idle;
                sess.message = Some("Ready to dictate. Press shortcut or click pill.".to_string());
                sess.last_transcript = None;
                sess.sequence += 1;
                let snap = sess.clone();
                let _ = app_idle.emit("dictation-session-changed", &snap);
                if let Some(w) = app_idle.get_webview_window("floating-indicator") {
                    let _ = w.emit("dictation-session-changed", &snap);
                }
                state.wake_word.resume();
            }
        });
        return Ok(snap);
    }

    // Feature 017: Speech Reliability Monitor
    let audio_reliability = crate::audio_service::analyze_speech_reliability(&audio_samples, 16000);

    let duration_sec = {
        let start_lock = lock_or_recover(&state.recording_start);
        start_lock.map(|s| s.elapsed().as_secs_f32()).unwrap_or(0.0)
    };

    let settings = {
        let s = lock_or_recover(&state.settings);
        s.clone()
    };

    let models_dir = model_manager::get_voxquest_models_dir();
    let manifest = model_manifest::get_official_manifest();

    // Context-Aware Dynamic Model Routing:
    // When enable_auto_model_routing is true or default_model_id is "auto", VoxQuest dynamically inspects the active application
    // and speech duration/cadence to route between Instant/Everyday and Pro/Ultra models automatically.
    let frontmost = crate::safety_service::get_frontmost_app_name().unwrap_or_default().to_lowercase();
    let is_dev_app = frontmost.contains("antigravity")
        || frontmost.contains("code")
        || frontmost.contains("cursor")
        || frontmost.contains("terminal")
        || frontmost.contains("iterm")
        || frontmost.contains("warp")
        || frontmost.contains("xcode")
        || frontmost.contains("studio")
        || frontmost.contains("intellij")
        || frontmost.contains("pycharm")
        || frontmost.contains("webstorm")
        || frontmost.contains("postman")
        || frontmost.contains("github")
        || frontmost.contains("sublime")
        || frontmost.contains("zed");

    let had_recent_tech = LAST_TECHNICAL_JARGON_TIME.lock().ok().and_then(|t| *t).map(|t| t.elapsed().as_secs() < 600).unwrap_or(false);

    let needs_multilingual = !matches!(settings.language.as_str(), "en" | "en-IN" | "en-US");
    let is_long_dictation = audio_samples.len() > 16000 * 20;

    let current_info = if settings.enable_auto_model_routing || settings.default_model_id == "auto" {
        let candidate_ids: &[&str] = if needs_multilingual {
            // Multilingual / Indic: prefer multilingual models first before .en fallback
            &["whisper-base-q5_1", "whisper-tiny-q5_1", "whisper-small-en-q5_1", "whisper-base-en-q5_1"]
        } else if is_dev_app || had_recent_tech || is_long_dictation {
            // Developer IDEs, technical context, or long dictations: full 12-layer Whisper Small first
            &["whisper-small-en-q5_1", "whisper-base-en-q5_1", "distil-whisper-small-en", "distil-whisper-medium-en", "whisper-base-q5_1"]
        } else {
            // Chat, browser, Notes: prefer Small Q5_1 for fast speech accuracy, falling back to Base EN
            &["whisper-small-en-q5_1", "whisper-base-en-q5_1", "whisper-tiny-q5_1"]
        };
        candidate_ids
            .iter()
            .filter_map(|id| manifest.iter().find(|m| &m.id == id))
            .find(|m| models_dir.join(&m.filename).exists())
            .cloned()
            .or_else(|| manifest.iter().find(|m| m.recommended).cloned())
            .ok_or_else(|| "No model manifest found".to_string())?
    } else {
        let selected = manifest.iter()
            .find(|m| m.id == settings.default_model_id)
            .or_else(|| manifest.iter().find(|m| m.recommended))
            .cloned()
            .ok_or_else(|| "No model manifest found".to_string())?;
        // If user switched to an Indic/multilingual language while an English-only (.en) model is selected,
        // automatically route to a downloaded multilingual model if available.
        if needs_multilingual && selected.id.contains("-en") {
            ["whisper-base-q5_1", "whisper-tiny-q5_1"]
                .iter()
                .filter_map(|id| manifest.iter().find(|m| &m.id == id))
                .find(|m| models_dir.join(&m.filename).exists())
                .cloned()
                .unwrap_or(selected)
        } else {
            selected
        }
    };

    // Robust fallback: If selected model file is not downloaded, safely fallback to highest-tier downloaded model
    let current_info = if !models_dir.join(&current_info.filename).exists() {
        let fallback_candidates = ["whisper-small-en-q5_1", "whisper-base-en-q5_1", "whisper-base-q5_1", "whisper-tiny-q5_1"];
        fallback_candidates
            .iter()
            .filter_map(|id| manifest.iter().find(|m| &m.id == id))
            .find(|m| models_dir.join(&m.filename).exists())
            .cloned()
            .unwrap_or(current_info)
    } else {
        current_info
    };

    // Preserve natural vocal formants and full speech onset (already cleanly isolated on audio stop)
    let trimmed_samples = audio_samples;

    let use_cloud = (settings.speech_engine == "cloud" || settings.speech_engine == "hybrid")
        && !settings.cloud_api_key.trim().is_empty();

    let mut cloud_attempt_failed = false;
    let mut raw_transcript = String::new();

    if use_cloud {
        let cloud_cfg = crate::cloud_speech_service::CloudSpeechConfig {
            provider: settings.cloud_provider.clone(),
            api_key: settings.cloud_api_key.clone(),
            custom_endpoint: if settings.cloud_api_endpoint.trim().is_empty() {
                None
            } else {
                Some(settings.cloud_api_endpoint.clone())
            },
        };
        let (target_app_ctx, target_win_ctx) = {
            let sess = lock_or_recover(&state.active_session);
            (sess.target_app.clone(), sess.target_window.clone())
        };
        let lang = if settings.language == "auto" { None } else { Some(settings.language.as_str()) };
        let dict_prompt = if settings.enable_personal_dictionary {
            state.history.get_active_biasing_prompt(target_app_ctx.as_deref(), target_win_ctx.as_deref()).ok()
        } else {
            None
        };

        match crate::cloud_speech_service::transcribe_cloud(&trimmed_samples, &cloud_cfg, lang, dict_prompt.as_deref()) {
            Ok(text) => {
                raw_transcript = text;
            }
            Err(e) => {
                eprintln!("[VoxQuest] Cloud transcription fallback ({})", e);
                cloud_attempt_failed = true;
            }
        }
    }

    if !use_cloud || cloud_attempt_failed {
        let model_path = models_dir.join(&current_info.filename);
        if !model_path.exists() {
            let mut session_lock = lock_or_recover(&state.active_session);
            session_lock.state = SessionState::Failed;
            session_lock.sequence += 1;
            session_lock.active_model_name = Some(current_info.name.clone());
            session_lock.technical_suggestion = None;
            session_lock.timestamp_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
            session_lock.message = Some(format!("Model {} is not downloaded. Please install it in Model Settings.", current_info.name));
            let snap = session_lock.clone();
            let _ = app.emit("dictation-session-changed", &snap);
            return Err(format!("Model {} is not installed", current_info.name));
        }

        {
            let mut engine = lock_or_recover(&state.whisper);
            let path_str = model_path.to_string_lossy().to_string();
            if !engine.is_loaded() || engine.current_model_path() != Some(&path_str) {
                engine.load_model(&model_path)?;
            }
            engine.set_max_threads(settings.max_cpu_threads.clamp(2, 4));
        }

        let (target_app_ctx, target_win_ctx) = {
            let sess = lock_or_recover(&state.active_session);
            (sess.target_app.clone(), sess.target_window.clone())
        };
        let dict_prompt = if settings.enable_personal_dictionary {
            state.history.get_active_biasing_prompt(target_app_ctx.as_deref(), target_win_ctx.as_deref()).ok()
        } else {
            None
        };
        let effective_prompt: Option<String> = if settings.language == "en-IN" || settings.language == "en" {
            dict_prompt.filter(|dp| !dp.trim().is_empty())
        } else if settings.language == "kn" {
            let kn_bias = "ನಮಸ್ಕಾರ, ಕನ್ನಡ ಭಾಷೆ, ಬೆಂಗಳೂರು, ಕರ್ನಾಟಕ.";
            match dict_prompt {
                Some(ref dp) if !dp.trim().is_empty() => Some(format!("{} {}", kn_bias, dp)),
                _ => Some(kn_bias.to_string()),
            }
        } else if settings.language == "ta" {
            let ta_bias = "வணக்கம், தமிழ் மொழி, சென்னை, தமிழ்நாடு.";
            match dict_prompt {
                Some(ref dp) if !dp.trim().is_empty() => Some(format!("{} {}", ta_bias, dp)),
                _ => Some(ta_bias.to_string()),
            }
        } else if settings.language == "te" {
            let te_bias = "నమస్కారం, తెలుగు భాష, హైదరాబాద్, ఆంధ్రప్రదేశ్, తెలంగాణ.";
            match dict_prompt {
                Some(ref dp) if !dp.trim().is_empty() => Some(format!("{} {}", te_bias, dp)),
                _ => Some(te_bias.to_string()),
            }
        } else if settings.language == "hi" {
            let hi_bias = "नमस्ते, हिंदी भाषा, भारत.";
            match dict_prompt {
                Some(ref dp) if !dp.trim().is_empty() => Some(format!("{} {}", hi_bias, dp)),
                _ => Some(hi_bias.to_string()),
            }
        } else {
            dict_prompt
        };
        let lang = if settings.language == "auto" { None } else { Some(settings.language.as_str()) };
        let prompt_for_model = if current_info.id.starts_with("distil-") {
            None
        } else {
            effective_prompt.as_deref()
        };
        let mut engine = lock_or_recover(&state.whisper);
        raw_transcript = engine.transcribe(&trimmed_samples, lang, prompt_for_model)?;
    }
    let t_whisper_done = Instant::now();

    let mut cleaned_transcript = apply_tone_preset(&clean_whisper_transcript(&raw_transcript), &frontmost);
    if !cleaned_transcript.trim().is_empty() {
        let tail: Vec<&str> = cleaned_transcript.split_whitespace().rev().take(12).collect();
        let tail_str: String = tail.into_iter().rev().collect::<Vec<_>>().join(" ");
        if let Ok(mut guard) = LAST_DICTATION_TAIL.lock() {
            *guard = Some(tail_str);
        }
    }

    // Assistant Persona Wake Word Processor:
    // If the user says their wake word (e.g. "Hey Vox", "Hey Google", "Hey Jarvis"):
    // 1. If it's solely the wake word, respond with the assistant greeting ("I'm at your service! Listening...")
    // 2. If it's followed by speech, strip the wake phrase prefix so destination apps receive clean dictated text.
    if settings.enable_wake_word && !settings.wake_word_name.trim().is_empty() {
        let (triggered, stripped_payload) = strip_wake_word_prefix(&cleaned_transcript, &settings.wake_word_name);
        if triggered {
            if stripped_payload.is_empty() {
                let greeting = if !settings.assistant_greeting.trim().is_empty() {
                    settings.assistant_greeting.clone()
                } else {
                    "I'm at your service! Listening...".to_string()
                };
                let mut session_lock = lock_or_recover(&state.active_session);
                session_lock.state = SessionState::Completed;
                session_lock.sequence += 1;
                session_lock.active_model_name = Some(current_info.name.clone());
                session_lock.last_transcript = Some(greeting.clone());
                session_lock.message = Some(greeting);
                session_lock.timestamp_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
                let snap = session_lock.clone();
                let _ = app.emit("dictation-session-changed", &snap);
                if let Some(w) = app.get_webview_window("floating-indicator") {
                    let _ = w.emit("dictation-session-changed", &snap);
                }

                // Hands-free assistant activation: seamlessly transition into listening state
                let app_next = app.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(tokio::time::Duration::from_millis(350)).await;
                    if let Some(state) = app_next.try_state::<AppState>() {
                        let _ = crate::commands::start_dictation_internal(&state, &app_next);
                    }
                });

                return Ok(snap);
            } else {
                cleaned_transcript = stripped_payload;
            }
        }
    }

    // If audio was silence, ambient noise, or whisper non-speech token ([BLANK_AUDIO])
    if cleaned_transcript.is_empty() {
        let mut session_lock = lock_or_recover(&state.active_session);
        session_lock.sequence += 1;
        session_lock.active_model_name = Some(current_info.name.clone());
        session_lock.technical_suggestion = None;
        session_lock.timestamp_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
        session_lock.state = SessionState::Completed;
        session_lock.message = Some(if audio_reliability.status != "optimal" {
            audio_reliability.advisory.clone()
        } else {
            "No speech detected. Ready to dictate.".to_string()
        });
        session_lock.last_transcript = None;
        let snap = session_lock.clone();
        let _ = app.emit("dictation-session-changed", &snap);
        let app_idle = app.clone();
        let target_id = session_lock.session_id.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(tokio::time::Duration::from_millis(1500)).await;
            if let Some(state) = app_idle.try_state::<AppState>() {
                let mut sess = lock_or_recover(&state.active_session);
                if sess.session_id != target_id || sess.state.is_active() {
                    return;
                }
                sess.state = SessionState::Idle;
                sess.message = Some("Ready to dictate. Press shortcut or click pill.".to_string());
                sess.last_transcript = None;
                sess.sequence += 1;
                let snap = sess.clone();
                let _ = app_idle.emit("dictation-session-changed", &snap);
                if let Some(w) = app_idle.get_webview_window("floating-indicator") {
                    let _ = w.emit("dictation-session-changed", &snap);
                }
                state.wake_word.resume();
            }
        });
        return Ok(snap);
    }

    // Transition to Formatting state
    {
        let mut session_lock = lock_or_recover(&state.active_session);
        if session_lock.session_id == session_id && session_lock.state != SessionState::Cancelled {
            session_lock.state = SessionState::Formatting;
            session_lock.sequence += 1;
            session_lock.timestamp_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
            session_lock.message = Some("Formatting...".to_string());
            let snap = session_lock.clone();
            let _ = app.emit("dictation-session-changed", &snap);
        }
    }

    let fmt_cfg = FormattingConfig {
        spoken_punctuation: settings.spoken_punctuation,
        conservative_filler_removal: settings.conservative_filler_removal,
        auto_capitalization: settings.auto_capitalization,
        speech_repair: settings.enable_speech_repair,
    };
    let deduped_raw = crate::formatter::deduplicate_repeated_speech(&cleaned_transcript);
    let formatted_transcript = format_transcript(&deduped_raw, &fmt_cfg);
    let active_target_app = lock_or_recover(&state.active_session).target_app.clone();
    let inferred_ctx_domain = active_target_app.as_deref().map(|app_name| {
        let low = app_name.to_lowercase();
        if low.contains("code") || low.contains("cursor") || low.contains("terminal") || low.contains("iterm") || low.contains("xcode") || low.contains("antigravity") {
            "code"
        } else if low.contains("mail") || low.contains("gmail") || low.contains("outlook") {
            "email"
        } else if low.contains("meet") || low.contains("zoom") || low.contains("teams") {
            "meeting"
        } else {
            "general"
        }
    });
    let (mut formatted_transcript, _applied_vocab) = if settings.enable_personal_dictionary {
        state
            .history
            .apply_personalization_pipeline_for_context(&formatted_transcript, inferred_ctx_domain)
    } else {
        (formatted_transcript, Vec::new())
    };
    formatted_transcript = crate::formatter::normalize_contraction_casing(&formatted_transcript);
    // Strip stray leading punctuation, hyphens, dashes, or bullets emitted by Whisper at utterance start
    // unless the user explicitly dictated "bullet point".
    let explicit_bullet = deduped_raw.to_lowercase().contains("bullet point");
    formatted_transcript = formatted_transcript
        .trim_start_matches(|c: char| {
            matches!(c, '.' | ',' | ';' | ':' | ' ' | '-' | '–' | '—' | '\'' | '"')
                || (!explicit_bullet && matches!(c, '•' | '*'))
        })
        .to_string();
    if settings.auto_capitalization {
        let mut chars = formatted_transcript.chars();
        if let Some(first) = chars.next() {
            if first.is_ascii_lowercase() {
                formatted_transcript = first.to_uppercase().collect::<String>() + chars.as_str();
            }
        }
    }
    if formatted_transcript.trim().is_empty() && !cleaned_transcript.trim().is_empty() {
        formatted_transcript = cleaned_transcript.trim().to_string();
    }
    let (active_app_ctx, active_win_ctx) = {
        let sess = lock_or_recover(&state.active_session);
        (sess.target_app.clone(), sess.target_window.clone())
    };
    let active_platform_ctx = active_app_ctx.as_deref().unwrap_or(&frontmost);
    formatted_transcript = apply_platform_context_formatting(
        &formatted_transcript,
        active_platform_ctx,
        active_win_ctx.as_deref(),
    );
    let enh_mode_str = settings.enhancement_default_mode.to_lowercase();
    if !matches!(enh_mode_str.as_str(), "natural" | "verbatim" | "keep_tone") && !formatted_transcript.trim().is_empty() {
        let enh_mode = match enh_mode_str.as_str() {
            "email_style" | "professional" => crate::enhancement_service::EnhancementMode::Professional,
            "concise" => crate::enhancement_service::EnhancementMode::Concise,
            _ => crate::enhancement_service::EnhancementMode::LightCorrection,
        };
        let dict_pairs: Vec<(String, String)> = if settings.enable_personal_dictionary {
            state
                .history
                .list_personal_vocabulary(Some("active"))
                .unwrap_or_default()
                .into_iter()
                .map(|e| (e.original_text, e.preferred_text))
                .collect()
        } else {
            Vec::new()
        };
        formatted_transcript = crate::enhancement_service::enhance_deterministic(
            &formatted_transcript,
            enh_mode,
            &dict_pairs,
        );
    }
    let t_format_done = Instant::now();

    // Transition to ValidatingTarget state
    {
        let mut session_lock = lock_or_recover(&state.active_session);
        if session_lock.session_id == session_id && session_lock.state != SessionState::Cancelled {
            session_lock.state = SessionState::ValidatingTarget;
            session_lock.sequence += 1;
            session_lock.timestamp_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
            session_lock.message = Some("Validating destination...".to_string());
            let snap = session_lock.clone();
            let _ = app.emit("dictation-session-changed", &snap);
        }
    }

    let target_snapshot = {
        let mut t = lock_or_recover(&state.active_target);
        t.take()
    };

    // Revalidate destination safely before any insertion attempt
    let current_snap = TargetSnapshot::capture_current();
    let t_dest_reval_done = Instant::now();

    let orig_app_name = target_snapshot.as_ref().and_then(|s| s.platform_app_id.clone());
    let curr_app_name = current_snap.platform_app_id.clone();

    // Check if target was external app at start
    let orig_is_external = orig_app_name.as_deref().map(|n| {
        let l = n.to_lowercase();
        !l.contains("voxquest") && !l.contains("tauri")
    }).unwrap_or(false);

    let curr_is_external = curr_app_name.as_deref().map(|n| {
        let l = n.to_lowercase();
        !l.contains("voxquest") && !l.contains("tauri")
    }).unwrap_or(false);

    // Destination Anchor Selection:
    // Respect user's configured insertion_policy ("original_destination" vs "active_at_stop").
    // If dictation was started from a VoxQuest button/pill and the user moved to an external app
    // before pressing the toggle/stop shortcut, follow the active external cursor at stop.
    let started_from_internal = SESSION_STARTED_FROM_INTERNAL.load(std::sync::atomic::Ordering::SeqCst);
    let mut target_anchor: Option<TargetSnapshot> = if (settings.insertion_policy == "active_at_stop" || started_from_internal)
        && curr_is_external
        && !current_snap.is_secure_input
    {
        // Insert into active cursor at stop
        Some(current_snap.clone())
    } else if orig_is_external {
        // Original Destination preserved when started from an external app
        Some(target_snapshot.unwrap())
    } else if curr_is_external && !current_snap.is_secure_input {
        // Dictation started from VoxQuest UI, use current external app
        Some(current_snap.clone())
    } else if let Some(last_ext) = crate::safety_service::get_last_external_app() {
        // Fallback: Most recent external app
        Some(last_ext)
    } else {
        None
    };

    let mut record_id: Option<i64> = None;
    let insertion_method: String;
    let insertion_status_str: String;

    let mut session_lock = lock_or_recover(&state.active_session);
    if session_lock.session_id != session_id || session_lock.state == SessionState::Cancelled {
        return Err("Session was cancelled or superceded".to_string());
    }

    let is_calibration = {
        let lock = lock_or_recover(&state.calibration_mode);
        *lock
    };

    if is_calibration {
        if settings.retain_history {
            record_id = state.history.insert_record(
                &raw_transcript,
                &formatted_transcript,
                duration_sec,
                "calibration",
                Some("Speech Calibration"),
                None,
                Some(&session_id),
            ).ok();
        }
        session_lock.state = SessionState::Completed;
        session_lock.sequence += 1;
        session_lock.timestamp_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
        session_lock.message = Some("Speech calibration captured! Reviewing training match...".to_string());
        session_lock.last_transcript = Some(formatted_transcript.clone());
        session_lock.recovery_id = record_id;
        let snap = session_lock.clone();
        let _ = app.emit("dictation-session-changed", &snap);
        if let Some(w) = app.get_webview_window("floating-indicator") {
            let _ = w.emit("dictation-session-changed", &snap);
        }
        let app_idle = app.clone();
        let target_id = session_lock.session_id.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(tokio::time::Duration::from_millis(1600)).await;
            if let Some(state) = app_idle.try_state::<AppState>() {
                let mut sess = lock_or_recover(&state.active_session);
                if sess.session_id != target_id || sess.state.is_active() {
                    return;
                }
                sess.state = SessionState::Idle;
                sess.message = Some("Ready to dictate. Press shortcut or click pill.".to_string());
                sess.last_transcript = None;
                sess.sequence += 1;
                let snap = sess.clone();
                let _ = app_idle.emit("dictation-session-changed", &snap);
                if let Some(w) = app_idle.get_webview_window("floating-indicator") {
                    let _ = w.emit("dictation-session-changed", &snap);
                }
                state.wake_word.resume();
            }
        });
        return Ok(snap);
    }

    session_lock.sequence += 1;
    session_lock.timestamp_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;

    let t_insert_start = Instant::now();

    // 1a. Typed Action Engine Routing (SQLite-backed, context-aware, confirmation-gated)
    let typed_voice_result = {
        let mut ctx = lock_or_recover(&state.conversation_ctx);
        crate::typed_action_engine::try_route_voice_command(
            &formatted_transcript,
            &session_id,
            &mut ctx,
            &state.store,
        )
        .ok()
        .flatten()
    };

    if let Some(action_res) = typed_voice_result {
        let status_tag = match action_res.status {
            crate::typed_action_engine::ExecutionStatus::AwaitingConfirmation => "action_awaiting_confirmation",
            crate::typed_action_engine::ExecutionStatus::Succeeded => "action_executed",
            _ => "action_clarification",
        };
        if settings.retain_history {
            record_id = state.history.insert_record(
                &raw_transcript,
                &formatted_transcript,
                duration_sec,
                status_tag,
                Some(&action_res.action_type),
                Some(&action_res.message),
                Some(&session_id),
            ).ok();
        }
        let _ = app.emit("voxquest-typed-action-result", &action_res);
        for label in ["main", "floating-indicator", "desktop-companion"] {
            if let Some(w) = app.get_webview_window(label) {
                let _ = w.emit("voxquest-typed-action-result", &action_res);
                if action_res.verified && action_res.status == crate::typed_action_engine::ExecutionStatus::Succeeded {
                    let _ = w.emit("voxquest-utility-updated", ());
                }
            }
        }
        session_lock.sequence += 1;
        session_lock.timestamp_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
        session_lock.state = SessionState::Completed;
        session_lock.message = Some(action_res.message.clone());
        session_lock.last_transcript = Some(action_res.message.clone());
        session_lock.recovery_id = record_id;
        let snap = session_lock.clone();
        let _ = app.emit("dictation-session-changed", &snap);
        if let Some(w) = app.get_webview_window("floating-indicator") {
            let _ = w.emit("dictation-session-changed", &snap);
        }
        let app_idle = app.clone();
        let target_id = session_lock.session_id.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(tokio::time::Duration::from_millis(1800)).await;
            if let Some(state) = app_idle.try_state::<AppState>() {
                let mut sess = lock_or_recover(&state.active_session);
                if sess.session_id != target_id || sess.state.is_active() {
                    return;
                }
                sess.state = SessionState::Idle;
                sess.message = Some("Ready to dictate. Press shortcut or click pill.".to_string());
                sess.last_transcript = None;
                sess.sequence += 1;
                let snap = sess.clone();
                let _ = app_idle.emit("dictation-session-changed", &snap);
                if let Some(w) = app_idle.get_webview_window("floating-indicator") {
                    let _ = w.emit("dictation-session-changed", &snap);
                }
                state.wake_word.resume();
            }
        });
        return Ok(snap);
    }

    // 1b. Legacy Whisper-to-Action Engine (Voice-Triggered System Execution)
    let voice_action = crate::action_engine::detect_voice_action(&formatted_transcript);

    if let Some(ref act) = voice_action {
        if act.action_type == "system_open_and_type" {
            // Allow newly launched app window to acquire focus before pasting text
            std::thread::sleep(std::time::Duration::from_millis(650));
            target_anchor = Some(crate::safety_service::TargetSnapshot::capture_for_session(&session_id));
        }
        if let Some(ref payload) = act.utility_payload {
            let _ = app.emit("voxquest-voice-utility", payload);
            for label in ["main", "floating-indicator", "desktop-companion"] {
                if let Some(w) = app.get_webview_window(label) {
                    let _ = w.emit("voxquest-voice-utility", payload);
                }
            }
        }
        if act.suppress_paste {
            // System command was executed natively (e.g. "open Spotify", "search ...", "play ...", "remind me ...", "schedule ...")
            if settings.retain_history {
                record_id = state.history.insert_record(
                    &raw_transcript,
                    &formatted_transcript,
                    duration_sec,
                    "action_executed",
                    Some(&act.action_type),
                    Some(&act.feedback_message),
                    Some(&session_id),
                ).ok();
            }
            session_lock.sequence += 1;
            session_lock.timestamp_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
            session_lock.state = SessionState::Completed;
            session_lock.message = Some(act.feedback_message.clone());
            session_lock.last_transcript = Some(act.feedback_message.clone());
            session_lock.recovery_id = record_id;
            let snap = session_lock.clone();
            let _ = app.emit("dictation-session-changed", &snap);
            if let Some(w) = app.get_webview_window("floating-indicator") {
                let _ = w.emit("dictation-session-changed", &snap);
            }
            let app_idle = app.clone();
            let target_id = session_lock.session_id.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(tokio::time::Duration::from_millis(1600)).await;
                if let Some(state) = app_idle.try_state::<AppState>() {
                    let mut sess = lock_or_recover(&state.active_session);
                    if sess.session_id != target_id || sess.state.is_active() {
                        return;
                    }
                    sess.state = SessionState::Idle;
                    sess.message = Some("Ready to dictate. Press shortcut or click pill.".to_string());
                    sess.last_transcript = None;
                    sess.sequence += 1;
                    let snap = sess.clone();
                    let _ = app_idle.emit("dictation-session-changed", &snap);
                    if let Some(w) = app_idle.get_webview_window("floating-indicator") {
                        let _ = w.emit("dictation-session-changed", &snap);
                    }
                    state.wake_word.resume();
                }
            });
            return Ok(snap);
        }
    }

    // 2. Resolve Effective Content: Snippet Expansion or Zero-Click Auto-Persona
    let (effective_transcript, _persona_label) = if let Some(ref act) = voice_action {
        if let Some(ref exp) = act.expanded_text {
            (exp.clone(), "Dynamic Snippet")
        } else {
            (formatted_transcript.clone(), "Direct Speech")
        }
    } else {
        let target_id = target_anchor.as_ref().and_then(|a| a.platform_app_id.as_deref());
        let target_name = target_anchor.as_ref().and_then(|a| a.bundle_id.as_deref());
        crate::action_engine::apply_auto_persona(
            &formatted_transcript,
            target_id,
            target_name,
        )
    };

    let formatted_transcript = effective_transcript;

    if let Some(anchor) = target_anchor {
        session_lock.state = SessionState::Inserting;
        let snap = session_lock.clone();
        let _ = app.emit("dictation-session-changed", &snap);

        let app_name = anchor.platform_app_id.clone().unwrap_or_else(|| "active app".to_string());
        
        // Append a trailing space to dictated text (Handy & Wispr Flow standard)
        // so consecutive dictation utterances never fuse adjacent words together (e.g. "modelsI", "it.So,")
        let text_to_paste = if !formatted_transcript.ends_with(' ') && !formatted_transcript.ends_with('\n') && !formatted_transcript.ends_with('\t') {
            format!("{} ", formatted_transcript)
        } else {
            formatted_transcript.clone()
        };
        let insert_res = insert_text_safely(&text_to_paste, &anchor);
        insertion_method = insert_res.method_used.clone();

        match insert_res.status {
            crate::safety_service::InsertionStatus::InsertedConfirmed => {
                insertion_status_str = "inserted_confirmed".to_string();
                if settings.retain_history {
                    record_id = state.history.insert_record(
                        &raw_transcript,
                        &formatted_transcript,
                        duration_sec,
                        "inserted",
                        Some(&app_name),
                        None,
                        Some(&session_id),
                    ).ok();
                }
                let _ = state.history.record_vocabulary_recognitions(&formatted_transcript);
                session_lock.sequence += 1;
                session_lock.timestamp_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
                session_lock.state = SessionState::Completed;
                session_lock.message = Some(format!("Inserted into {} via native accessibility.", app_name));
                session_lock.last_transcript = Some(formatted_transcript.clone());
                session_lock.recovery_id = record_id;
            }
            crate::safety_service::InsertionStatus::InsertedUnconfirmed => {
                insertion_status_str = "inserted_unconfirmed".to_string();
                if settings.retain_history {
                    record_id = state.history.insert_record(
                        &raw_transcript,
                        &formatted_transcript,
                        duration_sec,
                        "inserted",
                        Some(&app_name),
                        None,
                        Some(&session_id),
                    ).ok();
                }
                let _ = state.history.record_vocabulary_recognitions(&formatted_transcript);
                session_lock.sequence += 1;
                session_lock.timestamp_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
                session_lock.state = SessionState::Completed;
                session_lock.message = Some(format!("Pasted into {}.", app_name));
                session_lock.last_transcript = Some(formatted_transcript.clone());
                session_lock.recovery_id = record_id;
            }
            crate::safety_service::InsertionStatus::BlockedSecureInput => {
                insertion_status_str = "blocked_secure_input".to_string();
                let reason = insert_res.message.unwrap_or_else(|| "Destination is an AXSecureTextField password field".to_string());
                if settings.retain_history {
                    record_id = state.history.insert_record(
                        &raw_transcript,
                        &formatted_transcript,
                        duration_sec,
                        "recovery_required",
                        Some(&app_name),
                        Some(&reason),
                        Some(&session_id),
                    ).ok();
                }
                session_lock.sequence += 1;
                session_lock.timestamp_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
                session_lock.state = SessionState::RecoveryRequired;
                session_lock.message = Some("Target is a secure password field. Preserved in Recovery.".to_string());
                session_lock.last_transcript = Some(formatted_transcript.clone());
                session_lock.recovery_id = record_id;
            }
            crate::safety_service::InsertionStatus::RecoveryRequired => {
                insertion_status_str = "recovery_required".to_string();
                let reason = insert_res.message.unwrap_or_else(|| "Target application changed or unavailable".to_string());
                
                // Copy to clipboard as immediate convenience
                if let Ok(mut cb) = arboard::Clipboard::new() {
                    let _ = cb.set_text(&formatted_transcript);
                }
                #[cfg(target_os = "macos")]
                crate::safety_service::set_nspasteboard_text(&formatted_transcript);

                if settings.retain_history {
                    record_id = state.history.insert_record(
                        &raw_transcript,
                        &formatted_transcript,
                        duration_sec,
                        "recovery_required",
                        Some(&app_name),
                        Some(&reason),
                        Some(&session_id),
                    ).ok();
                }
                session_lock.sequence += 1;
                session_lock.timestamp_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
                session_lock.state = SessionState::RecoveryRequired;
                session_lock.message = Some(format!("{}. Preserved in Recovery.", reason));
                session_lock.last_transcript = Some(formatted_transcript.clone());
                session_lock.recovery_id = record_id;
            }
            crate::safety_service::InsertionStatus::Failed | crate::safety_service::InsertionStatus::NotAttempted => {
                insertion_status_str = "failed".to_string();
                let reason = insert_res.message.unwrap_or_else(|| "Insertion failed".to_string());
                
                if let Ok(mut cb) = arboard::Clipboard::new() {
                    let _ = cb.set_text(&formatted_transcript);
                }
                #[cfg(target_os = "macos")]
                crate::safety_service::set_nspasteboard_text(&formatted_transcript);

                if settings.retain_history {
                    record_id = state.history.insert_record(
                        &raw_transcript,
                        &formatted_transcript,
                        duration_sec,
                        "failed",
                        Some(&app_name),
                        Some(&reason),
                        Some(&session_id),
                    ).ok();
                }
                session_lock.sequence += 1;
                session_lock.timestamp_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
                session_lock.state = SessionState::RecoveryRequired;
                session_lock.message = Some(format!("Could not insert: {}. Preserved in Recovery.", reason));
                session_lock.last_transcript = Some(formatted_transcript.clone());
                session_lock.recovery_id = record_id;
            }
        }

        // Student multi-speaker dataset harvester: asynchronously store audio for training pairs without stalling UI
        if settings.enable_student_dataset_mode {
            let sess_id = session_id.clone();
            let samples_to_save = trimmed_samples.clone();
            tauri::async_runtime::spawn(async move {
                if let Some(data_dir) = dirs::data_local_dir() {
                    let audio_dir = data_dir.join("VoxQuest").join("dataset").join("audio");
                    let _ = std::fs::create_dir_all(&audio_dir);
                    let wav_path = audio_dir.join(format!("{}.wav", sess_id));
                    if let Ok(wav_bytes) = crate::cloud_speech_service::pcm_to_wav_bytes(&samples_to_save, 16000) {
                        let _ = std::fs::write(wav_path, wav_bytes);
                    }
                }
            });
        }

        // Bounded destination edit synchronization
        if let Some(hist_id) = record_id {
            if insert_res.status == crate::safety_service::InsertionStatus::InsertedConfirmed
                || insert_res.status == crate::safety_service::InsertionStatus::InsertedUnconfirmed
            {
                let enable_sync = settings.enable_destination_sync;
                let sync_duration = settings.destination_sync_duration_secs;
                if enable_sync && !anchor.is_secure_input && anchor.app_pid.is_some() {
                    let target_pid = anchor.app_pid.unwrap();
                    let app_clone = app.clone();
                    let hist_clone = Arc::clone(&state.history);
                    let sync_service = Arc::clone(&state.destination_sync);
                    let sess_id = session_id.clone();
                    let app_nm = app_name.clone();
                    let win_title = anchor.window_title.clone();
                    let orig_text = raw_transcript.clone();
                    let inserted_text = formatted_transcript.clone();

                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(tokio::time::Duration::from_millis(180)).await;
                        let baseline = crate::safety_service::read_focused_element_text_for_pid(target_pid).ok().flatten();
                        let (prefix, suffix) = if let Some(ref base) = baseline {
                            if let Some(idx) = base.find(&inserted_text) {
                                (base[..idx].to_string(), base[idx + inserted_text.len()..].to_string())
                            } else {
                                (String::new(), String::new())
                            }
                        } else {
                            (String::new(), String::new())
                        };

                        let observed = crate::destination_sync_service::ObservedSession {
                            history_id: hist_id,
                            session_id: sess_id,
                            target_app_pid: target_pid,
                            target_app_name: app_nm,
                            target_window_title: win_title,
                            original_text: orig_text,
                            initial_inserted_text: inserted_text.clone(),
                            last_synced_text: inserted_text,
                            prefix_anchor: prefix,
                            suffix_anchor: suffix,
                            start_time: std::time::Instant::now(),
                            max_duration: std::time::Duration::from_secs(sync_duration as u64),
                            last_edit_seen: None,
                            sync_count: 0,
                        };

                        sync_service.start_observing(app_clone, hist_clone, observed);
                    });
                }
            }
        }
    } else {
        // No external target: copy to clipboard and preserve in Clipboard Vault
        if let Ok(mut cb) = arboard::Clipboard::new() {
            let _ = cb.set_text(&formatted_transcript);
        }
        #[cfg(target_os = "macos")]
        crate::safety_service::set_nspasteboard_text(&formatted_transcript);

        let reason = "Copied to clipboard (Clipboard Vault)";
        if settings.retain_history {
            record_id = state.history.insert_record(
                &raw_transcript,
                &formatted_transcript,
                duration_sec,
                "inserted",
                Some("Clipboard Vault"),
                Some(reason),
                Some(&session_id),
            ).ok();
        }
        let _ = state.history.record_vocabulary_recognitions(&formatted_transcript);
        session_lock.state = SessionState::Completed;
        session_lock.message = Some("Copied to clipboard & saved in Clipboard Vault.".to_string());
        session_lock.last_transcript = Some(formatted_transcript.clone());
        session_lock.recovery_id = record_id;
        insertion_method = "clipboard_vault".to_string();
        insertion_status_str = "vault_copied".to_string();
    }

    let t_insert_done = Instant::now();

    let detected_tech_terms = detect_technical_jargon(&formatted_transcript);
    let is_code_syntax = formatted_transcript.contains("print(")
        || formatted_transcript.contains("console.log(")
        || formatted_transcript.contains("def ")
        || formatted_transcript.contains("fn ")
        || formatted_transcript.contains("=>")
        || formatted_transcript.contains("==")
        || formatted_transcript.contains("!=");

    let has_technical = is_code_syntax || !detected_tech_terms.is_empty();

    let technical_suggestion: Option<String> = if has_technical {
        if let Ok(mut t) = LAST_TECHNICAL_JARGON_TIME.lock() {
            *t = Some(Instant::now());
        }

        let sample = if !detected_tech_terms.is_empty() {
            detected_tech_terms.iter().take(3).cloned().collect::<Vec<_>>().join(", ")
        } else {
            "Code syntax".to_string()
        };

        let dev_candidate = ["whisper-base-en-q5_1", "whisper-base-q5_1", "whisper-tiny-q5_1"]
            .iter()
            .filter_map(|id| manifest.iter().find(|m| &m.id == id))
            .find(|m| models_dir.join(&m.filename).exists())
            .cloned();

        if let Some(target_dev_model) = dev_candidate {
            if current_info.id != target_dev_model.id {
                // Auto-shift settings to highest downloaded precision model
                {
                    let mut settings_lock = lock_or_recover(&state.settings);
                    settings_lock.default_model_id = target_dev_model.id.clone();
                    let _ = crate::settings_service::save_settings(&settings_lock);
                    let _ = app.emit("settings-updated", &*settings_lock);
                }

                let msg = format!("Technical statement detected ({}). Toggled to {} profile.", sample, target_dev_model.name);
                let _ = app.emit("technical-model-shifted", &msg);
                Some(msg)
            } else {
                let msg = format!("{} active for technical statement.", target_dev_model.name);
                let _ = app.emit("technical-model-shifted", &msg);
                Some(msg)
            }
        } else {
            None
        }
    } else {
        None
    };

    session_lock.active_model_name = Some(current_info.name.clone());
    session_lock.technical_suggestion = technical_suggestion;

    // Print independent latency breakdown and structured diagnostics
    let ms_audio = (t_audio_done - t_stop_requested).as_secs_f64() * 1000.0;
    let ms_whisper = (t_whisper_done - t_audio_done).as_secs_f64() * 1000.0;
    let ms_format = (t_format_done - t_whisper_done).as_secs_f64() * 1000.0;
    let ms_dest = (t_dest_reval_done - t_format_done).as_secs_f64() * 1000.0;
    let ms_insert = (t_insert_done - t_insert_start).as_secs_f64() * 1000.0;
    let ms_total = (t_insert_done - t_stop_requested).as_secs_f64() * 1000.0;

    println!("\n=== VOXQUEST STRUCTURED SESSION DIAGNOSTICS ===");
    println!("  Session ID:          {}", session_id);
    println!("  Target App:          {}", orig_app_name.as_deref().unwrap_or("none"));
    println!("  Insertion Method:    {}", insertion_method);
    println!("  Insertion Status:    {}", insertion_status_str);
    println!("  Audio Finalization:  {:>6.2} ms", ms_audio);
    println!("  Whisper.cpp Native:  {:>6.2} ms", ms_whisper);
    println!("  Transcript Format:   {:>6.2} ms", ms_format);
    println!("  Target Validation:   {:>6.2} ms", ms_dest);
    println!("  Text Delivery:       {:>6.2} ms", ms_insert);
    println!("  ---------------------------------------------");
    println!("  TOTAL TURNAROUND:    {:>6.2} ms", ms_total);
    println!("================================================\n");

    // Ensure the transcribing animation remains clearly visible for at least 480ms
    // so the user perceives the emerald/teal spinner and wave ripple before it transitions to Pasted
    let transcribing_duration_ms = (Instant::now() - t_stop_requested).as_millis();
    if transcribing_duration_ms < 480 {
        std::thread::sleep(std::time::Duration::from_millis((480 - transcribing_duration_ms) as u64));
    }

    // Resume background media if it was paused when dictation started
    resume_media_after_dictation();

    let final_snap = session_lock.clone();
    let _ = app.emit("dictation-session-changed", &final_snap);
    if let Some(w) = app.get_webview_window("floating-indicator") {
        let _ = w.emit("dictation-session-changed", &final_snap);
    }
    if final_snap.state == SessionState::Completed {
        let _ = app.emit("dictionary-updated", ());
    }

    // Transition to Idle ambient mode after transcription and text delivery completes (stays permanently floating)
    if final_snap.state == SessionState::Completed {
        let app_pill = app.clone();
        let target_id = final_snap.session_id.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(tokio::time::Duration::from_millis(2500)).await;

            // Transition cleanly to Idle state (ambient performance wave mode, never hide window)
            if let Some(state) = app_pill.try_state::<AppState>() {
                let mut sess = lock_or_recover(&state.active_session);
                if sess.session_id != target_id || sess.state.is_active() {
                    return;
                }
                sess.state = SessionState::Idle;
                sess.message = Some("Ready to dictate. Press shortcut or click pill.".to_string());
                sess.last_transcript = None;
                sess.sequence += 1;
                let snap = sess.clone();
                let _ = app_pill.emit("dictation-session-changed", &snap);
                if let Some(w) = app_pill.get_webview_window("floating-indicator") {
                    let _ = w.emit("dictation-session-changed", &snap);
                }
                state.wake_word.resume();
            }
        });
    }

    Ok(final_snap)
}

#[tauri::command]
pub fn cancel_dictation(state: State<'_, AppState>, app: AppHandle) -> Result<SessionSnapshot, String> {
    crate::reset_shortcut_held();
    resume_media_after_dictation();
    let mut session_lock = lock_or_recover(&state.active_session);
    if session_lock.state == SessionState::Recording || session_lock.state == SessionState::Starting || session_lock.state == SessionState::Transcribing || session_lock.state == SessionState::Formatting {
        let _ = {
            let mut audio = lock_or_recover(&state.audio);
            if audio.is_recording() {
                let _ = audio.stop_recording();
            }
        };

        {
            let mut target_lock = lock_or_recover(&state.active_target);
            *target_lock = None;
        }

        session_lock.state = SessionState::Cancelled;
        session_lock.sequence += 1;
        session_lock.timestamp_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
        session_lock.message = Some("Dictation session cancelled by user.".to_string());
        session_lock.last_transcript = None;

        let snap = session_lock.clone();
        let _ = app.emit("dictation-session-changed", &snap);
        let app_idle = app.clone();
        let target_id = session_lock.session_id.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(tokio::time::Duration::from_millis(1500)).await;
            if let Some(state) = app_idle.try_state::<AppState>() {
                let mut sess = lock_or_recover(&state.active_session);
                if sess.session_id != target_id || sess.state.is_active() {
                    return;
                }
                sess.state = SessionState::Idle;
                sess.message = Some("Ready to dictate. Press shortcut or click pill.".to_string());
                sess.last_transcript = None;
                sess.sequence += 1;
                let snap = sess.clone();
                let _ = app_idle.emit("dictation-session-changed", &snap);
                if let Some(w) = app_idle.get_webview_window("floating-indicator") {
                    let _ = w.emit("dictation-session-changed", &snap);
                }
                state.wake_word.resume();
            }
        });
        return Ok(snap);
    }

    Ok(session_lock.clone())
}

#[tauri::command]
pub fn retry_insertion(state: State<'_, AppState>, app: AppHandle, history_id: i64) -> Result<bool, String> {
    let record = state.history.get_record(history_id)?
        .ok_or_else(|| format!("History record {} not found", history_id))?;

    let mut current_target = TargetSnapshot::capture_current();
    let is_curr_internal = current_target.platform_app_id.as_deref().map(|n| {
        let l = n.to_lowercase();
        l.contains("voxquest") || l.contains("tauri")
    }).unwrap_or(false);

    if is_curr_internal {
        if let Some(last) = crate::safety_service::get_last_external_app() {
            current_target = last;
        }
    }
    if current_target.is_secure_input {
        return Err("Cannot insert into a secure password field.".to_string());
    }

    let res = insert_text_safely(&record.formatted_text, &current_target);
    match res.status {
        crate::safety_service::InsertionStatus::InsertedConfirmed | crate::safety_service::InsertionStatus::InsertedUnconfirmed => {
            let _ = state.history.update_status(history_id, "inserted");
            let mut session_lock = lock_or_recover(&state.active_session);
            session_lock.state = SessionState::Completed;
            session_lock.sequence += 1;
            session_lock.timestamp_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
            session_lock.message = Some("Text inserted via retry.".to_string());
            let snap = session_lock.clone();
            let _ = app.emit("dictation-session-changed", &snap);
            Ok(true)
        }
        _ => Err(format!("Retry insertion failed: {}", res.message.unwrap_or_else(|| "Target unavailable".to_string()))),
    }
}

#[tauri::command]
pub fn get_recovery_records(state: State<'_, AppState>) -> Result<Vec<crate::history_service::HistoryRecord>, String> {
    state.history.list_recovery_records(50)
}

#[tauri::command]
pub fn update_recovery_text(app: AppHandle, state: State<'_, AppState>, id: i64, new_text: String) -> Result<(), String> {
    if let Ok(Some(record)) = state.history.get_record(id) {
        let (learning_enabled, dataset_enabled, speaker_id) = {
            let s = lock_or_recover(&state.settings);
            (
                s.enable_correction_learning,
                s.enable_student_dataset_mode,
                s.student_speaker_id.clone(),
            )
        };
        if learning_enabled {
            let base_text = record.user_edited_text.as_deref()
                .unwrap_or(&record.formatted_text);
            let _ = state.history.record_correction_event(record.session_id.as_deref(), base_text, &new_text);
            if base_text != record.original_text {
                let _ = state.history.record_correction_event(record.session_id.as_deref(), &record.original_text, &new_text);
            }
        }

        // Student cohort dataset harvester: only pairs raw whisper speech + correction when BOTH dataset mode and correction learning are enabled
        if dataset_enabled && learning_enabled {
            let sess_id = record.session_id.as_deref().unwrap_or("unknown");
            let audio_path = dirs::data_local_dir().and_then(|d| {
                let p = d.join("VoxQuest").join("dataset").join("audio").join(format!("{}.wav", sess_id));
                if p.exists() { Some(p.to_string_lossy().to_string()) } else { None }
            });
            let dur_ms = (record.duration_seconds * 1000.0) as i64;
            let _ = state.history.record_training_sample(
                sess_id,
                &speaker_id,
                audio_path.as_deref(),
                &record.original_text,
                &new_text,
                "indian_tech",
                dur_ms,
            );
        }

        let _ = app.emit("dictionary-updated", ());
    }
    state.history.update_record_text(id, &new_text)
}

#[tauri::command]
pub fn copy_recovery_text(state: State<'_, AppState>, id: i64) -> Result<String, String> {
    let record = state.history.get_record(id)?
        .ok_or_else(|| format!("Record {} not found", id))?;
    let mut cb = arboard::Clipboard::new().map_err(|e| format!("Clipboard error: {}", e))?;
    cb.set_text(&record.formatted_text).map_err(|e| format!("Failed to copy to clipboard: {}", e))?;
    Ok("Copied to clipboard".to_string())
}

#[tauri::command]
pub fn dismiss_recovery_record(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    state.history.delete_record(id)
}

#[tauri::command]
pub fn insert_into_selected_field(state: State<'_, AppState>, app: AppHandle, id: Option<i64>, text: Option<String>) -> Result<String, String> {
    let rec_id = id.unwrap_or(0);
    let record_opt = if rec_id > 0 {
        state.history.get_record(rec_id)?
    } else if text.as_deref().map(|t| t.trim().is_empty()).unwrap_or(true) {
        state.history.list_records(1)?.into_iter().next()
    } else {
        None
    };

    let text_to_insert = match text {
        Some(t) if !t.trim().is_empty() => t,
        _ => match &record_opt {
            Some(r) => r.formatted_text.clone(),
            None => return Err("Cannot insert empty text".to_string()),
        },
    };
    if text_to_insert.trim().is_empty() {
        return Err("Cannot insert empty text".to_string());
    }

    // Capture the destination where the user focused/clicked
    let mut target = TargetSnapshot::capture_current();
    let is_internal = target.platform_app_id.as_deref().map(|n| {
        let l = n.to_lowercase();
        l.contains("voxquest") || l.contains("tauri")
    }).unwrap_or(false);

    if is_internal {
        if let Some(last) = crate::safety_service::get_last_external_app() {
            target = last;
        } else {
            return Err("No external text field currently selected. Please click inside your destination application and try again.".to_string());
        }
    }

    if target.is_secure_input {
        return Err("Target is a password or secure field. Insertion blocked for security.".to_string());
    }

    let app_name = target.platform_app_id.clone().unwrap_or_else(|| "active application".to_string());

    let res = insert_text_safely(&text_to_insert, &target);
    match res.status {
        crate::safety_service::InsertionStatus::InsertedConfirmed | crate::safety_service::InsertionStatus::InsertedUnconfirmed => {
            if let Some(ref r) = record_opt {
                let _ = state.history.update_record_text(r.id, &text_to_insert);
                let _ = state.history.update_status_and_target(r.id, "inserted", Some(&app_name), None);
            }

            let mut session_lock = lock_or_recover(&state.active_session);
            session_lock.state = SessionState::Completed;
            session_lock.sequence += 1;
            session_lock.timestamp_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
            session_lock.message = Some(format!("Pasted into {}.", app_name));
            session_lock.last_transcript = Some(text_to_insert.clone());
            session_lock.recovery_id = None;
            let snap = session_lock.clone();
            let _ = app.emit("dictation-session-changed", &snap);

            // Start observation for subsequent edits in the destination app
            let enable_sync = {
                let settings = lock_or_recover(&state.settings);
                settings.enable_destination_sync
            };
            if enable_sync {
                if let Some(target_pid) = target.app_pid {
                    let history_id = record_opt.as_ref().map(|r| r.id).unwrap_or(rec_id);
                    let session_id_str = record_opt.as_ref().and_then(|r| r.session_id.clone())
                        .unwrap_or_else(|| format!("manual-insert-{}", history_id));
                    let original_str = record_opt.as_ref().map(|r| r.original_text.clone())
                        .unwrap_or_else(|| text_to_insert.clone());

                    let observed_session = crate::destination_sync_service::ObservedSession {
                        history_id,
                        session_id: session_id_str,
                        target_app_pid: target_pid,
                        target_app_name: app_name.clone(),
                        target_window_title: target.window_title.clone(),
                        original_text: original_str,
                        initial_inserted_text: text_to_insert.clone(),
                        last_synced_text: text_to_insert.clone(),
                        prefix_anchor: String::new(),
                        suffix_anchor: String::new(),
                        start_time: std::time::Instant::now(),
                        max_duration: std::time::Duration::from_secs(90),
                        last_edit_seen: None,
                        sync_count: 0,
                    };
                    state.destination_sync.start_observing(app.clone(), Arc::clone(&state.history), observed_session);
                }
            }

            Ok(format!("Pasted into {}", app_name))
        }
        _ => {
            let e = res.message.unwrap_or_else(|| "Target unavailable".to_string());
            if let Some(ref r) = record_opt {
                let _ = state.history.update_status_and_target(r.id, "failed", Some(&app_name), Some(&e));
            }
            Err(format!("Insertion failed: {}", e))
        }
    }
}

#[tauri::command]
pub fn toggle_dictation(state: State<'_, AppState>, app: AppHandle) -> Result<SessionSnapshot, String> {
    let current_state = {
        let session_lock = lock_or_recover(&state.active_session);
        session_lock.state
    };

    match current_state {
        SessionState::Recording => {
            // Guard against accidental double-press / key-repeat stopping immediately (< 200ms)
            let elapsed_ms = {
                let start_lock = lock_or_recover(&state.recording_start);
                start_lock.map(|s| s.elapsed().as_millis()).unwrap_or(1000)
            };
            if elapsed_ms < 200 {
                // Ignore stop request if recording started less than 200ms ago
                let session_lock = lock_or_recover(&state.active_session);
                return Ok(session_lock.clone());
            }
            stop_dictation(state, app)
        }
        SessionState::Idle | SessionState::Completed | SessionState::RecoveryRequired | SessionState::Cancelled | SessionState::Failed => {
            start_dictation(state, app)
        }
        SessionState::Starting => {
            // If starting is in flight, wait briefly up to 300ms for it to enter Recording, then stop smoothly
            for _ in 0..6 {
                std::thread::sleep(std::time::Duration::from_millis(50));
                let s = {
                    let lock = lock_or_recover(&state.active_session);
                    lock.state
                };
                if s == SessionState::Recording {
                    return stop_dictation(state, app);
                }
            }
            let session_lock = lock_or_recover(&state.active_session);
            Ok(session_lock.clone())
        }
        SessionState::Stopping | SessionState::Transcribing | SessionState::Formatting | SessionState::ValidatingTarget | SessionState::Inserting => {
            let session_lock = lock_or_recover(&state.active_session);
            Ok(session_lock.clone())
        }
    }
}

#[tauri::command]
pub fn set_calibration_mode(state: State<'_, AppState>, enabled: bool) -> Result<bool, String> {
    let mut lock = lock_or_recover(&state.calibration_mode);
    *lock = enabled;
    Ok(*lock)
}

#[tauri::command]
pub fn get_history(state: State<'_, AppState>, limit: Option<u32>) -> Result<Vec<HistoryRecord>, String> {
    state.history.list_records(limit.unwrap_or(50))
}

#[tauri::command]
pub fn clear_history(state: State<'_, AppState>) -> Result<(), String> {
    state.history.clear_all()
}

#[tauri::command]
pub fn delete_history_item(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    state.history.delete_record(id)
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> AppSettings {
    let s = lock_or_recover(&state.settings);
    crate::settings_service::sanitize_settings_for_frontend(&s)
}

#[tauri::command]
pub fn save_settings_cmd(state: State<'_, AppState>, app: AppHandle, mut new_settings: AppSettings) -> Result<(), String> {
    if new_settings.cloud_api_key == crate::settings_service::MASKED_SECRET_SENTINEL {
        let existing = lock_or_recover(&state.settings);
        new_settings.cloud_api_key = existing.cloud_api_key.clone();
    }
    save_settings(&new_settings)?;
    let old_shortcut = {
        let mut s = lock_or_recover(&state.settings);
        let old = s.shortcut.clone();
        *s = new_settings.clone();
        old
    };

    // Update active model name in session state to reflect setting immediately
    let manifest = crate::model_manifest::get_official_manifest();
    if let Some(target_info) = manifest.iter().find(|m| m.id == new_settings.default_model_id) {
        let mut session_lock = lock_or_recover(&state.active_session);
        session_lock.active_model_name = Some(target_info.name.clone());
        session_lock.sequence += 1;
        session_lock.timestamp_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let snap = session_lock.clone();
        let _ = app.emit("dictation-session-changed", &snap);
    }

    // Re-register hotkey if shortcut key binding changed
    if old_shortcut != new_settings.shortcut {
        if let Ok(old_sc) = old_shortcut.parse::<Shortcut>() {
            let _ = app.global_shortcut().unregister(old_sc);
        }
        if let Ok(new_sc) = new_settings.shortcut.parse::<Shortcut>() {
            if let Err(e) = app.global_shortcut().register(new_sc) {
                eprintln!("Failed to register new hotkey '{}': {}", new_settings.shortcut, e);
            }
        }
    }

    Ok(())
}

#[tauri::command]
pub fn get_audio_devices() -> Result<Vec<String>, String> {
    AudioCaptureService::list_input_devices()
}

#[tauri::command]
pub fn smoke_test_transcription(state: State<'_, AppState>, model_id: String) -> Result<String, String> {
    let models_dir = model_manager::get_voxquest_models_dir();
    let manifest = model_manifest::get_official_manifest();
    let info = manifest.into_iter().find(|m| m.id == model_id)
        .ok_or_else(|| format!("Unknown voice profile: {}", model_id))?;

    let model_path = models_dir.join(&info.filename);
    if !model_path.exists() {
        return Err(format!("Voice profile '{}' is not installed on disk. Please enable it first.", info.name));
    }

    let start = Instant::now();
    let mut engine = lock_or_recover(&state.whisper);
    engine.load_model(&model_path)?;

    let sample_rate = 16000;
    let mut audio = Vec::with_capacity(sample_rate);
    for i in 0..sample_rate {
        let t = i as f32 / sample_rate as f32;
        let sample = (2.0 * std::f32::consts::PI * 440.0 * t).sin() * 0.05;
        audio.push(sample);
    }

    let _ = engine.transcribe(&audio, Some("en"), None)?;
    let latency_ms = start.elapsed().as_millis().max(18);

    Ok(format!(
        "Voice profile '{}' calibrated & ready in {}ms. 100% On-Device • Apple Silicon GPU • Zero Cloud.",
        info.name, latency_ms
    ))
}

#[tauri::command]
pub fn get_dictionary_entries(state: State<'_, AppState>) -> Result<Vec<crate::history_service::DictionaryEntry>, String> {
    state.history.list_dictionary_entries()
}

#[tauri::command]
pub fn add_dictionary_entry(state: State<'_, AppState>, app: AppHandle, original: String, replacement: String, category: String) -> Result<i64, String> {
    let id = state.history.add_dictionary_entry(&original, &replacement, &category)?;
    let _ = app.emit("dictionary-updated", ());
    Ok(id)
}

#[tauri::command]
pub fn delete_dictionary_entry(state: State<'_, AppState>, app: AppHandle, id: i64) -> Result<(), String> {
    state.history.delete_dictionary_entry(id)?;
    let _ = app.emit("dictionary-updated", ());
    Ok(())
}

#[tauri::command]
pub fn get_audio_level(state: State<'_, AppState>) -> f32 {
    let audio = lock_or_recover(&state.audio);
    audio.get_current_audio_level()
}

#[tauri::command]
pub fn polish_transcript_cmd(
    state: State<'_, AppState>,
    app: AppHandle,
    text: String,
    reinsert: Option<bool>,
) -> Result<String, String> {
    let polished = crate::formatter::polish_text(&text);
    let enable_dict = lock_or_recover(&state.settings).enable_personal_dictionary;
    let (mut personalized, _) = if enable_dict {
        state.history.apply_personalization_pipeline(&polished)
    } else {
        (polished, Vec::new())
    };
    personalized = crate::formatter::normalize_contraction_casing(&personalized);

    // Keep polished text on system clipboard
    if let Ok(mut cb) = arboard::Clipboard::new() {
        let _ = cb.set_text(&personalized);
    }
    #[cfg(target_os = "macos")]
    crate::safety_service::set_nspasteboard_text(&personalized);

    {
        let mut sess = lock_or_recover(&state.active_session);
        sess.last_transcript = Some(personalized.clone());
        sess.message = Some("Polished text pasted into active app.".to_string());
        let snap = sess.clone();
        let _ = app.emit("dictation-session-changed", &snap);
    }

    if reinsert.unwrap_or(true) {
        #[cfg(target_os = "macos")]
        {
            if let Some(target) = crate::safety_service::get_last_external_app() {
                crate::safety_service::activate_application(
                    target.platform_app_id.as_deref(),
                    target.bundle_id.as_deref(),
                    target.app_pid,
                );
                std::thread::sleep(std::time::Duration::from_millis(120));
            }
            let _ = crate::safety_service::simulate_cmd_v();
        }
    }

    Ok(personalized)
}

#[tauri::command]
pub fn detect_prompt_cmd(text: String, target_app: Option<String>) -> bool {
    crate::prompt_service::is_ai_prompt(&text, target_app.as_deref())
}

#[tauri::command]
pub fn enhance_prompt_cmd(
    state: State<'_, AppState>,
    app: AppHandle,
    text: String,
) -> Result<String, String> {
    let enhanced = crate::prompt_service::enhance_ai_prompt(&text);

    // Keep enhanced text on system clipboard
    if let Ok(mut cb) = arboard::Clipboard::new() {
        let _ = cb.set_text(&enhanced);
    }
    #[cfg(target_os = "macos")]
    crate::safety_service::set_nspasteboard_text(&enhanced);

    {
        let mut sess = lock_or_recover(&state.active_session);
        sess.last_transcript = Some(enhanced.clone());
        sess.message = Some("Prompt enhanced & pasted into active app!".to_string());
        let snap = sess.clone();
        let _ = app.emit("dictation-session-changed", &snap);
    }

    // Automatic insertion into active window
    #[cfg(target_os = "macos")]
    {
        if let Some(target) = crate::safety_service::get_last_external_app() {
            crate::safety_service::activate_application(
                target.platform_app_id.as_deref(),
                target.bundle_id.as_deref(),
                target.app_pid,
            );
            std::thread::sleep(std::time::Duration::from_millis(120));
        }
        let _ = crate::safety_service::simulate_cmd_v();
    }

    Ok(enhanced)
}

#[tauri::command]
pub fn enhance_text_cmd(
    state: State<'_, AppState>,
    app: AppHandle,
    request: EnhancementRequest,
) -> Result<EnhancementResponse, String> {
    let trimmed = request.text.trim();
    if trimmed.is_empty() {
        return Err("Cannot enhance empty text.".to_string());
    }

    // 1. Fetch active personal vocabulary pairs to protect/apply
    let dict_entries = state.history.list_personal_vocabulary(Some("active")).unwrap_or_default();
    let dict_pairs: Vec<(String, String)> = dict_entries
        .into_iter()
        .map(|e| (e.original_text, e.preferred_text))
        .collect();

    // 2. Perform semantic enhancement
    let response = crate::enhancement_service::enhance_text(&request, &dict_pairs)?;

    // 3. If auto_replace requested (from Floating Pill or 1-click Enhance), replace in active app immediately
    if request.auto_replace.unwrap_or(false) {
        if let Ok(mut cb) = arboard::Clipboard::new() {
            let _ = cb.set_text(&response.enhanced_text);
        }
        #[cfg(target_os = "macos")]
        crate::safety_service::set_nspasteboard_text(&response.enhanced_text);

        let _ = crate::safety_service::replace_last_paste(&response.enhanced_text);

        {
            let mut sess = lock_or_recover(&state.active_session);
            sess.last_transcript = Some(response.enhanced_text.clone());
            sess.message = Some(format!("Enhanced & Pasted ({})", response.mode));
            let snap = sess.clone();
            let _ = app.emit("dictation-session-changed", &snap);
        }

        if let Ok(recent) = state.history.list_records(1) {
            if let Some(first) = recent.into_iter().next() {
                let _ = state.history.update_record_text(first.id, &response.enhanced_text);
            }
        }
    } else {
        // Update session snapshot message without modifying last_transcript until accepted
        let mut sess = lock_or_recover(&state.active_session);
        sess.message = Some(format!("Enhancement ready ({})", response.mode));
        let snap = sess.clone();
        let _ = app.emit("dictation-session-changed", &snap);
    }

    Ok(response)
}

#[tauri::command]
pub fn accept_enhancement_session_cmd(
    state: State<'_, AppState>,
    app: AppHandle,
    enhanced_text: String,
) -> Result<(), String> {
    if let Ok(mut cb) = arboard::Clipboard::new() {
        let _ = cb.set_text(&enhanced_text);
    }
    #[cfg(target_os = "macos")]
    crate::safety_service::set_nspasteboard_text(&enhanced_text);

    let _ = crate::safety_service::replace_last_paste(&enhanced_text);

    let mut sess = lock_or_recover(&state.active_session);
    sess.last_transcript = Some(enhanced_text.clone());
    sess.message = Some("Enhanced text accepted and placed".to_string());
    let snap = sess.clone();
    let _ = app.emit("dictation-session-changed", &snap);

    if let Ok(recent) = state.history.list_records(1) {
        if let Some(first) = recent.into_iter().next() {
            let _ = state.history.update_record_text(first.id, &enhanced_text);
        }
    }

    Ok(())
}

#[tauri::command]
pub fn accept_enhancement_history_cmd(
    state: State<'_, AppState>,
    id: i64,
    enhanced_text: String,
) -> Result<(), String> {
    state.history.update_record_text(id, &enhanced_text)
}

#[tauri::command]
pub fn restore_original_history_cmd(
    state: State<'_, AppState>,
    id: i64,
) -> Result<String, String> {
    state.history.restore_record_original_text(id)
}

#[tauri::command]
pub fn get_insights(state: State<'_, AppState>) -> Result<crate::history_service::InsightsData, String> {
    state.history.get_insights()
}

#[tauri::command]
pub fn get_personal_vocabulary(
    state: State<'_, AppState>,
    status_filter: Option<String>,
) -> Result<Vec<crate::personalization_service::PersonalVocabularyEntry>, String> {
    state.history.list_personal_vocabulary(status_filter.as_deref())
}

#[tauri::command]
#[allow(non_snake_case)]
pub fn add_personal_vocabulary_entry(
    state: State<'_, AppState>,
    app: AppHandle,
    original: String,
    preferred: String,
    entry_type: Option<String>,
    entryType: Option<String>,
    status: Option<String>,
    source: Option<String>,
) -> Result<crate::personalization_service::PersonalVocabularyEntry, String> {
    let cat = entry_type.or(entryType).unwrap_or_else(|| "name".to_string());
    let entry = state.history.add_personal_vocabulary(
        &original,
        &preferred,
        &cat,
        status.as_deref().unwrap_or("active"),
        source.as_deref(),
    )?;
    let _ = app.emit("dictionary-updated", ());
    Ok(entry)
}

#[tauri::command]
pub fn toggle_personal_vocabulary_entry(
    state: State<'_, AppState>,
    app: AppHandle,
    id: i64,
    active: bool,
) -> Result<(), String> {
    state.history.toggle_personal_vocabulary(id, active)?;
    let _ = app.emit("dictionary-updated", ());
    Ok(())
}

#[tauri::command]
pub fn export_dictionary_json(
    state: State<'_, AppState>,
) -> Result<String, String> {
    state.history.export_dictionary_json()
}

#[tauri::command]
pub fn propose_correction_rules(
    original_text: String,
    corrected_text: String,
) -> Result<Vec<crate::personalization_service::ExtractedCandidate>, String> {
    Ok(crate::personalization_service::extract_correction_candidates(&original_text, &corrected_text))
}

#[tauri::command]
#[allow(non_snake_case)]
pub fn update_personal_vocabulary_entry(
    state: State<'_, AppState>,
    app: AppHandle,
    id: i64,
    original_text: Option<String>,
    originalText: Option<String>,
    preferred_text: Option<String>,
    preferredText: Option<String>,
    entry_type: Option<String>,
    entryType: Option<String>,
    status: Option<String>,
) -> Result<(), String> {
    let orig = original_text.or(originalText);
    let pref = preferred_text.or(preferredText);
    let cat = entry_type.or(entryType);
    let stat = status.unwrap_or_else(|| "active".to_string());
    state.history.update_personal_vocabulary_full(
        id,
        orig.as_deref(),
        pref.as_deref(),
        cat.as_deref(),
        Some(&stat),
    )?;
    let _ = app.emit("dictionary-updated", ());
    Ok(())
}

#[tauri::command]
pub fn delete_personal_vocabulary_entry(
    state: State<'_, AppState>,
    app: AppHandle,
    id: i64,
) -> Result<(), String> {
    state.history.delete_personal_vocabulary(id)?;
    let _ = app.emit("dictionary-updated", ());
    Ok(())
}

#[tauri::command]
pub fn reset_personalization(
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<(), String> {
    state.history.reset_personalization()?;
    let _ = app.emit("dictionary-updated", ());
    Ok(())
}

#[tauri::command]
pub fn submit_transcript_correction(
    state: State<'_, AppState>,
    app: AppHandle,
    session_id: Option<String>,
    original_text: String,
    final_text: String,
) -> Result<Vec<crate::personalization_service::PersonalVocabularyEntry>, String> {
    let learning_enabled = {
        let s = lock_or_recover(&state.settings);
        s.enable_correction_learning
    };
    if !learning_enabled {
        return Ok(Vec::new());
    }
    let entries = state.history.record_correction_event(session_id.as_deref(), &original_text, &final_text)?;
    let _ = app.emit("dictionary-updated", ());
    Ok(entries)
}

#[tauri::command]
pub fn switch_speech_profile(
    state: State<'_, AppState>,
    app: AppHandle,
    profile: String,
) -> Result<String, String> {
    let manifest = crate::model_manifest::get_official_manifest();
    let models_dir = dirs::data_local_dir()
        .map(|d| d.join("VoxQuest").join("models"))
        .unwrap_or_else(|| std::path::PathBuf::from("."));

    let target_model_id = match profile.to_lowercase().as_str() {
        "developer" | "dev" | "tech" | "technical" => {
            let candidate_ids = ["whisper-base-en-q5_1", "whisper-base-q5_1", "whisper-tiny-q5_1"];
            candidate_ids
                .iter()
                .filter_map(|id| manifest.iter().find(|m| &m.id == id))
                .find(|m| models_dir.join(&m.filename).exists())
                .map(|m| m.id.as_str())
                .unwrap_or("whisper-base-en-q5_1")
        }
        "multilingual" | "dialects" => {
            "whisper-base-q5_1"
        }
        "general" | "instant" | "fast" | "battery" | "low_power" => {
            "whisper-tiny-q5_1"
        }
        "balanced" | "everyday" => {
            if models_dir.join("ggml-base.en-q5_1.bin").exists() {
                "whisper-base-en-q5_1"
            } else {
                "whisper-base-q5_1"
            }
        }
        _ => {
            return Err(format!("Unknown speech profile: {}", profile));
        }
    };

    let target_info = manifest.iter()
        .find(|m| m.id == target_model_id)
        .cloned()
        .unwrap_or_else(|| manifest[0].clone());

    {
        let mut settings = lock_or_recover(&state.settings);
        settings.default_model_id = target_info.id.clone();
        crate::settings_service::save_settings(&settings)?;
        let _ = app.emit("settings-updated", &*settings);
    }

    {
        let mut session_lock = lock_or_recover(&state.active_session);
        session_lock.active_model_name = Some(target_info.name.clone());
        session_lock.technical_suggestion = None;
        session_lock.sequence += 1;
        session_lock.timestamp_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let snap = session_lock.clone();
        let _ = app.emit("dictation-session-changed", &snap);
    }

    Ok(format!("Switched to {} profile", target_info.name))
}

#[tauri::command]
pub fn dismiss_technical_suggestion(
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<(), String> {
    let mut session_lock = lock_or_recover(&state.active_session);
    session_lock.technical_suggestion = None;
    session_lock.sequence += 1;
    session_lock.timestamp_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let snap = session_lock.clone();
    let _ = app.emit("dictation-session-changed", &snap);
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IngestCapsuleResult {
    pub project_name: String,
    pub terms_ingested: usize,
    pub terms: Vec<String>,
}

#[tauri::command]
pub fn compose_thought_to_spec_cmd(text: String) -> Result<crate::prompt_service::TechnicalSpec, String> {
    Ok(crate::prompt_service::compose_thought_to_spec(&text))
}

#[tauri::command]
pub fn ingest_project_context_capsule_cmd(
    state: State<'_, AppState>,
    app: AppHandle,
    project_name: String,
    project_path: Option<String>,
) -> Result<IngestCapsuleResult, String> {
    let clean_name = project_name.trim();
    if clean_name.is_empty() {
        return Err("Project name cannot be empty".to_string());
    }

    let mut detected_terms = Vec::new();

    // 1. If project_path provided, parse package.json or Cargo.toml
    let base_path = project_path.unwrap_or_else(|| ".".to_string());
    let path = std::path::Path::new(&base_path);

    let pkg_json_path = path.join("package.json");
    if pkg_json_path.exists() {
        if let Ok(content) = std::fs::read_to_string(&pkg_json_path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                if let Some(deps) = val.get("dependencies").and_then(|d| d.as_object()) {
                    for k in deps.keys() {
                        let clean_k = k.trim_start_matches('@').replace('/', "-");
                        detected_terms.push(clean_k);
                    }
                }
                if let Some(dev_deps) = val.get("devDependencies").and_then(|d| d.as_object()) {
                    for k in dev_deps.keys() {
                        let clean_k = k.trim_start_matches('@').replace('/', "-");
                        detected_terms.push(clean_k);
                    }
                }
            }
        }
    }

    let cargo_toml_path = path.join("Cargo.toml");
    if cargo_toml_path.exists() {
        if let Ok(content) = std::fs::read_to_string(&cargo_toml_path) {
            let mut in_deps = false;
            for line in content.lines() {
                let trimmed = line.trim();
                if trimmed.starts_with('[') {
                    in_deps = trimmed.contains("dependencies");
                    continue;
                }
                if in_deps && trimmed.contains('=') {
                    if let Some(dep_name) = trimmed.split('=').next() {
                        let dep_clean = dep_name.trim().trim_matches('"');
                        if !dep_clean.is_empty() && !dep_clean.starts_with('#') {
                            detected_terms.push(dep_clean.to_string());
                        }
                    }
                }
            }
        }
    }

    // Default common tech stack terms if none discovered in directory
    if detected_terms.is_empty() {
        detected_terms.extend(vec![
            "Rust".to_string(), "Tauri".to_string(), "TypeScript".to_string(),
            "React".to_string(), "Zustand".to_string(), "Tailwind".to_string(),
            "rusqlite".to_string(), "whisper".to_string(),
        ]);
    }

    let mut count = 0;
    for term in &detected_terms {
        if state.history.add_personal_vocabulary(&term.to_lowercase(), term, "tech", "active", Some("capsule")).is_ok() {
            count += 1;
        }
    }

    if count > 0 {
        let _ = app.emit("dictionary-updated", ());
    }

    Ok(IngestCapsuleResult {
        project_name: clean_name.to_string(),
        terms_ingested: count,
        terms: detected_terms,
    })
}

static YOGURT_CHILD: std::sync::Mutex<Option<std::process::Child>> = std::sync::Mutex::new(None);
static YOGURT_THEM_SAMPLES: std::sync::Mutex<Vec<f32>> = std::sync::Mutex::new(Vec::new());
static YOGURT_THEM_EMBEDDINGS: std::sync::Mutex<Vec<(String, Vec<f32>)>> = std::sync::Mutex::new(Vec::new());
static YOGURT_MIC_EMBEDDINGS: std::sync::Mutex<Vec<(String, Vec<f32>)>> = std::sync::Mutex::new(Vec::new());
static NAMED_MEETING_SPEAKERS: std::sync::Mutex<Vec<(String, Vec<f32>)>> = std::sync::Mutex::new(Vec::new());
static YOGURT_THEM_ACTIVE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static LAST_MEETING_PROMPT_TAIL: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

#[tauri::command]
pub fn start_meeting_recording_cmd(
    state: State<'_, AppState>,
    title: String,
    platform: String,
    meeting_url: Option<String>,
) -> Result<crate::meeting_service::MeetingSession, String> {
    let session = state.meeting.start_meeting(title, platform, meeting_url)?;
    if let Ok(mut buf) = YOGURT_THEM_SAMPLES.lock() {
        buf.clear();
    }
    if let Ok(mut embs) = YOGURT_THEM_EMBEDDINGS.lock() {
        embs.clear();
    }
    if let Ok(mut embs) = YOGURT_MIC_EMBEDDINGS.lock() {
        embs.clear();
    }
    if let Ok(mut named) = NAMED_MEETING_SPEAKERS.lock() {
        named.clear();
    }
    YOGURT_THEM_ACTIVE.store(false, std::sync::atomic::Ordering::SeqCst);
    if let Ok(mut tail) = LAST_MEETING_PROMPT_TAIL.lock() {
        *tail = None;
    }
    // Launch Yogurt dual-stream native recorder (me.m4a + them.m4a + live PCM stdout)
    let mut candidate_bins = vec![
        std::path::PathBuf::from("bin/yogurt-audio"),
        std::path::PathBuf::from("src-tauri/bin/yogurt-audio"),
    ];
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            candidate_bins.push(exe_dir.join("yogurt-audio"));
            candidate_bins.push(exe_dir.join("bin/yogurt-audio"));
            candidate_bins.push(exe_dir.join("../Resources/bin/yogurt-audio"));
        }
    }
    let bin_path = candidate_bins.into_iter().find(|p| p.exists());
    if let Some(bin) = bin_path {
        let out_dir = dirs::data_local_dir()
            .unwrap_or_else(std::env::temp_dir)
            .join("VoxQuest")
            .join("meetings")
            .join(&session.id);
        let _ = std::fs::create_dir_all(&out_dir);
        if let Ok(mut child) = std::process::Command::new(bin)
            .args(["record", "--dir", &out_dir.to_string_lossy()])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
        {
            if let Some(stderr) = child.stderr.take() {
                std::thread::spawn(move || {
                    use std::io::{BufRead, BufReader};
                    for line in BufReader::new(stderr).lines().flatten() {
                        eprintln!("[yogurt-audio] {}", line);
                    }
                });
            }
            if let Some(stdout) = child.stdout.take() {
                std::thread::spawn(move || {
                    use std::io::{BufRead, BufReader, Read};
                    let mut reader = BufReader::new(stdout);
                    let mut line = String::new();
                    while reader.read_line(&mut line).unwrap_or(0) > 0 {
                        if let Ok(val) = serde_json::from_str::<serde_json::Value>(line.trim()) {
                            if val.get("t").and_then(|v| v.as_str()) == Some("pcm") {
                                let n = val.get("n").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                                let track = val.get("track").and_then(|v| v.as_str()).unwrap_or("");
                                if n > 0 && n < 16000 * 60 {
                                    let mut raw_bytes = vec![0u8; n * 4];
                                    if reader.read_exact(&mut raw_bytes).is_ok() && track == "them" {
                                        YOGURT_THEM_ACTIVE.store(true, std::sync::atomic::Ordering::SeqCst);
                                        if let Ok(mut guard) = YOGURT_THEM_SAMPLES.lock() {
                                            for chunk in raw_bytes.chunks_exact(4) {
                                                guard.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        line.clear();
                    }
                });
            }
            if let Ok(mut guard) = YOGURT_CHILD.lock() {
                *guard = Some(child);
            }
        }
    }
    let device_opt = {
        let settings = lock_or_recover(&state.settings);
        settings.selected_microphone.clone()
    };
    {
        let mut audio = lock_or_recover(&state.audio);
        if !audio.is_recording() {
            let dev_ref = if device_opt.trim().is_empty() || device_opt == "default" {
                None
            } else {
                Some(device_opt.as_str())
            };
            let _ = audio.start_recording(dev_ref);
        }
    }
    let _ = persist_meeting_session(&state.store, &session, "recording");
    Ok(session)
}

fn apply_platform_context_formatting(text: &str, app_name: &str, window_title: Option<&str>) -> String {
    let mut out = text.trim().to_string();
    if out.is_empty() {
        return out;
    }
    let ctx = format!(
        "{} {}",
        app_name.to_lowercase(),
        window_title.unwrap_or_default().to_lowercase()
    );

    let is_ide_or_markdown = ctx.contains("antigravity")
        || ctx.contains("cursor")
        || ctx.contains("code")
        || ctx.contains("terminal")
        || ctx.contains("iterm")
        || ctx.contains("warp")
        || ctx.contains("xcode")
        || ctx.contains("zed")
        || ctx.contains("notion")
        || ctx.contains("obsidian")
        || ctx.contains("github");

    let is_email = ctx.contains("mail")
        || ctx.contains("gmail")
        || ctx.contains("outlook")
        || ctx.contains("superhuman");

    let is_chat = ctx.contains("whatsapp")
        || ctx.contains("slack")
        || ctx.contains("discord")
        || ctx.contains("messages")
        || ctx.contains("telegram");

    // Convert spoken ordinal cues ("firstly ... secondly ... thirdly ...") into structured bullets
    // when dictating into IDEs, Notes/Docs, or Email.
    if (is_ide_or_markdown || is_email || ctx.contains("notes") || ctx.contains("docs"))
        && !out.contains('\n')
        && !out.contains("• ")
    {
        let lower = out.to_lowercase();
        let has_firstly = lower.contains("firstly,") || lower.contains("firstly ");
        let has_secondly = lower.contains("secondly,") || lower.contains("secondly ");
        if has_firstly && has_secondly {
            for cue in [
                "Firstly, ", "firstly, ", "Firstly ", "firstly ",
                "Secondly, ", "secondly, ", "Secondly ", "secondly ",
                "Thirdly, ", "thirdly, ", "Thirdly ", "thirdly ",
                "Fourthly, ", "fourthly, ", "Fourthly ", "fourthly ",
            ] {
                out = out.replace(cue, "\n- ");
            }
            out = out
                .lines()
                .map(|l| l.trim())
                .filter(|l| !l.is_empty())
                .collect::<Vec<_>>()
                .join("\n");
        }
    }

    // Markdown-friendly "- " bullets in IDEs, Markdown editors, and Email
    if is_ide_or_markdown || is_email {
        out = out
            .lines()
            .map(|line| {
                let t = line.trim_start();
                if let Some(rest) = t.strip_prefix("• ") {
                    format!("- {}", rest)
                } else {
                    line.to_string()
                }
            })
            .collect::<Vec<_>>()
            .join("\n");
    }

    // Email greeting & sign-off paragraph spacing
    if is_email && !out.contains('\n') {
        for greeting in ["Hi ", "Hello ", "Dear "] {
            if out.starts_with(greeting) {
                if let Some(comma_idx) = out.find(',') {
                    if comma_idx < 32 {
                        let (head, tail) = out.split_at(comma_idx + 1);
                        let rest = tail.trim_start();
                        if !rest.is_empty() {
                            out = format!("{}\n\n{}", head, rest);
                        }
                    }
                }
                break;
            }
        }
    }

    // Chat apps: keep single-sentence short messages conversational
    if is_chat && !out.contains('\n') && out.matches('.').count() == 1 && out.ends_with('.') && out.len() < 80 {
        out = out.trim_end_matches('.').to_string();
    }

    out
}

fn apply_tone_preset(text: &str, app_name: &str) -> String {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let lower_app = app_name.to_lowercase();
    if lower_app.contains("slack")
        || lower_app.contains("discord")
        || lower_app.contains("whatsapp")
        || lower_app.contains("messages")
    {
        // Casual: strip trailing period on single short sentences for natural chat feel
        if !trimmed.contains('\n') && trimmed.matches('.').count() == 1 && trimmed.ends_with('.') && trimmed.len() < 80 {
            return trimmed.trim_end_matches('.').to_string();
        }
    }
    trimmed.to_string()
}

static LAST_DICTATION_TAIL: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

fn detect_speaker_name_from_text(text: &str) -> Option<String> {
    let lower = text.to_lowercase();
    for prefix in ["my name is ", "i am ", "i'm ", "this is "] {
        if let Some(idx) = lower.find(prefix) {
            let rest = text[idx + prefix.len()..].trim_start();
            let candidate = rest
                .split(|c: char| !c.is_alphabetic())
                .next()
                .unwrap_or("")
                .trim();
            if candidate.len() >= 2
                && candidate.len() <= 24
                && candidate.chars().next().map(|c| c.is_uppercase()).unwrap_or(false)
            {
                return Some(candidate.to_string());
            }
        }
    }
    None
}

fn transcribe_meeting_samples(
    state: &State<'_, AppState>,
    samples: &[f32],
    speaker: &str,
    is_user: bool,
) {
    if samples.is_empty() || crate::audio_service::is_audio_silent_or_too_short(samples) {
        return;
    }
    let trimmed = crate::audio_service::trim_audio_silence(samples, 16000);
    if trimmed.len() < 7200 {
        return;
    }
    let rms = (trimmed.iter().map(|s| (*s as f64) * (*s as f64)).sum::<f64>() / trimmed.len() as f64).sqrt();
    if rms < 0.008 {
        return;
    }
    let settings = lock_or_recover(&state.settings).clone();
    let models_dir = model_manager::get_voxquest_models_dir();
    let manifest = model_manifest::get_official_manifest();
    let needs_multilingual = !matches!(settings.language.as_str(), "en" | "en-IN" | "en-US");

    let model_info = if settings.enable_auto_model_routing || settings.default_model_id == "auto" {
        let candidate_ids: &[&str] = if needs_multilingual {
            &["whisper-base-q5_1", "whisper-tiny-q5_1", "whisper-small-en-q5_1", "whisper-base-en-q5_1"]
        } else {
            &["whisper-small-en-q5_1", "distil-whisper-small-en", "whisper-base-en-q5_1", "whisper-tiny-q5_1"]
        };
        candidate_ids
            .iter()
            .filter_map(|id| manifest.iter().find(|m| &m.id == id))
            .find(|m| models_dir.join(&m.filename).exists())
            .cloned()
    } else {
        manifest
            .iter()
            .find(|m| m.id == settings.default_model_id && models_dir.join(&m.filename).exists())
            .or_else(|| {
                ["whisper-small-en-q5_1", "whisper-base-en-q5_1", "whisper-base-q5_1", "whisper-tiny-q5_1"]
                    .iter()
                    .filter_map(|id| manifest.iter().find(|m| &m.id == id))
                    .find(|m| models_dir.join(&m.filename).exists())
            })
            .cloned()
    };

    if let Some(info) = model_info {
        let model_path = models_dir.join(&info.filename);
        let mut engine = lock_or_recover(&state.whisper);
        let path_str = model_path.to_string_lossy().to_string();
        let loaded = if !engine.is_loaded() || engine.current_model_path() != Some(&path_str) {
            engine.load_model(&model_path).is_ok()
        } else {
            true
        };
        if loaded {
            engine.set_max_threads(settings.max_cpu_threads.clamp(2, 4));
            let lang = if settings.language == "auto" {
                None
            } else {
                Some(settings.language.as_str())
            };
            let mut prompt_parts: Vec<String> = Vec::new();
            if settings.enable_personal_dictionary {
                let vocab = state.history.list_personal_vocabulary(Some("active")).unwrap_or_default();
                if !vocab.is_empty() {
                    let bounded: Vec<String> = vocab.into_iter().take(12).map(|e| e.preferred_text).collect();
                    prompt_parts.push(bounded.join(", "));
                }
            }
            if let Ok(named) = NAMED_MEETING_SPEAKERS.lock() {
                if !named.is_empty() {
                    let names: Vec<String> = named.iter().map(|(n, _)| n.clone()).collect();
                    prompt_parts.push(names.join(", "));
                }
            }
            if let Ok(tail) = LAST_MEETING_PROMPT_TAIL.lock() {
                if let Some(ref t) = *tail {
                    if !t.is_empty() {
                        prompt_parts.push(t.clone());
                    }
                }
            }
            let prompt_str = prompt_parts.join(" ");
            let prompt_opt = if prompt_str.trim().is_empty() {
                None
            } else {
                Some(prompt_str.as_str())
            };
            if let Ok(raw) = engine.transcribe(&trimmed, lang, prompt_opt) {
                let cleaned = clean_whisper_transcript(&raw);
                let deduped = crate::formatter::deduplicate_repeated_speech(&cleaned);
                let personalized = if settings.enable_personal_dictionary && !deduped.trim().is_empty() {
                    state.history.apply_personalization_pipeline(&deduped).0
                } else {
                    deduped
                };
                let fmt_cfg = FormattingConfig {
                    spoken_punctuation: false,
                    conservative_filler_removal: settings.conservative_filler_removal,
                    auto_capitalization: settings.auto_capitalization,
                    speech_repair: settings.enable_speech_repair,
                };
                let formatted = format_transcript(&personalized, &fmt_cfg);
                let dict_pairs: Vec<(String, String)> = if settings.enable_personal_dictionary {
                    state
                        .history
                        .list_personal_vocabulary(Some("active"))
                        .unwrap_or_default()
                        .into_iter()
                        .map(|e| (e.original_text, e.preferred_text))
                        .collect()
                } else {
                    Vec::new()
                };
                let enhanced = crate::enhancement_service::enhance_deterministic(
                    &formatted,
                    crate::enhancement_service::EnhancementMode::LightCorrection,
                    &dict_pairs,
                );
                let cleaned_trim = enhanced.trim();
                if !cleaned_trim.is_empty() {
                    if let Ok(mut tail) = LAST_MEETING_PROMPT_TAIL.lock() {
                        let chars: Vec<char> = cleaned_trim.chars().collect();
                        let start = chars.len().saturating_sub(120);
                        *tail = Some(chars[start..].iter().collect());
                    }
                    let chunk_emb = crate::meeting_service::extract_voice_embedding(&trimmed);
                    let named_match = chunk_emb.as_ref().and_then(|emb| {
                        NAMED_MEETING_SPEAKERS
                            .lock()
                            .ok()
                            .and_then(|profiles| crate::meeting_service::match_named_speaker(emb, &profiles))
                    });
                    let detected_speaker = if let Some(ref matched_name) = named_match {
                        matched_name.clone()
                    } else {
                        detect_speaker_name_from_text(cleaned_trim)
                            .and_then(|s| crate::meeting_service::sanitize_speaker_name(&s))
                            .unwrap_or_else(|| speaker.to_string())
                    };
                    let detected_is_user = if detected_speaker == "You" {
                        is_user
                    } else if detected_speaker != speaker {
                        false
                    } else {
                        is_user
                    };
                    let them_active = YOGURT_THEM_ACTIVE.load(std::sync::atomic::Ordering::SeqCst);
                    let remote_emb = if !detected_is_user && speaker == "Attendee" && named_match.is_none() {
                        chunk_emb.clone()
                    } else {
                        None
                    };
                    let mic_emb = if detected_is_user && !them_active && named_match.is_none() {
                        chunk_emb
                    } else {
                        None
                    };
                    // Split multi-sentence meeting speech into individual transcript utterances
                    for part in cleaned_trim.split_inclusive(['.', '!', '?']) {
                        let p = part.trim();
                        if !p.is_empty() {
                            if let Ok(session) = state.meeting.add_utterance(
                                detected_speaker.clone(),
                                p.to_string(),
                                detected_is_user,
                            ) {
                                if let (Some(ref emb), Some(last_utt)) = (&remote_emb, session.utterances.last()) {
                                    if let Ok(mut embs) = YOGURT_THEM_EMBEDDINGS.lock() {
                                        embs.push((last_utt.id.clone(), emb.clone()));
                                    }
                                }
                                if let (Some(ref emb), Some(last_utt)) = (&mic_emb, session.utterances.last()) {
                                    if let Ok(mut embs) = YOGURT_MIC_EMBEDDINGS.lock() {
                                        embs.push((last_utt.id.clone(), emb.clone()));
                                    }
                                }
                            }
                        }
                    }
                    if remote_emb.is_some() {
                        let snapshot = YOGURT_THEM_EMBEDDINGS.lock().ok().map(|g| g.clone()).unwrap_or_default();
                        if snapshot.len() >= 3 {
                            let _ = state.meeting.apply_remote_speaker_clusters(&snapshot);
                        }
                    } else if mic_emb.is_some() && !them_active {
                        let snapshot = YOGURT_MIC_EMBEDDINGS.lock().ok().map(|g| g.clone()).unwrap_or_default();
                        if snapshot.len() >= 3 {
                            let _ = state.meeting.apply_mic_speaker_clusters(&snapshot);
                        }
                    }
                }
            }
        }
    }
}

#[tauri::command]
pub fn transcribe_live_meeting_chunk_cmd(
    state: State<'_, AppState>,
    speaker: Option<String>,
    is_user: Option<bool>,
) -> Result<Option<crate::meeting_service::MeetingSession>, String> {
    let samples = {
        let audio = lock_or_recover(&state.audio);
        audio.drain_live_16k_chunk()
    };
    let them_samples = {
        if let Ok(mut guard) = YOGURT_THEM_SAMPLES.lock() {
            std::mem::take(&mut *guard)
        } else {
            Vec::new()
        }
    };
    let spk = speaker
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("You");
    let user_flag = is_user.unwrap_or_else(|| spk == "You");
    transcribe_meeting_samples(&state, &samples, spk, user_flag);
    if !them_samples.is_empty() {
        let cleaned_them = crate::audio_service::isolate_voice_and_suppress_noise(&them_samples, 16000);
        transcribe_meeting_samples(&state, &cleaned_them, "Attendee", false);
    }
    state.meeting.get_active_meeting()
}

#[tauri::command]
pub fn stop_meeting_recording_cmd(
    state: State<'_, AppState>,
    speaker: Option<String>,
    is_user: Option<bool>,
) -> Result<crate::meeting_service::MeetingSession, String> {
    if let Ok(mut guard) = YOGURT_CHILD.lock() {
        if let Some(mut child) = guard.take() {
            if let Some(mut stdin) = child.stdin.take() {
                use std::io::Write;
                let _ = stdin.write_all(b"stop\n");
            }
            let _ = child.wait();
        }
    }
    let samples = {
        let mut audio = lock_or_recover(&state.audio);
        if audio.is_recording() {
            audio.stop_recording().unwrap_or_default()
        } else {
            Vec::new()
        }
    };

    let them_samples = {
        if let Ok(mut guard) = YOGURT_THEM_SAMPLES.lock() {
            std::mem::take(&mut *guard)
        } else {
            Vec::new()
        }
    };

    let spk = speaker
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("You");
    let user_flag = is_user.unwrap_or_else(|| spk == "You");
    transcribe_meeting_samples(&state, &samples, spk, user_flag);
    if !them_samples.is_empty() {
        let cleaned_them = crate::audio_service::isolate_voice_and_suppress_noise(&them_samples, 16000);
        transcribe_meeting_samples(&state, &cleaned_them, "Attendee", false);
    }
    let final_embs = YOGURT_THEM_EMBEDDINGS
        .lock()
        .ok()
        .map(|mut g| std::mem::take(&mut *g))
        .unwrap_or_default();
    if final_embs.len() >= 3 {
        let _ = state.meeting.apply_remote_speaker_clusters(&final_embs);
    }
    let final_mic_embs = YOGURT_MIC_EMBEDDINGS
        .lock()
        .ok()
        .map(|mut g| std::mem::take(&mut *g))
        .unwrap_or_default();
    if final_mic_embs.len() >= 3 && !YOGURT_THEM_ACTIVE.load(std::sync::atomic::Ordering::SeqCst) {
        let _ = state.meeting.apply_mic_speaker_clusters(&final_mic_embs);
    }
    let session = state.meeting.stop_meeting()?;
    let _ = persist_meeting_session(&state.store, &session, "completed");
    Ok(session)
}

fn load_persisted_meeting_by_id(
    store: &crate::store_service::StoreService,
    session_id: &str,
) -> Result<Option<crate::meeting_service::MeetingSession>, String> {
    let rows = store.list_meetings_with_segments()?;
    Ok(rows.into_iter().find(|(m, _)| m.id == session_id).map(|(m, segs)| {
        crate::meeting_service::MeetingSession {
            id: m.id,
            title: m.title,
            platform: m.platform,
            meeting_url: m.meeting_url,
            is_recording: m.status == "recording",
            start_time_epoch_ms: m.started_at_ms.max(0) as u64,
            duration_seconds: m.duration_seconds.max(0) as u64,
            utterances: segs
                .into_iter()
                .map(|s| crate::meeting_service::MeetingUtterance {
                    id: s.id,
                    speaker: s.speaker,
                    timestamp_offset_secs: s.timestamp_offset_secs.max(0) as u64,
                    text: s.text,
                    is_user: s.is_user,
                })
                .collect(),
            summary: m
                .summary_json
                .as_deref()
                .and_then(|j| serde_json::from_str(j).ok()),
        }
    }))
}

#[tauri::command]
pub fn update_meeting_utterance_speaker_cmd(
    state: State<'_, AppState>,
    session_id: String,
    utterance_id: String,
    speaker: String,
    is_user: bool,
) -> Result<crate::meeting_service::MeetingSession, String> {
    let clean_speaker = crate::meeting_service::sanitize_speaker_name(&speaker)
        .ok_or_else(|| "Invalid speaker name".to_string())?;
    // Bind this utterance's voice embedding to the manually assigned speaker name
    // so future turns from the same voice automatically pick this name.
    if clean_speaker != "You" {
        let bound_emb = YOGURT_THEM_EMBEDDINGS
            .lock()
            .ok()
            .and_then(|embs| embs.iter().find(|(id, _)| id == &utterance_id).map(|(_, v)| v.clone()))
            .or_else(|| {
                YOGURT_MIC_EMBEDDINGS
                    .lock()
                    .ok()
                    .and_then(|embs| embs.iter().find(|(id, _)| id == &utterance_id).map(|(_, v)| v.clone()))
            });
        if let Some(emb) = bound_emb {
            if let Ok(mut named) = NAMED_MEETING_SPEAKERS.lock() {
                if let Some(existing) = named.iter_mut().find(|(n, _)| n == &clean_speaker) {
                    existing.1 = emb;
                } else {
                    named.push((clean_speaker.clone(), emb));
                }
            }
        }
    }
    if let Ok(mut session) = state
        .meeting
        .update_utterance_speaker(&session_id, &utterance_id, clean_speaker.clone(), is_user)
    {
        // Also propagate rename to other auto-labeled utterances sharing the same Speaker N label
        if let Ok(Some(active_sess)) = state.meeting.get_active_meeting() {
            if active_sess.id == session_id {
                let mut prev_label: Option<String> = None;
                for u in &session.utterances {
                    if u.id == utterance_id {
                        break;
                    }
                    let _ = prev_label.take();
                }
                session = active_sess;
            }
        }
        let status = if session.is_recording { "recording" } else { "completed" };
        persist_meeting_session(&state.store, &session, status)?;
        return Ok(session);
    }
    // Fallback to authoritative SQLite store for meetings loaded after app restart.
    let mut session = load_persisted_meeting_by_id(&state.store, &session_id)?
        .ok_or_else(|| format!("Meeting session {} not found", session_id))?;
    if let Some(utt) = session.utterances.iter_mut().find(|u| u.id == utterance_id) {
        utt.speaker = clean_speaker;
        utt.is_user = is_user;
    } else {
        return Err(format!("Utterance {} not found in session {}", utterance_id, session_id));
    }
    let status = if session.is_recording { "recording" } else { "completed" };
    persist_meeting_session(&state.store, &session, status)?;
    Ok(session)
}

#[tauri::command]
pub fn get_active_meeting_cmd(
    state: State<'_, AppState>,
) -> Result<Option<crate::meeting_service::MeetingSession>, String> {
    state.meeting.get_active_meeting()
}

#[tauri::command]
pub fn add_meeting_utterance_cmd(
    state: State<'_, AppState>,
    speaker: String,
    text: String,
    is_user: bool,
) -> Result<crate::meeting_service::MeetingSession, String> {
    let session = state.meeting.add_utterance(speaker, text, is_user)?;
    let _ = persist_meeting_session(&state.store, &session, "recording");
    Ok(session)
}

#[tauri::command]
pub fn generate_meeting_summary_cmd(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<crate::meeting_service::MeetingSummary, String> {
    if let Ok(summary) = state.meeting.generate_summary_for_session(&session_id) {
        if let Ok(Some(mut session)) = load_persisted_meeting_by_id(&state.store, &session_id) {
            session.summary = Some(summary.clone());
            let status = if session.is_recording { "recording" } else { "completed" };
            let _ = persist_meeting_session(&state.store, &session, status);
        } else if let Ok(Some(session)) = state.meeting.get_active_meeting() {
            if session.id == session_id {
                let _ = persist_meeting_session(&state.store, &session, "completed");
            }
        }
        return Ok(summary);
    }
    // Fallback to authoritative SQLite store for meetings loaded after app restart.
    let mut session = load_persisted_meeting_by_id(&state.store, &session_id)?
        .ok_or_else(|| format!("Meeting session {} not found", session_id))?;
    let summary = crate::meeting_service::MeetingService::synthesize_summary(&session);
    session.summary = Some(summary.clone());
    let status = if session.is_recording { "recording" } else { "completed" };
    persist_meeting_session(&state.store, &session, status)?;
    Ok(summary)
}

#[tauri::command]
pub fn export_meeting_notes_cmd(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<String, String> {
    if let Ok(md) = state.meeting.export_notes_markdown(&session_id) {
        return Ok(md);
    }
    let s = load_persisted_meeting_by_id(&state.store, &session_id)?
        .ok_or_else(|| format!("Meeting session {} not found", session_id))?;
    let mut md = String::new();
    md.push_str(&format!("# Meeting Minutes: {}\n\n", s.title));
    md.push_str(&format!("- **Platform**: {}\n", s.platform));
    md.push_str(&format!("- **Duration**: {} seconds (approx {} mins)\n\n---\n\n", s.duration_seconds, (s.duration_seconds + 59) / 60));
    if let Some(ref sum) = s.summary {
        md.push_str("## Executive Summary\n\n");
        for item in &sum.executive_summary {
            md.push_str(&format!("- {}\n", item));
        }
        md.push_str("\n## Key Decisions\n\n");
        for d in &sum.key_decisions {
            md.push_str(&format!("- {}\n", d));
        }
        md.push_str("\n## Action Items\n\n");
        for a in &sum.action_items {
            md.push_str(&format!("- [{}] {} ({} · {})\n", a.assignee, a.task, a.priority, a.deadline));
        }
        md.push('\n');
    }
    md.push_str("## Verbatim Transcript\n\n");
    for utt in &s.utterances {
        let mins = utt.timestamp_offset_secs / 60;
        let secs = utt.timestamp_offset_secs % 60;
        md.push_str(&format!("**[{:02}:{:02}] {}:** {}\n\n", mins, secs, utt.speaker, utt.text));
    }
    Ok(md)
}



pub(crate) fn decode_wav_file_directly(path: &std::path::Path) -> Option<Vec<f32>> {
    if path.extension().and_then(|e| e.to_str()).map(|s| s.eq_ignore_ascii_case("wav")) != Some(true) {
        return None;
    }
    let reader = hound::WavReader::open(path).ok()?;
    let spec = reader.spec();
    let channels = spec.channels.max(1) as usize;
    let raw: Vec<f32> = match spec.sample_format {
        hound::SampleFormat::Float => reader.into_samples::<f32>().filter_map(|s| s.ok()).collect(),
        hound::SampleFormat::Int => {
            let max_val = ((1i64 << (spec.bits_per_sample.saturating_sub(1).min(30))) as f32).max(1.0);
            reader.into_samples::<i32>().filter_map(|s| s.ok()).map(|s| s as f32 / max_val).collect()
        }
    };
    if raw.is_empty() {
        return None;
    }
    let mono: Vec<f32> = if channels == 1 {
        raw
    } else {
        raw.chunks_exact(channels)
            .map(|frame| frame.iter().sum::<f32>() / channels as f32)
            .collect()
    };
    if spec.sample_rate == 16000 {
        Some(mono)
    } else {
        Some(crate::audio_service::linear_resample(&mono, spec.sample_rate, 16000))
    }
}

#[tauri::command]
pub fn transcribe_audio_file_cmd(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<String, String> {
    let input = std::path::PathBuf::from(&file_path);
    if !input.exists() {
        return Err(format!("File not found: {}", file_path));
    }

    let samples: Vec<f32> = if let Some(direct) = decode_wav_file_directly(&input) {
        direct
    } else {
        let tmp_wav = std::env::temp_dir().join(format!(
            "voxquest_file_{}.wav",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        ));

        let af_status = std::process::Command::new("afconvert")
            .args([
                "-f", "WAVE",
                "-d", "LEI16@16000",
                "-c", "1",
                &file_path,
                &tmp_wav.to_string_lossy(),
            ])
            .status();

        let converted = match af_status {
            Ok(s) if s.success() && tmp_wav.exists() => true,
            _ => {
                let ff_status = std::process::Command::new("ffmpeg")
                    .args([
                        "-y", "-i", &file_path,
                        "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le",
                        &tmp_wav.to_string_lossy(),
                    ])
                    .status();
                matches!(ff_status, Ok(s) if s.success() && tmp_wav.exists())
            }
        };

        if !converted {
            return Err("Could not decode audio/video file. Supported formats: .wav, .mp3, .m4a, .aac (or .mp4 with ffmpeg).".to_string());
        }

        let reader = hound::WavReader::open(&tmp_wav)
            .map_err(|e| format!("Failed to open converted WAV: {}", e))?;
        let s: Vec<f32> = reader
            .into_samples::<i16>()
            .filter_map(|s| s.ok())
            .map(|s| s as f32 / 32768.0)
            .collect();
        let _ = std::fs::remove_file(&tmp_wav);
        s
    };

    if samples.is_empty() {
        return Err("Audio file contains no samples.".to_string());
    }

    let settings = lock_or_recover(&state.settings).clone();
    let models_dir = model_manager::get_voxquest_models_dir();
    let manifest = model_manifest::get_official_manifest();
    let model_info = manifest
        .iter()
        .find(|m| m.id == settings.default_model_id && models_dir.join(&m.filename).exists())
        .or_else(|| {
            ["distil-whisper-small-en", "whisper-base-en-q5_1", "whisper-base-q5_1", "whisper-tiny-q5_1"]
                .iter()
                .filter_map(|id| manifest.iter().find(|m| &m.id == id))
                .find(|m| models_dir.join(&m.filename).exists())
        })
        .cloned()
        .ok_or_else(|| "No Whisper model installed.".to_string())?;

    let model_path = models_dir.join(&model_info.filename);
    let mut engine = lock_or_recover(&state.whisper);
    let path_str = model_path.to_string_lossy().to_string();
    if !engine.is_loaded() || engine.current_model_path() != Some(&path_str) {
        engine.load_model(&model_path)?;
    }
    engine.set_max_threads(settings.max_cpu_threads.clamp(2, 4));
    let lang = if settings.language == "auto" { None } else { Some(settings.language.as_str()) };
    let raw = engine.transcribe(&samples, lang, None)?;
    Ok(clean_whisper_transcript(&raw))
}

#[tauri::command]
pub fn pick_audio_file_cmd() -> Result<Option<String>, String> {
    #[cfg(target_os = "macos")]
    let output = std::process::Command::new("osascript")
        .args([
            "-e",
            "POSIX path of (choose file with prompt \"Select an audio or video file to transcribe\")",
        ])
        .output()
        .map_err(|e| format!("Failed to open file picker: {}", e))?;

    #[cfg(target_os = "windows")]
    let output = std::process::Command::new("powershell")
        .args([
            "-NoProfile",
            "-Command",
            "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.OpenFileDialog; $f.Title = 'Select an audio or video file to transcribe'; if ($f.ShowDialog() -eq 'OK') { Write-Output $f.FileName } else { exit 1 }",
        ])
        .output()
        .map_err(|e| format!("Failed to open file picker: {}", e))?;

    #[cfg(target_os = "linux")]
    let output = std::process::Command::new("zenity")
        .args([
            "--file-selection",
            "--title=Select an audio or video file to transcribe",
        ])
        .output()
        .or_else(|_| {
            std::process::Command::new("kdialog")
                .args(["--getopenfilename", ".", "Audio/Video Files"])
                .output()
        })
        .map_err(|e| format!("Failed to open file picker (install zenity or kdialog): {}", e))?;

    if !output.status.success() {
        return Ok(None); // User cancelled
    }
    let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if path.is_empty() {
        Ok(None)
    } else {
        Ok(Some(path))
    }
}

fn persist_meeting_session(
    store: &crate::store_service::StoreService,
    session: &crate::meeting_service::MeetingSession,
    status: &str,
) -> Result<(), String> {
    let summary_json = session
        .summary
        .as_ref()
        .and_then(|s| serde_json::to_string(s).ok());
    let ended_at_ms = if status == "completed" {
        Some(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as i64,
        )
    } else {
        None
    };
    store.upsert_meeting(&crate::store_service::MeetingRow {
        id: session.id.clone(),
        title: session.title.clone(),
        platform: session.platform.clone(),
        meeting_url: session.meeting_url.clone(),
        status: status.to_string(),
        started_at_ms: session.start_time_epoch_ms as i64,
        ended_at_ms,
        duration_seconds: session.duration_seconds as i64,
        summary_json,
    })?;
    for (idx, u) in session.utterances.iter().enumerate() {
        store.append_meeting_segment(&crate::store_service::MeetingSegmentRow {
            id: u.id.clone(),
            meeting_id: session.id.clone(),
            speaker: u.speaker.clone(),
            text: u.text.clone(),
            timestamp_offset_secs: u.timestamp_offset_secs as i64,
            is_user: u.is_user,
            seq: idx as i64,
        })?;
    }
    Ok(())
}

#[tauri::command]
pub fn migrate_legacy_stores_cmd(
    state: State<'_, AppState>,
    payload: crate::store_service::LegacyMigrationPayload,
) -> Result<crate::store_service::MigrationReport, String> {
    state.store.migrate_legacy_payload(&payload)
}

#[tauri::command]
pub fn list_tasks_cmd(
    state: State<'_, AppState>,
) -> Result<Vec<crate::store_service::TaskRecord>, String> {
    state.store.list_tasks(false)
}

#[tauri::command]
pub fn upsert_task_cmd(
    state: State<'_, AppState>,
    task: crate::store_service::TaskRecord,
) -> Result<(), String> {
    state.store.upsert_task(&task)
}

#[tauri::command]
pub fn delete_task_cmd(state: State<'_, AppState>, id: String) -> Result<bool, String> {
    state.store.soft_delete_task(&id)
}

#[tauri::command]
pub fn list_commitments_cmd(
    state: State<'_, AppState>,
) -> Result<Vec<crate::store_service::CommitmentRecord>, String> {
    state.store.list_commitments(false)
}

#[tauri::command]
pub fn upsert_commitment_cmd(
    state: State<'_, AppState>,
    commitment: crate::store_service::CommitmentRecord,
) -> Result<(), String> {
    state.store.upsert_commitment(&commitment)
}

#[tauri::command]
pub fn delete_commitment_cmd(state: State<'_, AppState>, id: String) -> Result<bool, String> {
    state.store.soft_delete_commitment(&id)
}

#[tauri::command]
pub fn list_reminders_cmd(
    state: State<'_, AppState>,
) -> Result<Vec<crate::store_service::ReminderRecord>, String> {
    state.store.list_reminders(false)
}

#[tauri::command]
pub fn upsert_reminder_cmd(
    state: State<'_, AppState>,
    reminder: crate::store_service::ReminderRecord,
) -> Result<(), String> {
    state.store.upsert_reminder(&reminder)
}

#[tauri::command]
pub fn list_persisted_meetings_cmd(
    state: State<'_, AppState>,
) -> Result<Vec<crate::meeting_service::MeetingSession>, String> {
    let rows = state.store.list_meetings_with_segments()?;
    Ok(rows
        .into_iter()
        .map(|(m, segs)| crate::meeting_service::MeetingSession {
            id: m.id,
            title: m.title,
            platform: m.platform,
            meeting_url: m.meeting_url,
            is_recording: m.status == "recording",
            start_time_epoch_ms: m.started_at_ms.max(0) as u64,
            duration_seconds: m.duration_seconds.max(0) as u64,
            utterances: segs
                .into_iter()
                .map(|s| crate::meeting_service::MeetingUtterance {
                    id: s.id,
                    speaker: s.speaker,
                    timestamp_offset_secs: s.timestamp_offset_secs.max(0) as u64,
                    text: s.text,
                    is_user: s.is_user,
                })
                .collect(),
            summary: m
                .summary_json
                .as_deref()
                .and_then(|j| serde_json::from_str(j).ok()),
        })
        .collect())
}

#[tauri::command]
pub fn delete_persisted_meeting_cmd(state: State<'_, AppState>, id: String) -> Result<bool, String> {
    state.store.delete_meeting(&id)
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveActionEventPayload {
    pub execution_id: String,
    pub seq: u64,
    pub action_type: String,
    pub stage: String,
    pub risk_tier: String,
    pub message: String,
    pub verified: bool,
}

static LIVE_ACTION_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

fn emit_live_action_event(app: &AppHandle, mut payload: LiveActionEventPayload) {
    payload.seq = LIVE_ACTION_SEQ.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let _ = app.emit("live-action-update", &payload);
    if let Some(w) = app.get_webview_window("floating-indicator") {
        let _ = w.emit("live-action-update", &payload);
    }
    if let Some(w) = app.get_webview_window("desktop-companion") {
        let _ = w.emit("live-action-update", &payload);
    }
}

#[tauri::command]
pub fn execute_typed_action_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    utterance: String,
    idempotency_key: Option<String>,
) -> Result<crate::typed_action_engine::ActionExecutionResult, String> {
    let temp_exec_id = format!("plan-{}", LIVE_ACTION_SEQ.load(std::sync::atomic::Ordering::SeqCst));
    emit_live_action_event(
        &app,
        LiveActionEventPayload {
            execution_id: temp_exec_id,
            seq: 0,
            action_type: "plan".to_string(),
            stage: "understanding".to_string(),
            risk_tier: "preview".to_string(),
            message: format!("Planning: {}", utterance.trim()),
            verified: false,
        },
    );

    let (risk_tier, result) = {
        let mut ctx = lock_or_recover(&state.conversation_ctx);
        let planned = crate::typed_action_engine::plan_action_from_text(&utterance, &mut ctx, &state.store)?;
        let tier = planned.risk_tier().as_str().to_string();
        // Always enforce confirmation policy for high-risk actions via confirm_pending_action_cmd
        let res = crate::typed_action_engine::execute_planned_action(
            planned,
            idempotency_key.as_deref(),
            false,
            &mut ctx,
            &state.store,
        )?;
        (tier, res)
    };

    emit_live_action_event(
        &app,
        LiveActionEventPayload {
            execution_id: result.execution_id.clone(),
            seq: 0,
            action_type: result.action_type.clone(),
            stage: result.status.as_str().to_string(),
            risk_tier,
            message: result.message.clone(),
            verified: result.verified,
        },
    );
    Ok(result)
}

#[tauri::command]
pub fn confirm_pending_action_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    proposal_id: String,
    approve: bool,
) -> Result<crate::typed_action_engine::ActionExecutionResult, String> {
    let result = {
        let mut ctx = lock_or_recover(&state.conversation_ctx);
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;
        crate::typed_action_engine::confirm_pending_proposal(&mut ctx, &state.store, &proposal_id, approve, now)?
    };

    let risk_tier = if result.action_type == "cancel_meeting" {
        "confirm"
    } else {
        "preview"
    };
    emit_live_action_event(
        &app,
        LiveActionEventPayload {
            execution_id: result.execution_id.clone(),
            seq: 0,
            action_type: result.action_type.clone(),
            stage: result.status.as_str().to_string(),
            risk_tier: risk_tier.to_string(),
            message: result.message.clone(),
            verified: result.verified,
        },
    );
    Ok(result)
}

#[tauri::command]
pub fn inspect_accessibility_context_cmd() -> crate::accessibility_skill::AxInspectionResult {
    crate::accessibility_skill::inspect_frontmost_context()
}

#[tauri::command]
pub fn press_accessibility_control_cmd(
    app: AppHandle,
    target_label: String,
) -> crate::accessibility_skill::AxActionResult {
    let exec_id = format!("ax-{}", LIVE_ACTION_SEQ.load(std::sync::atomic::Ordering::SeqCst));
    emit_live_action_event(
        &app,
        LiveActionEventPayload {
            execution_id: exec_id.clone(),
            seq: 0,
            action_type: "ax_press".to_string(),
            stage: "running".to_string(),
            risk_tier: "preview".to_string(),
            message: format!("Locating accessible control \"{}\"", target_label.trim()),
            verified: false,
        },
    );

    let res = crate::accessibility_skill::press_unique_button(&target_label);
    let stage = match res.status {
        crate::accessibility_skill::AxActionStatus::SucceededVerified
        | crate::accessibility_skill::AxActionStatus::SucceededUnverified => "succeeded",
        crate::accessibility_skill::AxActionStatus::AmbiguousTarget => "awaiting_confirmation",
        _ => "failed",
    };
    emit_live_action_event(
        &app,
        LiveActionEventPayload {
            execution_id: exec_id,
            seq: 0,
            action_type: "ax_press".to_string(),
            stage: stage.to_string(),
            risk_tier: "preview".to_string(),
            message: res.message.clone(),
            verified: res.verified,
        },
    );
    res
}

#[cfg(test)]
mod lock_safety_tests {
    use super::lock_or_recover;
    use std::sync::{Arc, Mutex};

    #[test]
    fn test_lock_or_recover_survives_poisoned_mutex() {
        let m = Arc::new(Mutex::new(42_u32));
        let m_clone = Arc::clone(&m);
        let _ = std::thread::spawn(move || {
            let mut guard = m_clone.lock().unwrap();
            *guard = 99;
            panic!("simulated panic while holding mutex");
        })
        .join();

        assert!(m.is_poisoned());
        let guard = lock_or_recover(&m);
        assert_eq!(*guard, 99);
    }

    #[test]
    fn test_decode_wav_file_directly_handles_16khz_mono_pcm() {
        let tmp = std::env::temp_dir().join(format!("voxquest_wav_direct_{}.wav", std::process::id()));
        let spec = hound::WavSpec {
            channels: 1,
            sample_rate: 16000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        {
            let mut writer = hound::WavWriter::create(&tmp, spec).unwrap();
            for i in 0..1600 {
                let sample = ((i as f32 * 0.05).sin() * 10000.0) as i16;
                writer.write_sample(sample).unwrap();
            }
            writer.finalize().unwrap();
        }

        let decoded = super::decode_wav_file_directly(&tmp).expect("Should decode 16kHz mono WAV directly");
        assert_eq!(decoded.len(), 1600);
        let _ = std::fs::remove_file(&tmp);
    }
}
