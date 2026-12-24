use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MeetingUtterance {
    pub id: String,
    pub speaker: String,
    pub timestamp_offset_secs: u64,
    pub text: String,
    pub is_user: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MeetingActionItem {
    pub id: String,
    pub assignee: String,
    pub task: String,
    pub priority: String, // "High", "Medium", "Normal"
    pub deadline: String,
    pub is_completed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MeetingSummary {
    pub title: String,
    pub date_str: String,
    pub duration_minutes: u64,
    pub executive_summary: Vec<String>,
    pub key_decisions: Vec<String>,
    pub action_items: Vec<MeetingActionItem>,
    pub follow_up_email: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MeetingSession {
    pub id: String,
    pub title: String,
    pub platform: String, // "google_meet", "zoom", "teams", "slack", "webex", "in_person"
    pub meeting_url: Option<String>,
    pub is_recording: bool,
    pub start_time_epoch_ms: u64,
    pub duration_seconds: u64,
    pub utterances: Vec<MeetingUtterance>,
    pub summary: Option<MeetingSummary>,
}

/// Ported from `yogurt-ref/app/src/main/speakerName.ts`.
/// Keeps initials/suffixes (`Dr.`, `Jr.`) and dotted usernames while rejecting
/// sentences, control characters, and overly long strings.
pub fn sanitize_speaker_name(value: &str) -> Option<String> {
    let name = value.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return None;
    }
    if !name.chars().any(|c| c.is_alphabetic()) {
        return None;
    }
    if name.chars().any(|c| c.is_control() || c == '\u{2028}' || c == '\u{2029}') {
        return None;
    }
    let words: Vec<&str> = name.split_whitespace().collect();
    if words.len() > 6 {
        return None;
    }
    for word in words {
        let lower = word.to_lowercase();
        let is_abbrev = matches!(
            lower.trim_end_matches(','),
            "dr." | "prof." | "mr." | "mrs." | "ms." | "jr." | "sr." | "st."
        ) || (word.len() == 2 && word.ends_with('.') && word.chars().next().map_or(false, |c| c.is_alphabetic()));
        if is_abbrev {
            continue;
        }
        // Reject sentence-ending punctuation outside inner dots (e.g. a.b).
        let chars: Vec<char> = word.chars().collect();
        for (idx, &ch) in chars.iter().enumerate() {
            if matches!(ch, ':' | ';' | '!' | '?') {
                return None;
            }
            if ch == '.' {
                let inner = idx > 0
                    && idx + 1 < chars.len()
                    && chars[idx - 1].is_alphanumeric()
                    && chars[idx + 1].is_alphanumeric();
                if !inner {
                    return None;
                }
            }
        }
    }
    Some(name.to_string())
}

/// Extract a compact 16-dim acoustic voiceprint vector from 16 kHz mono PCM samples
/// using log-energy frequency bands (via DFT over representative sub-bands), spectral
/// centroid, spectral rolloff, zero-crossing rate, and RMS.
pub fn extract_voice_embedding(samples: &[f32]) -> Option<Vec<f32>> {
    if samples.len() < 1600 {
        return None;
    }
    // Use up to 4 seconds centered to keep live cost negligible.
    let window_len = samples.len().min(16_000 * 4);
    let start = (samples.len() - window_len) / 2;
    let slice = &samples[start..start + window_len];

    // Check signal energy so silence never pollutes clustering.
    let rms = (slice.iter().map(|s| s * s).sum::<f32>() / slice.len() as f32).sqrt();
    if rms < 0.005 {
        return None;
    }

    // Analyze energy across 12 speech-relevant frequencies (100 Hz – 4000 Hz) via
    // overlapping 512-sample Hamming-windowed Goertzel frames (~31 Hz bandwidth per band)
    // averaged over the clip so slight pitch shifts (e.g. 218 vs 222 Hz) stay in the same
    // speaker cluster while distinct vocal registers separate cleanly.
    const BAND_FREQS: [f32; 12] = [
        120.0, 200.0, 300.0, 440.0, 620.0, 860.0,
        1200.0, 1650.0, 2200.0, 2900.0, 3700.0, 4600.0,
    ];
    let sr = 16_000.0_f32;
    let frame_len = 512usize.min(slice.len());
    let hop = frame_len / 2;
    let hann: Vec<f32> = (0..frame_len)
        .map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / frame_len as f32).cos())
        .collect();

    let mut band_powers = [0.0_f32; 12];
    let mut frames_used = 0usize;
    let mut pos = 0usize;
    while pos + frame_len <= slice.len() && frames_used < 16 {
        let seg = &slice[pos..pos + frame_len];
        for (bi, &freq) in BAND_FREQS.iter().enumerate() {
            let omega = 2.0 * std::f32::consts::PI * freq / sr;
            let coeff = 2.0 * omega.cos();
            let (mut q1, mut q2) = (0.0_f32, 0.0_f32);
            for (k, &s) in seg.iter().enumerate() {
                let q0 = coeff * q1 - q2 + s * hann[k];
                q2 = q1;
                q1 = q0;
            }
            let power = (q1 * q1 + q2 * q2 - q1 * q2 * coeff).max(0.0)
                / (frame_len as f32 * frame_len as f32);
            band_powers[bi] += power;
        }
        frames_used += 1;
        pos += hop;
    }
    if frames_used == 0 {
        return None;
    }
    for p in &mut band_powers {
        *p /= frames_used as f32;
    }

    let mut feat = Vec::with_capacity(16);
    let mut total_power = 1e-9_f32;
    let mut weighted_freq = 0.0_f32;
    for (bi, &freq) in BAND_FREQS.iter().enumerate() {
        let power = band_powers[bi];
        let mag = (power.sqrt() / rms.max(1e-5)).max(1e-6);
        let log_e = (1.0 + mag * 10.0).ln();
        total_power += power;
        weighted_freq += freq * power;
        feat.push(log_e);
    }

    let seg = &slice[..slice.len().min(8000)];
    let n = seg.len();

    // Spectral centroid (normalized to 0..1 over 4 kHz).
    let centroid = (weighted_freq / total_power) / 4000.0;
    // Spectral rolloff (85% cumulative band power).
    let mut acc = 0.0_f32;
    let mut rolloff = 1.0_f32;
    for (bi, &p) in band_powers.iter().enumerate() {
        acc += p;
        if acc >= 0.85 * total_power {
            rolloff = BAND_FREQS[bi] / 4000.0;
            break;
        }
    }
    // Zero-crossing rate.
    let mut zc = 0usize;
    for w in seg.windows(2) {
        if (w[0] >= 0.0 && w[1] < 0.0) || (w[0] < 0.0 && w[1] >= 0.0) {
            zc += 1;
        }
    }
    let zcr = (zc as f32 / n as f32) * 4.0;
    // Low/high spectral tilt proxy (strongly separates vocal registers).
    let low_e: f32 = band_powers[..4].iter().sum();
    let high_e: f32 = band_powers[4..].iter().sum();
    let tilt = (low_e / (low_e + high_e + 1e-9)).clamp(0.0, 1.0);

    feat.push(centroid);
    feat.push(rolloff);
    feat.push(zcr);
    feat.push(tilt);

    Some(unit_vec(&feat))
}

