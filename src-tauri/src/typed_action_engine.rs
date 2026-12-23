use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::context_engine::{
    resolve_entity_reference, resolve_relative_datetime, ConversationContext, EntityKind,
    EntityRef, PendingConfirmation, ResolutionOutcome,
};
use crate::store_service::{
    ActionExecutionRecord, CommitmentRecord, ReminderRecord, StoreService, TaskRecord,
};

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum RiskLevel {
    Low,
    Medium,
    High,
}

/// Phase 1 explicit risk tiers governing execution autonomy for typed actions.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RiskTier {
    /// Safe read/launch actions executed automatically (e.g. open app, find file).
    Auto,
    /// Non-destructive state changes shown clearly before/after execution.
    Preview,
    /// Consequential or destructive actions requiring explicit user confirmation.
    Confirm,
    /// Unsupported or unsafe operations blocked by policy.
    Restricted,
}

impl RiskTier {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Preview => "preview",
            Self::Confirm => "confirm",
            Self::Restricted => "restricted",
        }
    }
}

impl PlannedAction {
    pub fn risk_tier(&self) -> RiskTier {
        match self {
            Self::OpenApplication { .. } | Self::FindFile { .. } => RiskTier::Auto,
            Self::CreateTask { .. }
            | Self::CreateReminder { .. }
            | Self::CreateMeeting { .. }
            | Self::RescheduleMeeting { .. }
            | Self::ClarificationRequired { .. } => RiskTier::Preview,
            Self::CancelMeeting { .. } => RiskTier::Confirm,
            Self::Unsupported { .. } => RiskTier::Restricted,
        }
    }

