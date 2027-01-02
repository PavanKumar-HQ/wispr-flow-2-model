//! VoxQuest Workflow & Voice-to-Action Automation Engine
//!
//! Converts raw speech into actionable workflows:
//! 1. Zero-Click Auto-Persona: Detects foreground application and adapts formatting
//!    (Dev syntax in VS Code/Cursor, executive polish in Mail, structured bugs in Linear/Jira,
//!    potency prompts in AI tools).
//! 2. Whisper-to-Action: Detects spoken system commands ("open Spotify", "search ...",
//!    "play ...", "email ... saying ...", "insert standup") and executes them natively on macOS.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct VoiceUtilityPayload {
    pub kind: String, // "reminder" | "schedule" | "timer" | ...
    pub label: String,
    pub time_str: Option<String>, // "HH:mm" 24-hour
    pub offset_minutes: Option<u32>,
    pub day_offset: Option<u32>,
    pub duration_min: Option<u32>,
    #[serde(default)]
    pub duration_sec: Option<u32>,
    #[serde(default)]
    pub target_date: Option<String>, // "YYYY-MM-DD"
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct VoiceActionResult {
    pub action_type: String, // "system_open", "system_search", "system_music", "system_email", "system_reminder", "system_schedule", "snippet_expansion"
    pub feedback_message: String,
    pub expanded_text: Option<String>,
    pub suppress_paste: bool, // If true, do not paste command text into foreground app
    #[serde(default)]
    pub utility_payload: Option<VoiceUtilityPayload>,
}

pub(crate) fn safe_spawn_open(args: &[&str]) {
    if cfg!(test) || std::env::var("VOXQUEST_SUPPRESS_AUTO_OPEN").is_ok() {
        return;
    }
    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("open");
        for arg in args {
            cmd.arg(arg);
        }
        let _ = cmd.spawn();
    }
    #[cfg(target_os = "windows")]
    if let Some(target) = args.last() {
        let _ = std::process::Command::new("cmd").args(["/C", "start", "", target]).spawn();
    }
    #[cfg(target_os = "linux")]
    if let Some(target) = args.last() {
        let _ = std::process::Command::new("xdg-open").arg(target).spawn();
    }
}

pub(crate) fn spawn_open_status(args: &[&str]) -> bool {
    if cfg!(test) || std::env::var("VOXQUEST_SUPPRESS_AUTO_OPEN").is_ok() {
        return true;
    }
    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("/usr/bin/open");
        for arg in args {
            cmd.arg(arg);
        }
        return cmd.status().map(|s| s.success()).unwrap_or(false);
    }
    #[cfg(target_os = "windows")]
    if let Some(target) = args.last() {
        return std::process::Command::new("cmd")
            .args(["/C", "start", "", target])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
    }
    #[cfg(target_os = "linux")]
    if let Some(target) = args.last() {
        return std::process::Command::new("xdg-open")
            .arg(target)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
    }
    #[allow(unreachable_code)]
    false
}

fn url_encode_query(query: &str) -> String {
    query
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.' || b == b'~' {
                (b as char).to_string()
            } else if b == b' ' {
                "+".to_string()
            } else {
                format!("%{:02X}", b)
            }
        })
        .collect()
}

/// Guardrail: returns true if an utterance looks like multi-sentence prose or conversational
/// dictation rather than a crisp, intentional voice command.
fn looks_like_prose_dictation(trimmed: &str, max_words: usize) -> bool {
    let words: Vec<&str> = trimmed.split_whitespace().collect();
    if words.is_empty() || words.len() > max_words {
        return true;
    }
    // Multi-sentence dictation (internal '.', '?', '!') is never a single command,
    // but spoken time abbreviations like "p. m." / "p. M." / "a. m." are not sentence breaks.
    let body_lower = trimmed
        .to_lowercase()
        .replace("p. m.", "pm")
        .replace("a. m.", "am")
        .replace("p. m", "pm")
        .replace("a. m", "am")
        .replace("p.m.", "pm")
        .replace("a.m.", "am");
    let body = body_lower.trim_end_matches(|c: char| c == '.' || c == '!' || c == '?');
    if body.contains(". ") || body.contains("? ") || body.contains("! ") {
        return true;
    }
    let lower = body;
    // Prose / narrative connectors indicate normal dictation, not a command
    const PROSE_MARKERS: &[&str] = &[
        " and then ",
        " because ",
        " which is ",
        " that is ",
        " would be ",
        " should be ",
        " in the code",
        " in this file",
        " for the bug",
    ];
    PROSE_MARKERS.iter().any(|m| lower.contains(m))
}

/// Strips assistant wake prefixes (e.g. "Hey Vox,", "Vox,", "Hey Google,", "Hey Jarvis,")
/// so that command recognition and action dispatch work seamlessly whether called with or without a wake word.
pub fn strip_wake_phrase(input: &str) -> &str {
    let mut trimmed = input.trim();
    let lower = trimmed.to_lowercase();
    const WAKE_PREFIXES: &[&str] = &[
        "hey vox", "hi vox", "vox",
        "hey google", "ok google",
        "hey jarvis", "jarvis",
        "hey assistant", "assistant",
        "hey bot", "bot",
        "computer",
    ];
    for p in WAKE_PREFIXES {
        if lower.starts_with(p) {
            let remainder = &trimmed[p.len()..];
            let stripped = remainder.trim_start_matches(|c: char| c.is_ascii_punctuation() || c.is_whitespace());
            if !stripped.is_empty() {
                trimmed = stripped;
                break;
            }
        }
    }

    // Also strip polite conversational request wrappers ("can you ", "could you ", "please ")
    let lower2 = trimmed.to_lowercase();
    const POLITE_PREFIXES: &[&str] = &[
        "can you please ",
        "could you please ",
        "would you please ",
        "can you ",
        "could you ",
        "would you ",
        "will you ",
        "please ",
    ];
    for p in POLITE_PREFIXES {
        if lower2.starts_with(p) {
            let remainder = &trimmed[p.len()..];
            let stripped = remainder.trim_start_matches(|c: char| c.is_ascii_punctuation() || c.is_whitespace());
            if !stripped.is_empty() {
                return stripped;
            }
        }
    }
    trimmed
}

/// Side-effect-free check: returns true if `input` is an intentional voice command
/// (search, play, open, reminder, schedule, timer, system clean/scan, language switch)
/// rather than normal prose dictation. Used for smart command-only auto-stop.
pub fn is_voice_command_intent(input: &str) -> bool {
    let unprompted = strip_wake_phrase(input);
    let trimmed = unprompted.trim();
    if trimmed.is_empty() {
        return false;
    }
    let lower = trimmed.to_lowercase();
    let lower_clean = lower.trim_matches(|c: char| c.is_ascii_punctuation() || c.is_whitespace());

    if lower_clean.starts_with("open ") || lower_clean.starts_with("launch ") {
        return !looks_like_prose_dictation(trimmed, 8);
    }

    let is_search_prefix = lower_clean.starts_with("search youtube for ")
        || lower_clean.starts_with("search on youtube ")
        || lower_clean.starts_with("search in youtube ")
        || lower_clean.starts_with("search google for ")
        || lower_clean.starts_with("search ")
        || lower_clean.starts_with("google ");
    if is_search_prefix && !looks_like_prose_dictation(trimmed, 10) {
        return true;
    }

    if (lower_clean.starts_with("play ") || lower_clean.starts_with("play, ") || lower_clean.starts_with("play:"))
        && !looks_like_prose_dictation(trimmed, 12)
    {
        return true;
    }

    if try_parse_reminder_or_schedule(trimmed, lower_clean).is_some() {
        return true;
    }

    if try_parse_app_utility_command(trimmed, lower_clean).is_some() {
        return true;
    }

    false
}