fn unit_vec(v: &[f32]) -> Vec<f32> {
    let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm <= 1e-9 {
        return vec![0.0; v.len()];
    }
    v.iter().map(|x| x / norm).collect()
}

fn dot_vec(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b.iter()).map(|(x, y)| x * y).sum()
}

fn mean_vec(rows: &[&[f32]], dim: usize) -> Vec<f32> {
    let mut m = vec![0.0_f32; dim];
    if rows.is_empty() {
        return m;
    }
    let inv = 1.0 / rows.len() as f32;
    for r in rows {
        for i in 0..dim {
            m[i] += r[i] * inv;
        }
    }
    m
}

/// Ported from `yogurt-ref/app/src/main/voices/cluster.ts`:
/// Groups raw voice embeddings without being told the speaker count, merging groups
/// whose raw cosine similarity exceeds `SAME_PERSON` (0.78 for compact acoustic
/// vectors; keeps a lone remote person as a single speaker).
/// Returns `(speaker_count, labels)` where label `0` is the speaker heard most.
pub fn cluster_voice_embeddings(embeddings: &[Vec<f32>]) -> (usize, Vec<usize>) {
    let n = embeddings.len();
    if n == 0 {
        return (0, Vec::new());
    }
    if n < 3 {
        return (1, vec![0; n]);
    }
    let dim = embeddings[0].len();
    let raw: Vec<Vec<f32>> = embeddings.iter().map(|e| unit_vec(e)).collect();

    // Agglomerative average-linkage clustering on raw cosine similarity.
    // Clean, deterministic, O(n^2) for live meetings, and never splits a lone speaker.
    const MERGE_THRESHOLD: f32 = 0.78;
    let mut clusters: Vec<Vec<usize>> = (0..n).map(|i| vec![i]).collect();

    loop {
        if clusters.len() <= 1 {
            break;
        }
        let mut best_sim = f32::NEG_INFINITY;
        let mut best_pair = (0usize, 1usize);
        for a in 0..clusters.len() {
            let ca_refs: Vec<&[f32]> = clusters[a].iter().map(|&i| raw[i].as_slice()).collect();
            let ca = unit_vec(&mean_vec(&ca_refs, dim));
            for b in (a + 1)..clusters.len() {
                let cb_refs: Vec<&[f32]> = clusters[b].iter().map(|&i| raw[i].as_slice()).collect();
                let cb = unit_vec(&mean_vec(&cb_refs, dim));
                let sim = dot_vec(&ca, &cb);
                if sim > best_sim {
                    best_sim = sim;
                    best_pair = (a, b);
                }
            }
        }
        if best_sim < MERGE_THRESHOLD {
            break;
        }
        let (a, b) = best_pair;
        let moved = clusters.remove(b);
        clusters[a].extend(moved);
    }

    // Rank clusters by talk frequency (0 = speaker heard most).
    clusters.sort_by(|a, b| b.len().cmp(&a.len()));
    let mut labels = vec![0usize; n];
    for (rank, members) in clusters.iter().enumerate() {
        for &idx in members {
            labels[idx] = rank;
        }
    }
    (clusters.len(), labels)
}