    pub fn requires_confirmation(&self) -> bool {
        matches!(self.risk_tier(), RiskTier::Confirm)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum ExecutionStatus {
    Planned,
    AwaitingConfirmation,
    Running,
    Succeeded,
    Failed,
    Cancelled,
    VerificationFailed,
}

impl ExecutionStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Planned => "planned",
            Self::AwaitingConfirmation => "awaiting_confirmation",
            Self::Running => "running",
            Self::Succeeded => "succeeded",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
            Self::VerificationFailed => "verification_failed",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum PlannedAction {
    CreateTask {
        title: String,
        priority: String,
        due_date: Option<String>,
    },
    CreateReminder {
        title: String,
        remind_at_ms: i64,
        timezone: String,
    },
    CreateMeeting {
        title: String,
        platform: String,
        day_key: Option<String>,
        time_str: Option<String>,
        duration_mins: i64,
    },
    RescheduleMeeting {
        target_id: String,
        new_day_key: Option<String>,
        new_time_str: Option<String>,
        new_duration_mins: Option<i64>,
    },
    CancelMeeting {
        target_id: String,
        title: String,
    },
    OpenApplication {
        app_name: String,
    },
    FindFile {
        root_dir: String,
        query: String,
    },
    ClarificationRequired {
        question: String,
        candidates: Vec<EntityRef>,
    },
    Unsupported {
        reason: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActionExecutionResult {
    pub execution_id: String,
    pub status: ExecutionStatus,
    pub action_type: String,
    pub target_id: Option<String>,
    pub message: String,
    pub verified: bool,
    pub matched_paths: Vec<String>,
    pub clarification_candidates: Vec<EntityRef>,
}

fn sanitize_app_name(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err("Invalid application name length".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == ' ' || c == '-' || c == '_')
    {
        return Err("Application name contains disallowed characters".to_string());
    }
    Ok(trimmed.to_string())
}

fn validate_safe_search_root(root: &str, allowed_base: &Path) -> Result<PathBuf, String> {
    let candidate = Path::new(root)
        .canonicalize()
        .map_err(|_| "Search root does not exist".to_string())?;
    let base = allowed_base
        .canonicalize()
        .map_err(|_| "Allowed base directory unavailable".to_string())?;
    if !candidate.starts_with(&base) {
        return Err("Path traversal denied: search root outside allowed directory".to_string());
    }
    Ok(candidate)
}

/// Plans a typed action from natural language using ConversationContext + StoreService.
pub fn plan_action_from_text(
    text: &str,
    ctx: &mut ConversationContext,
    store: &StoreService,
) -> Result<PlannedAction, String> {
    let trimmed = text.trim();
    let lower = trimmed.to_lowercase();
    let now = now_ms();
    ctx.record_turn(trimmed.to_string(), None, now);

    // 1. Cancel meeting / event / reminder
    if lower.starts_with("cancel ") || lower.contains("cancel it") || lower.contains("cancel that") {
        match resolve_entity_reference(ctx, store, trimmed, Some(EntityKind::Commitment))? {
            ResolutionOutcome::Resolved(ent) => {
                return Ok(PlannedAction::CancelMeeting {
                    target_id: ent.id,
                    title: ent.title,
                });
            }
            ResolutionOutcome::Ambiguous(cands) => {
                return Ok(PlannedAction::ClarificationRequired {
                    question: format!("Which item did you want to cancel? ({} matches)", cands.len()),
                    candidates: cands,
                });
            }
            ResolutionOutcome::StaleOrMissing { reason, .. } => {
                return Ok(PlannedAction::Unsupported { reason });
            }
            ResolutionOutcome::NotFound => {
                return Ok(PlannedAction::Unsupported {
                    reason: "No matching meeting or commitment found to cancel.".to_string(),
                });
            }
        }
    }

    // 2. Reschedule / modify follow-up ("Move it to tomorrow", "Make it 45 minutes")
    if lower.starts_with("move ")
        || lower.starts_with("reschedule ")
        || lower.starts_with("make it ")
        || lower.contains("move it ")
    {
        match resolve_entity_reference(ctx, store, trimmed, Some(EntityKind::Commitment))? {
            ResolutionOutcome::Resolved(ent) => {
                let dt = resolve_relative_datetime(trimmed, 15, 0);
                let new_time_str = dt
                    .as_ref()
                    .map(|d| format!("{:02}:{:02}", d.hour_24, d.minute));
                let new_duration = dt.as_ref().and_then(|d| d.duration_mins).map(|m| m as i64);
                let new_day_key = if lower.contains("tomorrow") {
                    Some("tomorrow".to_string())
                } else {
                    None
                };
                return Ok(PlannedAction::RescheduleMeeting {
                    target_id: ent.id,
                    new_day_key,
                    new_time_str,
                    new_duration_mins: new_duration,
                });
            }
            ResolutionOutcome::Ambiguous(cands) => {
                return Ok(PlannedAction::ClarificationRequired {
                    question: format!("Which meeting did you want to reschedule? ({} matches)", cands.len()),
                    candidates: cands,
                });
            }
            ResolutionOutcome::StaleOrMissing { reason, .. } => {
                return Ok(PlannedAction::Unsupported { reason });
            }
            ResolutionOutcome::NotFound => {
                return Ok(PlannedAction::Unsupported {
                    reason: "No matching meeting found to reschedule.".to_string(),
                });
            }
        }
    }

    // 3. Schedule / Create meeting
    if lower.starts_with("schedule ") || lower.contains("schedule a meeting") {
        let has_explicit_time = lower.contains(" at ") || lower.contains(':');
        let dt = resolve_relative_datetime(trimmed, 15, 0);
        if has_explicit_time && dt.is_none() {
            return Ok(PlannedAction::Unsupported {
                reason: format!("Invalid or unsupported time expression in '{}'.", trimmed),
            });
        }
        let time_str = dt.as_ref().map(|d| format!("{:02}:{:02}", d.hour_24, d.minute));
        let duration_mins = dt.as_ref().and_then(|d| d.duration_mins).unwrap_or(30) as i64;
        return Ok(PlannedAction::CreateMeeting {
            title: trimmed.to_string(),
            platform: if lower.contains("zoom") {
                "Zoom".to_string()
            } else {
                "Google Meet".to_string()
            },
            day_key: Some(if dt.as_ref().map(|d| d.day_offset).unwrap_or(0) >= 1 || lower.contains("tomorrow") {
                "tomorrow".to_string()
            } else {
                "today".to_string()
            }),
            time_str,
            duration_mins,
        });
    }

    // 4. Create reminder
    if lower.starts_with("remind me ") || lower.starts_with("create reminder ") {
        let has_explicit_time = lower.contains(" at ") || lower.contains(':');
        let dt = resolve_relative_datetime(trimmed, 9, 0);
        if has_explicit_time && dt.is_none() {
            return Ok(PlannedAction::Unsupported {
                reason: format!("Invalid or unsupported time expression in '{}'.", trimmed),
            });
        }
        let remind_at_ms = match dt {
            Some(ref d) if d.day_offset > 0 => now + d.day_offset * 86_400 * 1000,
            _ => now + 3600 * 1000,
        };
        return Ok(PlannedAction::CreateReminder {
            title: trimmed.to_string(),
            remind_at_ms,
            timezone: "local".to_string(),
        });
    }

    // 5. Create task
    if lower.starts_with("add task ") || lower.starts_with("create task ") {
        let title = trimmed
            .split_once("task ")
            .map(|(_, r)| r.trim())
            .unwrap_or(trimmed)
            .to_string();
        return Ok(PlannedAction::CreateTask {
            title,
            priority: "medium".to_string(),
            due_date: None,
        });
    }

    // 6. Open application (allowlisted safe name)
    if lower.starts_with("open ") {
        let app_raw = trimmed[5..].trim();
        match sanitize_app_name(app_raw) {
            Ok(app_name) => return Ok(PlannedAction::OpenApplication { app_name }),
            Err(reason) => return Ok(PlannedAction::Unsupported { reason }),
        }
    }

    Ok(PlannedAction::Unsupported {
        reason: "Request did not match a supported allowlisted action.".to_string(),
    })
}

/// Executes a PlannedAction with risk policy, confirmation gate, idempotency,
/// and independent verification against authoritative state.
fn extract_remind_before_mins(lower: &str) -> i64 {
    // Parse "remind me before 15 minutes" / "10 min before"
    let tokens: Vec<&str> = lower.split_whitespace().collect();
    for (i, tok) in tokens.iter().enumerate() {
        let cleaned = tok.trim_matches(|c: char| !c.is_ascii_digit());
        if let Ok(n) = cleaned.parse::<i64>() {
            if (1..=240).contains(&n) {
                let prev = if i > 0 { tokens[i - 1] } else { "" };
                let next = if i + 1 < tokens.len() { tokens[i + 1] } else { "" };
                let next2 = if i + 2 < tokens.len() { tokens[i + 2] } else { "" };
                let is_min_unit = next.starts_with("min");
                if (prev == "before" || next2 == "before") && is_min_unit {
                    return n;
                }
            }
        }
    }
    // Default: always remind 15 minutes before every scheduled meeting.
    15
}

/// Returns the system's current UTC offset in milliseconds (e.g. `+19_800_000` for IST +05:30).
/// Falls back to `0` (UTC) if unavailable.
fn local_tz_offset_ms() -> i64 {
    #[cfg(unix)]
    {
        if let Ok(out) = std::process::Command::new("date").arg("+%z").output() {
            if let Ok(s) = std::str::from_utf8(&out.stdout) {
                let t = s.trim();
                if t.len() == 5 {
                    let sign: i64 = if t.starts_with('-') { -1 } else { 1 };
                    if let (Ok(hh), Ok(mm)) = (t[1..3].parse::<i64>(), t[3..5].parse::<i64>()) {
                        return sign * (hh * 60 + mm) * 60_000;
                    }
                }
            }
        }
    }
    0
}

fn compute_meeting_reminder_epoch_ms_with_offset(
    day_key: Option<&str>,
    time_str: Option<&str>,
    remind_before_mins: i64,
    now_ms: i64,
    tz_offset_ms: i64,
) -> i64 {
    let day_offset = if day_key == Some("tomorrow") { 1i64 } else { 0i64 };
    // Compute local midnight by shifting into local wall-clock epoch, flooring to 86_400_000, then shifting back.
    let local_now = now_ms + tz_offset_ms;
    let local_midnight = local_now - local_now.rem_euclid(86_400_000) + day_offset * 86_400_000;
    let time_offset_ms = time_str
        .and_then(|ts| {
            let (h, m) = ts.split_once(':')?;
            let hh = h.parse::<i64>().ok()?;
            let mm = m.parse::<i64>().ok()?;
            Some((hh * 60 + mm) * 60_000)
        })
        .unwrap_or(15 * 3_600_000);
    let target_utc_ms = (local_midnight + time_offset_ms) - tz_offset_ms;
    (target_utc_ms - remind_before_mins * 60_000).max(now_ms + 60_000)
}

fn compute_meeting_reminder_epoch_ms(day_key: Option<&str>, time_str: Option<&str>, remind_before_mins: i64, now_ms: i64) -> i64 {
    compute_meeting_reminder_epoch_ms_with_offset(day_key, time_str, remind_before_mins, now_ms, local_tz_offset_ms())
}

pub fn execute_planned_action(
    action: PlannedAction,
    idempotency_key: Option<&str>,
    confirmed: bool,
    ctx: &mut ConversationContext,
    store: &StoreService,
) -> Result<ActionExecutionResult, String> {
    if let Some(key) = idempotency_key {
        if let Some(existing) = store.find_action_by_idempotency(key)? {
            return Ok(ActionExecutionResult {
                execution_id: existing.id,
                status: match existing.status.as_str() {
                    "succeeded" => ExecutionStatus::Succeeded,
                    "awaiting_confirmation" => ExecutionStatus::AwaitingConfirmation,
                    "cancelled" => ExecutionStatus::Cancelled,
                    "verification_failed" => ExecutionStatus::VerificationFailed,
                    _ => ExecutionStatus::Failed,
                },
                action_type: existing.action_type,
                target_id: existing.target_id,
                message: existing
                    .result_message
                    .unwrap_or_else(|| "Returned cached idempotent outcome.".to_string()),
                verified: existing.status == "succeeded",
                matched_paths: Vec::new(),
                clarification_candidates: Vec::new(),
            });
        }
    }

    let now = now_ms();
    let exec_id = format!("act_{}_{}", now, ctx.recent_turns.len());
    let payload_json = serde_json::to_string(&action).unwrap_or_else(|_| "{}".to_string());

    match action {
        PlannedAction::ClarificationRequired {
            question,
            candidates,
        } => Ok(ActionExecutionResult {
            execution_id: exec_id,
            status: ExecutionStatus::Failed,
            action_type: "ClarificationRequired".to_string(),
            target_id: None,
            message: question,
            verified: false,
            matched_paths: Vec::new(),
            clarification_candidates: candidates,
        }),
        PlannedAction::Unsupported { reason } => Ok(ActionExecutionResult {
            execution_id: exec_id,
            status: ExecutionStatus::Failed,
            action_type: "Unsupported".to_string(),
            target_id: None,
            message: reason,
            verified: false,
            matched_paths: Vec::new(),
            clarification_candidates: Vec::new(),
        }),
        PlannedAction::CancelMeeting { target_id, title } => {
            if !confirmed {
                ctx.pending_confirmation = Some(PendingConfirmation {
                    proposal_id: exec_id.clone(),
                    action_type: "CancelMeeting".to_string(),
                    target_id: Some(target_id.clone()),
                    summary: format!("Cancel meeting '{}'?", title),
                    payload_json: payload_json.clone(),
                    expires_at_ms: now + 5 * 60 * 1000,
                });
                store.record_action_execution(&ActionExecutionRecord {
                    id: exec_id.clone(),
                    idempotency_key: idempotency_key.map(str::to_string),
                    action_type: "CancelMeeting".to_string(),
                    target_id: Some(target_id.clone()),
                    payload_json,
                    risk_level: "high".to_string(),
                    status: ExecutionStatus::AwaitingConfirmation.as_str().to_string(),
                    result_message: Some(format!("Confirmation required to cancel '{}'", title)),
                    error_message: None,
                    created_at_ms: now,
                    updated_at_ms: now,
                })?;
                return Ok(ActionExecutionResult {
                    execution_id: exec_id,
                    status: ExecutionStatus::AwaitingConfirmation,
                    action_type: "CancelMeeting".to_string(),
                    target_id: Some(target_id),
                    message: format!("Confirm cancelling '{}' before execution.", title),
                    verified: false,
                    matched_paths: Vec::new(),
                    clarification_candidates: Vec::new(),
                });
            }

            let deleted = store.soft_delete_commitment(&target_id)?;
            // Cancel any linked auto-reminder so it never fires after the meeting is cancelled.
            if let Ok(rems) = store.list_reminders(false) {
                for mut rem in rems.into_iter().filter(|r| r.linked_entity_id.as_deref() == Some(target_id.as_str())) {
                    rem.status = "cancelled".to_string();
                    rem.deleted_at_ms = Some(now);
                    rem.updated_at_ms = now;
                    let _ = store.upsert_reminder(&rem);
                }
            }
            // Independent verification: ensure it no longer appears in active commitments
            let still_active = store
                .list_commitments(false)?
                .iter()
                .any(|c| c.id == target_id);
            let verified = deleted && !still_active;
            let status = if verified {
                ctx.invalidate_entity(&target_id);
                ctx.pending_confirmation = None;
                ExecutionStatus::Succeeded
            } else {
                ExecutionStatus::VerificationFailed
            };
            let msg = if verified {
                format!("Cancelled '{}' and verified removal.", title)
            } else {
                format!("Failed to verify cancellation of '{}'.", title)
            };
            store.record_action_execution(&ActionExecutionRecord {
                id: exec_id.clone(),
                idempotency_key: idempotency_key.map(str::to_string),
                action_type: "CancelMeeting".to_string(),
                target_id: Some(target_id.clone()),
                payload_json,
                risk_level: "high".to_string(),
                status: status.as_str().to_string(),
                result_message: Some(msg.clone()),
                error_message: None,
                created_at_ms: now,
                updated_at_ms: now_ms(),
            })?;
            Ok(ActionExecutionResult {
                execution_id: exec_id,
                status,
                action_type: "CancelMeeting".to_string(),
                target_id: Some(target_id),
                message: msg,
                verified,
                matched_paths: Vec::new(),
                clarification_candidates: Vec::new(),
            })
        }
        PlannedAction::CreateTask {
            title,
            priority,
            due_date,
        } => {
            let task_id = format!("task_{}", now);
            store.upsert_task(&TaskRecord {
                id: task_id.clone(),
                title: title.clone(),
                entity_type: "task".to_string(),
                status: "pending".to_string(),
                priority,
                due_date,
                recurrence: "none".to_string(),
                category: None,
                amount_minor: None,
                subtasks_json: "[]".to_string(),
                source: "voice".to_string(),
                created_at_ms: now,
                updated_at_ms: now,
                completed_at_ms: None,
                deleted_at_ms: None,
            })?;
            let verified = store.list_tasks(false)?.iter().any(|t| t.id == task_id);
            let status = if verified {
                ctx.push_entity(EntityRef {
                    kind: EntityKind::Task,
                    id: task_id.clone(),
                    title: title.clone(),
                    recorded_at_ms: now,
                });
                ExecutionStatus::Succeeded
            } else {
                ExecutionStatus::VerificationFailed
            };
            let msg = format!("Created task '{}'", title);
            store.record_action_execution(&ActionExecutionRecord {
                id: exec_id.clone(),
                idempotency_key: idempotency_key.map(str::to_string),
                action_type: "CreateTask".to_string(),
                target_id: Some(task_id.clone()),
                payload_json,
                risk_level: "low".to_string(),
                status: status.as_str().to_string(),
                result_message: Some(msg.clone()),
                error_message: None,
                created_at_ms: now,
                updated_at_ms: now_ms(),
            })?;
            Ok(ActionExecutionResult {
                execution_id: exec_id,
                status,
                action_type: "CreateTask".to_string(),
                target_id: Some(task_id),
                message: msg,
                verified,
                matched_paths: Vec::new(),
                clarification_candidates: Vec::new(),
            })
        }
        PlannedAction::CreateReminder {
            title,
            remind_at_ms,
            timezone,
        } => {
            let rem_id = format!("rem_{}", now);
            store.upsert_reminder(&ReminderRecord {
                id: rem_id.clone(),
                title: title.clone(),
                remind_at_ms,
                timezone,
                status: "scheduled".to_string(),
                recurrence: "none".to_string(),
                linked_entity_type: None,
                linked_entity_id: None,
                source: "voice".to_string(),
                created_at_ms: now,
                updated_at_ms: now,
                deleted_at_ms: None,
            })?;
            let verified = store.list_reminders(false)?.iter().any(|r| r.id == rem_id);
            let status = if verified {
                ctx.push_entity(EntityRef {
                    kind: EntityKind::Reminder,
                    id: rem_id.clone(),
                    title: title.clone(),
                    recorded_at_ms: now,
                });
                ExecutionStatus::Succeeded
            } else {
                ExecutionStatus::VerificationFailed
            };
            let msg = format!("Scheduled reminder '{}'", title);
            store.record_action_execution(&ActionExecutionRecord {
                id: exec_id.clone(),
                idempotency_key: idempotency_key.map(str::to_string),
                action_type: "CreateReminder".to_string(),
                target_id: Some(rem_id.clone()),
                payload_json,
                risk_level: "low".to_string(),
                status: status.as_str().to_string(),
                result_message: Some(msg.clone()),
                error_message: None,
                created_at_ms: now,
                updated_at_ms: now_ms(),
            })?;
            Ok(ActionExecutionResult {
                execution_id: exec_id,
                status,
                action_type: "CreateReminder".to_string(),
                target_id: Some(rem_id),
                message: msg,
                verified,
                matched_paths: Vec::new(),
                clarification_candidates: Vec::new(),
            })
        }
        PlannedAction::CreateMeeting {
            title,
            platform,
            day_key,
            time_str,
            duration_mins,
        } => {
            let meet_id = format!("commit_{}", now);
            let remind_before_mins = extract_remind_before_mins(&title.to_lowercase());
            let rem_id = format!("rem_for_{}", meet_id);
            let remind_at_ms = compute_meeting_reminder_epoch_ms(
                day_key.as_deref(),
                time_str.as_deref(),
                remind_before_mins,
                now,
            );
            store.upsert_commitment(&CommitmentRecord {
                id: meet_id.clone(),
                title: title.clone(),
                platform,
                meeting_url: None,
                start_at_ms: None,
                duration_mins,
                day_key,
                time_str,
                status: "scheduled".to_string(),
                source: "voice".to_string(),
                created_at_ms: now,
                updated_at_ms: now,
                deleted_at_ms: None,
            })?;
            // Automatically pair every scheduled meeting with a reminder (default 15 min before).
            let _ = store.upsert_reminder(&ReminderRecord {
                id: rem_id.clone(),
                title: format!("{} min before: {}", remind_before_mins, title),
                remind_at_ms,
                timezone: "local".to_string(),
                status: "scheduled".to_string(),
                recurrence: "none".to_string(),
                linked_entity_type: Some("commitment".to_string()),
                linked_entity_id: Some(meet_id.clone()),
                source: "auto_meeting_reminder".to_string(),
                created_at_ms: now,
                updated_at_ms: now,
                deleted_at_ms: None,
            });
            let verified = store.list_commitments(false)?.iter().any(|c| c.id == meet_id);
            let status = if verified {
                ctx.push_entity(EntityRef {
                    kind: EntityKind::Commitment,
                    id: meet_id.clone(),
                    title: title.clone(),
                    recorded_at_ms: now,
                });
                ExecutionStatus::Succeeded
            } else {
                ExecutionStatus::VerificationFailed
            };
            let msg = format!("Scheduled '{}' (reminder {} min before)", title, remind_before_mins);
            store.record_action_execution(&ActionExecutionRecord {
                id: exec_id.clone(),
                idempotency_key: idempotency_key.map(str::to_string),
                action_type: "CreateMeeting".to_string(),
                target_id: Some(meet_id.clone()),
                payload_json,
                risk_level: "low".to_string(),
                status: status.as_str().to_string(),
                result_message: Some(msg.clone()),
                error_message: None,
                created_at_ms: now,
                updated_at_ms: now_ms(),
            })?;
            Ok(ActionExecutionResult {
                execution_id: exec_id,
                status,
                action_type: "CreateMeeting".to_string(),
                target_id: Some(meet_id),
                message: msg,
                verified,
                matched_paths: Vec::new(),
                clarification_candidates: Vec::new(),
            })
        }
        PlannedAction::RescheduleMeeting {
            target_id,
            new_day_key,
            new_time_str,
            new_duration_mins,
        } => {
            let existing = store
                .list_commitments(false)?
                .into_iter()
                .find(|c| c.id == target_id);
            let Some(mut item) = existing else {
                return Ok(ActionExecutionResult {
                    execution_id: exec_id,
                    status: ExecutionStatus::Failed,
                    action_type: "RescheduleMeeting".to_string(),
                    target_id: Some(target_id),
                    message: "Target meeting no longer exists.".to_string(),
                    verified: false,
                    matched_paths: Vec::new(),
                    clarification_candidates: Vec::new(),
                });
            };
            if let Some(dk) = new_day_key {
                item.day_key = Some(dk);
            }
            if let Some(ts) = new_time_str.clone() {
                item.time_str = Some(ts);
            }
            if let Some(dm) = new_duration_mins {
                item.duration_mins = dm;
            }
            item.updated_at_ms = now;
            store.upsert_commitment(&item)?;
            // Keep any linked reminder in sync with the rescheduled meeting time (default 15 min before).
            let new_remind_at = compute_meeting_reminder_epoch_ms(
                item.day_key.as_deref(),
                item.time_str.as_deref(),
                15,
                now,
            );
            if let Ok(rems) = store.list_reminders(false) {
                for mut rem in rems.into_iter().filter(|r| r.linked_entity_id.as_deref() == Some(target_id.as_str())) {
                    rem.remind_at_ms = new_remind_at;
                    rem.status = "scheduled".to_string();
                    rem.updated_at_ms = now;
                    let _ = store.upsert_reminder(&rem);
                }
            }
            let verified = store
                .list_commitments(false)?
                .iter()
                .any(|c| c.id == target_id && c.duration_mins == item.duration_mins);
            let status = if verified {
                ExecutionStatus::Succeeded
            } else {
                ExecutionStatus::VerificationFailed
            };
            let msg = format!("Updated '{}' ({} mins)", item.title, item.duration_mins);
            store.record_action_execution(&ActionExecutionRecord {
                id: exec_id.clone(),
                idempotency_key: idempotency_key.map(str::to_string),
                action_type: "RescheduleMeeting".to_string(),
                target_id: Some(target_id.clone()),
                payload_json,
                risk_level: "medium".to_string(),
                status: status.as_str().to_string(),
                result_message: Some(msg.clone()),
                error_message: None,
                created_at_ms: now,
                updated_at_ms: now_ms(),
            })?;
            Ok(ActionExecutionResult {
                execution_id: exec_id,
                status,
                action_type: "RescheduleMeeting".to_string(),
                target_id: Some(target_id),
                message: msg,
                verified,
                matched_paths: Vec::new(),
                clarification_candidates: Vec::new(),
            })
        }
        PlannedAction::OpenApplication { app_name } => {
            let clean = sanitize_app_name(&app_name)?;
            let launched_ok = if cfg!(test) || std::env::var("VOXQUEST_SUPPRESS_AUTO_OPEN").is_ok() {
                true
            } else {
                std::process::Command::new("/usr/bin/open")
                    .args(["-a", &clean])
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false)
            };
            let status = if launched_ok {
                ExecutionStatus::Succeeded
            } else {
                ExecutionStatus::Failed
            };
            let msg = if launched_ok {
                format!("Launched '{}'", clean)
            } else {
                format!("Failed to launch '{}'", clean)
            };
            Ok(ActionExecutionResult {
                execution_id: exec_id,
                status,
                action_type: "OpenApplication".to_string(),
                target_id: Some(clean),
                message: msg,
                verified: launched_ok,
                matched_paths: Vec::new(),
                clarification_candidates: Vec::new(),
            })
        }
        PlannedAction::FindFile { root_dir, query } => {
            let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
            let safe_root = validate_safe_search_root(&root_dir, &home)?;
            let q_lower = query.trim().to_lowercase();
            let mut found = Vec::new();
            if let Ok(entries) = std::fs::read_dir(&safe_root) {
                for entry in entries.flatten().take(200) {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if name.to_lowercase().contains(&q_lower) {
                        found.push(entry.path().to_string_lossy().to_string());
                        if found.len() >= 20 {
                            break;
                        }
                    }
                }
            }
            Ok(ActionExecutionResult {
                execution_id: exec_id,
                status: ExecutionStatus::Succeeded,
                action_type: "FindFile".to_string(),
                target_id: None,
                message: format!("Found {} matching entries", found.len()),
                verified: true,
                matched_paths: found,
                clarification_candidates: Vec::new(),
            })
        }
    }
}

/// Consumes and executes (or cancels) a pending high-risk confirmation proposal.
/// Enforces single-use consumption, expiration, and exact payload binding.
pub fn confirm_pending_proposal(
    ctx: &mut ConversationContext,
    store: &StoreService,
    proposal_id: &str,
    approve: bool,
    current_ms: i64,
) -> Result<ActionExecutionResult, String> {
    ctx.prune_expired(current_ms);
    let pending = ctx
        .pending_confirmation
        .take()
        .filter(|p| p.proposal_id == proposal_id && current_ms <= p.expires_at_ms)
        .ok_or_else(|| "No matching pending confirmation found or proposal expired.".to_string())?;

    if !approve {
        return Ok(ActionExecutionResult {
            execution_id: proposal_id.to_string(),
            status: ExecutionStatus::Cancelled,
            action_type: pending.action_type,
            target_id: pending.target_id,
            message: "Action cancelled by user.".to_string(),
            verified: true,
            matched_paths: Vec::new(),
            clarification_candidates: Vec::new(),
        });
    }

    let planned: PlannedAction = serde_json::from_str(&pending.payload_json)
        .map_err(|e| format!("Invalid pending payload: {}", e))?;
    execute_planned_action(planned, None, true, ctx, store)
}

/// Routes a voice transcript through the typed action planner only when it matches
/// an explicit, crisp command (never multi-sentence prose dictation).
/// Returns `Ok(None)` for ordinary dictation so the caller inserts text normally.
pub fn try_route_voice_command(
    text: &str,
    idempotency_key: &str,
    ctx: &mut ConversationContext,
    store: &StoreService,
) -> Result<Option<ActionExecutionResult>, String> {
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.split_whitespace().count() > 18 {
        return Ok(None);
    }
    let normalized = trimmed
        .replace("p. m.", "pm")
        .replace("a. m.", "am")
        .replace("P. M.", "PM")
        .replace("A. M.", "AM")
        .replace("p.m.", "pm")
        .replace("a.m.", "am");
    let body = normalized.trim_end_matches(|c: char| c == '.' || c == '!' || c == '?');
    if body.contains(". ") || body.contains("? ") || body.contains("! ") {
        return Ok(None);
    }

    let planned = plan_action_from_text(trimmed, ctx, store)?;
    if matches!(planned, PlannedAction::Unsupported { .. }) {
        return Ok(None);
    }
    let res = execute_planned_action(planned, Some(idempotency_key), false, ctx, store)?;
    Ok(Some(res))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_store(name: &str) -> (StoreService, PathBuf) {
        let mut p = std::env::temp_dir();
        p.push(format!("voxquest_act_{}_{}.db", name, std::process::id()));
        let _ = std::fs::remove_file(&p);
        (StoreService::new_at_path(p.clone()).unwrap(), p)
    }

    #[test]
    fn test_create_reschedule_confirm_cancel_and_idempotency() {
        let (store, path) = temp_store("lifecycle");
        let mut ctx = ConversationContext::new();

        // 1. Schedule meeting
        let p1 = plan_action_from_text("Schedule a meeting with Sathvik tomorrow at 3 pm", &mut ctx, &store).unwrap();
        let r1 = execute_planned_action(p1.clone(), Some("idem-1"), false, &mut ctx, &store).unwrap();
        assert_eq!(r1.status, ExecutionStatus::Succeeded);
        assert!(r1.verified);

        // Repeat with same idempotency key must not duplicate
        let r1_dup = execute_planned_action(p1, Some("idem-1"), false, &mut ctx, &store).unwrap();
        assert_eq!(r1_dup.execution_id, r1.execution_id);
        assert_eq!(store.list_commitments(false).unwrap().len(), 1);

        // 2. Follow-up reschedule: "Make it 45 minutes"
        let p2 = plan_action_from_text("Make it 45 minutes", &mut ctx, &store).unwrap();
        let r2 = execute_planned_action(p2, None, false, &mut ctx, &store).unwrap();
        assert_eq!(r2.status, ExecutionStatus::Succeeded);
        assert_eq!(store.list_commitments(false).unwrap()[0].duration_mins, 45);

        // 3. Cancel requires confirmation first
        let p3 = plan_action_from_text("Cancel it", &mut ctx, &store).unwrap();
        let r3_unconfirmed = execute_planned_action(p3.clone(), None, false, &mut ctx, &store).unwrap();
        assert_eq!(r3_unconfirmed.status, ExecutionStatus::AwaitingConfirmation);
        assert_eq!(store.list_commitments(false).unwrap().len(), 1);

        // 4. Confirmed cancel succeeds and verifies removal
        let r3_confirmed = execute_planned_action(p3, None, true, &mut ctx, &store).unwrap();
        assert_eq!(r3_confirmed.status, ExecutionStatus::Succeeded);
        assert!(r3_confirmed.verified);
        assert!(store.list_commitments(false).unwrap().is_empty());

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn test_security_boundaries_reject_shell_injection_and_path_traversal() {
        assert!(sanitize_app_name("Notes; rm -rf /").is_err());
        assert!(sanitize_app_name("$(whoami)").is_err());
        assert!(sanitize_app_name("Safari").is_ok());

        let home = dirs::home_dir().unwrap();
        assert!(validate_safe_search_root("/etc", &home).is_err());
    }

    #[test]
    fn test_end_to_end_move_meeting_we_just_discussed_across_restart() {
        let (store, path) = temp_store("e2e_move_discussed");
        let mut ctx = ConversationContext::new();

        // 1. Create a meeting
        let p_create = plan_action_from_text("Schedule a meeting with Sathvik today at 3 pm", &mut ctx, &store).unwrap();
        let r_create = execute_planned_action(p_create, None, false, &mut ctx, &store).unwrap();
        assert_eq!(r_create.status, ExecutionStatus::Succeeded);

        // 2. Simulate app restart (fresh ConversationContext, reopened StoreService)
        let reopened_store = StoreService::new_at_path(path.clone()).unwrap();
        let mut fresh_ctx = ConversationContext::new();

        let p_move = plan_action_from_text(
            "Move the meeting we just discussed to tomorrow at 10",
            &mut fresh_ctx,
            &reopened_store,
        )
        .unwrap();
        let r_move = execute_planned_action(p_move, None, false, &mut fresh_ctx, &reopened_store).unwrap();
        assert_eq!(r_move.status, ExecutionStatus::Succeeded);
        assert!(r_move.verified);

        // 3. Reopen SQLite again and verify persisted state
        let after_restart = StoreService::new_at_path(path.clone()).unwrap();
        let commits = after_restart.list_commitments(false).unwrap();
        assert_eq!(commits.len(), 1);
        assert_eq!(commits[0].day_key.as_deref(), Some("tomorrow"));
        assert_eq!(commits[0].time_str.as_deref(), Some("10:00"));

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn test_adversarial_confirmation_replay_expiry_mismatch_and_symlink_traversal() {
        let (store, path) = temp_store("adversarial_sec");
        let mut ctx = ConversationContext::new();

        // Create meeting
        let p_create = plan_action_from_text("Schedule a meeting with QA today at 4 pm", &mut ctx, &store).unwrap();
        execute_planned_action(p_create, None, false, &mut ctx, &store).unwrap();

        // Propose CancelMeeting (unconfirmed -> AwaitingConfirmation)
        let p_cancel = plan_action_from_text("Cancel it", &mut ctx, &store).unwrap();
        let r_wait = execute_planned_action(p_cancel, None, false, &mut ctx, &store).unwrap();
        assert_eq!(r_wait.status, ExecutionStatus::AwaitingConfirmation);
        let prop_id = r_wait.execution_id.clone();

        // 1. Wrong proposal_id must fail
        let wrong_id = confirm_pending_proposal(&mut ctx, &store, "wrong-proposal-id", true, now_ms());
        assert!(wrong_id.is_err());

        // 2. Expired proposal must fail (simulate +10 minutes)
        let p_cancel2 = plan_action_from_text("Cancel it", &mut ctx, &store).unwrap();
        let r_wait2 = execute_planned_action(p_cancel2, None, false, &mut ctx, &store).unwrap();
        let expired = confirm_pending_proposal(
            &mut ctx,
            &store,
            &r_wait2.execution_id,
            true,
            now_ms() + 10 * 60 * 1000,
        );
        assert!(expired.is_err());
        assert_eq!(store.list_commitments(false).unwrap().len(), 1);

        // 3. Valid confirmation succeeds, and replay with same ID fails
        let p_cancel3 = plan_action_from_text("Cancel it", &mut ctx, &store).unwrap();
        let r_wait3 = execute_planned_action(p_cancel3, None, false, &mut ctx, &store).unwrap();
        let ok = confirm_pending_proposal(&mut ctx, &store, &r_wait3.execution_id, true, now_ms()).unwrap();
        assert_eq!(ok.status, ExecutionStatus::Succeeded);
        assert!(ok.verified);
        let replay = confirm_pending_proposal(&mut ctx, &store, &r_wait3.execution_id, true, now_ms());
        assert!(replay.is_err(), "Replaying a consumed proposal_id must fail");
        let _ = prop_id;

        // 4. Symlink pointing outside allowed base (/etc) must be rejected by canonicalize()
        #[cfg(unix)]
        {
            let home = dirs::home_dir().unwrap();
            let link_path = std::env::temp_dir().join(format!("voxquest_sym_{}", std::process::id()));
            let _ = std::fs::remove_file(&link_path);
            if std::os::unix::fs::symlink("/etc", &link_path).is_ok() {
                assert!(validate_safe_search_root(&link_path.to_string_lossy(), &home).is_err());
                let _ = std::fs::remove_file(&link_path);
            }
        }

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn test_voice_command_routing_distinguishes_commands_from_dictation_and_persists() {
        let (store, path) = temp_store("voice_routing");
        let mut ctx = ConversationContext::new();

        // 1 & 5 & 6. Supported scheduling command routes to typed action engine, persists in SQLite,
        // and returns Some(result) so dictation insertion is skipped.
        let sched = try_route_voice_command(
            "Schedule a meeting with Sathvik tomorrow at 3 PM.",
            "sess-voice-1",
            &mut ctx,
            &store,
        )
        .unwrap()
        .expect("Supported scheduling command must route to typed action engine");
        assert_eq!(sched.status, ExecutionStatus::Succeeded);
        assert!(sched.verified);

        let reopened = StoreService::new_at_path(path.clone()).unwrap();
        assert_eq!(reopened.list_commitments(false).unwrap().len(), 1);

        // 2 & 7. Ordinary sentence mentioning "schedule" remains dictation (returns None)
        let prose = try_route_voice_command(
            "I need to schedule some time to study tomorrow.",
            "sess-voice-2",
            &mut ctx,
            &store,
        )
        .unwrap();
        assert!(prose.is_none(), "Ordinary prose must remain dictation, not trigger an action");
        assert_eq!(store.list_commitments(false).unwrap().len(), 1);

        // 3 & 4. Consequential command ("Cancel it") pauses for confirmation without deleting
        let cancel = try_route_voice_command("Cancel it", "sess-voice-3", &mut ctx, &store)
            .unwrap()
            .expect("Cancel command must be routed");
        assert_eq!(cancel.status, ExecutionStatus::AwaitingConfirmation);
        assert_eq!(store.list_commitments(false).unwrap().len(), 1);

        // 4. Ambiguous command does not mutate persistent state
        let sched2 = try_route_voice_command(
            "Schedule a meeting with Sathvik Friday at 4 PM.",
            "sess-voice-4",
            &mut ctx,
            &store,
        )
        .unwrap()
        .unwrap();
        assert_eq!(sched2.status, ExecutionStatus::Succeeded);
        let ambig = try_route_voice_command(
            "Cancel the meeting with Sathvik",
            "sess-voice-5",
            &mut ctx,
            &store,
        )
        .unwrap()
        .unwrap();
        assert!(!ambig.clarification_candidates.is_empty());
        assert_eq!(store.list_commitments(false).unwrap().len(), 2);

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn test_invalid_time_rejected_and_reminder_uses_parsed_datetime() {
        let (store, path) = temp_store("invalid_time_reminder");
        let mut ctx = ConversationContext::new();

        // "Schedule at 25:99." must be rejected without mutating commitments
        let bad = plan_action_from_text("Schedule at 25:99.", &mut ctx, &store).unwrap();
        assert!(
            matches!(bad, PlannedAction::Unsupported { .. }),
            "Invalid time 25:99 must be rejected, got {:?}",
            bad
        );
        assert!(store.list_commitments(false).unwrap().is_empty());

        // "Do something impossible." must not mutate any table
        let impossible = plan_action_from_text("Do something impossible.", &mut ctx, &store).unwrap();
        assert!(matches!(impossible, PlannedAction::Unsupported { .. }));
        assert!(store.list_commitments(false).unwrap().is_empty());
        assert!(store.list_tasks(false).unwrap().is_empty());
        assert!(store.list_reminders(false).unwrap().is_empty());

        // "Remind me to call the client tomorrow at 10 AM." must compute remind_at_ms > now + 2 hours (not hardcoded +1h)
        let before = now_ms();
        let rem = plan_action_from_text(
            "Remind me to call the client tomorrow at 10 AM.",
            &mut ctx,
            &store,
        )
        .unwrap();
        match rem {
            PlannedAction::CreateReminder { remind_at_ms, .. } => {
                assert!(
                    remind_at_ms > before + 2 * 3600 * 1000,
                    "Expected tomorrow reminder > +2h from now, got delta {} ms",
                    remind_at_ms - before
                );
            }
            other => panic!("Expected CreateReminder, got {:?}", other),
        }

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn test_scheduled_meeting_creates_linked_15_min_reminder() {
        let (store, path) = temp_store("auto_reminder_15m");
        let mut ctx = ConversationContext::new();
        let planned = plan_action_from_text(
            "Schedule a meeting with Satvik tomorrow at 3:00 PM and remind me before 15 minutes",
            &mut ctx,
            &store,
        )
        .unwrap();
        let res = execute_planned_action(planned, None, false, &mut ctx, &store).unwrap();
        assert!(res.verified);
        assert!(res.message.contains("15 min before"), "Got: {}", res.message);
        let meet_id = res.target_id.expect("commitment id");
        let rems = store.list_reminders(false).unwrap();
        assert_eq!(rems.len(), 1, "Expected 1 linked auto-reminder");
        assert_eq!(rems[0].linked_entity_type.as_deref(), Some("commitment"));
        assert_eq!(rems[0].linked_entity_id.as_deref(), Some(meet_id.as_str()));
        assert!(rems[0].title.starts_with("15 min before:"));
        assert_eq!(extract_remind_before_mins("schedule sync at 4 pm"), 15);
        assert_eq!(extract_remind_before_mins("schedule sync at 4 pm remind me before 10 minutes"), 10);

        // Verify local timezone math (IST +05:30): 3:00 PM IST on 2026-01-01 = 09:30 UTC;
        // 15 min before = 09:15 UTC (not 14:45 UTC).
        let ist_offset_ms = 5 * 3_600_000 + 30 * 60_000;
        let jan1_00utc = 1_767_225_600_000i64; // 2026-01-01T00:00:00Z (05:30 IST)
        let rem_utc = compute_meeting_reminder_epoch_ms_with_offset(
            Some("today"),
            Some("15:00"),
            15,
            jan1_00utc,
            ist_offset_ms,
        );
        let expected_0915_utc = jan1_00utc + (9 * 60 + 15) * 60_000;
        assert_eq!(rem_utc, expected_0915_utc, "Expected 09:15 UTC for 14:45 IST reminder");

        // Cancelling the meeting (confirmed) must cancel its linked reminder.
        let cancel_res = execute_planned_action(
            PlannedAction::CancelMeeting {
                target_id: meet_id.clone(),
                title: "Satvik meeting".to_string(),
            },
            None,
            true,
            &mut ctx,
            &store,
        )
        .unwrap();
        assert!(cancel_res.verified);
        let remaining_active_rems: Vec<_> = store
            .list_reminders(false)
            .unwrap()
            .into_iter()
            .filter(|r| r.linked_entity_id.as_deref() == Some(meet_id.as_str()))
            .collect();
        assert!(remaining_active_rems.is_empty(), "Cancelled meeting reminder must be removed");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn test_phase1_risk_tier_classification() {
        assert_eq!(
            PlannedAction::OpenApplication {
                app_name: "Finder".to_string()
            }
            .risk_tier(),
            RiskTier::Auto
        );
        assert_eq!(
            PlannedAction::FindFile {
                root_dir: "/tmp".to_string(),
                query: "report".to_string()
            }
            .risk_tier(),
            RiskTier::Auto
        );
        assert_eq!(
            PlannedAction::CreateTask {
                title: "Write tests".to_string(),
                priority: "high".to_string(),
                due_date: None,
            }
            .risk_tier(),
            RiskTier::Preview
        );
        assert_eq!(
            PlannedAction::CancelMeeting {
                target_id: "m1".to_string(),
                title: "Standup".to_string(),
            }
            .risk_tier(),
            RiskTier::Confirm
        );
        assert!(PlannedAction::CancelMeeting {
            target_id: "m1".to_string(),
            title: "Standup".to_string(),
        }
        .requires_confirmation());
        assert_eq!(
            PlannedAction::Unsupported {
                reason: "shell exec".to_string()
            }
            .risk_tier(),
            RiskTier::Restricted
        );
    }
}
