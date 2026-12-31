use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

static WAS_MEDIA_PAUSED_BY_DICTATION: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NowPlayingInfo {
    pub is_playing: bool,
    pub title: String,
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artist: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artwork_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position_secs: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_secs: Option<f64>,
}

pub static NOW_PLAYING_INFO: Mutex<Option<NowPlayingInfo>> = Mutex::new(None);
static LAST_MEDIA_PROBE_MS: Mutex<u64> = Mutex::new(0);
static MEDIA_PROBE_IN_FLIGHT: AtomicBool = AtomicBool::new(false);
static ARTWORK_CACHE: Mutex<Option<std::collections::HashMap<String, Option<String>>>> = Mutex::new(None);
static YT_DURATION_CACHE: Mutex<Option<std::collections::HashMap<String, Option<f64>>>> = Mutex::new(None);
static APP_ICON_CACHE: Mutex<Option<std::collections::HashMap<String, Option<String>>>> = Mutex::new(None);

fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(n & 63) as usize] as char } else { '=' });
    }
    out
}

#[cfg(target_os = "macos")]
fn find_app_bundle_macos(app_name: &str) -> Option<std::path::PathBuf> {
    let candidates: Vec<&str> = match app_name {
        "Brave" => vec!["Brave Browser.app", "Brave.app"],
        "Chrome" => vec!["Google Chrome.app", "Chrome.app"],
        "Teams" => vec!["Microsoft Teams.app", "Microsoft Teams (work or school).app"],
        "Zoom" => vec!["zoom.us.app", "Zoom.app"],
        "QuickTime" => vec!["QuickTime Player.app"],
        "Apple Music" => vec!["Music.app"],
        _ => vec![],
    };
    let mut names: Vec<String> = candidates.into_iter().map(String::from).collect();
    names.push(format!("{}.app", app_name));

    let mut dirs = vec![
        std::path::PathBuf::from("/Applications"),
        std::path::PathBuf::from("/System/Applications"),
        std::path::PathBuf::from("/System/Applications/Utilities"),
    ];
    if let Ok(home) = std::env::var("HOME") {
        dirs.push(std::path::PathBuf::from(home).join("Applications"));
    }

    for dir in dirs {
        for name in &names {
            let p = dir.join(name);
            if p.exists() {
                return Some(p);
            }
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn get_app_icon_data_url_macos(app_name: &str) -> Option<String> {
    if cfg!(test) {
        return None;
    }
    if let Ok(guard) = APP_ICON_CACHE.lock() {
        if let Some(map) = guard.as_ref() {
            if let Some(cached) = map.get(app_name) {
                return cached.clone();
            }
        }
    }

    let result = (|| {
        let bundle = find_app_bundle_macos(app_name)?;
        let resources = bundle.join("Contents/Resources");
        let info_plist = bundle.join("Contents/Info.plist");

        let mut icns_path: Option<std::path::PathBuf> = None;
        if let Ok(out) = std::process::Command::new("defaults")
            .args([
                "read",
                info_plist.to_string_lossy().as_ref(),
                "CFBundleIconFile",
            ])
            .output()
        {
            if out.status.success() {
                let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !raw.is_empty() {
                    let file_name = if raw.ends_with(".icns") {
                        raw
                    } else {
                        format!("{}.icns", raw)
                    };
                    let candidate = resources.join(file_name);
                    if candidate.exists() {
                        icns_path = Some(candidate);
                    }
                }
            }
        }

        if icns_path.is_none() {
            if let Ok(entries) = std::fs::read_dir(&resources) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.extension().and_then(|e| e.to_str()) == Some("icns") {
                        icns_path = Some(p);
                        break;
                    }
                }
            }
        }

        let icns = icns_path?;
        let sanitized: String = app_name
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
            .collect();
        let tmp_png = std::env::temp_dir().join(format!("voxquest_icon_{}.png", sanitized));
        let status = std::process::Command::new("sips")
            .args([
                "-s",
                "format",
                "png",
                "-z",
                "128",
                "128",
                icns.to_string_lossy().as_ref(),
                "--out",
                tmp_png.to_string_lossy().as_ref(),
            ])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .ok()?;

        if !status.success() {
            let _ = std::fs::remove_file(&tmp_png);
            return None;
        }
        let bytes = std::fs::read(&tmp_png).ok()?;
        let _ = std::fs::remove_file(&tmp_png);
        if bytes.is_empty() {
            return None;
        }
        Some(format!("data:image/png;base64,{}", encode_base64(&bytes)))
    })();

    if let Ok(mut guard) = APP_ICON_CACHE.lock() {
        let map = guard.get_or_insert_with(std::collections::HashMap::new);
        map.insert(app_name.to_string(), result.clone());
    }
    result
}

/// Fetches the exact total duration (in seconds) for a YouTube video ID from its watch page metadata.
/// Cached per video ID so it runs at most once per song — works even when Brave/Chrome blocks AppleScript JS.
fn fetch_youtube_duration_secs(video_id: &str) -> Option<f64> {
    if cfg!(test) || video_id.len() != 11 {
        return None;
    }
    if let Ok(guard) = YT_DURATION_CACHE.lock() {
        if let Some(map) = guard.as_ref() {
            if let Some(cached) = map.get(video_id) {
                return *cached;
            }
        }
    }

    let url = format!("https://www.youtube.com/watch?v={}", video_id);
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_millis(3500))
        .user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
        .build()
        .ok()?;
    let html = client.get(&url).send().ok()?.text().ok()?;
    let key = "\"lengthSeconds\":\"";
    let start = html.find(key)? + key.len();
    let end = html[start..].find('"')?;
    let secs = html[start..start + end].parse::<f64>().ok().filter(|v| *v > 0.0 && v.is_finite());

    if let Ok(mut guard) = YT_DURATION_CACHE.lock() {
        let map = guard.get_or_insert_with(std::collections::HashMap::new);
        if map.len() > 120 {
            map.clear();
        }
        map.insert(video_id.to_string(), secs);
    }
    secs
}

fn url_encode_simple(input: &str) -> String {
    input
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

/// Zero-key album cover lookup (cached per track) for Apple Music / web players without a direct cover URL.
fn fetch_artwork_fallback(title: &str, artist: Option<&str>) -> Option<String> {
    if cfg!(test) || title.trim().is_empty() {
        return None;
    }
    let key = format!("{}|{}", title.trim().to_lowercase(), artist.unwrap_or("").trim().to_lowercase());
    if let Ok(guard) = ARTWORK_CACHE.lock() {
        if let Some(map) = guard.as_ref() {
            if let Some(cached) = map.get(&key) {
                return cached.clone();
            }
        }
    }

    let term = match artist {
        Some(a) if !a.trim().is_empty() => format!("{} {}", title.trim(), a.trim()),
        _ => title.trim().to_string(),
    };
    let url = format!(
        "https://itunes.apple.com/search?term={}&media=music&entity=song&limit=1",
        url_encode_simple(&term)
    );
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_millis(1800))
        .build()
        .ok()?;
    let json: serde_json::Value = client.get(&url).send().ok()?.json().ok()?;
    let art = json
        .get("results")
        .and_then(|r| r.as_array())
        .and_then(|arr| arr.first())
        .and_then(|item| item.get("artworkUrl100"))
        .and_then(|v| v.as_str())
        .map(|s| s.replace("100x100bb", "300x300bb"));

    if let Ok(mut guard) = ARTWORK_CACHE.lock() {
        let map = guard.get_or_insert_with(std::collections::HashMap::new);
        if map.len() > 120 {
            map.clear();
        }
        map.insert(key, art.clone());
    }
    art
}