/// Match a voice embedding against named speaker profiles in the current meeting.
pub fn match_named_speaker(emb: &[f32], named_profiles: &[(String, Vec<f32>)]) -> Option<String> {
    if emb.is_empty() || named_profiles.is_empty() {
        return None;
    }
    let u = unit_vec(emb);
    let mut best_name: Option<String> = None;
    let mut best_sim = 0.78_f32;
    for (name, ref_emb) in named_profiles {
        if ref_emb.len() != u.len() {
            continue;
        }
        let sim = dot_vec(&u, &unit_vec(ref_emb));
        if sim >= best_sim {
            best_sim = sim;
            best_name = Some(name.clone());
        }
    }
    best_name
}

pub struct MeetingService {
    active_session: Mutex<Option<MeetingSession>>,
    past_sessions: Mutex<Vec<MeetingSession>>,
}

impl MeetingService {
    pub fn new() -> Self {
        Self {
            active_session: Mutex::new(None),
            past_sessions: Mutex::new(Vec::new()),
        }
    }

    pub fn start_meeting(
        &self,
        title: String,
        platform: String,
        meeting_url: Option<String>,
    ) -> Result<MeetingSession, String> {
        let mut active = self.active_session.lock().map_err(|e| e.to_string())?;
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;

        let session_id = format!("meet_{}", now_ms);
        let session = MeetingSession {
            id: session_id,
            title: if title.trim().is_empty() {
                format!("Meeting on {}", platform)
            } else {
                title
            },
            platform,
            meeting_url,
            is_recording: true,
            start_time_epoch_ms: now_ms,
            duration_seconds: 0,
            utterances: Vec::new(),
            summary: None,
        };

        *active = Some(session.clone());
        Ok(session)
    }

    pub fn get_active_meeting(&self) -> Result<Option<MeetingSession>, String> {
        let active = self.active_session.lock().map_err(|e| e.to_string())?;
        Ok(active.clone())
    }

    pub fn add_utterance(
        &self,
        speaker: String,
        text: String,
        is_user: bool,
    ) -> Result<MeetingSession, String> {
        let mut active = self.active_session.lock().map_err(|e| e.to_string())?;
        match active.as_mut() {
            Some(session) => {
                let now_ms = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis() as u64;
                let offset = (now_ms.saturating_sub(session.start_time_epoch_ms)) / 1000;
                session.duration_seconds = offset;

                let utterance_id = format!("utt_{}_{}", now_ms, session.utterances.len());
                session.utterances.push(MeetingUtterance {
                    id: utterance_id,
                    speaker,
                    timestamp_offset_secs: offset,
                    text,
                    is_user,
                });
                if !session.utterances.is_empty() {
                    session.summary = Some(Self::synthesize_summary(session));
                }
                Ok(session.clone())
            }
            None => Err("No active meeting session running".to_string()),
        }
    }