/// Detects voice-triggered system actions with strict dictation guardrails.
/// Returns Some(VoiceActionResult) if an intentional command or dynamic snippet was recognized.
pub fn detect_voice_action(input: &str) -> Option<VoiceActionResult> {
    let unprompted = strip_wake_phrase(input);
    let trimmed = unprompted.trim();
    if trimmed.is_empty() {
        return None;
    }

    let lower = trimmed.to_lowercase();
    let lower_clean = lower.trim_matches(|c: char| c.is_ascii_punctuation() || c.is_whitespace());

    // 1. Dynamic Snippet Expansions ("insert ...", "paste ...", "expand ...")
    if let Some(snippet) = try_expand_dynamic_snippet(lower_clean) {
        return Some(snippet);
    }

    // 2. Open / Launch Application ("open slack", "open notepad and type hello", "launch cursor")
    if lower_clean.starts_with("open ") || lower_clean.starts_with("launch ") {
        let prefix_len = if lower_clean.starts_with("open ") { 5 } else { 7 };
        let rest_raw = trimmed.get(prefix_len..).unwrap_or("").trim();
        let rest_lower = &lower_clean[prefix_len..].trim();

        // Check for "open <app> and type <text>" or "open <app> and write <text>"
        let split_marker = if rest_lower.contains(" and type ") {
            Some(" and type ")
        } else if rest_lower.contains(" and write ") {
            Some(" and write ")
        } else {
            None
        };

        let resolve_app_alias = |target: &str| -> String {
            match target.trim() {
                "code" | "vscode" | "vs code" => "Visual Studio Code",
                "antigravity" => "Antigravity",
                "cursor" => "Cursor",
                "terminal" | "term" => "Terminal",
                "iterm" | "iterm2" => "iTerm",
                "warp" => "Warp",
                "slack" => "Slack",
                "whatsapp" => "WhatsApp",
                "spotify" => "Spotify",
                "safari" => "Safari",
                "brave" | "brave browser" => "Brave Browser",
                "notes" | "apple notes" => "Notes",
                "notepad" | "textedit" | "text edit" => "TextEdit",
                "mail" | "apple mail" => "Mail",
                "calendar" => "Calendar",
                "music" | "apple music" => "Music",
                "notion" => "Notion",
                "linear" => "Linear",
                "figma" => "Figma",
                other => other,
            }
            .to_string()
        };

        if let Some(marker) = split_marker {
            if let Some(idx) = rest_lower.find(marker) {
                let app_part = rest_lower[..idx].trim();
                let text_part = rest_raw
                    .get(idx + marker.len()..)
                    .unwrap_or("")
                    .trim();
                if !app_part.is_empty() && app_part.len() < 30 && !text_part.is_empty() {
                    let resolved_app = resolve_app_alias(app_part);
                    safe_spawn_open(&["-a", &resolved_app]);
                    return Some(VoiceActionResult {
                        action_type: "system_open_and_type".to_string(),
                        feedback_message: format!("Opened {} & typed text", resolved_app),
                        expanded_text: Some(text_part.to_string()),
                        suppress_paste: false,
                        utility_payload: None,
                    });
                }
            }
        }

        let app_target = *rest_lower;
        if !app_target.is_empty() && app_target.len() < 30 {
            let resolved_app = resolve_app_alias(app_target);
            safe_spawn_open(&["-a", &resolved_app]);

            return Some(VoiceActionResult {
                action_type: "system_open".to_string(),
                feedback_message: format!("Opened {}", resolved_app),
                expanded_text: None,
                suppress_paste: true,
                utility_payload: None,
            });
        }
    }

    // 3. Guarded Web / YouTube Search
    //    Supports: "search youtube for <q>", "search on youtube <q>", "search google for <q>",
    //    "google <q>", or short "search <q>" (guarded against long prose dictation).
    let search_target: Option<(&str, &str)> = if lower_clean.starts_with("search youtube for ") {
        trimmed.get(19..).map(|q| ("youtube", q.trim()))
    } else if lower_clean.starts_with("search on youtube ") || lower_clean.starts_with("search in youtube ") {
        trimmed.get(18..).map(|q| ("youtube", q.trim()))
    } else if lower_clean.starts_with("search google for ") {
        trimmed.get(18..).map(|q| ("google", q.trim()))
    } else if lower_clean.starts_with("search ") {
        trimmed.get(7..).map(|q| ("google", q.trim()))
    } else if lower_clean.starts_with("google ") {
        trimmed.get(7..).map(|q| ("google", q.trim()))
    } else {
        None
    };

    if let Some((engine, raw_query)) = search_target {
        let query = raw_query.trim_matches(|c: char| c.is_ascii_punctuation() || c.is_whitespace());
        let is_prose = looks_like_prose_dictation(trimmed, 10)
            || query.to_lowercase().starts_with("if ")
            || query.to_lowercase().starts_with("whether ")
            || query.to_lowercase().starts_with("through ");

        if !query.is_empty() && !is_prose {
            let encoded = url_encode_query(query);
            let url = if engine == "youtube" {
                format!("https://www.youtube.com/results?search_query={}", encoded)
            } else {
                format!("https://www.google.com/search?q={}", encoded)
            };
            safe_spawn_open(&[&url]);

            return Some(VoiceActionResult {
                action_type: "system_search".to_string(),
                feedback_message: if engine == "youtube" {
                    format!("Searching YouTube: {}", query)
                } else {
                    format!("Searching: {}", query)
                },
                expanded_text: None,
                suppress_paste: true,
                utility_payload: None,
            });
        }
    }

    // 4. Guarded Play Music ("play <song> in/on youtube", "play <song> on youtube music", "play <song>")
    let play_match = if lower_clean.starts_with("play ") {
        Some(&lower_clean[5..])
    } else if lower_clean.starts_with("play, ") {
        Some(&lower_clean[6..])
    } else if lower_clean.starts_with("play:") {
        Some(&lower_clean[5..])
    } else {
        None
    };

    if let Some(raw_target) = play_match {
        let music_query = raw_target.trim().trim_matches(|c: char| c.is_ascii_punctuation() || c.is_whitespace());
        const NON_MUSIC_PROSE: &[&str] = &[
            "a role", "a part", "around", "with ", "the game", "games", "it safe", "by ear", "catch up",
        ];
        let is_non_music = looks_like_prose_dictation(trimmed, 12)
            || NON_MUSIC_PROSE.iter().any(|p| music_query.starts_with(p));

        if !music_query.is_empty() && !is_non_music {
            // Detect service suffix if spoken: "on/in youtube", "on/in youtube music", "on spotify", "on apple music"
            let (clean_song, service) = if music_query.ends_with(" on youtube music") {
                (music_query[..music_query.len() - 17].trim(), "youtube_music")
            } else if music_query.ends_with(" in youtube music") {
                (music_query[..music_query.len() - 17].trim(), "youtube_music")
            } else if music_query.ends_with(" on youtube") || music_query.ends_with(" in youtube") {
                (music_query[..music_query.len() - 11].trim(), "youtube")
            } else if music_query.ends_with(" on spotify") || music_query.ends_with(" in spotify") {
                (music_query[..music_query.len() - 11].trim(), "spotify")
            } else if music_query.ends_with(" on apple music") {
                (music_query[..music_query.len() - 15].trim(), "apple_music")
            } else if music_query.ends_with(" on apple") {
                (music_query[..music_query.len() - 9].trim(), "apple_music")
            } else {
                (music_query, "youtube")
            };

            let final_title = clean_song.trim_matches(|c: char| c.is_ascii_punctuation() || c.is_whitespace());
            if !final_title.is_empty() {
                let _ = crate::commands::play_music_internal(Some(final_title.to_string()), Some(service.to_string()));
                return Some(VoiceActionResult {
                    action_type: "system_music".to_string(),
                    feedback_message: format!("Playing '{}'", final_title),
                    expanded_text: None,
                    suppress_paste: true,
                    utility_payload: None,
                });
            }
        }
    }

    // 5. Send / Draft Email ("send email to <recipient> saying <body...>")
    if (lower_clean.starts_with("send email to ") || lower_clean.starts_with("email ")) && lower_clean.contains(" saying ") {
        let parts: Vec<&str> = if lower_clean.starts_with("send email to ") {
            trimmed[14..].splitn(2, " saying ").collect()
        } else {
            trimmed[6..].splitn(2, " saying ").collect()
        };

        if parts.len() == 2 {
            let recipient = parts[0].trim();
            let body = parts[1].trim();

            let encoded_body: String = body.bytes().map(|b| {
                if b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.' || b == b'~' {
                    (b as char).to_string()
                } else if b == b' ' {
                    "%20".to_string()
                } else {
                    format!("%{:02X}", b)
                }
            }).collect();

            let mailto = format!("mailto:{}?body={}", recipient, encoded_body);
            safe_spawn_open(&[&mailto]);

            return Some(VoiceActionResult {
                action_type: "system_email".to_string(),
                feedback_message: format!("Drafted email to {}", recipient),
                expanded_text: None,
                suppress_paste: true,
                utility_payload: None,
            });
        }
    }

    // 6. Voice-Triggered Reminders, Schedules, Timer, System Boost, Navigation & Language
    if let Some(utility_res) = try_parse_reminder_or_schedule(trimmed, lower_clean) {
        return Some(utility_res);
    }

    if let Some(app_ctrl_res) = try_parse_app_utility_command(trimmed, lower_clean) {
        return Some(app_ctrl_res);
    }

    None
}