fn extract_youtube_video_id(url: &str) -> Option<String> {
    if let Some(pos) = url.find("v=") {
        let rest = &url[pos + 2..];
        let id: String = rest
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        if id.len() == 11 {
            return Some(id);
        }
    }
    if let Some(pos) = url.find("youtu.be/") {
        let rest = &url[pos + 9..];
        let id: String = rest
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        if id.len() == 11 {
            return Some(id);
        }
    }
    None
}

fn clean_youtube_title(raw: &str) -> String {
    let mut t = raw.trim();
    if let Some(stripped) = t.strip_suffix(" - YouTube") {
        t = stripped.trim();
    }
    if let Some(stripped) = t.strip_suffix(" - YouTube Music") {
        t = stripped.trim();
    }
    // Strip leading notification count like "(2) "
    if t.starts_with('(') {
        if let Some(close) = t.find(')') {
            if t[1..close].chars().all(|c| c.is_ascii_digit()) {
                t = t[close + 1..].trim();
            }
        }
    }
    t.to_string()
}

fn is_macos_process_running(name: &str) -> bool {
    std::process::Command::new("pgrep")
        .arg("-x")
        .arg(name)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn run_osascript(label: &str, script: &str) -> Option<String> {
    let out = std::process::Command::new("osascript")
        .arg("-e")
        .arg(script)
        .output()
        .ok()?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        if !err.trim().is_empty() {
            eprintln!("[MediaProbe] {} error: {}", label, err.trim());
        }
        return None;
    }
    let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if raw.is_empty() {
        None
    } else {
        Some(raw)
    }
}

/// Posts a native macOS hardware media key (16=Play/Pause, 17=Next, 18=Previous).
/// Works across Brave, Chrome, Safari, Spotify, and Apple Music without requiring JS-from-AppleScript.
#[cfg(target_os = "macos")]
fn send_macos_media_key(key_type: i32) {
    #[repr(C)]
    #[derive(Copy, Clone)]
    struct NSPoint {
        x: f64,
        y: f64,
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventPost(tap: u32, event: *mut std::ffi::c_void);
    }

    const K_CG_HID_EVENT_TAP: u32 = 0;

    unsafe {
        use objc::{class, msg_send, sel, sel_impl};
        let ns_event_cls = class!(NSEvent);
        for &down in &[true, false] {
            let flags: u64 = if down { 0x0a00 } else { 0x0b00 };
            let data1: i64 = ((key_type as i64) << 16) | (flags as i64);
            let event: *mut objc::runtime::Object = msg_send![
                ns_event_cls,
                otherEventWithType: 14u64
                location: NSPoint { x: 0.0, y: 0.0 }
                modifierFlags: flags
                timestamp: 0.0f64
                windowNumber: 0i64
                context: std::ptr::null_mut::<std::ffi::c_void>()
                subtype: 8i16
                data1: data1
                data2: -1i64
            ];
            if !event.is_null() {
                let cg_event: *mut std::ffi::c_void = msg_send![event, CGEvent];
                if !cg_event.is_null() {
                    CGEventPost(K_CG_HID_EVENT_TAP, cg_event);
                }
            }
        }
    }
}