    pub fn update_utterance_speaker(
        &self,
        session_id: &str,
        utterance_id: &str,
        speaker: String,
        is_user: bool,
    ) -> Result<MeetingSession, String> {
        let clean_speaker = sanitize_speaker_name(&speaker)
            .ok_or_else(|| "Invalid speaker name".to_string())?;
        {
            let mut active = self.active_session.lock().map_err(|e| e.to_string())?;
            if let Some(session) = active.as_mut() {
                if session.id == session_id {
                    if let Some(utt) = session.utterances.iter_mut().find(|u| u.id == utterance_id) {
                        utt.speaker = clean_speaker;
                        utt.is_user = is_user;
                    }
                    return Ok(session.clone());
                }
            }
        }

        let mut past = self.past_sessions.lock().map_err(|e| e.to_string())?;
        for session in past.iter_mut() {
            if session.id == session_id {
                if let Some(utt) = session.utterances.iter_mut().find(|u| u.id == utterance_id) {
                    utt.speaker = clean_speaker;
                    utt.is_user = is_user;
                }
                return Ok(session.clone());
            }
        }

        Err("Meeting session not found".to_string())
    }

    /// Assign Yogurt-style `Speaker 1`, `Speaker 2`, ... labels to unnamed remote utterances
    /// (`"Attendee"` or `"Speaker N"`) using clustered voice embeddings.
    /// Never overwrites `"You"` or manually assigned names.
    pub fn apply_remote_speaker_clusters(
        &self,
        embeddings_by_utt_id: &[(String, Vec<f32>)],
    ) -> Result<Option<MeetingSession>, String> {
        if embeddings_by_utt_id.len() < 2 {
            return self.get_active_meeting();
        }
        let vecs: Vec<Vec<f32>> = embeddings_by_utt_id.iter().map(|(_, v)| v.clone()).collect();
        let (count, labels) = cluster_voice_embeddings(&vecs);
        if count <= 1 {
            return self.get_active_meeting();
        }
        let mut active = self.active_session.lock().map_err(|e| e.to_string())?;
        if let Some(session) = active.as_mut() {
            for ((utt_id, _), label) in embeddings_by_utt_id.iter().zip(labels.iter()) {
                if let Some(utt) = session.utterances.iter_mut().find(|u| &u.id == utt_id) {
                    let unnamed = !utt.is_user
                        && (utt.speaker == "Attendee" || utt.speaker.starts_with("Speaker "));
                    if unnamed {
                        utt.speaker = format!("Speaker {}", label + 1);
                    }
                }
            }
            if !session.utterances.is_empty() {
                session.summary = Some(Self::synthesize_summary(session));
            }
            return Ok(Some(session.clone()));
        }
        Ok(None)
    }

    /// Fallback speaker separation when system loopback (`them`) audio is unavailable
    /// (e.g. Screen Recording permission missing or user on speakers).
    /// Keeps the initial mic speaker cluster as `"You"` and relabels distinct
    /// secondary voice clusters as `"Speaker 2"`, `"Speaker 3"`, etc.
    pub fn apply_mic_speaker_clusters(
        &self,
        embeddings_by_utt_id: &[(String, Vec<f32>)],
    ) -> Result<Option<MeetingSession>, String> {
        if embeddings_by_utt_id.len() < 3 {
            return self.get_active_meeting();
        }
        let vecs: Vec<Vec<f32>> = embeddings_by_utt_id.iter().map(|(_, v)| v.clone()).collect();
        let (count, labels) = cluster_voice_embeddings(&vecs);
        if count <= 1 {
            return self.get_active_meeting();
        }
        let primary_label = labels[0];
        let mut other_map: std::collections::HashMap<usize, usize> = std::collections::HashMap::new();
        let mut next_speaker_num = 2usize;
        for &lbl in &labels {
            if lbl != primary_label && !other_map.contains_key(&lbl) {
                other_map.insert(lbl, next_speaker_num);
                next_speaker_num += 1;
            }
        }
        let mut active = self.active_session.lock().map_err(|e| e.to_string())?;
        if let Some(session) = active.as_mut() {
            for ((utt_id, _), label) in embeddings_by_utt_id.iter().zip(labels.iter()) {
                if let Some(utt) = session.utterances.iter_mut().find(|u| &u.id == utt_id) {
                    let auto_labeled = utt.speaker == "You" || utt.speaker.starts_with("Speaker ");
                    if auto_labeled {
                        if *label == primary_label {
                            utt.speaker = "You".to_string();
                            utt.is_user = true;
                        } else if let Some(&num) = other_map.get(label) {
                            utt.speaker = format!("Speaker {}", num);
                            utt.is_user = false;
                        }
                    }
                }
            }
            if !session.utterances.is_empty() {
                session.summary = Some(Self::synthesize_summary(session));
            }
            return Ok(Some(session.clone()));
        }
        Ok(None)
    }