fn try_parse_app_utility_command(trimmed: &str, lower_clean: &str) -> Option<VoiceActionResult> {
    if looks_like_prose_dictation(trimmed, 10) {
        return None;
    }

    // A. Focus Timer ("start timer", "set timer for 20 seconds", "start focus timer for 17 minutes", "pause timer", "reset timer")
    if lower_clean.contains("timer") || lower_clean.starts_with("countdown ") {
        if lower_clean.starts_with("pause ") || lower_clean.starts_with("stop ") {
            return Some(VoiceActionResult {
                action_type: "system_timer".to_string(),
                feedback_message: "Focus timer paused".to_string(),
                expanded_text: None,
                suppress_paste: true,
                utility_payload: Some(VoiceUtilityPayload {
                    kind: "timer".to_string(),
                    label: "pause".to_string(),
                    ..Default::default()
                }),
            });
        }
        if lower_clean.starts_with("reset ") {
            return Some(VoiceActionResult {
                action_type: "system_timer".to_string(),
                feedback_message: "Focus timer reset".to_string(),
                expanded_text: None,
                suppress_paste: true,
                utility_payload: Some(VoiceUtilityPayload {
                    kind: "timer".to_string(),
                    label: "reset".to_string(),
                    ..Default::default()
                }),
            });
        }
        if lower_clean.starts_with("start ")
            || lower_clean.starts_with("set ")
            || lower_clean.starts_with("settle ")
            || lower_clean.starts_with("sector ")
            || lower_clean.starts_with("show ")
            || lower_clean.starts_with("schedule ")
            || lower_clean.starts_with("run ")
            || lower_clean.starts_with("timer ")
            || lower_clean.starts_with("focus timer ")
            || lower_clean.starts_with("focus ")
            || lower_clean.starts_with("countdown ")
            || lower_clean.contains("set a timer")
            || lower_clean.contains("set timer")
            || lower_clean.contains("start a timer")
            || lower_clean.contains("schedule a timer")
        {
            let words: Vec<&str> = lower_clean.split_whitespace().collect();
            let mut total_secs: u32 = 0;
            let mut bare_val: Option<u32> = None;
            let mut matched_unit = false;
            for (idx, w) in words.iter().enumerate() {
                // Support compact tokens like "1h", "25m", "30s"
                let clean_w = w.trim_matches(|c: char| c.is_ascii_punctuation());
                let digit_end = clean_w.find(|c: char| !c.is_ascii_digit()).unwrap_or(clean_w.len());
                if digit_end > 0 {
                    if let Ok(val) = clean_w[..digit_end].parse::<u32>() {
                        if val == 0 {
                            continue;
                        }
                        let inline_unit = &clean_w[digit_end..];
                        let next_unit = if !inline_unit.is_empty() {
                            inline_unit
                        } else {
                            words
                                .get(idx + 1)
                                .map(|u| u.trim_matches(|c: char| c.is_ascii_punctuation()))
                                .unwrap_or("")
                        };
                        if next_unit.starts_with("hour") || next_unit.starts_with("hr") || next_unit == "h" {
                            total_secs = total_secs.saturating_add(val.saturating_mul(3600));
                            matched_unit = true;
                        } else if next_unit.starts_with("min") || next_unit == "m" {
                            total_secs = total_secs.saturating_add(val.saturating_mul(60));
                            matched_unit = true;
                        } else if next_unit.starts_with("sec") || next_unit == "s" {
                            total_secs = total_secs.saturating_add(val);
                            matched_unit = true;
                        } else if bare_val.is_none() {
                            bare_val = Some(val);
                        }
                    }
                }
            }
            if !matched_unit {
                if let Some(v) = bare_val {
                    total_secs = v.saturating_mul(60);
                }
            }
            const MAX_TIMER_SECS: u32 = 12 * 3600 + 59 * 60 + 59;
            let parsed_secs: Option<u32> = if total_secs > 0 {
                Some(total_secs.clamp(1, MAX_TIMER_SECS))
            } else {
                None
            };
            let parsed_mins: Option<u32> = parsed_secs.and_then(|s| {
                if s >= 60 {
                    Some(s / 60)
                } else {
                    None
                }
            });
            let feedback = if let Some(s) = parsed_secs {
                let h = s / 3600;
                let m = (s % 3600) / 60;
                let rem_s = s % 60;
                if h > 0 && rem_s > 0 {
                    format!("Timer started ({}h {}m {}s)", h, m, rem_s)
                } else if h > 0 && m > 0 {
                    format!("Timer started ({}h {}m)", h, m)
                } else if h > 0 {
                    format!("Timer started ({}h)", h)
                } else if m > 0 && rem_s > 0 {
                    format!("Timer started ({}m {}s)", m, rem_s)
                } else if m > 0 {
                    format!("Timer started ({}m)", m)
                } else {
                    format!("Timer started ({}s)", rem_s)
                }
            } else {
                "Timer started".to_string()
            };
            return Some(VoiceActionResult {
                action_type: "system_timer".to_string(),
                feedback_message: feedback,
                expanded_text: None,
                suppress_paste: true,
                utility_payload: Some(VoiceUtilityPayload {
                    kind: "timer".to_string(),
                    label: "start".to_string(),
                    duration_min: parsed_mins,
                    duration_sec: parsed_secs,
                    ..Default::default()
                }),
            });
        }
    }

    // B. System Clean & Boost / Storage Scan
    if matches!(
        lower_clean,
        "clean mac" | "clean system" | "system boost" | "clean and boost" | "boost system" | "boost my mac"
    ) {
        return Some(VoiceActionResult {
            action_type: "system_clean".to_string(),
            feedback_message: "Running System Boost & Clean".to_string(),
            expanded_text: None,
            suppress_paste: true,
            utility_payload: Some(VoiceUtilityPayload {
                kind: "system_clean".to_string(),
                label: "clean".to_string(),
                ..Default::default()
            }),
        });
    }
    if matches!(lower_clean, "scan storage" | "scan mac" | "check storage") {
        return Some(VoiceActionResult {
            action_type: "system_scan".to_string(),
            feedback_message: "Scanning Mac storage".to_string(),
            expanded_text: None,
            suppress_paste: true,
            utility_payload: Some(VoiceUtilityPayload {
                kind: "system_scan".to_string(),
                label: "scan".to_string(),
                ..Default::default()
            }),
        });
    }

    // C. In-App Tab Navigation ("open utilities", "open settings", "open history", "open home", "open meetings")
    if let Some(target) = lower_clean.strip_prefix("open ").or_else(|| lower_clean.strip_prefix("show ")) {
        let tab = match target.trim() {
            "utilities" | "utility" | "tools" => Some("utilities"),
            "settings" | "preferences" => Some("settings"),
            "history" | "transcripts" => Some("history"),
            "home" | "dashboard" => Some("home"),
            "meetings" | "meeting" => Some("meetings"),
            "models" | "model manager" => Some("models"),
            "dictionary" => Some("dictionary"),
            _ => None,
        };
        if let Some(t) = tab {
            return Some(VoiceActionResult {
                action_type: "system_navigate".to_string(),
                feedback_message: format!("Opened {}", t),
                expanded_text: None,
                suppress_paste: true,
                utility_payload: Some(VoiceUtilityPayload {
                    kind: "navigate".to_string(),
                    label: t.to_string(),
                    ..Default::default()
                }),
            });
        }
    }

    // D. Language / Accent Switching ("switch to indian english", "switch to kannada", etc.)
    if let Some(lang_phrase) = lower_clean
        .strip_prefix("switch to ")
        .or_else(|| lower_clean.strip_prefix("use "))
        .or_else(|| lower_clean.strip_prefix("set language to "))
    {
        let code = match lang_phrase.trim() {
            "indian english" | "india english" | "en in" => Some(("en-IN", "Indian English")),
            "us english" | "american english" | "en us" => Some(("en-US", "US English")),
            "kannada" | "canada" => Some(("kn", "Kannada")),
            "tamil" => Some(("ta", "Tamil")),
            "telugu" => Some(("te", "Telugu")),
            "hindi" => Some(("hi", "Hindi")),
            "auto" | "multilingual" => Some(("auto", "Auto Multilingual")),
            _ => None,
        };
        if let Some((lang_code, display)) = code {
            return Some(VoiceActionResult {
                action_type: "system_language".to_string(),
                feedback_message: format!("Switched language to {}", display),
                expanded_text: None,
                suppress_paste: true,
                utility_payload: Some(VoiceUtilityPayload {
                    kind: "language".to_string(),
                    label: lang_code.to_string(),
                    ..Default::default()
                }),
            });
        }
    }

    None
}