/// Probes active macOS media players WITHOUT touching "System Events" (avoids System Events TCC blocks).
/// Checks Spotify → Apple Music → Brave Browser → Google Chrome → Safari individually.
#[cfg(target_os = "macos")]
fn probe_system_now_playing_macos() -> Option<NowPlayingInfo> {
    let raw = if is_macos_process_running("Spotify") {
        run_osascript(
            "Spotify",
            r#"
            tell application "Spotify"
                if player state is playing then
                    set tName to name of current track
                    set tArtist to artist of current track
                    set tPos to player position
                    set tDur to (duration of current track) / 1000
                    set tArt to ""
                    try
                        set tArt to artwork url of current track
                    end try
                    return "Spotify|||" & tName & "|||" & tArtist & "|||" & tArt & "|||" & (round tPos) & "|||" & (round tDur)
                end if
            end tell
            return ""
            "#,
        )
    } else {
        None
    }
    .or_else(|| {
        if !is_macos_process_running("Music") {
            return None;
        }
        run_osascript(
            "Music",
            r#"
            tell application "Music"
                if player state is playing then
                    set tName to name of current track
                    set tArtist to artist of current track
                    set tPos to player position
                    set tDur to duration of current track
                    return "Apple Music|||" & tName & "|||" & tArtist & "||||||" & (round tPos) & "|||" & (round tDur)
                end if
            end tell
            return ""
            "#,
        )
    })
    .or_else(|| {
        if !is_macos_process_running("Brave Browser") {
            return None;
        }
        run_osascript(
            "Brave",
            r#"
            tell application "Brave Browser"
                repeat with w in windows
                    repeat with t in tabs of w
                        set u to URL of t
                        if u contains "youtube.com/watch" or u contains "music.youtube.com" then
                            set tTitle to title of t
                            set tTime to ""
                            try
                                set tTime to execute t javascript "(function(){var v=document.querySelector('video');return v?Math.floor(v.currentTime)+'|||'+Math.floor(v.duration||0)+'|||'+(v.paused?'0':'1'):'';})()"
                            end try
                            return "YouTube|||" & tTitle & "|||" & u & "||||||" & tTime
                        end if
                    end repeat
                end repeat
            end tell
            return ""
            "#,
        )
    })
    .or_else(|| {
        if !is_macos_process_running("Google Chrome") {
            return None;
        }
        run_osascript(
            "Chrome",
            r#"
            tell application "Google Chrome"
                repeat with w in windows
                    repeat with t in tabs of w
                        set u to URL of t
                        if u contains "youtube.com/watch" or u contains "music.youtube.com" then
                            set tTitle to title of t
                            set tTime to ""
                            try
                                set tTime to execute t javascript "(function(){var v=document.querySelector('video');return v?Math.floor(v.currentTime)+'|||'+Math.floor(v.duration||0)+'|||'+(v.paused?'0':'1'):'';})()"
                            end try
                            return "YouTube|||" & tTitle & "|||" & u & "||||||" & tTime
                        end if
                    end repeat
                end repeat
            end tell
            return ""
            "#,
        )
    })
    .or_else(|| {
        if !is_macos_process_running("Safari") {
            return None;
        }
        run_osascript(
            "Safari",
            r#"
            tell application "Safari"
                repeat with w in windows
                    repeat with t in tabs of w
                        set u to URL of t
                        if u contains "youtube.com/watch" or u contains "music.youtube.com" then
                            set tTitle to name of t
                            set tTime to ""
                            try
                                set tTime to do JavaScript "(function(){var v=document.querySelector('video');return v?Math.floor(v.currentTime)+'|||'+Math.floor(v.duration||0)+'|||'+(v.paused?'0':'1'):'';})()" in t
                            end try
                            return "YouTube|||" & tTitle & "|||" & u & "||||||" & tTime
                        end if
                    end repeat
                end repeat
            end tell
            return ""
            "#,
        )
    })?;
    let parts: Vec<&str> = raw.split("|||").collect();
    if parts.len() < 4 {
        return None;
    }
    let parse_opt_secs = |idx: usize| -> Option<f64> {
        parts
            .get(idx)
            .and_then(|s| s.trim().parse::<f64>().ok())
            .filter(|v| *v >= 0.0 && v.is_finite())
    };
    let position_secs = parse_opt_secs(4);
    let duration_secs = parse_opt_secs(5).filter(|v| *v > 0.0);
    let exact_is_playing = parts.get(6).and_then(|s| match s.trim() {
        "1" => Some(true),
        "0" => Some(false),
        _ => None,
    });

    let source = parts[0].trim();
    if source == "YouTube" {
        let title = clean_youtube_title(parts[1]);
        let url = parts[2].trim();
        if title.is_empty() {
            return None;
        }
        let yt_id = extract_youtube_video_id(url);
        let artwork_url = yt_id
            .as_ref()
            .map(|id| format!("https://img.youtube.com/vi/{}/hqdefault.jpg", id));
        let resolved_duration = duration_secs.or_else(|| {
            yt_id.as_deref().and_then(fetch_youtube_duration_secs)
        });
        let final_source = if url.contains("music.youtube.com") {
            "YouTube Music"
        } else {
            "YouTube"
        };
        return Some(NowPlayingInfo {
            is_playing: exact_is_playing.unwrap_or_else(is_coreaudio_output_running),
            title,
            source: final_source.to_string(),
            artist: None,
            artwork_url,
            position_secs,
            duration_secs: resolved_duration,
        });
    }

    let title = parts[1].trim().to_string();
    if title.is_empty() {
        return None;
    }
    let artist = if parts[2].trim().is_empty() {
        None
    } else {
        Some(parts[2].trim().to_string())
    };
    let artwork_url = if parts[3].trim().starts_with("http") {
        Some(parts[3].trim().to_string())
    } else {
        None
    };

    Some(NowPlayingInfo {
        is_playing: true,
        title,
        source: source.to_string(),
        artist,
        artwork_url,
        position_secs,
        duration_secs,
    })
}

/// Uses macOS 14.2+ CoreAudio per-process API (`kAudioHardwarePropertyProcessObjectList`)
/// to identify the exact app currently outputting audio (WhatsApp, Safari, Brave, VLC, Zoom, etc.)
/// without Screen Recording permission or virtual audio drivers.
#[cfg(target_os = "macos")]
#[cfg(target_os = "macos")]
fn has_active_coreaudio_assertion_macos() -> bool {
    let Ok(out) = std::process::Command::new("pmset")
        .args(["-g", "assertions"])
        .output()
    else {
        return true;
    };
    let text = String::from_utf8_lossy(&out.stdout).to_lowercase();
    // coreaudiod holds a PreventUserIdleSystemSleep assertion ("com.apple.audio...")
    // ONLY while audible audio is genuinely playing; idle/torn-down call streams do not.
    text.lines().any(|line| {
        (line.contains("coreaudiod") || line.contains("com.apple.audio"))
            && (line.contains("preventuseridle") || line.contains("noidlesleep"))
    })
}