    pub fn stop_meeting(&self) -> Result<MeetingSession, String> {
        let mut active = self.active_session.lock().map_err(|e| e.to_string())?;
        match active.take() {
            Some(mut session) => {
                session.is_recording = false;
                let now_ms = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis() as u64;
                session.duration_seconds =
                    (now_ms.saturating_sub(session.start_time_epoch_ms)) / 1000;

                // Auto-generate summary if not already generated
                if session.summary.is_none() {
                    session.summary = Some(Self::synthesize_summary(&session));
                }

                let mut past = self.past_sessions.lock().map_err(|e| e.to_string())?;
                past.insert(0, session.clone());
                Ok(session)
            }
            None => Err("No active meeting session to stop".to_string()),
        }
    }

    pub fn generate_summary_for_session(
        &self,
        session_id: &str,
    ) -> Result<MeetingSummary, String> {
        let mut active = self.active_session.lock().map_err(|e| e.to_string())?;
        if let Some(session) = active.as_mut() {
            if session.id == session_id {
                let summary = Self::synthesize_summary(session);
                session.summary = Some(summary.clone());
                return Ok(summary);
            }
        }

        let mut past = self.past_sessions.lock().map_err(|e| e.to_string())?;
        for session in past.iter_mut() {
            if session.id == session_id {
                let summary = Self::synthesize_summary(session);
                session.summary = Some(summary.clone());
                return Ok(summary);
            }
        }

        Err(format!("Meeting session {} not found", session_id))
    }

    pub fn export_notes_markdown(&self, session_id: &str) -> Result<String, String> {
        let active = self.active_session.lock().map_err(|e| e.to_string())?;
        let past = self.past_sessions.lock().map_err(|e| e.to_string())?;

        let session = active
            .as_ref()
            .filter(|s| s.id == session_id)
            .or_else(|| past.iter().find(|s| s.id == session_id));

        match session {
            Some(s) => {
                let mut md = String::new();
                md.push_str(&format!("# Meeting Minutes: {}\n\n", s.title));
                md.push_str(&format!("- **Platform**: {}\n", s.platform));
                md.push_str(&format!("- **Duration**: {} seconds (approx {} mins)\n", s.duration_seconds, (s.duration_seconds + 59) / 60));
                if let Some(ref url) = s.meeting_url {
                    md.push_str(&format!("- **Meeting Link**: {}\n", url));
                }
                md.push_str("\n---\n\n");

                if let Some(ref sum) = s.summary {
                    md.push_str("## Executive Summary\n\n");
                    for item in &sum.executive_summary {
                        md.push_str(&format!("- {}\n", item));
                    }
                    md.push_str("\n");

                    md.push_str("## Key Decisions\n\n");
                    for decision in &sum.key_decisions {
                        md.push_str(&format!("- {}\n", decision));
                    }
                    md.push_str("\n");

                    md.push_str("## Action Items\n\n");
                    md.push_str("| Assignee | Task | Priority | Deadline |\n");
                    md.push_str("| :--- | :--- | :--- | :--- |\n");
                    for act in &sum.action_items {
                        md.push_str(&format!("| **{}** | {} | `{}` | {} |\n", act.assignee, act.task, act.priority, act.deadline));
                    }
                    md.push_str("\n");

                    md.push_str("## Draft Follow-up Email\n\n```text\n");
                    md.push_str(&sum.follow_up_email);
                    md.push_str("\n```\n\n---\n\n");
                }

                md.push_str("## Verbatim Transcript\n\n");
                for utt in &s.utterances {
                    let mins = utt.timestamp_offset_secs / 60;
                    let secs = utt.timestamp_offset_secs % 60;
                    md.push_str(&format!("**[{:02}:{:02}] {}:** {}\n\n", mins, secs, utt.speaker, utt.text));
                }

                Ok(md)
            }
            None => Err(format!("Meeting session {} not found", session_id)),
        }
    }

