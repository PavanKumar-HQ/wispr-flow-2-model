use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::store_service::StoreService;

const MAX_RECENT_TURNS: usize = 12;
const MAX_ENTITY_REFS: usize = 16;
const DEFAULT_CONTEXT_TTL_MS: i64 = 30 * 60 * 1000; // 30 minutes

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum EntityKind {
    Task,
    Reminder,
    Commitment,
    Meeting,
    Project,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct EntityRef {
    pub kind: EntityKind,
    pub id: String,
    pub title: String,
    pub recorded_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ContextTurn {
    pub utterance: String,
    pub intent: Option<String>,
    pub timestamp_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PendingConfirmation {
    pub proposal_id: String,
    pub action_type: String,
    pub target_id: Option<String>,
    pub summary: String,
    pub payload_json: String,
    pub expires_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum ResolutionOutcome {
    Resolved(EntityRef),
    Ambiguous(Vec<EntityRef>),
    StaleOrMissing { id: Option<String>, reason: String },
    NotFound,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ConversationContext {
    pub recent_turns: VecDeque<ContextTurn>,
    pub active_entities: VecDeque<EntityRef>,
    pub pending_confirmation: Option<PendingConfirmation>,
    pub last_action_summary: Option<String>,
}

impl ConversationContext {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn prune_expired(&mut self, current_ms: i64) {
        while let Some(front) = self.recent_turns.front() {
            if current_ms - front.timestamp_ms > DEFAULT_CONTEXT_TTL_MS {
                self.recent_turns.pop_front();
            } else {
                break;
            }
        }
        self.active_entities
            .retain(|e| current_ms - e.recorded_at_ms <= DEFAULT_CONTEXT_TTL_MS);
        if let Some(ref pending) = self.pending_confirmation {
            if current_ms > pending.expires_at_ms {
                self.pending_confirmation = None;
            }
        }
    }

    pub fn record_turn(&mut self, utterance: String, intent: Option<String>, timestamp_ms: i64) {
        self.prune_expired(timestamp_ms);
        self.recent_turns.push_back(ContextTurn {
            utterance,
            intent,
            timestamp_ms,
        });
        while self.recent_turns.len() > MAX_RECENT_TURNS {
            self.recent_turns.pop_front();
        }
    }

    pub fn push_entity(&mut self, entity: EntityRef) {
        self.active_entities.retain(|e| e.id != entity.id);
        self.active_entities.push_back(entity);
        while self.active_entities.len() > MAX_ENTITY_REFS {
            self.active_entities.pop_front();
        }
    }

    pub fn invalidate_entity(&mut self, id: &str) {
        self.active_entities.retain(|e| e.id != id);
        if let Some(ref pending) = self.pending_confirmation {
            if pending.target_id.as_deref() == Some(id) {
                self.pending_confirmation = None;
            }
        }
    }
}

/// Checks whether an entity ID still exists and is active (not deleted/cancelled)
/// in the authoritative SQLite StoreService.
fn verify_entity_exists(store: &StoreService, candidate: &EntityRef) -> Result<bool, String> {
    match candidate.kind {
        EntityKind::Task => {
            let tasks = store.list_tasks(false)?;
            Ok(tasks.iter().any(|t| t.id == candidate.id && t.deleted_at_ms.is_none()))
        }
        EntityKind::Reminder => {
            let rems = store.list_reminders(false)?;
            Ok(rems
                .iter()
                .any(|r| r.id == candidate.id && r.deleted_at_ms.is_none() && r.status != "cancelled"))
        }
        EntityKind::Commitment => {
            let commits = store.list_commitments(false)?;
            Ok(commits
                .iter()
                .any(|c| c.id == candidate.id && c.deleted_at_ms.is_none() && c.status != "cancelled"))
        }
        EntityKind::Meeting => {
            let meetings = store.list_meetings_with_segments()?;
            Ok(meetings.iter().any(|(m, _)| m.id == candidate.id && m.status != "cancelled"))
        }
        EntityKind::Project => Ok(std::path::Path::new(&candidate.id).exists()),
    }
}

fn infer_requested_kind(query_lower: &str) -> Option<EntityKind> {
    if query_lower.contains("reminder") {
        Some(EntityKind::Reminder)
    } else if query_lower.contains("task") || query_lower.contains("todo") {
        Some(EntityKind::Task)
    } else if query_lower.contains("meeting") || query_lower.contains("sync") || query_lower.contains("call") {
        Some(EntityKind::Commitment)
    } else if query_lower.contains("project") {
        Some(EntityKind::Project)
    } else {
        None
    }
}

fn is_pronoun_reference(query_lower: &str) -> bool {
    const PRONOUN_MARKERS: &[&str] = &[
        " it",
        "it ",
        "that meeting",
        "that task",
        "that reminder",
        "that one",
        "the reminder",
        "the task",
        "the project",
        "we just discussed",
        "i just created",
        "we were working on",
    ];
    if query_lower == "it" || query_lower == "that" {
        return true;
    }
    if PRONOUN_MARKERS.iter().any(|m| query_lower.contains(m)) {
        return true;
    }
    // "the meeting" is a pronoun only when not qualified by a named entity ("with <name>")
    query_lower.contains("the meeting") && !query_lower.contains("with ")
}

/// Resolves a natural-language entity reference against bounded conversation context
/// AND authoritative SQLite storage.
pub fn resolve_entity_reference(
    ctx: &mut ConversationContext,
    store: &StoreService,
    query: &str,
    preferred_kind: Option<EntityKind>,
) -> Result<ResolutionOutcome, String> {
    let current = now_ms();
    ctx.prune_expired(current);

    let lower = query.trim().to_lowercase();
    let kind_filter = preferred_kind.or_else(|| infer_requested_kind(&lower));

    // 1. Pronoun / recency resolution ("it", "that meeting", "the reminder I just created")
    if is_pronoun_reference(&lower) {
        let candidate = ctx
            .active_entities
            .iter()
            .rev()
            .find(|e| match &kind_filter {
                Some(k) => &e.kind == k || (k == &EntityKind::Commitment && e.kind == EntityKind::Meeting),
                None => true,
            })
            .cloned();

        if let Some(cand) = candidate {
            if verify_entity_exists(store, &cand)? {
                return Ok(ResolutionOutcome::Resolved(cand));
            } else {
                ctx.invalidate_entity(&cand.id);
                return Ok(ResolutionOutcome::StaleOrMissing {
                    id: Some(cand.id),
                    reason: format!("Referenced '{}' no longer exists or was cancelled.", cand.title),
                });
            }
        }

        // Restart fallback: if in-memory context is empty, check authoritative SQLite store
        // for a single unambiguous active entity of the requested kind.
        let mut persisted_cands: Vec<EntityRef> = Vec::new();
        if kind_filter.is_none() || kind_filter == Some(EntityKind::Commitment) {
            for c in store.list_commitments(false)? {
                if c.status != "cancelled" {
                    persisted_cands.push(EntityRef {
                        kind: EntityKind::Commitment,
                        id: c.id,
                        title: c.title,
                        recorded_at_ms: c.updated_at_ms,
                    });
                }
            }
        }
        if kind_filter == Some(EntityKind::Task) {
            for t in store.list_tasks(false)? {
                persisted_cands.push(EntityRef {
                    kind: EntityKind::Task,
                    id: t.id,
                    title: t.title,
                    recorded_at_ms: t.updated_at_ms,
                });
            }
        }
        if persisted_cands.len() == 1 {
            let resolved = persisted_cands.remove(0);
            ctx.push_entity(resolved.clone());
            return Ok(ResolutionOutcome::Resolved(resolved));
        } else if persisted_cands.len() > 1 {
            return Ok(ResolutionOutcome::Ambiguous(persisted_cands));
        }
    }

    // 2. Search authoritative SQLite store by title keywords
    let stop_words = [
        "move", "cancel", "delete", "reschedule", "change", "update", "remind", "me",
        "about", "to", "the", "that", "a", "an", "my", "meeting", "task", "reminder",
        "tomorrow", "today", "friday", "monday", "tuesday", "wednesday", "thursday",
        "saturday", "sunday", "for", "at", "make", "it", "minutes", "earlier", "later",
        "deadline", "with", "of", "on", "in",
    ];
    let keywords: Vec<String> = lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 2 && !stop_words.contains(w))
        .map(|w| w.to_string())
        .collect();

    if keywords.is_empty() {
        return Ok(ResolutionOutcome::NotFound);
    }

    let mut matches: Vec<EntityRef> = Vec::new();

    if kind_filter.is_none() || kind_filter == Some(EntityKind::Commitment) {
        for c in store.list_commitments(false)? {
            if c.status == "cancelled" {
                continue;
            }
            let t_low = c.title.to_lowercase();
            if keywords.iter().all(|kw| t_low.contains(kw)) {
                matches.push(EntityRef {
                    kind: EntityKind::Commitment,
                    id: c.id,
                    title: c.title,
                    recorded_at_ms: c.updated_at_ms,
                });
            }
        }
    }

    if kind_filter.is_none() || kind_filter == Some(EntityKind::Task) {
        for t in store.list_tasks(false)? {
            let t_low = t.title.to_lowercase();
            if keywords.iter().all(|kw| t_low.contains(kw)) {
                matches.push(EntityRef {
                    kind: EntityKind::Task,
                    id: t.id,
                    title: t.title,
                    recorded_at_ms: t.updated_at_ms,
                });
            }
        }
    }

    if kind_filter.is_none() || kind_filter == Some(EntityKind::Reminder) {
        for r in store.list_reminders(false)? {
            if r.status == "cancelled" {
                continue;
            }
            let t_low = r.title.to_lowercase();
            if keywords.iter().all(|kw| t_low.contains(kw)) {
                matches.push(EntityRef {
                    kind: EntityKind::Reminder,
                    id: r.id,
                    title: r.title,
                    recorded_at_ms: r.updated_at_ms,
                });
            }
        }
    }

    match matches.len() {
        0 => Ok(ResolutionOutcome::NotFound),
        1 => {
            let resolved = matches.remove(0);
            ctx.push_entity(resolved.clone());
            Ok(ResolutionOutcome::Resolved(resolved))
        }
        _ => Ok(ResolutionOutcome::Ambiguous(matches)),
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvedDateTime {
    pub day_offset: i64, // 0 = today, 1 = tomorrow
    pub hour_24: u32,
    pub minute: u32,
    pub duration_mins: Option<u32>,
}

/// Deterministic relative date/time parser for follow-ups and scheduling.
pub fn resolve_relative_datetime(
    text: &str,
    base_hour_24: u32,
    base_minute: u32,
) -> Option<ResolvedDateTime> {
    let lower = text.to_lowercase();
    let mut day_offset = if lower.contains("tomorrow") {
        1
    } else if lower.contains("today") {
        0
    } else {
        0
    };

    let mut duration_mins = None;
    let tokens: Vec<&str> = lower.split_whitespace().collect();
    for (i, tok) in tokens.iter().enumerate() {
        if (*tok == "minutes" || *tok == "minute" || *tok == "mins" || *tok == "min") && i > 0 {
            if let Ok(m) = tokens[i - 1].trim_matches(|c: char| !c.is_ascii_digit()).parse::<u32>() {
                duration_mins = Some(m.clamp(5, 480));
            }
        }
    }

    let mut hour_24 = base_hour_24;
    let mut minute = base_minute;
    let mut found_time = false;

    if lower.contains("an hour earlier") || lower.contains("1 hour earlier") {
        hour_24 = hour_24.saturating_sub(1);
        found_time = true;
    } else if lower.contains("an hour later") || lower.contains("1 hour later") {
        hour_24 = (hour_24 + 1) % 24;
        found_time = true;
    } else {
        for (i, tok) in tokens.iter().enumerate() {
            let clean = tok.trim_end_matches(|c: char| c == '.' || c == ',' || c == '?' || c == '!');
            if let Some((h_s, m_s)) = clean.split_once(':') {
                if let (Ok(h), Ok(m)) = (h_s.parse::<u32>(), m_s.trim_end_matches(|c: char| !c.is_ascii_digit()).parse::<u32>()) {
                    if h > 23 || m > 59 {
                        return None;
                    }
                    let is_pm = clean.ends_with("pm") || tokens.get(i + 1).map(|n| n.starts_with("p")).unwrap_or(false);
                    let is_am = clean.ends_with("am") || tokens.get(i + 1).map(|n| n.starts_with("a")).unwrap_or(false);
                    if (is_pm || is_am) && (h == 0 || h > 12) {
                        return None;
                    }
                    hour_24 = if is_pm && h < 12 { h + 12 } else if is_am && h == 12 { 0 } else { h };
                    minute = m;
                    found_time = true;
                    break;
                }
            } else if i > 0 && (tokens[i - 1] == "at") {
                if let Ok(h) = clean.trim_end_matches(|c: char| !c.is_ascii_digit()).parse::<u32>() {
                    if !(1..=23).contains(&h) {
                        return None;
                    }
                    let is_pm = clean.ends_with("pm")
                        || tokens.get(i + 1).map(|n| n.starts_with("p")).unwrap_or(false);
                    let is_am = clean.ends_with("am")
                        || tokens.get(i + 1).map(|n| n.starts_with("a")).unwrap_or(false);
                    hour_24 = if is_pm && h < 12 { h + 12 } else if is_am && h == 12 { 0 } else { h };
                    minute = 0;
                    found_time = true;
                    break;
                }
            }
        }
    }

    if lower.contains("day after tomorrow") {
        day_offset = 2;
    }

    if found_time || duration_mins.is_some() || lower.contains("tomorrow") || lower.contains("today") {
        Some(ResolvedDateTime {
            day_offset,
            hour_24,
            minute,
            duration_mins,
        })
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store_service::CommitmentRecord;
    use std::path::PathBuf;

    fn temp_store(name: &str) -> (StoreService, PathBuf) {
        let mut p = std::env::temp_dir();
        p.push(format!("voxquest_ctx_{}_{}.db", name, std::process::id()));
        let _ = std::fs::remove_file(&p);
        (StoreService::new_at_path(p.clone()).unwrap(), p)
    }

    #[test]
    fn test_pronoun_and_follow_up_resolution_against_sqlite_and_deleted_record() {
        let (store, path) = temp_store("follow_up");
        let now = now_ms();
        store
            .upsert_commitment(&CommitmentRecord {
                id: "meet-sathvik-1".to_string(),
                title: "Meeting with Sathvik".to_string(),
                platform: "Google Meet".to_string(),
                meeting_url: None,
                start_at_ms: None,
                duration_mins: 30,
                day_key: Some("2026-12-18".to_string()),
                time_str: Some("15:00".to_string()),
                status: "scheduled".to_string(),
                source: "voice".to_string(),
                created_at_ms: now,
                updated_at_ms: now,
                deleted_at_ms: None,
            })
            .unwrap();

        let mut ctx = ConversationContext::new();
        ctx.push_entity(EntityRef {
            kind: EntityKind::Commitment,
            id: "meet-sathvik-1".to_string(),
            title: "Meeting with Sathvik".to_string(),
            recorded_at_ms: now,
        });

        // 1. Follow-up pronoun "Make it 45 minutes" -> resolves to meet-sathvik-1
        let res = resolve_entity_reference(&mut ctx, &store, "Make it 45 minutes", None).unwrap();
        assert!(matches!(res, ResolutionOutcome::Resolved(ref e) if e.id == "meet-sathvik-1"));

        // 2. Delete the commitment in SQLite -> follow-up "Cancel it" must detect stale/missing
        store.soft_delete_commitment("meet-sathvik-1").unwrap();
        let stale = resolve_entity_reference(&mut ctx, &store, "Cancel it", None).unwrap();
        assert!(matches!(stale, ResolutionOutcome::StaleOrMissing { .. }));

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn test_ambiguous_entity_requests_clarification() {
        let (store, path) = temp_store("ambiguous");
        let now = now_ms();
        for (id, title) in [
            ("c1", "Design Sync with Sathvik"),
            ("c2", "Sprint Review with Sathvik"),
        ] {
            store
                .upsert_commitment(&CommitmentRecord {
                    id: id.to_string(),
                    title: title.to_string(),
                    platform: "Google Meet".to_string(),
                    meeting_url: None,
                    start_at_ms: None,
                    duration_mins: 30,
                    day_key: Some("2026-12-18".to_string()),
                    time_str: Some("15:00".to_string()),
                    status: "scheduled".to_string(),
                    source: "voice".to_string(),
                    created_at_ms: now,
                    updated_at_ms: now,
                    deleted_at_ms: None,
                })
                .unwrap();
        }

        let mut ctx = ConversationContext::new();
        let res = resolve_entity_reference(&mut ctx, &store, "Move the Sathvik meeting to tomorrow", None).unwrap();
        match res {
            ResolutionOutcome::Ambiguous(items) => assert_eq!(items.len(), 2),
            other => panic!("Expected Ambiguous, got {:?}", other),
        }

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn test_deterministic_relative_datetime_resolution() {
        let r1 = resolve_relative_datetime("Schedule a meeting tomorrow at 3 pm for 45 minutes", 9, 0).unwrap();
        assert_eq!(r1.day_offset, 1);
        assert_eq!(r1.hour_24, 15);
        assert_eq!(r1.minute, 0);
        assert_eq!(r1.duration_mins, Some(45));

        let r2 = resolve_relative_datetime("Remind me about it an hour earlier", 15, 30).unwrap();
        assert_eq!(r2.hour_24, 14);
        assert_eq!(r2.minute, 30);

        let r3 = resolve_relative_datetime("Move the meeting we just discussed to tomorrow at 10", 15, 0).unwrap();
        assert_eq!(r3.day_offset, 1);
        assert_eq!(r3.hour_24, 10);
        assert_eq!(r3.minute, 0);

        // Invalid times must be rejected, never wrapped
        assert!(resolve_relative_datetime("Schedule at 25:99", 9, 0).is_none());
        assert!(resolve_relative_datetime("Schedule at 99", 9, 0).is_none());
    }

    #[test]
    fn test_restart_pronoun_fallback_unambiguous_vs_ambiguous() {
        let (store, path) = temp_store("restart_pronoun");
        let now = now_ms();
        store
            .upsert_commitment(&CommitmentRecord {
                id: "m-only".to_string(),
                title: "Architecture Sync".to_string(),
                platform: "Google Meet".to_string(),
                meeting_url: None,
                start_at_ms: None,
                duration_mins: 30,
                day_key: Some("today".to_string()),
                time_str: Some("15:00".to_string()),
                status: "scheduled".to_string(),
                source: "voice".to_string(),
                created_at_ms: now,
                updated_at_ms: now,
                deleted_at_ms: None,
            })
            .unwrap();

        // Fresh context (simulating app restart) resolves single persisted meeting
        let mut fresh_ctx = ConversationContext::new();
        let res = resolve_entity_reference(
            &mut fresh_ctx,
            &store,
            "Move the meeting we just discussed to tomorrow at 10",
            Some(EntityKind::Commitment),
        )
        .unwrap();
        assert!(matches!(res, ResolutionOutcome::Resolved(ref e) if e.id == "m-only"));

        let _ = std::fs::remove_file(&path);
    }
}