fn detect_active_audio_app_macos() -> Option<String> {
    if !has_active_coreaudio_assertion_macos() {
        return None;
    }
    #[repr(C)]
    struct AudioObjectPropertyAddress {
        m_selector: u32,
        m_scope: u32,
        m_element: u32,
    }

    #[link(name = "CoreAudio", kind = "framework")]
    extern "C" {
        fn AudioObjectGetPropertyDataSize(
            in_object_id: u32,
            in_address: *const AudioObjectPropertyAddress,
            in_qualifier_data_size: u32,
            in_qualifier_data: *const std::ffi::c_void,
            out_data_size: *mut u32,
        ) -> i32;
        fn AudioObjectGetPropertyData(
            in_object_id: u32,
            in_address: *const AudioObjectPropertyAddress,
            in_qualifier_data_size: u32,
            in_qualifier_data: *const std::ffi::c_void,
            io_data_size: *mut u32,
            out_data: *mut std::ffi::c_void,
        ) -> i32;
    }

    const K_AUDIO_OBJECT_SYSTEM_OBJECT: u32 = 1;
    const K_AUDIO_HARDWARE_PROP_PROCESS_LIST: u32 = 0x7072_7323; // 'prs#'
    const K_AUDIO_PROCESS_PROP_IS_RUNNING_OUTPUT: u32 = 0x7069_726F; // 'piro'
    const K_AUDIO_PROCESS_PROP_PID: u32 = 0x7070_6964; // 'ppid'
    const K_AUDIO_OBJECT_PROP_SCOPE_GLOBAL: u32 = 0x676C_6F62; // 'glob'
    const K_AUDIO_OBJECT_PROP_ELEMENT_MAIN: u32 = 0;

    unsafe {
        let list_addr = AudioObjectPropertyAddress {
            m_selector: K_AUDIO_HARDWARE_PROP_PROCESS_LIST,
            m_scope: K_AUDIO_OBJECT_PROP_SCOPE_GLOBAL,
            m_element: K_AUDIO_OBJECT_PROP_ELEMENT_MAIN,
        };
        let mut size: u32 = 0;
        if AudioObjectGetPropertyDataSize(
            K_AUDIO_OBJECT_SYSTEM_OBJECT,
            &list_addr,
            0,
            std::ptr::null(),
            &mut size,
        ) != 0
            || size == 0
        {
            return None;
        }

        let count = (size as usize) / std::mem::size_of::<u32>();
        let mut obj_ids = vec![0u32; count];
        let mut io_size = size;
        if AudioObjectGetPropertyData(
            K_AUDIO_OBJECT_SYSTEM_OBJECT,
            &list_addr,
            0,
            std::ptr::null(),
            &mut io_size,
            obj_ids.as_mut_ptr().cast(),
        ) != 0
        {
            return None;
        }

        let run_addr = AudioObjectPropertyAddress {
            m_selector: K_AUDIO_PROCESS_PROP_IS_RUNNING_OUTPUT,
            m_scope: K_AUDIO_OBJECT_PROP_SCOPE_GLOBAL,
            m_element: K_AUDIO_OBJECT_PROP_ELEMENT_MAIN,
        };
        let pid_addr = AudioObjectPropertyAddress {
            m_selector: K_AUDIO_PROCESS_PROP_PID,
            m_scope: K_AUDIO_OBJECT_PROP_SCOPE_GLOBAL,
            m_element: K_AUDIO_OBJECT_PROP_ELEMENT_MAIN,
        };

        let my_pid = std::process::id() as i32;
        for obj_id in obj_ids {
            let mut is_running: u32 = 0;
            let mut r_size = std::mem::size_of::<u32>() as u32;
            if AudioObjectGetPropertyData(
                obj_id,
                &run_addr,
                0,
                std::ptr::null(),
                &mut r_size,
                (&mut is_running as *mut u32).cast(),
            ) != 0
                || is_running == 0
            {
                continue;
            }

            let mut pid: i32 = 0;
            let mut p_size = std::mem::size_of::<i32>() as u32;
            if AudioObjectGetPropertyData(
                obj_id,
                &pid_addr,
                0,
                std::ptr::null(),
                &mut p_size,
                (&mut pid as *mut i32).cast(),
            ) != 0
                || pid <= 0
                || pid == my_pid
            {
                continue;
            }

            if let Ok(out) = std::process::Command::new("ps")
                .args(["-p", &pid.to_string(), "-o", "comm="])
                .output()
            {
                let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if path.is_empty() {
                    continue;
                }
                let raw_name = std::path::Path::new(&path)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or(&path);
                let lower = raw_name.to_lowercase();
                let path_lower = path.to_lowercase();
                // Strict allowlist of real media/video/call apps — prevents IDEs (Antigravity, VS Code, Cursor),
                // Electron helpers, and macOS UI daemons from ever showing a false "Now Playing" badge.
                let friendly = if path_lower.contains("whatsapp") {
                    "WhatsApp"
                } else if path_lower.contains("spotify") {
                    "Spotify"
                } else if lower == "music" || path_lower.contains("music.app") {
                    "Apple Music"
                } else if path_lower.contains("podcasts.app") {
                    "Podcasts"
                } else if path_lower.contains("vlc") {
                    "VLC"
                } else if path_lower.contains("iina") {
                    "IINA"
                } else if path_lower.contains("quicktime") {
                    "QuickTime"
                } else if path_lower.contains("telegram") {
                    "Telegram"
                } else if path_lower.contains("discord") {
                    "Discord"
                } else if path_lower.contains("zoom.us") {
                    "Zoom"
                } else if path_lower.contains("microsoft teams") {
                    "Teams"
                } else if path_lower.contains("safari.app") || (path_lower.contains("webkit") && !path_lower.contains("voxquest") && !path_lower.contains("antigravity")) {
                    "Safari"
                } else if path_lower.contains("brave browser.app") {
                    "Brave"
                } else if path_lower.contains("google chrome.app") {
                    "Chrome"
                } else if path_lower.contains("arc.app") {
                    "Arc"
                } else if path_lower.contains("firefox.app") {
                    "Firefox"
                } else {
                    continue;
                };
                return Some(friendly.to_string());
            }
        }
    }
    None
}