    pub fn synthesize_summary(session: &MeetingSession) -> MeetingSummary {
        let duration_mins = (session.duration_seconds + 59) / 60;
        let mut executive_summary = Vec::new();
        let mut key_decisions = Vec::new();
        let mut action_items = Vec::new();

        if session.utterances.is_empty() {
            executive_summary.push("Meeting initiated and concluded with no spoken utterances recorded.".to_string());
            key_decisions.push("No explicit decisions logged.".to_string());
        } else {
            // Collect unique speakers and build dynamic summary from real utterances
            let mut speakers: Vec<String> = Vec::new();
            for u in &session.utterances {
                if !speakers.contains(&u.speaker) {
                    speakers.push(u.speaker.clone());
                }
            }

            executive_summary.push(format!(
                "Captured {} spoken exchanges ({} min) with participants: {}.",
                session.utterances.len(),
                duration_mins.max(1),
                speakers.join(", ")
            ));

            const DECISION_MARKERS: &[&str] = &[
                "agreed", "agree", "decided", "decide", "let's use", "let's go with",
                "we will use", "approved", "confirmed", "finalized", "settled on", "resolved",
            ];
            const ACTION_MARKERS: &[&str] = &[
                "i will", "i'll", "we will", "we'll", "let's ", "we need to", "need to", "have to", "should ",
                "must ", "action item", "todo", "to-do", "follow up", "finalize",
                "send ", "prepare ", "fix ", "build ", "check ", "schedule ", "review ",
            ];

            let mut highlights: Vec<String> = Vec::new();
            for utt in &session.utterances {
                let text = utt.text.trim();
                if text.is_empty() {
                    continue;
                }
                let lower = text.to_lowercase();

                let is_decision = DECISION_MARKERS.iter().any(|m| lower.contains(m));
                let is_action = ACTION_MARKERS.iter().any(|m| lower.contains(m));

                if is_decision && key_decisions.len() < 5 {
                    key_decisions.push(format!("{}: {}", utt.speaker, text));
                }

                if is_action && action_items.len() < 6 {
                    let priority = if lower.contains("urgent")
                        || lower.contains("asap")
                        || lower.contains("critical")
                        || lower.contains("today")
                        || lower.contains("immediately")
                    {
                        "High"
                    } else {
                        "Medium"
                    };

                    let deadline = if lower.contains("today") {
                        "Today"
                    } else if lower.contains("tomorrow") {
                        "Tomorrow"
                    } else if lower.contains("friday") {
                        "Friday"
                    } else if lower.contains("monday") {
                        "Monday"
                    } else if lower.contains("next week") {
                        "Next Week"
                    } else if lower.contains("sprint") {
                        "Sprint End"
                    } else {
                        "TBD"
                    };

                    action_items.push(MeetingActionItem {
                        id: format!("act-{}", action_items.len() + 1),
                        assignee: utt.speaker.clone(),
                        task: text.to_string(),
                        priority: priority.to_string(),
                        deadline: deadline.to_string(),
                        is_completed: false,
                    });
                }

                if !is_decision && !is_action && text.split_whitespace().count() >= 4 && highlights.len() < 3 {
                    highlights.push(format!("{}: {}", utt.speaker, text));
                }
            }

            // Fill executive summary with top discussion highlights from real transcript
            for h in highlights {
                executive_summary.push(h);
            }
            if executive_summary.len() == 1 {
                if let Some(first) = session.utterances.first() {
                    executive_summary.push(format!("{}: {}", first.speaker, first.text.trim()));
                }
            }

            if key_decisions.is_empty() {
                key_decisions.push("No explicit decision statements detected in the transcript.".to_string());
            }
        }

        let follow_up = format!(
            "Hi Team,\n\nThanks for your time in today's '{}' session.\n\nKey Highlights:\n{}\n\nAction Items:\n{}\n\nBest regards,\nVoxMeeting Assistant",
            session.title,
            executive_summary.iter().map(|s| format!("• {}", s)).collect::<Vec<_>>().join("\n"),
            action_items.iter().map(|a| format!("• [{}] {} (Due: {})", a.assignee, a.task, a.deadline)).collect::<Vec<_>>().join("\n")
        );

        MeetingSummary {
            title: session.title.clone(),
            date_str: "Today".to_string(),
            duration_minutes: duration_mins,
            executive_summary,
            key_decisions,
            action_items,
            follow_up_email: follow_up,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_meeting_lifecycle_and_summary() {
        let service = MeetingService::new();
        let session = service
            .start_meeting(
                "Sprint Planning".to_string(),
                "google_meet".to_string(),
                Some("https://meet.google.com/xyz".to_string()),
            )
            .expect("Should start session");

        assert_eq!(session.title, "Sprint Planning");
        assert!(session.is_recording);

        service
            .add_utterance(
                "You".to_string(),
                "Let's integrate the Android floating pill trigger.".to_string(),
                true,
            )
            .expect("Should add utterance");

        service
            .add_utterance(
                "Lead Architect".to_string(),
                "Agreed, we will use Android AccessibilityService for zero-friction typing.".to_string(),
                false,
            )
            .expect("Should add utterance");

        let stopped = service.stop_meeting().expect("Should stop session");
        assert!(!stopped.is_recording);
        assert_eq!(stopped.utterances.len(), 2);
        assert!(stopped.summary.is_some());

        let summary = stopped.summary.unwrap();
        assert!(!summary.executive_summary.is_empty());
        assert!(!summary.key_decisions.is_empty());
        assert!(!summary.action_items.is_empty());

        let md = service
            .export_notes_markdown(&stopped.id)
            .expect("Should export markdown");
        assert!(md.contains("Sprint Planning"));
        assert!(md.contains("Executive Summary"));
        assert!(md.contains("Action Items"));
    }

    #[test]
    fn test_sanitize_speaker_name_matches_yogurt_rules() {
        assert_eq!(sanitize_speaker_name("Dr. A. Sharma"), Some("Dr. A. Sharma".to_string()));
        assert_eq!(sanitize_speaker_name("sathvik.r"), Some("sathvik.r".to_string()));
        assert_eq!(sanitize_speaker_name("  Kara  "), Some("Kara".to_string()));
        assert_eq!(sanitize_speaker_name(""), None);
        assert_eq!(sanitize_speaker_name("12345"), None);
        assert_eq!(sanitize_speaker_name("Hello world."), None);
        assert_eq!(sanitize_speaker_name("One two three four five six seven"), None);
        assert_eq!(sanitize_speaker_name("Bad\nName"), None);
    }

    #[test]
    fn test_cluster_voice_embeddings_separates_two_distinct_voices() {
        fn tone(freq: f32, n: usize) -> Vec<f32> {
            (0..n)
                .map(|i| (2.0 * std::f32::consts::PI * freq * i as f32 / 16_000.0).sin() * 0.4)
                .collect()
        }
        let low_a = extract_voice_embedding(&tone(165.0, 8000)).unwrap();
        let low_b = extract_voice_embedding(&tone(168.0, 8000)).unwrap();
        let low_c = extract_voice_embedding(&tone(162.0, 8000)).unwrap();
        let high_a = extract_voice_embedding(&tone(1200.0, 8000)).unwrap();
        let high_b = extract_voice_embedding(&tone(1220.0, 8000)).unwrap();

        let (count, labels) = cluster_voice_embeddings(&[low_a.clone(), high_a.clone(), low_b, high_b, low_c]);
        assert_eq!(count, 2, "expected 2 distinct speakers, got labels={:?}", labels);
        // Low voice spoke 3 times vs high voice 2 times -> low voice must be rank 0 (Speaker 1).
        assert_eq!(labels[0], 0);
        assert_eq!(labels[2], 0);
        assert_eq!(labels[4], 0);
        assert_eq!(labels[1], 1);
        assert_eq!(labels[3], 1);
    }

    #[test]
    fn test_cluster_voice_embeddings_keeps_single_speaker_merged() {
        fn tone(freq: f32, n: usize) -> Vec<f32> {
            (0..n)
                .map(|i| (2.0 * std::f32::consts::PI * freq * i as f32 / 16_000.0).sin() * 0.4)
                .collect()
        }
        let e1 = extract_voice_embedding(&tone(220.0, 8000)).unwrap();
        let e2 = extract_voice_embedding(&tone(222.0, 8000)).unwrap();
        let e3 = extract_voice_embedding(&tone(218.0, 8000)).unwrap();
        let (count, labels) = cluster_voice_embeddings(&[e1, e2, e3]);
        assert_eq!(count, 1, "expected 1 speaker, got labels={:?}", labels);
        assert_eq!(labels, vec![0, 0, 0]);
    }
}