fn parse_spoken_time_token(words: &[&str]) -> Option<(String, usize)> {
    if words.is_empty() {
        return None;
    }
    let w0 = words[0].trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != ':');
    let mut consumed = 1usize;
    let (mut hour, mut minute) = if let Some((h_str, m_str)) = w0.split_once(':') {
        let h = h_str.parse::<u32>().ok()?;
        let m_digits: String = m_str.chars().take_while(|c| c.is_ascii_digit()).collect();
        let m = m_digits.parse::<u32>().ok()?;
        (h, m)
    } else {
        let num_digits: String = w0.chars().take_while(|c| c.is_ascii_digit()).collect();
        let val = num_digits.parse::<u32>().ok()?;
        if num_digits.len() == 3 {
            // e.g. "837" -> 8:37
            (val / 100, val % 100)
        } else if num_digits.len() == 4 {
            // e.g. "1730" -> 17:30 or "0837" -> 8:37
            (val / 100, val % 100)
        } else {
            let h = val;
            let mut m = 0u32;
            if words.len() > 1 {
                let w1 = words[1].trim_matches(|c: char| !c.is_ascii_alphanumeric());
                if let Ok(min_candidate) = w1.parse::<u32>() {
                    if min_candidate < 60 && w1.len() <= 2 && words.get(2).map(|w| !w.starts_with("min")).unwrap_or(true) {
                        m = min_candidate;
                        consumed = 2;
                    }
                }
            }
            (h, m)
        }
    };

    if hour > 23 || minute > 59 {
        return None;
    }

    let combined_ampm_target = if w0.ends_with("am") || w0.ends_with("pm") || w0.ends_with("a.m.") || w0.ends_with("p.m.") {
        w0.replace('.', "").to_lowercase()
    } else if words.len() > consumed {
        let next = words[consumed].to_lowercase();
        let clean_next: String = next.chars().filter(|c| c.is_ascii_alphabetic()).collect();
        if clean_next == "am" || clean_next == "pm" {
            consumed += 1;
            clean_next
        } else if (clean_next == "p" || clean_next == "a") && words.len() > consumed + 1 {
            let next2: String = words[consumed + 1].chars().filter(|c| c.is_ascii_alphabetic()).collect();
            if next2.eq_ignore_ascii_case("m") {
                consumed += 2;
                format!("{}m", clean_next)
            } else {
                String::new()
            }
        } else {
            String::new()
        }
    } else {
        String::new()
    };

    if combined_ampm_target.ends_with("pm") && hour < 12 {
        hour += 12;
    } else if combined_ampm_target.ends_with("am") && hour == 12 {
        hour = 0;
    }

    Some((format!("{:02}:{:02}", hour, minute), consumed))
}

fn current_utc_year() -> i32 {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    let z = secs / 86_400 + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (y + if m <= 2 { 1 } else { 0 }) as i32
}