fn spawn_now_playing_probe(app: Option<AppHandle>) {
    #[cfg(target_os = "macos")]
    {
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        if let Ok(mut last) = LAST_MEDIA_PROBE_MS.lock() {
            if now_ms.saturating_sub(*last) < 4500 {
                return;
            }
            *last = now_ms;
        }
        if MEDIA_PROBE_IN_FLIGHT.swap(true, Ordering::SeqCst) {
            return;
        }
        std::thread::spawn(move || {
            let system_media = probe_system_now_playing_macos();
            let probed = match system_media {
                Some(info) if info.is_playing => Some(info),
                paused_or_none => {
                    let active_app = if is_coreaudio_output_running() {
                        detect_active_audio_app_macos().map(|app_name| {
                            let artwork_url = get_app_icon_data_url_macos(&app_name);
                            NowPlayingInfo {
                                is_playing: true,
                                title: format!("Audio from {}", app_name),
                                source: app_name,
                                artist: None,
                                artwork_url,
                                position_secs: None,
                                duration_secs: None,
                            }
                        })
                    } else {
                        None
                    };
                    active_app.or(paused_or_none)
                }
            };
            MEDIA_PROBE_IN_FLIGHT.store(false, Ordering::SeqCst);
        if let Some(mut info) = probed {
            if info.artwork_url.is_none()
                && info.title != "Audio Playing"
                && info.title != "System Audio"
                && !info.title.starts_with("Audio from ")
            {
                info.artwork_url = fetch_artwork_fallback(&info.title, info.artist.as_deref());
            }
                let mut changed = false;
                if let Ok(mut g) = NOW_PLAYING_INFO.lock() {
                    let same = g.as_ref().map(|prev| {
                        prev.title == info.title
                            && prev.source == info.source
                            && prev.artwork_url == info.artwork_url
                            && prev.is_playing == info.is_playing
                            && prev.position_secs == info.position_secs
                            && prev.duration_secs == info.duration_secs
                    }).unwrap_or(false);
                    if !same {
                        *g = Some(info.clone());
                        changed = true;
                    }
                }
                if changed {
                    if let Some(handle) = app {
                        let _ = handle.emit("now-playing-changed", &Some(info.clone()));
                        if let Some(w) = handle.get_webview_window("floating-indicator") {
                            let _ = w.emit("now-playing-changed", &Some(info.clone()));
                        }
                        if let Some(w) = handle.get_webview_window("desktop-companion") {
                            let _ = w.emit("now-playing-changed", &Some(info));
                        }
                    }
                }
            } else {
                // No active media tab/player (e.g. YouTube tab was closed) — clear stale song card immediately
                let had_info = NOW_PLAYING_INFO
                    .lock()
                    .ok()
                    .map(|mut g| g.take().is_some())
                    .unwrap_or(false);
                if had_info {
                    if let Some(handle) = app {
                        let empty: Option<NowPlayingInfo> = None;
                        let _ = handle.emit("now-playing-changed", &empty);
                        if let Some(w) = handle.get_webview_window("floating-indicator") {
                            let _ = w.emit("now-playing-changed", &empty);
                        }
                        if let Some(w) = handle.get_webview_window("desktop-companion") {
                            let _ = w.emit("now-playing-changed", &empty);
                        }
                    }
                }
            }
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
    }
}

/// Automatically pauses any active background media (Spotify, Apple Music, YouTube, YouTube Music, etc.)
/// so that audio does not bleed into the microphone during dictation.
pub fn pause_media_for_dictation() {
    #[cfg(target_os = "macos")]
    {
        if !is_coreaudio_output_running() {
            return;
        }
        std::thread::spawn(|| {
            if is_macos_process_running("Spotify") {
                if let Some(res) = run_osascript(
                    "SpotifyDictPause",
                    r#"tell application "Spotify"
                        if player state is playing then
                            pause
                            return "PAUSED"
                        end if
                    end tell
                    return ""#,
                ) {
                    if res.contains("PAUSED") {
                        WAS_MEDIA_PAUSED_BY_DICTATION.store(true, Ordering::SeqCst);
                        return;
                    }
                }
            }
            if is_macos_process_running("Music") {
                if let Some(res) = run_osascript(
                    "MusicDictPause",
                    r#"tell application "Music"
                        if player state is playing then
                            pause
                            return "PAUSED"
                        end if
                    end tell
                    return ""#,
                ) {
                    if res.contains("PAUSED") {
                        WAS_MEDIA_PAUSED_BY_DICTATION.store(true, Ordering::SeqCst);
                        return;
                    }
                }
            }
            for (label, app_name, is_safari) in &[
                ("BraveDictPause", "Brave Browser", false),
                ("ChromeDictPause", "Google Chrome", false),
                ("SafariDictPause", "Safari", true),
            ] {
                if !is_macos_process_running(app_name) {
                    continue;
                }
                let script = if *is_safari {
                    r#"tell application "Safari"
                        repeat with w in windows
                            repeat with t in tabs of w
                                if URL of t contains "youtube.com" then
                                    do JavaScript "var v = document.querySelector('video'); if (v && !v.paused) { v.pause(); window.__voxquest_paused_by_dictation = true; }" in t
                                    return "PAUSED"
                                end if
                            end repeat
                        end repeat
                    end tell
                    return """#.to_string()
                } else {
                    format!(
                        r#"tell application "{}"
                            repeat with w in windows
                                repeat with t in tabs of w
                                    if URL of t contains "youtube.com" then
                                        execute t javascript "var v = document.querySelector('video'); if (v && !v.paused) {{ v.pause(); window.__voxquest_paused_by_dictation = true; }}"
                                        return "PAUSED"
                                    end if
                                end repeat
                            end repeat
                        end tell
                        return """#,
                        app_name
                    )
                };
                if let Some(res) = run_osascript(label, &script) {
                    if res.contains("PAUSED") {
                        WAS_MEDIA_PAUSED_BY_DICTATION.store(true, Ordering::SeqCst);
                        return;
                    }
                }
            }
            // Fallback: ONLY send Play/Pause media key if a REAL user app (not a macOS daemon like corespeechd) is outputting audio
            if detect_active_audio_app_macos().is_some() {
                WAS_MEDIA_PAUSED_BY_DICTATION.store(true, Ordering::SeqCst);
                send_macos_media_key(16);
            }
        });
    }
}

/// Resumes background media if it was automatically paused when dictation started.
pub fn resume_media_after_dictation() {
    #[cfg(target_os = "macos")]
    {
        if !WAS_MEDIA_PAUSED_BY_DICTATION.swap(false, Ordering::SeqCst) {
            return;
        }
        std::thread::spawn(|| {
            if is_macos_process_running("Spotify") {
                if run_osascript("SpotifyDictResume", r#"tell application "Spotify" to play"#).is_some() {
                    return;
                }
            }
            if is_macos_process_running("Music") {
                if run_osascript("MusicDictResume", r#"tell application "Music" to play"#).is_some() {
                    return;
                }
            }
            for (label, app_name, is_safari) in &[
                ("BraveDictResume", "Brave Browser", false),
                ("ChromeDictResume", "Google Chrome", false),
                ("SafariDictResume", "Safari", true),
            ] {
                if !is_macos_process_running(app_name) {
                    continue;
                }
                let script = if *is_safari {
                    r#"tell application "Safari"
                        repeat with w in windows
                            repeat with t in tabs of w
                                if URL of t contains "youtube.com" then
                                    do JavaScript "if (window.__voxquest_paused_by_dictation) { var v = document.querySelector('video'); if (v) v.play(); window.__voxquest_paused_by_dictation = false; }" in t
                                    return "RESUMED"
                                end if
                            end repeat
                        end repeat
                    end tell
                    return """#.to_string()
                } else {
                    format!(
                        r#"tell application "{}"
                            repeat with w in windows
                                repeat with t in tabs of w
                                    if URL of t contains "youtube.com" then
                                        execute t javascript "if (window.__voxquest_paused_by_dictation) {{ var v = document.querySelector('video'); if (v) v.play(); window.__voxquest_paused_by_dictation = false; }}"
                                        return "RESUMED"
                                    end if
                                end repeat
                            end repeat
                        end tell
                        return """#,
                        app_name
                    )
                };
                if let Some(res) = run_osascript(label, &script) {
                    if res.contains("RESUMED") {
                        return;
                    }
                }
            }
            // Fallback: resume via native macOS Play/Pause media key
            send_macos_media_key(16);
        });
    }
}

#[tauri::command]
pub fn get_now_playing_cmd(app: AppHandle) -> Option<NowPlayingInfo> {
    spawn_now_playing_probe(Some(app));
    NOW_PLAYING_INFO.lock().ok().and_then(|g| g.clone())
}

/// Zero-overhead CoreAudio hardware check: true ONLY when audio is actively flowing
/// through the default output device (no stale software flag).
#[cfg(target_os = "macos")]
fn is_coreaudio_output_running() -> bool {
    #[repr(C)]
    struct AudioObjectPropertyAddress {
        m_selector: u32,
        m_scope: u32,
        m_element: u32,
    }

    #[link(name = "CoreAudio", kind = "framework")]
    extern "C" {
        fn AudioObjectGetPropertyData(
            in_object_id: u32,
            in_address: *const AudioObjectPropertyAddress,
            in_qualifier_data_size: u32,
            in_qualifier_data: *const std::ffi::c_void,
            io_data_size: *mut u32,
            out_data: *mut std::ffi::c_void,
        ) -> i32;
    }

    const K_AUDIO_OBJECT_SYSTEM_OBJECT: u32 = 1;
    const K_AUDIO_HARDWARE_PROP_DEFAULT_OUTPUT: u32 = 0x644F_7574; // 'dOut'
    const K_AUDIO_DEVICE_PROP_IS_RUNNING_SOMEWHERE: u32 = 0x676F_6E65; // 'gone'
    const K_AUDIO_OBJECT_PROP_SCOPE_GLOBAL: u32 = 0x676C_6F62; // 'glob'
    const K_AUDIO_OBJECT_PROP_ELEMENT_MAIN: u32 = 0;

    unsafe {
        let mut device_id: u32 = 0;
        let mut size = std::mem::size_of::<u32>() as u32;
        let addr = AudioObjectPropertyAddress {
            m_selector: K_AUDIO_HARDWARE_PROP_DEFAULT_OUTPUT,
            m_scope: K_AUDIO_OBJECT_PROP_SCOPE_GLOBAL,
            m_element: K_AUDIO_OBJECT_PROP_ELEMENT_MAIN,
        };
        let status = AudioObjectGetPropertyData(
            K_AUDIO_OBJECT_SYSTEM_OBJECT,
            &addr,
            0,
            std::ptr::null(),
            &mut size,
            (&mut device_id as *mut u32).cast(),
        );
        if status != 0 || device_id == 0 {
            return false;
        }

        let mut is_running: u32 = 0;
        let mut run_size = std::mem::size_of::<u32>() as u32;
        let run_addr = AudioObjectPropertyAddress {
            m_selector: K_AUDIO_DEVICE_PROP_IS_RUNNING_SOMEWHERE,
            m_scope: K_AUDIO_OBJECT_PROP_SCOPE_GLOBAL,
            m_element: K_AUDIO_OBJECT_PROP_ELEMENT_MAIN,
        };
        let run_status = AudioObjectGetPropertyData(
            device_id,
            &run_addr,
            0,
            std::ptr::null(),
            &mut run_size,
            (&mut is_running as *mut u32).cast(),
        );
        run_status == 0 && is_running != 0
    }
}

#[cfg(not(target_os = "macos"))]
fn is_coreaudio_output_running() -> bool {
    false
}

/// Zero-overhead CoreAudio check: returns true ONLY if ANY app (YouTube, Instagram, Spotify,
/// Apple Music, etc.) is actively playing audio through the default output device right now.
#[tauri::command]
pub fn is_system_audio_playing(app: AppHandle) -> bool {
    spawn_now_playing_probe(Some(app));
    is_coreaudio_output_running()
}

#[tauri::command]
pub fn set_now_playing_cmd(app: AppHandle, info: Option<NowPlayingInfo>) -> Result<(), String> {
    if let Ok(mut g) = NOW_PLAYING_INFO.lock() {
        *g = info.clone();
    }
    let _ = app.emit("now-playing-changed", &info);
    if let Some(w) = app.get_webview_window("floating-indicator") {
        let _ = w.emit("now-playing-changed", &info);
    }
    Ok(())
}

#[tauri::command]
pub fn media_control_cmd(app: AppHandle, action: String) -> Result<String, String> {
    match action.as_str() {
        "youtube_music" => {
            let _ = std::process::Command::new("open").arg("https://music.youtube.com").spawn();
            Ok("Opened YouTube Music".to_string())
        }
        "spotify" => {
            let _ = std::process::Command::new("open").arg("https://open.spotify.com").spawn();
            Ok("Opened Spotify".to_string())
        }
        "apple_music" => {
            let _ = std::process::Command::new("open").arg("music://").spawn();
            Ok("Opened Apple Music".to_string())
        }
        "playpause" | "play_pause" => {
            let mut updated_info: Option<NowPlayingInfo> = None;
            if let Ok(mut g) = NOW_PLAYING_INFO.lock() {
                if let Some(ref mut curr) = *g {
                    curr.is_playing = !curr.is_playing;
                    updated_info = Some(curr.clone());
                } else {
                    let new_info = NowPlayingInfo {
                        is_playing: true,
                        title: "Lo-Fi Focus Stream".to_string(),
                        source: "YouTube".to_string(),
                        artist: None,
                        artwork_url: None,
                        position_secs: None,
                        duration_secs: None,
                    };
                    *g = Some(new_info.clone());
                    updated_info = Some(new_info);
                }
            }
            if let Some(ref inf) = updated_info {
                let _ = app.emit("now-playing-changed", inf);
                if let Some(w) = app.get_webview_window("floating-indicator") {
                    let _ = w.emit("now-playing-changed", inf);
                }
            }

            #[cfg(target_os = "macos")]
            {
                std::thread::spawn(|| {
                    if is_macos_process_running("Spotify") {
                        if run_osascript("SpotifyPP", r#"tell application "Spotify" to playpause"#).is_some() {
                            return;
                        }
                    }
                    if is_macos_process_running("Music") {
                        if run_osascript("MusicPP", r#"tell application "Music" to playpause"#).is_some() {
                            return;
                        }
                    }
                    if is_macos_process_running("Brave Browser") {
                        let ok = run_osascript(
                            "BravePP",
                            r#"tell application "Brave Browser"
                                repeat with w in windows
                                    repeat with t in tabs of w
                                        if URL of t contains "youtube.com" then
                                            execute t javascript "var v = document.querySelector('video'); if (v) { v.paused ? v.play() : v.pause(); }"
                                            return "OK"
                                        end if
                                    end repeat
                                end repeat
                            end tell"#,
                        ).is_some();
                        if ok {
                            return;
                        }
                    }
                    if is_macos_process_running("Google Chrome") {
                        let ok = run_osascript(
                            "ChromePP",
                            r#"tell application "Google Chrome"
                                repeat with w in windows
                                    repeat with t in tabs of w
                                        if URL of t contains "youtube.com" then
                                            execute t javascript "var v = document.querySelector('video'); if (v) { v.paused ? v.play() : v.pause(); }"
                                            return "OK"
                                        end if
                                    end repeat
                                end repeat
                            end tell"#,
                        ).is_some();
                        if ok {
                            return;
                        }
                    }
                    if is_macos_process_running("Safari") {
                        let ok = run_osascript(
                            "SafariPP",
                            r#"tell application "Safari"
                                repeat with w in windows
                                    repeat with t in tabs of w
                                        if URL of t contains "youtube.com" then
                                            do JavaScript "var v = document.querySelector('video'); if (v) { v.paused ? v.play() : v.pause(); }" in t
                                            return "OK"
                                        end if
                                    end repeat
                                end repeat
                            end tell"#,
                        ).is_some();
                        if ok {
                            return;
                        }
                    }
                    // Reliable fallback: send native macOS Play/Pause media key (works even when Brave blocks JS-AppleScript)
                    send_macos_media_key(16);
                });
            }
            Ok("Toggled playback".to_string())
        }
        "next" => {
            #[cfg(target_os = "macos")]
            {
                std::thread::spawn(|| {
                    if is_macos_process_running("Spotify") {
                        if run_osascript("SpotifyNext", r#"tell application "Spotify" to next track"#).is_some() {
                            return;
                        }
                    }
                    if is_macos_process_running("Music") {
                        if run_osascript("MusicNext", r#"tell application "Music" to next track"#).is_some() {
                            return;
                        }
                    }
                    if is_macos_process_running("Brave Browser") {
                        let ok = run_osascript(
                            "BraveNext",
                            r#"tell application "Brave Browser"
                                repeat with w in windows
                                    repeat with t in tabs of w
                                        if URL of t contains "youtube.com" then
                                            execute t javascript "var btn = document.querySelector('.ytp-next-button') || document.querySelector('video'); if (btn) btn.click();"
                                            return "OK"
                                        end if
                                    end repeat
                                end repeat
                            end tell"#,
                        ).is_some();
                        if ok {
                            return;
                        }
                    }
                    if is_macos_process_running("Google Chrome") {
                        let ok = run_osascript(
                            "ChromeNext",
                            r#"tell application "Google Chrome"
                                repeat with w in windows
                                    repeat with t in tabs of w
                                        if URL of t contains "youtube.com" then
                                            execute t javascript "var btn = document.querySelector('.ytp-next-button') || document.querySelector('video'); if (btn) btn.click();"
                                            return "OK"
                                        end if
                                    end repeat
                                end repeat
                            end tell"#,
                        ).is_some();
                        if ok {
                            return;
                        }
                    }
                    if is_macos_process_running("Safari") {
                        let ok = run_osascript(
                            "SafariNext",
                            r#"tell application "Safari"
                                repeat with w in windows
                                    repeat with t in tabs of w
                                        if URL of t contains "youtube.com" then
                                            do JavaScript "var btn = document.querySelector('.ytp-next-button') || document.querySelector('video'); if (btn) btn.click();" in t
                                            return "OK"
                                        end if
                                    end repeat
                                end repeat
                            end tell"#,
                        ).is_some();
                        if ok {
                            return;
                        }
                    }
                    send_macos_media_key(17);
                });
            }
            Ok("Next track".to_string())
        }
        "previous" => {
            #[cfg(target_os = "macos")]
            {
                std::thread::spawn(|| {
                    if is_macos_process_running("Spotify") {
                        if run_osascript("SpotifyPrev", r#"tell application "Spotify" to previous track"#).is_some() {
                            return;
                        }
                    }
                    if is_macos_process_running("Music") {
                        if run_osascript("MusicPrev", r#"tell application "Music" to previous track"#).is_some() {
                            return;
                        }
                    }
                    if is_macos_process_running("Brave Browser") {
                        let ok = run_osascript(
                            "BravePrev",
                            r#"tell application "Brave Browser"
                                repeat with w in windows
                                    repeat with t in tabs of w
                                        if URL of t contains "youtube.com" then
                                            execute t javascript "var v = document.querySelector('video'); if (v) { if (v.currentTime > 3) { v.currentTime = 0; } else { var btn = document.querySelector('.ytp-prev-button'); if (btn) btn.click(); } }"
                                            return "OK"
                                        end if
                                    end repeat
                                end repeat
                            end tell"#,
                        ).is_some();
                        if ok {
                            return;
                        }
                    }
                    if is_macos_process_running("Google Chrome") {
                        let ok = run_osascript(
                            "ChromePrev",
                            r#"tell application "Google Chrome"
                                repeat with w in windows
                                    repeat with t in tabs of w
                                        if URL of t contains "youtube.com" then
                                            execute t javascript "var v = document.querySelector('video'); if (v) { if (v.currentTime > 3) { v.currentTime = 0; } else { var btn = document.querySelector('.ytp-prev-button'); if (btn) btn.click(); } }"
                                            return "OK"
                                        end if
                                    end repeat
                                end repeat
                            end tell"#,
                        ).is_some();
                        if ok {
                            return;
                        }
                    }
                    if is_macos_process_running("Safari") {
                        let ok = run_osascript(
                            "SafariPrev",
                            r#"tell application "Safari"
                                repeat with w in windows
                                    repeat with t in tabs of w
                                        if URL of t contains "youtube.com" then
                                            do JavaScript "var v = document.querySelector('video'); if (v) { if (v.currentTime > 3) { v.currentTime = 0; } else { var btn = document.querySelector('.ytp-prev-button'); if (btn) btn.click(); } }" in t
                                            return "OK"
                                        end if
                                    end repeat
                                end repeat
                            end tell"#,
                        ).is_some();
                        if ok {
                            return;
                        }
                    }
                    send_macos_media_key(18);
                });
            }
            Ok("Previous track".to_string())
        }
        "mute" => {
            #[cfg(target_os = "macos")]
            {
                let script = "set volume output muted not (output muted of (get volume settings))";
                let _ = std::process::Command::new("osascript").arg("-e").arg(script).spawn();
            }
            Ok("Toggled system mute".to_string())
        }
        "lofi" | "play" => {
            let info = NowPlayingInfo {
                is_playing: true,
                title: "Lo-Fi Coding & Focus Live".to_string(),
                source: "YouTube".to_string(),
                artist: None,
                artwork_url: None,
                position_secs: None,
                duration_secs: None,
            };
            if let Ok(mut g) = NOW_PLAYING_INFO.lock() {
                *g = Some(info.clone());
            }
            let _ = app.emit("now-playing-changed", &info);
            if let Some(w) = app.get_webview_window("floating-indicator") {
                let _ = w.emit("now-playing-changed", &info);
            }

            let play_url = resolve_youtube_autoplay_url("lofi coding music live");
            let _ = std::process::Command::new("open")
                .arg(&play_url)
                .spawn();
            Ok("Playing Lo-Fi on YouTube".to_string())
        }
        _ => {
            let _ = std::process::Command::new("open").arg("https://www.youtube.com").spawn();
            Ok("Opened YouTube".to_string())
        }
    }
}