fn parse_month_name(token: &str) -> Option<u32> {
    let clean: String = token.chars().filter(|c| c.is_ascii_alphabetic()).collect();
    match clean.to_lowercase().as_str() {
        "jan" | "january" => Some(1),
        "feb" | "february" => Some(2),
        "mar" | "march" => Some(3),
        "apr" | "april" => Some(4),
        "may" => Some(5),
        "jun" | "june" => Some(6),
        "jul" | "july" => Some(7),
        "aug" | "august" => Some(8),
        "sep" | "sept" | "september" => Some(9),
        "oct" | "october" => Some(10),
        "nov" | "november" => Some(11),
        "dec" | "december" => Some(12),
        _ => None,
    }
}

fn parse_day_number(token: &str) -> Option<u32> {
    let digits: String = token.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return None;
    }
    let suffix: String = token.chars().skip(digits.len()).filter(|c| c.is_ascii_alphabetic()).collect();
    if !suffix.is_empty() && !matches!(suffix.to_lowercase().as_str(), "st" | "nd" | "rd" | "th") {
        return None;
    }
    let d = digits.parse::<u32>().ok()?;
    if (1..=31).contains(&d) { Some(d) } else { None }
}

/// Parses relative ("today", "tomorrow", "day after tomorrow", "in N days")
/// or explicit ("on Dec 20", "20th December", "2026-12-20") spoken dates.
fn parse_spoken_date_token(words: &[&str]) -> Option<(Option<u32>, Option<String>, usize)> {
    if words.is_empty() {
        return None;
    }
    let w0 = words[0].trim_matches(|c: char| c.is_ascii_punctuation());
    if w0 == "today" {
        return Some((Some(0), None, 1));
    }
    if w0 == "tomorrow" {
        return Some((Some(1), None, 1));
    }
    if words.len() >= 3
        && w0 == "day"
        && words[1].trim_matches(|c: char| c.is_ascii_punctuation()) == "after"
        && words[2].trim_matches(|c: char| c.is_ascii_punctuation()) == "tomorrow"
    {
        return Some((Some(2), None, 3));
    }
    if w0 == "in" && words.len() >= 3 {
        if let Ok(n) = words[1].trim_matches(|c: char| !c.is_ascii_digit()).parse::<u32>() {
            let unit = words[2].trim_matches(|c: char| c.is_ascii_punctuation());
            if unit == "day" || unit == "days" {
                return Some((Some(n.clamp(1, 365)), None, 3));
            }
        }
    }

    let (start_idx, slice) = if (w0 == "on" || w0 == "for") && words.len() >= 2 {
        (1usize, &words[1..])
    } else {
        (0usize, words)
    };

    let s0 = slice[0].trim_matches(|c: char| c.is_ascii_punctuation() && c != '-');
    // ISO YYYY-MM-DD
    if s0.len() == 10 && s0.as_bytes().get(4) == Some(&b'-') && s0.as_bytes().get(7) == Some(&b'-') {
        if s0[0..4].parse::<u32>().is_ok() && s0[5..7].parse::<u32>().is_ok() && s0[8..10].parse::<u32>().is_ok() {
            return Some((None, Some(s0.to_string()), start_idx + 1));
        }
    }

    // "<Month> <Day>" (e.g. "Dec 20", "December 20th")
    if slice.len() >= 2 {
        if let (Some(month), Some(day)) = (parse_month_name(s0), parse_day_number(slice[1])) {
            let mut year = current_utc_year();
            let mut consumed = start_idx + 2;
            if let Some(y_tok) = slice.get(2) {
                if let Ok(y) = y_tok.trim_matches(|c: char| !c.is_ascii_digit()).parse::<i32>() {
                    if (2024..=2100).contains(&y) {
                        year = y;
                        consumed += 1;
                    }
                }
            }
            return Some((None, Some(format!("{:04}-{:02}-{:02}", year, month, day)), consumed));
        }
        // "<Day> <Month>" (e.g. "20th Dec", "20 December")
        if let (Some(day), Some(month)) = (parse_day_number(s0), parse_month_name(slice[1])) {
            let mut year = current_utc_year();
            let mut consumed = start_idx + 2;
            if let Some(y_tok) = slice.get(2) {
                if let Ok(y) = y_tok.trim_matches(|c: char| !c.is_ascii_digit()).parse::<i32>() {
                    if (2024..=2100).contains(&y) {
                        year = y;
                        consumed += 1;
                    }
                }
            }
            return Some((None, Some(format!("{:04}-{:02}-{:02}", year, month, day)), consumed));
        }
    }

    None
}

struct ParsedScheduleFields {
    label: String,
    time_str: Option<String>,
    offset_minutes: Option<u32>,
    offset_seconds: Option<u32>,
    day_offset: Option<u32>,
    target_date: Option<String>,
    duration_min: Option<u32>,
}

fn extract_schedule_fields(words: &[&str], default_label: &str, parse_relative_offset: bool) -> ParsedScheduleFields {
    let mut offset_minutes: Option<u32> = None;
    let mut offset_seconds: Option<u32> = None;
    let mut day_offset: Option<u32> = None;
    let mut target_date: Option<String> = None;
    let mut time_str: Option<String> = None;
    let mut duration_min: Option<u32> = None;
    let mut label_words: Vec<&str> = Vec::new();
    let mut i = 0;

    while i < words.len() {
        let w = words[i].trim_matches(|c: char| c.is_ascii_punctuation());
        if w == "for" && i + 1 < words.len() && words[i + 1].trim_matches(|c: char| c.is_ascii_punctuation()) == "me" {
            i += 2;
            continue;
        }
        if parse_relative_offset && (w == "in" || w == "after") && i + 2 < words.len() {
            if let Ok(val) = words[i + 1].parse::<u32>() {
                let unit = words[i + 2].trim_matches(|c: char| c.is_ascii_punctuation());
                if unit.starts_with("sec") {
                    offset_seconds = Some(val.clamp(1, 3600));
                    i += 3;
                    continue;
                } else if unit.starts_with("min") {
                    offset_minutes = Some(val.clamp(1, 720));
                    offset_seconds = Some(val.clamp(1, 720) * 60);
                    i += 3;
                    continue;
                } else if unit.starts_with("hour") || unit.starts_with("hr") {
                    let mins = (val * 60).clamp(1, 720);
                    offset_minutes = Some(mins);
                    offset_seconds = Some(mins * 60);
                    i += 3;
                    continue;
                }
            }
        }
        if !parse_relative_offset && w == "for" && i + 2 < words.len() {
            if let Ok(mins) = words[i + 1].parse::<u32>() {
                let unit = words[i + 2].trim_matches(|c: char| c.is_ascii_punctuation());
                if unit.starts_with("min") {
                    duration_min = Some(mins.clamp(1, 240));
                    i += 3;
                    continue;
                } else if unit.starts_with("hour") || unit.starts_with("hr") {
                    duration_min = Some((mins * 60).clamp(1, 240));
                    i += 3;
                    continue;
                }
            }
        }
        if let Some((d_off, t_date, consumed)) = parse_spoken_date_token(&words[i..]) {
            if d_off.is_some() {
                day_offset = d_off;
            }
            if t_date.is_some() {
                target_date = t_date;
            }
            i += consumed;
            continue;
        }
        if (w == "at" || w == "for" || w == "after" || w == "around" || w == "by") && i + 1 < words.len() && time_str.is_none() {
            if let Some((parsed_t, consumed)) = parse_spoken_time_token(&words[i + 1..]) {
                time_str = Some(parsed_t);
                i += 1 + consumed;
                continue;
            }
        }
        label_words.push(words[i]);
        i += 1;
    }

    let raw_label = label_words.join(" ");
    let clean_label = raw_label
        .trim_start_matches("to ")
        .trim_start_matches("about ")
        .trim_start_matches("that ")
        .trim_start_matches("for ")
        .trim_start_matches("a ")
        .trim_start_matches("an ")
        .trim_start_matches("my ")
        .trim()
        .to_string();
    let label = if clean_label.is_empty() {
        default_label.to_string()
    } else {
        let mut chars = clean_label.chars();
        match chars.next() {
            Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
            None => default_label.to_string(),
        }
    };

    ParsedScheduleFields {
        label,
        time_str,
        offset_minutes,
        offset_seconds,
        day_offset,
        target_date,
        duration_min,
    }
}

fn try_parse_reminder_or_schedule(trimmed: &str, lower_clean: &str) -> Option<VoiceActionResult> {
    if looks_like_prose_dictation(trimmed, 18) {
        return None;
    }

    const REMINDER_PREFIXES: &[&str] = &[
        "remind me ",
        "schedule a reminder ",
        "schedule reminder ",
        "set a reminder ",
        "set reminder ",
        "set a time to ",
        "add a reminder ",
        "add reminder ",
        "create a reminder ",
        "create reminder ",
        "reminder for ",
        "reminder at ",
        "reminder to ",
    ];

    for prefix in REMINDER_PREFIXES {
        if let Some(rest) = lower_clean.strip_prefix(prefix) {
            let words: Vec<&str> = rest.split_whitespace().collect();
            let parsed = extract_schedule_fields(&words, "Voice Reminder", true);

            let day_label = if let Some(ref d) = parsed.target_date {
                format!(" on {}", d)
            } else if parsed.day_offset == Some(1) {
                " tomorrow".to_string()
            } else if let Some(d) = parsed.day_offset.filter(|&d| d > 1) {
                format!(" in {}d", d)
            } else {
                String::new()
            };
            let feedback = if let Some(mins) = parsed.offset_minutes {
                format!("Reminder set in {}m: {}", mins, parsed.label)
            } else if let Some(secs) = parsed.offset_seconds {
                format!("Reminder set in {}s: {}", secs, parsed.label)
            } else if let Some(ref t) = parsed.time_str {
                format!("Reminder set{} at {}: {}", day_label, t, parsed.label)
            } else {
                format!("Reminder added{}: {}", day_label, parsed.label)
            };

            return Some(VoiceActionResult {
                action_type: "system_reminder".to_string(),
                feedback_message: feedback,
                expanded_text: None,
                suppress_paste: true,
                utility_payload: Some(VoiceUtilityPayload {
                    kind: "reminder".to_string(),
                    label: parsed.label,
                    time_str: parsed.time_str,
                    offset_minutes: parsed.offset_minutes,
                    day_offset: parsed.day_offset,
                    duration_min: None,
                    duration_sec: parsed.offset_seconds,
                    target_date: parsed.target_date,
                }),
            });
        }
    }

    const SCHEDULE_PREFIXES: &[&str] = &[
        "fix a schedule ",
        "fix schedule ",
        "fix my meeting ",
        "fix a meeting ",
        "set a schedule ",
        "set schedule ",
        "set a time for ",
        "set time for ",
        "set a meeting ",
        "set meeting ",
        "book a meeting ",
        "book meeting ",
        "add a schedule ",
        "add schedule ",
        "create a schedule ",
        "create schedule ",
        "schedule my meeting ",
        "schedule my call ",
        "schedule my ",
        "scheduled a meeting ",
        "scheduled meeting ",
        "scheduled a ",
        "scheduled ",
        "schedule a meeting ",
        "schedule meeting ",
        "schedule a task ",
        "schedule task ",
        "add a task ",
        "add task ",
        "create a task ",
        "create task ",
        "schedule an appointment ",
        "schedule appointment ",
        "schedule a call ",
        "schedule call ",
        "schedule a sync ",
        "schedule sync ",
        "schedule a ",
        "schedule an ",
        "schedule for ",
        "schedule to ",
        "schedule ",
    ];

    for prefix in SCHEDULE_PREFIXES {
        if let Some(rest) = lower_clean.strip_prefix(prefix) {
            let words: Vec<&str> = rest.split_whitespace().collect();
            let default_lbl = if prefix.contains("meeting") {
                "Meeting"
            } else if prefix.contains("call") {
                "Call"
            } else {
                "Scheduled Commitment"
            };
            let parsed = extract_schedule_fields(&words, default_lbl, false);
            let dur = parsed.duration_min.unwrap_or(30);
            let day_info = if let Some(ref d) = parsed.target_date {
                format!(" on {}", d)
            } else if parsed.day_offset == Some(1) {
                " tomorrow".to_string()
            } else if let Some(d) = parsed.day_offset.filter(|&d| d > 1) {
                format!(" in {}d", d)
            } else {
                String::new()
            };
            let time_info = if let Some(ref t) = parsed.time_str { format!(" at {}", t) } else { "".to_string() };

            return Some(VoiceActionResult {
                action_type: "system_schedule".to_string(),
                feedback_message: format!("Scheduled {}{}{} ({}m)", parsed.label, day_info, time_info, dur),
                expanded_text: None,
                suppress_paste: true,
                utility_payload: Some(VoiceUtilityPayload {
                    kind: "schedule".to_string(),
                    label: parsed.label,
                    time_str: parsed.time_str,
                    offset_minutes: None,
                    day_offset: parsed.day_offset,
                    duration_min: Some(dur),
                    duration_sec: Some(dur * 60),
                    target_date: parsed.target_date,
                }),
            });
        }
    }

    None
}

/// Dynamically expands snippets like standup, date, time, zoom, calendly
fn try_expand_dynamic_snippet(lower_clean: &str) -> Option<VoiceActionResult> {
    if !lower_clean.starts_with("insert ") && !lower_clean.starts_with("paste ") && !lower_clean.starts_with("expand ") {
        return None;
    }

    let key = if lower_clean.starts_with("insert ") {
        &lower_clean[7..]
    } else if lower_clean.starts_with("paste ") {
        &lower_clean[6..]
    } else {
        &lower_clean[7..]
    }.trim();

    match key {
        "standup" | "daily standup" => {
            let content = "**Daily Standup**\n• Yesterday: \n• Today: \n• Blockers: None".to_string();
            Some(VoiceActionResult {
                action_type: "snippet_expansion".to_string(),
                feedback_message: "Expanded Daily Standup template".to_string(),
                expanded_text: Some(content),
                suppress_paste: false,
                utility_payload: None,
            })
        }
        "signature" | "sign off" | "email signature" => {
            let content = "Best regards,\nEngineering & Architecture Team".to_string();
            Some(VoiceActionResult {
                action_type: "snippet_expansion".to_string(),
                feedback_message: "Inserted email signature".to_string(),
                expanded_text: Some(content),
                suppress_paste: false,
                utility_payload: None,
            })
        }
        "zoom" | "zoom link" => {
            let content = "Here is my personal meeting room: https://zoom.us/j/1234567890 (Passcode: 4242)".to_string();
            Some(VoiceActionResult {
                action_type: "snippet_expansion".to_string(),
                feedback_message: "Inserted Zoom link".to_string(),
                expanded_text: Some(content),
                suppress_paste: false,
                utility_payload: None,
            })
        }
        "project update" | "status update" => {
            let content = "**Project Update**\n• Status: On track\n• Completed: \n• Next: \n• Blockers: None".to_string();
            Some(VoiceActionResult {
                action_type: "snippet_expansion".to_string(),
                feedback_message: "Expanded Project Update template".to_string(),
                expanded_text: Some(content),
                suppress_paste: false,
                utility_payload: None,
            })
        }
        "calendly" | "calendar link" => {
            let content = "Feel free to book a convenient slot on my calendar here: https://calendly.com/your-name/30min".to_string();
            Some(VoiceActionResult {
                action_type: "snippet_expansion".to_string(),
                feedback_message: "Inserted Calendly link".to_string(),
                expanded_text: Some(content),
                suppress_paste: false,
                utility_payload: None,
            })
        }
        _ => None,
    }
}