pub fn resolve_youtube_autoplay_url(query: &str) -> String {
    let clean = query.trim();
    let encoded = clean.replace(' ', "+");
    let search_url = format!("https://www.youtube.com/results?search_query={}", encoded);

    // Fast HTTP lookup to resolve the top video ID for direct autoplay without landing on search index
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_millis(1500))
        .user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
        .build();

    if let Ok(c) = client {
        if let Ok(resp) = c.get(&search_url).send() {
            if let Ok(text) = resp.text() {
                let pattern = "/watch?v=";
                let mut start_idx = 0;
                while let Some(pos) = text[start_idx..].find(pattern) {
                    let full_pos = start_idx + pos + pattern.len();
                    if full_pos + 11 <= text.len() {
                        let candidate = &text[full_pos..full_pos + 11];
                        if candidate.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_') {
                            return format!("https://www.youtube.com/watch?v={}&autoplay=1", candidate);
                        }
                    }
                    start_idx = full_pos;
                    if start_idx >= text.len() {
                        break;
                    }
                }
            }
        }
    }

    search_url
}

fn safe_spawn_open(url: &str) {
    if cfg!(test) || std::env::var("VOXQUEST_SUPPRESS_AUTO_OPEN").is_ok() {
        return;
    }
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open").arg(url).spawn();
    #[cfg(target_os = "windows")]
    let _ = std::process::Command::new("cmd").args(["/C", "start", "", url]).spawn();
    #[cfg(target_os = "linux")]
    let _ = std::process::Command::new("xdg-open").arg(url).spawn();
}