/// Applies Zero-Click Auto-Persona based on the detected foreground application.
/// Returns (formatted_text, persona_applied).
pub fn apply_auto_persona(
    text: &str,
    target_app_id: Option<&str>,
    target_app_name: Option<&str>,
) -> (String, &'static str) {
    let app_str = format!(
        "{} {}",
        target_app_id.unwrap_or(""),
        target_app_name.unwrap_or("")
    ).to_lowercase();

    // 1. Explicit AI Prompt Directives or dedicated AI Tools (ChatGPT, Claude, Perplexity, Poe)
    let is_dedicated_ai_tool = app_str.contains("chatgpt")
        || app_str.contains("claude")
        || app_str.contains("perplexity")
        || app_str.contains("poe")
        || app_str.contains("copilot");

    let is_explicit_prompt = {
        let l = text.trim().to_lowercase();
        l.starts_with("prompt:")
            || l.starts_with("act as ")
            || l.starts_with("instruction:")
            || l.starts_with("create prompt")
            || l.starts_with("write a prompt")
            || l.starts_with("format as prompt")
    };

    if is_dedicated_ai_tool || is_explicit_prompt {
        let enhanced = crate::prompt_service::enhance_ai_prompt(text);
        return (enhanced, "AI Prompt Potency");
    }

    // 2. Developer IDEs & Terminals (VS Code, Cursor, Terminal, iTerm, Warp, Xcode, etc.)
    let is_dev_app = app_str.contains("code")
        || app_str.contains("cursor")
        || app_str.contains("terminal")
        || app_str.contains("iterm")
        || app_str.contains("warp")
        || app_str.contains("xcode")
        || app_str.contains("intellij")
        || app_str.contains("pycharm")
        || app_str.contains("webstorm")
        || app_str.contains("zed")
        || app_str.contains("postman")
        || app_str.contains("sublime");

    if is_dev_app {
        // Check for git commit format (e.g. "feat add auth", "fix memory leak")
        let trimmed = text.trim();
        let lower = trimmed.to_lowercase();
        if lower.starts_with("commit ") || lower.starts_with("git commit ") {
            let msg = if lower.starts_with("git commit ") {
                &trimmed[11..]
            } else {
                &trimmed[7..]
            }.trim();
            return (format!("git commit -m \"{}\"", msg), "Dev / Git Commit");
        }

        let enhanced = crate::enhancement_service::enhance_technical_precision(text);
        return (enhanced, "Technical / Code Syntax");
    }

    // 3. Issue & Project Trackers (Linear, Jira, GitHub, Asana, Trello)
    let is_issue_app = app_str.contains("linear")
        || app_str.contains("jira")
        || app_str.contains("github")
        || app_str.contains("asana")
        || app_str.contains("trello")
        || app_str.contains("clickup");

    if is_issue_app {
        let lower = text.to_lowercase();
        // If it discusses a bug or issue, format with structured markdown
        if lower.contains("steps to reproduce") || lower.contains("expected") || lower.contains("bug") || lower.contains("actual") {
            let structured = format_issue_report(text);
            return (structured, "Issue / Bug Report");
        }
    }

    // 4. Email Clients (Mail, Outlook, Spark, Superhuman)
    let is_mail_app = app_str.contains("mail")
        || app_str.contains("outlook")
        || app_str.contains("spark")
        || app_str.contains("superhuman")
        || app_str.contains("thunderbird");

    if is_mail_app {
        let enhanced = crate::enhancement_service::enhance_professional(text);
        return (enhanced, "Executive Email");
    }

    // 5. Chat & Messaging (Slack, WhatsApp, Messages, Telegram, Discord, Teams)
    let is_chat_app = app_str.contains("slack")
        || app_str.contains("whatsapp")
        || app_str.contains("messages")
        || app_str.contains("telegram")
        || app_str.contains("discord")
        || app_str.contains("teams");

    if is_chat_app {
        let enhanced = crate::enhancement_service::enhance_natural(text);
        return (enhanced, "Conversational Chat");
    }

    // Default: Light correction preserving user's natural voice
    (text.to_string(), "Default Voice")
}

/// Converts spoken issue text into clean structured Markdown
fn format_issue_report(input: &str) -> String {
    let lines: Vec<&str> = input.split(". ").collect();
    let mut out = String::new();

    out.push_str("### Summary\n");
    if let Some(&first) = lines.first() {
        out.push_str(first.trim());
        out.push('\n');
    }

    out.push_str("\n### Details\n");
    for &line in lines.iter().skip(1) {
        let trimmed = line.trim();
        if !trimmed.is_empty() {
            out.push_str("• ");
            out.push_str(trimmed);
            out.push('\n');
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_detect_voice_action_snippets() {
        let res = detect_voice_action("insert standup").unwrap();
        assert_eq!(res.action_type, "snippet_expansion");
        assert!(res.expanded_text.unwrap().contains("Daily Standup"));

        let res_proj = detect_voice_action("insert project update").unwrap();
        assert_eq!(res_proj.action_type, "snippet_expansion");
        assert!(res_proj.expanded_text.unwrap().contains("Project Update"));

        let res_zoom = detect_voice_action("insert zoom").unwrap();
        assert_eq!(res_zoom.action_type, "snippet_expansion");
        assert!(res_zoom.expanded_text.is_some());
    }

    #[test]
    fn test_detect_voice_action_open() {
        let res = detect_voice_action("open cursor").unwrap();
        assert_eq!(res.action_type, "system_open");
        assert!(res.suppress_paste);
    }

    #[test]
    fn test_detect_voice_action_search() {
        let res = detect_voice_action("search rust async channels").unwrap();
        assert_eq!(res.action_type, "system_search");
        assert!(res.suppress_paste);
    }

    #[test]
    fn test_detect_voice_action_music() {
        let res1 = detect_voice_action("Play, beat it").unwrap();
        assert_eq!(res1.action_type, "system_music");
        assert!(res1.feedback_message.contains("beat it"));
        assert!(res1.suppress_paste);

        let res2 = detect_voice_action("play lofi beats on youtube").unwrap();
        assert_eq!(res2.action_type, "system_music");
        assert!(res2.feedback_message.contains("lofi beats"));

        let res3 = detect_voice_action("play believer in youtube").unwrap();
        assert_eq!(res3.action_type, "system_music");
        assert!(res3.feedback_message.contains("believer"));
    }

    #[test]
    fn test_voice_action_prose_guardrails() {
        // Long / conversational dictation containing "search" or "play" must NOT hijack dictation
        assert!(detect_voice_action("search for the bug in the codebase and then check the logs please").is_none());
        assert!(detect_voice_action("search if the user is logged in. Then paste the result.").is_none());
        assert!(detect_voice_action("play a role in how the system schedules tasks").is_none());
        assert!(detect_voice_action("play around with the UI until it looks clean").is_none());

        // Explicit YouTube search works
        let yt = detect_voice_action("search youtube for rust async").unwrap();
        assert_eq!(yt.action_type, "system_search");
        assert!(yt.feedback_message.contains("YouTube"));

        // Assistant wake word prefixes ("Hey Vox, search ...")
        assert!(is_voice_command_intent("Hey Vox, search Adobe Photoshop"));
        assert!(is_voice_command_intent("Vox search Figma"));
        assert!(is_voice_command_intent("Hey Google, search Spotify"));
        assert!(is_voice_command_intent("search Adobe Photoshop"));
        assert!(!is_voice_command_intent("Hey Vox, I think that in this project we should implement a new feature"));
    }

    #[test]
    fn test_polite_reminder_and_timer_commands() {
        let rem = detect_voice_action("Can you schedule a reminder tier at 2:50 PM?").unwrap();
        assert_eq!(rem.action_type, "system_reminder");
        assert!(rem.suppress_paste);
        let payload = rem.utility_payload.unwrap();
        assert_eq!(payload.kind, "reminder");
        assert_eq!(payload.time_str.as_deref(), Some("14:50"));

        let tmr = detect_voice_action("Could you set timer for 20 seconds?").unwrap();
        assert_eq!(tmr.action_type, "system_timer");
        assert!(tmr.suppress_paste);
        assert_eq!(tmr.utility_payload.unwrap().duration_sec, Some(20));

        // Polite prose must NOT trigger actions
        assert!(detect_voice_action("Can you please send the report to the manager tomorrow morning?").is_none());
    }

    #[test]
    fn test_auto_persona_dev() {
        let (out, persona) = apply_auto_persona("function test dot log hello", Some("com.microsoft.VSCode"), Some("Code"));
        assert_eq!(persona, "Technical / Code Syntax");
        assert!(out.contains('.'));
    }

    #[test]
    fn test_auto_persona_ai() {
        let (out, persona) = apply_auto_persona("write a python script to parse logs", Some("com.openai.chatgpt"), Some("ChatGPT"));
        assert_eq!(persona, "AI Prompt Potency");
        assert!(!out.is_empty());
    }

    #[test]
    fn test_voice_schedule_explicit_dates_and_times() {
        let m1 = detect_voice_action("Schedule my meeting at 3 p. m. on Dec 20").unwrap();
        assert_eq!(m1.action_type, "system_schedule");
        let p1 = m1.utility_payload.unwrap();
        assert_eq!(p1.time_str.as_deref(), Some("15:00"));
        assert!(p1.target_date.as_deref().unwrap_or("").ends_with("-12-20"), "Expected -12-20, got {:?}", p1.target_date);

        let m2 = detect_voice_action("Fix a schedule for design review on December 25 at 4:30 pm").unwrap();
        assert_eq!(m2.action_type, "system_schedule");
        let p2 = m2.utility_payload.unwrap();
        assert_eq!(p2.time_str.as_deref(), Some("16:30"));
        assert!(p2.target_date.as_deref().unwrap_or("").ends_with("-12-25"));

        let r1 = detect_voice_action("Remind me to call Alex on 20th Dec at 9 a. m.").unwrap();
        assert_eq!(r1.action_type, "system_reminder");
        let pr1 = r1.utility_payload.unwrap();
        assert_eq!(pr1.time_str.as_deref(), Some("09:00"));
        assert!(pr1.target_date.as_deref().unwrap_or("").ends_with("-12-20"));

        let s1 = detect_voice_action("Set a time for team sync at 11:15 am tomorrow").unwrap();
        assert_eq!(s1.action_type, "system_schedule");
        let ps1 = s1.utility_payload.unwrap();
        assert_eq!(ps1.time_str.as_deref(), Some("11:15"));
        assert_eq!(ps1.day_offset, Some(1));

        let s2 = detect_voice_action("Schedule a call in 3 days at 2 pm").unwrap();
        assert_eq!(s2.action_type, "system_schedule");
        let ps2 = s2.utility_payload.unwrap();
        assert_eq!(ps2.day_offset, Some(3));
        assert_eq!(ps2.time_str.as_deref(), Some("14:00"));
    }

    #[test]
    fn test_open_app_and_type_command() {
        let res = detect_voice_action("Open notepad and type Hello team, meeting starts at 3 PM").unwrap();
        assert_eq!(res.action_type, "system_open_and_type");
        assert!(!res.suppress_paste);
        assert_eq!(res.expanded_text.as_deref(), Some("Hello team, meeting starts at 3 PM"));
        assert!(res.feedback_message.contains("TextEdit"));
    }

    #[test]
    fn test_compound_timer_durations() {
        let t1 = detect_voice_action("Set timer for 1 hour 35 minutes").unwrap();
        assert_eq!(t1.action_type, "system_timer");
        assert_eq!(t1.utility_payload.unwrap().duration_sec, Some(95 * 60));

        let t2 = detect_voice_action("Start a timer for 1 hour and 35 minutes").unwrap();
        assert_eq!(t2.utility_payload.unwrap().duration_sec, Some(95 * 60));

        let t3 = detect_voice_action("Set timer for 2 hours 10 minutes 30 seconds").unwrap();
        assert_eq!(t3.utility_payload.unwrap().duration_sec, Some(2 * 3600 + 10 * 60 + 30));

        let t4 = detect_voice_action("Timer 1h 25m").unwrap();
        assert_eq!(t4.utility_payload.unwrap().duration_sec, Some(85 * 60));
    }

    #[test]
    fn test_voice_utility_mixed_case_pm_and_focus_timer() {
        let m1 = detect_voice_action("Schedule a meeting with Satchik at 3 p. M.").expect("Should detect meeting with 'p. M.'");
        assert!(m1.suppress_paste);
        let p1 = m1.utility_payload.unwrap();
        assert_eq!(p1.kind, "schedule");
        assert_eq!(p1.time_str.as_deref(), Some("15:00"));

        let m2 = detect_voice_action("Scheduled meeting with Satvika at 3 p. M.").expect("Should detect 'Scheduled meeting'");
        assert!(m2.suppress_paste);
        assert_eq!(m2.utility_payload.unwrap().kind, "schedule");

        let t1 = detect_voice_action("Focus timer for 20 seconds.").expect("Should detect 'Focus timer for 20 seconds'");
        assert!(t1.suppress_paste);
        let tp1 = t1.utility_payload.unwrap();
        assert_eq!(tp1.kind, "timer");
        assert_eq!(tp1.duration_sec, Some(20));

        let k1 = detect_voice_action("Schedule a task to review PR at 5 p. M.").expect("Should detect 'Schedule a task'");
        assert!(k1.suppress_paste);
        assert_eq!(k1.utility_payload.unwrap().kind, "schedule");
    }
}