pub fn play_music_internal(query: Option<String>, service: Option<String>) -> Result<(String, NowPlayingInfo), String> {
    let chosen_service = service.unwrap_or_else(|| "youtube".to_string()).to_lowercase();

    if let Some(q) = query {
        let q_clean = q.trim();
        if !q_clean.is_empty() {
            if q_clean.starts_with("http://") || q_clean.starts_with("https://") || q_clean.starts_with("spotify:") {
                let stream_url = if (q_clean.contains("youtube.com/watch") || q_clean.contains("youtu.be/")) && !q_clean.contains("autoplay=") {
                    if q_clean.contains('?') {
                        format!("{}&autoplay=1", q_clean)
                    } else {
                        format!("{}?autoplay=1", q_clean)
                    }
                } else {
                    q_clean.to_string()
                };
                safe_spawn_open(&stream_url);
                let info = NowPlayingInfo {
                    is_playing: true,
                    title: "Audio Stream".to_string(),
                    source: "Stream".to_string(),
                    artist: None,
                    artwork_url: extract_youtube_video_id(&stream_url)
                        .map(|id| format!("https://img.youtube.com/vi/{}/mqdefault.jpg", id)),
                    position_secs: None,
                    duration_secs: None,
                };
                return Ok(("Opened stream link".to_string(), info));
            }

            let encoded = q_clean.replace(' ', "+");
            let encoded_url: String = q_clean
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
                .collect();

            let (url, app_label) = match chosen_service.as_str() {
                "spotify" => {
                    safe_spawn_open(&format!("spotify:search:{}", encoded_url));
                    (format!("https://open.spotify.com/search/{}", encoded_url), "Spotify")
                }
                "apple_music" | "apple" => {
                    (format!("https://music.apple.com/search?term={}", encoded_url), "Apple Music")
                }
                "youtube_music" => {
                    (format!("https://music.youtube.com/search?q={}", encoded), "YouTube Music")
                }
                _ => {
                    let play_url = resolve_youtube_autoplay_url(q_clean);
                    (play_url, "YouTube")
                }
            };

            safe_spawn_open(&url);
            let info = NowPlayingInfo {
                is_playing: true,
                title: q_clean.to_string(),
                source: app_label.to_string(),
                artist: None,
                artwork_url: extract_youtube_video_id(&url)
                    .map(|id| format!("https://img.youtube.com/vi/{}/mqdefault.jpg", id)),
                position_secs: None,
                duration_secs: None,
            };
            return Ok((format!("Playing \"{}\" on {}", q_clean, app_label), info));
        }
    }

    let default_url = match chosen_service.as_str() {
        "spotify" => "https://open.spotify.com".to_string(),
        "apple_music" | "apple" => "https://music.apple.com".to_string(),
        "youtube_music" => "https://music.youtube.com".to_string(),
        _ => resolve_youtube_autoplay_url("lofi coding music live"),
    };
    safe_spawn_open(&default_url);
    let info = NowPlayingInfo {
        is_playing: true,
        title: "Flow Audio".to_string(),
        source: "YouTube".to_string(),
        artist: None,
        artwork_url: extract_youtube_video_id(&default_url)
            .map(|id| format!("https://img.youtube.com/vi/{}/mqdefault.jpg", id)),
        position_secs: None,
        duration_secs: None,
    };
    Ok(("Playing flow audio".to_string(), info))
}

#[tauri::command]
pub fn play_music_cmd(app: AppHandle, query: Option<String>, service: Option<String>) -> Result<String, String> {
    let (msg, info) = play_music_internal(query, service)?;
    if let Ok(mut g) = NOW_PLAYING_INFO.lock() {
        *g = Some(info.clone());
    }
    let _ = app.emit("now-playing-changed", &Some(info.clone()));
    if let Some(w) = app.get_webview_window("floating-indicator") {
        let _ = w.emit("now-playing-changed", &Some(info));
    }
    Ok(msg)
}

#[tauri::command]
pub fn seek_media_cmd(app: AppHandle, position_secs: f64) -> Result<(), String> {
    let target = position_secs.max(0.0);
    let mut updated: Option<NowPlayingInfo> = None;
    if let Ok(mut g) = NOW_PLAYING_INFO.lock() {
        if let Some(ref mut info) = *g {
            let clamped = info
                .duration_secs
                .map(|d| target.min(d))
                .unwrap_or(target);
            info.position_secs = Some(clamped);
            updated = Some(info.clone());
        }
    }
    if let Some(ref info) = updated {
        let _ = app.emit("now-playing-changed", info);
        if let Some(w) = app.get_webview_window("floating-indicator") {
            let _ = w.emit("now-playing-changed", info);
        }
        if let Some(w) = app.get_webview_window("desktop-companion") {
            let _ = w.emit("now-playing-changed", info);
        }
    }

    #[cfg(target_os = "macos")]
    {
        let secs = target.round() as i64;
        std::thread::spawn(move || {
            if is_macos_process_running("Spotify") {
                let script = format!(
                    r#"tell application "Spotify" to if player state is playing or player state is paused then set player position to {}"#,
                    secs
                );
                let _ = run_osascript("SpotifySeek", &script);
                return;
            }
            if is_macos_process_running("Music") {
                let script = format!(
                    r#"tell application "Music" to if player state is playing or player state is paused then set player position to {}"#,
                    secs
                );
                let _ = run_osascript("MusicSeek", &script);
                return;
            }
            if is_macos_process_running("Brave Browser") {
                let script = format!(
                    r#"tell application "Brave Browser"
                        repeat with w in windows
                            repeat with t in tabs of w
                                if URL of t contains "youtube.com/watch" or URL of t contains "music.youtube.com" then
                                    execute t javascript "var v = document.querySelector('video'); if (v) v.currentTime = {};"
                                    return
                                end if
                            end repeat
                        end repeat
                    end tell"#,
                    secs
                );
                let _ = run_osascript("BraveSeek", &script);
                return;
            }
            if is_macos_process_running("Google Chrome") {
                let script = format!(
                    r#"tell application "Google Chrome"
                        repeat with w in windows
                            repeat with t in tabs of w
                                if URL of t contains "youtube.com/watch" or URL of t contains "music.youtube.com" then
                                    execute t javascript "var v = document.querySelector('video'); if (v) v.currentTime = {};"
                                    return
                                end if
                            end repeat
                        end repeat
                    end tell"#,
                    secs
                );
                let _ = run_osascript("ChromeSeek", &script);
                return;
            }
            if is_macos_process_running("Safari") {
                let script = format!(
                    r#"tell application "Safari"
                        repeat with w in windows
                            repeat with t in tabs of w
                                if URL of t contains "youtube.com/watch" or URL of t contains "music.youtube.com" then
                                    do JavaScript "var v = document.querySelector('video'); if (v) v.currentTime = {};" in t
                                    return
                                end if
                            end repeat
                        end repeat
                    end tell"#,
                    secs
                );
                let _ = run_osascript("SafariSeek", &script);
            }
        });
    }

    Ok(())
}

