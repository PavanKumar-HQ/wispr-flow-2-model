use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const CURRENT_SCHEMA_VERSION: i64 = 2;

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

fn parse_iso_date_to_epoch_ms(s: &str) -> Option<i64> {
    let date_part = s.split('T').next()?.trim();
    let mut parts = date_part.split('-');
    let y: i64 = parts.next()?.parse().ok()?;
    let m: i64 = parts.next()?.parse().ok()?;
    let d: i64 = parts.next()?.parse().ok()?;
    // Howard Hinnant's days_from_civil algorithm
    let y_adj = y - if m <= 2 { 1 } else { 0 };
    let era = if y_adj >= 0 { y_adj } else { y_adj - 399 } / 400;
    let yoe = y_adj - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    let mut hour: i64 = 9;
    let mut min: i64 = 0;
    if let Some(time_part) = s.split('T').nth(1) {
        let clean = time_part.trim_end_matches('Z');
        let mut tp = clean.split(':');
        if let (Some(h), Some(mn)) = (tp.next(), tp.next()) {
            hour = h.parse().unwrap_or(9);
            min = mn.get(..2).and_then(|v| v.parse().ok()).unwrap_or(0);
        }
    }
    Some((days * 86_400 + hour * 3600 + min * 60) * 1000)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TaskRecord {
    pub id: String,
    pub title: String,
    pub entity_type: String, // "task", "reminder", "idea", "dont_forget", "followup", "event", "expense"
    pub status: String,      // "pending", "completed", "cancelled"
    pub priority: String,    // "low", "medium", "high"
    pub due_date: Option<String>, // YYYY-MM-DD
    pub recurrence: String,  // "none", "daily", "weekly", "monthly"
    pub category: Option<String>,
    pub amount_minor: Option<i64>,
    pub subtasks_json: String,
    pub source: String,      // "voxquest", "legacy_localstorage", "legacy_dexie", "voice"
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
    pub completed_at_ms: Option<i64>,
    pub deleted_at_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ReminderRecord {
    pub id: String,
    pub title: String,
    pub remind_at_ms: i64,
    pub timezone: String,
    pub status: String, // "scheduled", "triggered", "completed", "cancelled"
    pub recurrence: String,
    pub linked_entity_type: Option<String>,
    pub linked_entity_id: Option<String>,
    pub source: String,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
    pub deleted_at_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CommitmentRecord {
    pub id: String,
    pub title: String,
    pub platform: String,
    pub meeting_url: Option<String>,
    pub start_at_ms: Option<i64>,
    pub duration_mins: i64,
    pub day_key: Option<String>,  // YYYY-MM-DD
    pub time_str: Option<String>, // e.g. "15:00" or "Today • 3:00 PM"
    pub status: String,           // "scheduled", "completed", "cancelled"
    pub source: String,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
    pub deleted_at_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MeetingRow {
    pub id: String,
    pub title: String,
    pub platform: String,
    pub meeting_url: Option<String>,
    pub status: String, // "recording", "completed", "cancelled", "interrupted"
    pub started_at_ms: i64,
    pub ended_at_ms: Option<i64>,
    pub duration_seconds: i64,
    pub summary_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MeetingSegmentRow {
    pub id: String,
    pub meeting_id: String,
    pub speaker: String,
    pub text: String,
    pub timestamp_offset_secs: i64,
    pub is_user: bool,
    pub seq: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ActionExecutionRecord {
    pub id: String,
    pub idempotency_key: Option<String>,
    pub action_type: String,
    pub target_id: Option<String>,
    pub payload_json: String,
    pub risk_level: String, // "low", "medium", "high"
    pub status: String,     // "planned", "awaiting_confirmation", "running", "succeeded", "failed", "cancelled", "verification_failed"
    pub result_message: Option<String>,
    pub error_message: Option<String>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LegacyTodoInput {
    pub id: String,
    pub title: String,
    #[serde(default = "default_entity_type", alias = "entityType")]
    pub entity_type: String,
    #[serde(default)]
    pub completed: bool,
    #[serde(default = "default_priority")]
    pub priority: String,
    #[serde(default, alias = "dueDate")]
    pub due_date: Option<String>,
    #[serde(default = "default_recurrence")]
    pub recurrence: String,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default, alias = "amountMinor")]
    pub amount_minor: Option<i64>,
    #[serde(default)]
    pub subtasks: serde_json::Value,
    #[serde(default, alias = "createdAt")]
    pub created_at: Option<i64>,
    #[serde(default, alias = "completedAt")]
    pub completed_at: Option<i64>,
}

fn default_entity_type() -> String {
    "task".to_string()
}
fn default_priority() -> String {
    "medium".to_string()
}
fn default_recurrence() -> String {
    "none".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LegacyCommitmentInput {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub platform: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default, alias = "durationMins")]
    pub duration_mins: Option<i64>,
    #[serde(default, alias = "dayKey")]
    pub day_key: Option<String>,
    #[serde(default, alias = "timeStr")]
    pub time_str: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LegacyReminderInput {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub date: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default = "default_recurrence")]
    pub recurrence: String,
    #[serde(default, alias = "linkedType")]
    pub linked_type: Option<String>,
    #[serde(default, alias = "linkedId")]
    pub linked_id: Option<String>,
    #[serde(default, alias = "createdAt")]
    pub created_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LegacyMigrationPayload {
    #[serde(default)]
    pub local_todos: Vec<LegacyTodoInput>,
    #[serde(default)]
    pub local_commitments: Vec<LegacyCommitmentInput>,
    #[serde(default)]
    pub dexie_tasks: Vec<LegacyTodoInput>,
    #[serde(default)]
    pub dexie_reminders: Vec<LegacyReminderInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MigrationReport {
    pub schema_version: i64,
    pub backup_path: Option<String>,
    pub imported_tasks: usize,
    pub imported_reminders: usize,
    pub imported_commitments: usize,
    pub skipped_duplicates: usize,
    pub quarantined_invalid: usize,
    pub conflicts_preserved: usize,
    pub integrity_ok: bool,
    pub already_migrated: bool,
}

#[derive(Clone)]
pub struct StoreService {
    db_path: PathBuf,
}

impl StoreService {
    pub fn default_db_path() -> PathBuf {
        let mut dir = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
        dir.push("VoxQuest");
        let _ = std::fs::create_dir_all(&dir);
        dir.join("voxquest_history.db")
    }

    pub fn new() -> Result<Self, String> {
        Self::new_at_path(Self::default_db_path())
    }

    pub fn new_at_path(db_path: PathBuf) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let svc = Self { db_path };
        svc.ensure_schema()?;
        Ok(svc)
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    fn open_conn(&self) -> Result<Connection, String> {
        let conn = Connection::open(&self.db_path).map_err(|e| format!("Failed to open DB: {}", e))?;
        let _ = conn.busy_timeout(std::time::Duration::from_secs(5));
        let _ = conn.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;",
        );
        Ok(conn)
    }

    pub fn ensure_schema(&self) -> Result<(), String> {
        let conn = self.open_conn()?;
        conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                applied_at_ms INTEGER NOT NULL,
                status TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                entity_type TEXT NOT NULL,
                status TEXT NOT NULL,
                priority TEXT NOT NULL,
                due_date TEXT,
                recurrence TEXT NOT NULL,
                category TEXT,
                amount_minor INTEGER,
                subtasks_json TEXT NOT NULL,
                source TEXT NOT NULL,
                created_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL,
                completed_at_ms INTEGER,
                deleted_at_ms INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_tasks_status_due ON tasks(status, due_date);

            CREATE TABLE IF NOT EXISTS reminders (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                remind_at_ms INTEGER NOT NULL,
                timezone TEXT NOT NULL,
                status TEXT NOT NULL,
                recurrence TEXT NOT NULL,
                linked_entity_type TEXT,
                linked_entity_id TEXT,
                source TEXT NOT NULL,
                created_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL,
                deleted_at_ms INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_reminders_remind_at ON reminders(status, remind_at_ms);

            CREATE TABLE IF NOT EXISTS commitments (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                platform TEXT NOT NULL,
                meeting_url TEXT,
                start_at_ms INTEGER,
                duration_mins INTEGER NOT NULL,
                day_key TEXT,
                time_str TEXT,
                status TEXT NOT NULL,
                source TEXT NOT NULL,
                created_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL,
                deleted_at_ms INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_commitments_day_key ON commitments(day_key, start_at_ms);

            CREATE TABLE IF NOT EXISTS meetings (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                platform TEXT NOT NULL,
                meeting_url TEXT,
                status TEXT NOT NULL,
                started_at_ms INTEGER NOT NULL,
                ended_at_ms INTEGER,
                duration_seconds INTEGER NOT NULL,
                summary_json TEXT
            );

            CREATE TABLE IF NOT EXISTS meeting_segments (
                id TEXT PRIMARY KEY,
                meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
                speaker TEXT NOT NULL,
                text TEXT NOT NULL,
                timestamp_offset_secs INTEGER NOT NULL,
                is_user INTEGER NOT NULL,
                seq INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_meeting_segments_meeting ON meeting_segments(meeting_id, seq);

            CREATE TABLE IF NOT EXISTS action_executions (
                id TEXT PRIMARY KEY,
                idempotency_key TEXT UNIQUE,
                action_type TEXT NOT NULL,
                target_id TEXT,
                payload_json TEXT NOT NULL,
                risk_level TEXT NOT NULL,
                status TEXT NOT NULL,
                result_message TEXT,
                error_message TEXT,
                created_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_action_exec_status ON action_executions(status, created_at_ms);

            CREATE TABLE IF NOT EXISTS migration_quarantine (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_store TEXT NOT NULL,
                raw_id TEXT,
                reason TEXT NOT NULL,
                payload_preview TEXT NOT NULL,
                created_at_ms INTEGER NOT NULL
            );
            ",
        )
        .map_err(|e| format!("Phase 2 schema init failed: {}", e))?;

        Ok(())
    }

    pub fn backup_path(&self) -> PathBuf {
        let mut p = self.db_path.as_os_str().to_os_string();
        p.push(".pre_v2.bak");
        PathBuf::from(p)
    }

    pub fn create_pre_migration_backup(&self) -> Result<Option<PathBuf>, String> {
        if !self.db_path.exists() {
            return Ok(None);
        }
        let bak = self.backup_path();
        if !bak.exists() {
            std::fs::copy(&self.db_path, &bak)
                .map_err(|e| format!("Failed to create pre-v2 backup: {}", e))?;
        }
        Ok(Some(bak))
    }

    pub fn restore_pre_migration_backup(&self) -> Result<bool, String> {
        let bak = self.backup_path();
        if !bak.exists() {
            return Ok(false);
        }
        std::fs::copy(&bak, &self.db_path)
            .map_err(|e| format!("Failed to restore pre-v2 backup: {}", e))?;
        Ok(true)
    }

    pub fn has_completed_v2_migration(&self) -> Result<bool, String> {
        let conn = self.open_conn()?;
        let status: Option<String> = conn
            .query_row(
                "SELECT status FROM schema_migrations WHERE version = ?1",
                params![CURRENT_SCHEMA_VERSION],
                |r| r.get(0),
            )
            .ok();
        Ok(status.as_deref() == Some("verified"))
    }

    pub fn migrate_legacy_payload(&self, payload: &LegacyMigrationPayload) -> Result<MigrationReport, String> {
        self.ensure_schema()?;
        let bak = self.create_pre_migration_backup()?;
        let already = self.has_completed_v2_migration()?;

        let mut conn = self.open_conn()?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to start migration transaction: {}", e))?;

        let now = now_ms();
        let mut imported_tasks = 0usize;
        let mut imported_reminders = 0usize;
        let mut imported_commitments = 0usize;
        let mut skipped_duplicates = 0usize;
        let mut quarantined_invalid = 0usize;
        let mut conflicts_preserved = 0usize;

        let mut import_todo = |item: &LegacyTodoInput, prefix: &str, source_tag: &str| -> Result<(), String> {
            let title = item.title.trim();
            if title.is_empty() || item.id.trim().is_empty() {
                quarantined_invalid += 1;
                tx.execute(
                    "INSERT INTO migration_quarantine (source_store, raw_id, reason, payload_preview, created_at_ms)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![
                        source_tag,
                        item.id,
                        "missing_title_or_id",
                        format!("len={}", title.len()),
                        now
                    ],
                )
                .map_err(|e| e.to_string())?;
                return Ok(());
            }

            let stable_id = if prefix.is_empty() {
                item.id.trim().to_string()
            } else {
                format!("{}{}", prefix, item.id.trim())
            };

            let status = if item.completed { "completed" } else { "pending" };
            let exists_id: Option<String> = tx
                .query_row("SELECT id FROM tasks WHERE id = ?1", params![&stable_id], |r| r.get(0))
                .ok();
            if exists_id.is_some() {
                skipped_duplicates += 1;
                return Ok(());
            }

            // Detect semantic conflict (same normalized title + due_date, different ID & status)
            let conflict_count: i64 = tx
                .query_row(
                    "SELECT count(*) FROM tasks WHERE lower(trim(title)) = lower(?1) AND coalesce(due_date, '') = coalesce(?2, '') AND status != ?3 AND deleted_at_ms IS NULL",
                    params![title, item.due_date, status],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            if conflict_count > 0 {
                conflicts_preserved += 1;
            }

            let subtasks_json = if item.subtasks.is_null() {
                "[]".to_string()
            } else {
                serde_json::to_string(&item.subtasks).unwrap_or_else(|_| "[]".to_string())
            };
            let created = item.created_at.unwrap_or(now);

            tx.execute(
                "INSERT INTO tasks (id, title, entity_type, status, priority, due_date, recurrence, category, amount_minor, subtasks_json, source, created_at_ms, updated_at_ms, completed_at_ms, deleted_at_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, NULL)",
                params![
                    stable_id,
                    title,
                    item.entity_type,
                    status,
                    item.priority,
                    item.due_date,
                    item.recurrence,
                    item.category,
                    item.amount_minor,
                    subtasks_json,
                    source_tag,
                    created,
                    now,
                    item.completed_at,
                ],
            )
            .map_err(|e| format!("Insert migrated task failed: {}", e))?;
            imported_tasks += 1;
            Ok(())
        };

        for t in &payload.local_todos {
            import_todo(t, "legacy-ls-todo-", "legacy_localstorage")?;
        }
        for t in &payload.dexie_tasks {
            import_todo(t, "", "legacy_dexie")?;
        }

        for r in &payload.dexie_reminders {
            let title = r.title.trim();
            if title.is_empty() || r.id.trim().is_empty() {
                quarantined_invalid += 1;
                tx.execute(
                    "INSERT INTO migration_quarantine (source_store, raw_id, reason, payload_preview, created_at_ms)
                     VALUES ('legacy_dexie_reminders', ?1, 'missing_title_or_id', ?2, ?3)",
                    params![r.id, format!("len={}", title.len()), now],
                )
                .map_err(|e| e.to_string())?;
                continue;
            }
            let stable_id = r.id.trim().to_string();
            let exists_id: Option<String> = tx
                .query_row("SELECT id FROM reminders WHERE id = ?1", params![&stable_id], |row| row.get(0))
                .ok();
            if exists_id.is_some() {
                skipped_duplicates += 1;
                continue;
            }
            let remind_at = r
                .date
                .as_deref()
                .and_then(parse_iso_date_to_epoch_ms)
                .unwrap_or(now);
            let status = r.status.clone().unwrap_or_else(|| "scheduled".to_string());
            let created = r.created_at.unwrap_or(now);
            tx.execute(
                "INSERT INTO reminders (id, title, remind_at_ms, timezone, status, recurrence, linked_entity_type, linked_entity_id, source, created_at_ms, updated_at_ms, deleted_at_ms)
                 VALUES (?1, ?2, ?3, 'local', ?4, ?5, ?6, ?7, 'legacy_dexie', ?8, ?9, NULL)",
                params![
                    stable_id,
                    title,
                    remind_at,
                    status,
                    r.recurrence,
                    r.linked_type,
                    r.linked_id,
                    created,
                    now
                ],
            )
            .map_err(|e| format!("Insert migrated reminder failed: {}", e))?;
            imported_reminders += 1;
        }

        for c in &payload.local_commitments {
            let title = c.title.trim();
            if title.is_empty() || c.id.trim().is_empty() {
                quarantined_invalid += 1;
                tx.execute(
                    "INSERT INTO migration_quarantine (source_store, raw_id, reason, payload_preview, created_at_ms)
                     VALUES ('legacy_localstorage_commitments', ?1, 'missing_title_or_id', ?2, ?3)",
                    params![c.id, format!("len={}", title.len()), now],
                )
                .map_err(|e| e.to_string())?;
                continue;
            }
            let stable_id = format!("legacy-ls-commitment-{}", c.id.trim());
            let exists_id: Option<String> = tx
                .query_row("SELECT id FROM commitments WHERE id = ?1", params![&stable_id], |row| row.get(0))
                .ok();
            if exists_id.is_some() {
                skipped_duplicates += 1;
                continue;
            }
            let platform = if c.platform.trim().is_empty() {
                "Google Meet".to_string()
            } else {
                c.platform.clone()
            };
            let duration = c.duration_mins.unwrap_or(30).max(5);
            tx.execute(
                "INSERT INTO commitments (id, title, platform, meeting_url, start_at_ms, duration_mins, day_key, time_str, status, source, created_at_ms, updated_at_ms, deleted_at_ms)
                 VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6, ?7, 'scheduled', 'legacy_localstorage', ?8, ?9, NULL)",
                params![
                    stable_id,
                    title,
                    platform,
                    c.url,
                    duration,
                    c.day_key,
                    c.time_str,
                    now,
                    now
                ],
            )
            .map_err(|e| format!("Insert migrated commitment failed: {}", e))?;
            imported_commitments += 1;
        }

        // Integrity verification before committing migration marker
        let quick_check: String = tx
            .query_row("PRAGMA quick_check", [], |r| r.get(0))
            .map_err(|e| format!("quick_check failed: {}", e))?;
        let fk_violations: i64 = tx
            .prepare("PRAGMA foreign_key_check")
            .and_then(|mut s| s.query_map([], |_| Ok(())).map(|rows| rows.count() as i64))
            .unwrap_or(0);
        let integrity_ok = quick_check.eq_ignore_ascii_case("ok") && fk_violations == 0;
        if !integrity_ok {
            return Err(format!("SQLite integrity check failed: {} (fk={})", quick_check, fk_violations));
        }

        tx.execute(
            "INSERT INTO schema_migrations (version, name, applied_at_ms, status)
             VALUES (?1, 'v2_unified_operational_store', ?2, 'verified')
             ON CONFLICT(version) DO UPDATE SET applied_at_ms = excluded.applied_at_ms, status = 'verified'",
            params![CURRENT_SCHEMA_VERSION, now],
        )
        .map_err(|e| format!("Record schema migration failed: {}", e))?;

        tx.commit().map_err(|e| format!("Commit migration failed: {}", e))?;

        Ok(MigrationReport {
            schema_version: CURRENT_SCHEMA_VERSION,
            backup_path: bak.map(|p| p.to_string_lossy().to_string()),
            imported_tasks,
            imported_reminders,
            imported_commitments,
            skipped_duplicates,
            quarantined_invalid,
            conflicts_preserved,
            integrity_ok,
            already_migrated: already,
        })
    }

    // --- Tasks CRUD ---
    pub fn upsert_task(&self, task: &TaskRecord) -> Result<(), String> {
        let title = task.title.trim();
        if title.is_empty() {
            return Err("Task title cannot be empty".to_string());
        }
        let conn = self.open_conn()?;
        conn.execute(
            "INSERT INTO tasks (id, title, entity_type, status, priority, due_date, recurrence, category, amount_minor, subtasks_json, source, created_at_ms, updated_at_ms, completed_at_ms, deleted_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
             ON CONFLICT(id) DO UPDATE SET
               title = excluded.title,
               entity_type = excluded.entity_type,
               status = excluded.status,
               priority = excluded.priority,
               due_date = excluded.due_date,
               recurrence = excluded.recurrence,
               category = excluded.category,
               amount_minor = excluded.amount_minor,
               subtasks_json = excluded.subtasks_json,
               updated_at_ms = excluded.updated_at_ms,
               completed_at_ms = excluded.completed_at_ms,
               deleted_at_ms = excluded.deleted_at_ms",
            params![
                task.id,
                title,
                task.entity_type,
                task.status,
                task.priority,
                task.due_date,
                task.recurrence,
                task.category,
                task.amount_minor,
                task.subtasks_json,
                task.source,
                task.created_at_ms,
                task.updated_at_ms,
                task.completed_at_ms,
                task.deleted_at_ms,
            ],
        )
        .map_err(|e| format!("Failed to upsert task: {}", e))?;
        Ok(())
    }

    pub fn list_tasks(&self, include_deleted: bool) -> Result<Vec<TaskRecord>, String> {
        let conn = self.open_conn()?;
        let sql = if include_deleted {
            "SELECT id, title, entity_type, status, priority, due_date, recurrence, category, amount_minor, subtasks_json, source, created_at_ms, updated_at_ms, completed_at_ms, deleted_at_ms
             FROM tasks ORDER BY created_at_ms DESC"
        } else {
            "SELECT id, title, entity_type, status, priority, due_date, recurrence, category, amount_minor, subtasks_json, source, created_at_ms, updated_at_ms, completed_at_ms, deleted_at_ms
             FROM tasks WHERE deleted_at_ms IS NULL ORDER BY created_at_ms DESC"
        };
        let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(TaskRecord {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    entity_type: r.get(2)?,
                    status: r.get(3)?,
                    priority: r.get(4)?,
                    due_date: r.get(5)?,
                    recurrence: r.get(6)?,
                    category: r.get(7)?,
                    amount_minor: r.get(8)?,
                    subtasks_json: r.get(9)?,
                    source: r.get(10)?,
                    created_at_ms: r.get(11)?,
                    updated_at_ms: r.get(12)?,
                    completed_at_ms: r.get(13)?,
                    deleted_at_ms: r.get(14)?,
                })
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.filter_map(|x| x.ok()).collect())
    }

    pub fn soft_delete_task(&self, id: &str) -> Result<bool, String> {
        let conn = self.open_conn()?;
        let now = now_ms();
        let affected = conn
            .execute(
                "UPDATE tasks SET deleted_at_ms = ?1, updated_at_ms = ?1 WHERE id = ?2 AND deleted_at_ms IS NULL",
                params![now, id],
            )
            .map_err(|e| e.to_string())?;
        Ok(affected > 0)
    }

    // --- Commitments CRUD ---
    pub fn upsert_commitment(&self, item: &CommitmentRecord) -> Result<(), String> {
        let title = item.title.trim();
        if title.is_empty() {
            return Err("Commitment title cannot be empty".to_string());
        }
        let conn = self.open_conn()?;
        conn.execute(
            "INSERT INTO commitments (id, title, platform, meeting_url, start_at_ms, duration_mins, day_key, time_str, status, source, created_at_ms, updated_at_ms, deleted_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
             ON CONFLICT(id) DO UPDATE SET
               title = excluded.title,
               platform = excluded.platform,
               meeting_url = excluded.meeting_url,
               start_at_ms = excluded.start_at_ms,
               duration_mins = excluded.duration_mins,
               day_key = excluded.day_key,
               time_str = excluded.time_str,
               status = excluded.status,
               updated_at_ms = excluded.updated_at_ms,
               deleted_at_ms = excluded.deleted_at_ms",
            params![
                item.id,
                title,
                item.platform,
                item.meeting_url,
                item.start_at_ms,
                item.duration_mins,
                item.day_key,
                item.time_str,
                item.status,
                item.source,
                item.created_at_ms,
                item.updated_at_ms,
                item.deleted_at_ms,
            ],
        )
        .map_err(|e| format!("Failed to upsert commitment: {}", e))?;
        Ok(())
    }

    pub fn list_commitments(&self, include_deleted: bool) -> Result<Vec<CommitmentRecord>, String> {
        let conn = self.open_conn()?;
        let sql = if include_deleted {
            "SELECT id, title, platform, meeting_url, start_at_ms, duration_mins, day_key, time_str, status, source, created_at_ms, updated_at_ms, deleted_at_ms
             FROM commitments ORDER BY created_at_ms DESC"
        } else {
            "SELECT id, title, platform, meeting_url, start_at_ms, duration_mins, day_key, time_str, status, source, created_at_ms, updated_at_ms, deleted_at_ms
             FROM commitments WHERE deleted_at_ms IS NULL ORDER BY created_at_ms DESC"
        };
        let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(CommitmentRecord {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    platform: r.get(2)?,
                    meeting_url: r.get(3)?,
                    start_at_ms: r.get(4)?,
                    duration_mins: r.get(5)?,
                    day_key: r.get(6)?,
                    time_str: r.get(7)?,
                    status: r.get(8)?,
                    source: r.get(9)?,
                    created_at_ms: r.get(10)?,
                    updated_at_ms: r.get(11)?,
                    deleted_at_ms: r.get(12)?,
                })
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.filter_map(|x| x.ok()).collect())
    }

    pub fn soft_delete_commitment(&self, id: &str) -> Result<bool, String> {
        let conn = self.open_conn()?;
        let now = now_ms();
        let affected = conn
            .execute(
                "UPDATE commitments SET deleted_at_ms = ?1, status = 'cancelled', updated_at_ms = ?1 WHERE id = ?2 AND deleted_at_ms IS NULL",
                params![now, id],
            )
            .map_err(|e| e.to_string())?;
        Ok(affected > 0)
    }

    // --- Reminders CRUD ---
    pub fn upsert_reminder(&self, r: &ReminderRecord) -> Result<(), String> {
        let title = r.title.trim();
        if title.is_empty() {
            return Err("Reminder title cannot be empty".to_string());
        }
        let conn = self.open_conn()?;
        conn.execute(
            "INSERT INTO reminders (id, title, remind_at_ms, timezone, status, recurrence, linked_entity_type, linked_entity_id, source, created_at_ms, updated_at_ms, deleted_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(id) DO UPDATE SET
               title = excluded.title,
               remind_at_ms = excluded.remind_at_ms,
               timezone = excluded.timezone,
               status = excluded.status,
               recurrence = excluded.recurrence,
               linked_entity_type = excluded.linked_entity_type,
               linked_entity_id = excluded.linked_entity_id,
               updated_at_ms = excluded.updated_at_ms,
               deleted_at_ms = excluded.deleted_at_ms",
            params![
                r.id,
                title,
                r.remind_at_ms,
                r.timezone,
                r.status,
                r.recurrence,
                r.linked_entity_type,
                r.linked_entity_id,
                r.source,
                r.created_at_ms,
                r.updated_at_ms,
                r.deleted_at_ms,
            ],
        )
        .map_err(|e| format!("Failed to upsert reminder: {}", e))?;
        Ok(())
    }

    pub fn list_reminders(&self, include_deleted: bool) -> Result<Vec<ReminderRecord>, String> {
        let conn = self.open_conn()?;
        let sql = if include_deleted {
            "SELECT id, title, remind_at_ms, timezone, status, recurrence, linked_entity_type, linked_entity_id, source, created_at_ms, updated_at_ms, deleted_at_ms
             FROM reminders ORDER BY remind_at_ms ASC"
        } else {
            "SELECT id, title, remind_at_ms, timezone, status, recurrence, linked_entity_type, linked_entity_id, source, created_at_ms, updated_at_ms, deleted_at_ms
             FROM reminders WHERE deleted_at_ms IS NULL ORDER BY remind_at_ms ASC"
        };
        let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(ReminderRecord {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    remind_at_ms: r.get(2)?,
                    timezone: r.get(3)?,
                    status: r.get(4)?,
                    recurrence: r.get(5)?,
                    linked_entity_type: r.get(6)?,
                    linked_entity_id: r.get(7)?,
                    source: r.get(8)?,
                    created_at_ms: r.get(9)?,
                    updated_at_ms: r.get(10)?,
                    deleted_at_ms: r.get(11)?,
                })
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.filter_map(|x| x.ok()).collect())
    }

    /// Atomically returns all due scheduled reminders (`remind_at_ms <= now_ms`)
    /// and marks them `status = 'fired'` so each reminder triggers exactly once,
    /// even across app restarts.
    pub fn claim_due_reminders(&self, now_ms: i64) -> Result<Vec<ReminderRecord>, String> {
        let mut conn = self.open_conn()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let due = {
            let mut stmt = tx
                .prepare(
                    "SELECT id, title, remind_at_ms, timezone, status, recurrence, linked_entity_type, linked_entity_id, source, created_at_ms, updated_at_ms, deleted_at_ms
                     FROM reminders
                     WHERE deleted_at_ms IS NULL AND status = 'scheduled' AND remind_at_ms <= ?1
                     ORDER BY remind_at_ms ASC",
                )
                .map_err(|e| e.to_string())?;
            let mapped = stmt
                .query_map(params![now_ms], |r| {
                    Ok(ReminderRecord {
                        id: r.get(0)?,
                        title: r.get(1)?,
                        remind_at_ms: r.get(2)?,
                        timezone: r.get(3)?,
                        status: r.get(4)?,
                        recurrence: r.get(5)?,
                        linked_entity_type: r.get(6)?,
                        linked_entity_id: r.get(7)?,
                        source: r.get(8)?,
                        created_at_ms: r.get(9)?,
                        updated_at_ms: r.get(10)?,
                        deleted_at_ms: r.get(11)?,
                    })
                })
                .map_err(|e| e.to_string())?;
            mapped.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
        };
        for rem in &due {
            let is_recurring = !rem.recurrence.trim().is_empty() && rem.recurrence.trim() != "none";
            if is_recurring {
                tx.execute(
                    "UPDATE reminders SET status = 'fired', updated_at_ms = ?1 WHERE id = ?2",
                    params![now_ms, rem.id],
                )
                .map_err(|e| e.to_string())?;
            } else {
                // Auto-delete one-time reminders once their scheduled time has passed and fired.
                tx.execute(
                    "UPDATE reminders SET status = 'fired', deleted_at_ms = ?1, updated_at_ms = ?1 WHERE id = ?2",
                    params![now_ms, rem.id],
                )
                .map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(due)
    }

    // --- Meetings & Segments Persistence ---
    pub fn upsert_meeting(&self, meeting: &MeetingRow) -> Result<(), String> {
        let conn = self.open_conn()?;
        conn.execute(
            "INSERT INTO meetings (id, title, platform, meeting_url, status, started_at_ms, ended_at_ms, duration_seconds, summary_json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET
               title = excluded.title,
               platform = excluded.platform,
               meeting_url = excluded.meeting_url,
               status = excluded.status,
               ended_at_ms = excluded.ended_at_ms,
               duration_seconds = excluded.duration_seconds,
               summary_json = excluded.summary_json",
            params![
                meeting.id,
                meeting.title,
                meeting.platform,
                meeting.meeting_url,
                meeting.status,
                meeting.started_at_ms,
                meeting.ended_at_ms,
                meeting.duration_seconds,
                meeting.summary_json,
            ],
        )
        .map_err(|e| format!("Failed to upsert meeting: {}", e))?;
        Ok(())
    }

    pub fn append_meeting_segment(&self, seg: &MeetingSegmentRow) -> Result<(), String> {
        let conn = self.open_conn()?;
        conn.execute(
            "INSERT INTO meeting_segments (id, meeting_id, speaker, text, timestamp_offset_secs, is_user, seq)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
               speaker = excluded.speaker,
               text = excluded.text,
               timestamp_offset_secs = excluded.timestamp_offset_secs,
               is_user = excluded.is_user,
               seq = excluded.seq",
            params![
                seg.id,
                seg.meeting_id,
                seg.speaker,
                seg.text,
                seg.timestamp_offset_secs,
                if seg.is_user { 1 } else { 0 },
                seg.seq,
            ],
        )
        .map_err(|e| format!("Failed to append meeting segment: {}", e))?;
        Ok(())
    }

    pub fn list_meetings_with_segments(&self) -> Result<Vec<(MeetingRow, Vec<MeetingSegmentRow>)>, String> {
        let conn = self.open_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, title, platform, meeting_url, status, started_at_ms, ended_at_ms, duration_seconds, summary_json
                 FROM meetings ORDER BY started_at_ms DESC",
            )
            .map_err(|e| e.to_string())?;
        let meetings: Vec<MeetingRow> = stmt
            .query_map([], |r| {
                Ok(MeetingRow {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    platform: r.get(2)?,
                    meeting_url: r.get(3)?,
                    status: r.get(4)?,
                    started_at_ms: r.get(5)?,
                    ended_at_ms: r.get(6)?,
                    duration_seconds: r.get(7)?,
                    summary_json: r.get(8)?,
                })
            })
            .map_err(|e| e.to_string())?
            .filter_map(|x| x.ok())
            .collect();

        let mut seg_stmt = conn
            .prepare(
                "SELECT id, meeting_id, speaker, text, timestamp_offset_secs, is_user, seq
                 FROM meeting_segments WHERE meeting_id = ?1 ORDER BY seq ASC",
            )
            .map_err(|e| e.to_string())?;

        let mut out = Vec::with_capacity(meetings.len());
        for m in meetings {
            let segs: Vec<MeetingSegmentRow> = seg_stmt
                .query_map(params![&m.id], |r| {
                    let is_user_int: i64 = r.get(5)?;
                    Ok(MeetingSegmentRow {
                        id: r.get(0)?,
                        meeting_id: r.get(1)?,
                        speaker: r.get(2)?,
                        text: r.get(3)?,
                        timestamp_offset_secs: r.get(4)?,
                        is_user: is_user_int != 0,
                        seq: r.get(6)?,
                    })
                })
                .map_err(|e| e.to_string())?
                .filter_map(|x| x.ok())
                .collect();
            out.push((m, segs));
        }
        Ok(out)
    }

    pub fn delete_meeting(&self, id: &str) -> Result<bool, String> {
        let conn = self.open_conn()?;
        let affected = conn
            .execute("DELETE FROM meetings WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(affected > 0)
    }

    // --- Action Executions ---
    pub fn record_action_execution(&self, exec: &ActionExecutionRecord) -> Result<(), String> {
        let conn = self.open_conn()?;
        conn.execute(
            "INSERT INTO action_executions (id, idempotency_key, action_type, target_id, payload_json, risk_level, status, result_message, error_message, created_at_ms, updated_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(id) DO UPDATE SET
               status = excluded.status,
               target_id = excluded.target_id,
               result_message = excluded.result_message,
               error_message = excluded.error_message,
               updated_at_ms = excluded.updated_at_ms",
            params![
                exec.id,
                exec.idempotency_key,
                exec.action_type,
                exec.target_id,
                exec.payload_json,
                exec.risk_level,
                exec.status,
                exec.result_message,
                exec.error_message,
                exec.created_at_ms,
                exec.updated_at_ms,
            ],
        )
        .map_err(|e| format!("Failed to record action execution: {}", e))?;
        Ok(())
    }

    pub fn find_action_by_idempotency(&self, key: &str) -> Result<Option<ActionExecutionRecord>, String> {
        let conn = self.open_conn()?;
        let res = conn.query_row(
            "SELECT id, idempotency_key, action_type, target_id, payload_json, risk_level, status, result_message, error_message, created_at_ms, updated_at_ms
             FROM action_executions WHERE idempotency_key = ?1",
            params![key],
            |r| {
                Ok(ActionExecutionRecord {
                    id: r.get(0)?,
                    idempotency_key: r.get(1)?,
                    action_type: r.get(2)?,
                    target_id: r.get(3)?,
                    payload_json: r.get(4)?,
                    risk_level: r.get(5)?,
                    status: r.get(6)?,
                    result_message: r.get(7)?,
                    error_message: r.get(8)?,
                    created_at_ms: r.get(9)?,
                    updated_at_ms: r.get(10)?,
                })
            },
        );
        match res {
            Ok(rec) => Ok(Some(rec)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db(name: &str) -> PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!("voxquest_store_{}_{}.db", name, std::process::id()));
        let _ = std::fs::remove_file(&p);
        let _ = std::fs::remove_file(format!("{}.pre_v2.bak", p.display()));
        p
    }

    #[test]
    fn test_fresh_install_creates_v2_schema_and_empty_tables() {
        let path = temp_db("fresh");
        let store = StoreService::new_at_path(path.clone()).unwrap();
        assert!(store.list_tasks(false).unwrap().is_empty());
        assert!(store.list_commitments(false).unwrap().is_empty());
        assert!(store.list_reminders(false).unwrap().is_empty());
        assert!(store.list_meetings_with_segments().unwrap().is_empty());
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn test_idempotent_migration_conflicts_quarantine_backup_and_restore() {
        let path = temp_db("migrate");
        let store = StoreService::new_at_path(path.clone()).unwrap();

        let payload = LegacyMigrationPayload {
            local_todos: vec![
                LegacyTodoInput {
                    id: "1001".to_string(),
                    title: "Prepare Sprint Demo".to_string(),
                    entity_type: "task".to_string(),
                    completed: false,
                    priority: "high".to_string(),
                    due_date: Some("2026-12-18".to_string()),
                    recurrence: "none".to_string(),
                    ..Default::default()
                },
                LegacyTodoInput {
                    id: "bad-1".to_string(),
                    title: "   ".to_string(), // Invalid empty title -> quarantine
                    ..Default::default()
                },
            ],
            local_commitments: vec![LegacyCommitmentInput {
                id: "2001".to_string(),
                title: "Sync with Sathvik".to_string(),
                platform: "Google Meet".to_string(),
                url: Some("https://meet.google.com/abc-defg-hij".to_string()),
                duration_mins: Some(45),
                day_key: Some("2026-12-18".to_string()),
                time_str: Some("15:00".to_string()),
            }],
            dexie_tasks: vec![LegacyTodoInput {
                id: "dexie-uuid-1".to_string(),
                title: "Prepare Sprint Demo".to_string(), // Conflict: same title/date, completed=true
                entity_type: "task".to_string(),
                completed: true,
                priority: "medium".to_string(),
                due_date: Some("2026-12-18".to_string()),
                recurrence: "none".to_string(),
                ..Default::default()
            }],
            dexie_reminders: vec![LegacyReminderInput {
                id: "rem-uuid-1".to_string(),
                title: "Call Dentist".to_string(),
                date: Some("2026-12-19T10:00:00Z".to_string()),
                status: Some("scheduled".to_string()),
                recurrence: "none".to_string(),
                ..Default::default()
            }],
        };

        let r1 = store.migrate_legacy_payload(&payload).unwrap();
        assert!(r1.integrity_ok);
        assert_eq!(r1.imported_tasks, 2);
        assert_eq!(r1.imported_commitments, 1);
        assert_eq!(r1.imported_reminders, 1);
        assert_eq!(r1.quarantined_invalid, 1);
        assert_eq!(r1.conflicts_preserved, 1);
        assert!(store.has_completed_v2_migration().unwrap());

        // Repeat migration must be idempotent (0 new inserts)
        let r2 = store.migrate_legacy_payload(&payload).unwrap();
        assert!(r2.already_migrated);
        assert_eq!(r2.imported_tasks, 0);
        assert_eq!(r2.imported_commitments, 0);
        assert_eq!(r2.imported_reminders, 0);
        assert_eq!(r2.skipped_duplicates, 4);

        // Simulate restart: reopen StoreService at same path
        let reopened = StoreService::new_at_path(path.clone()).unwrap();
        assert_eq!(reopened.list_tasks(false).unwrap().len(), 2);
        assert_eq!(reopened.list_commitments(false).unwrap().len(), 1);
        assert_eq!(reopened.list_reminders(false).unwrap().len(), 1);

        // Backup & restore verification
        assert!(reopened.backup_path().exists());
        assert!(reopened.restore_pre_migration_backup().unwrap());

        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(reopened.backup_path());
    }

    #[test]
    fn test_meeting_and_segment_persistence_across_restart() {
        let path = temp_db("meetings");
        {
            let store = StoreService::new_at_path(path.clone()).unwrap();
            store
                .upsert_meeting(&MeetingRow {
                    id: "meet_1".to_string(),
                    title: "Architecture Review".to_string(),
                    platform: "google_meet".to_string(),
                    meeting_url: None,
                    status: "recording".to_string(),
                    started_at_ms: 1700000000000,
                    ended_at_ms: None,
                    duration_seconds: 120,
                    summary_json: None,
                })
                .unwrap();
            store
                .append_meeting_segment(&MeetingSegmentRow {
                    id: "seg_1".to_string(),
                    meeting_id: "meet_1".to_string(),
                    speaker: "You".to_string(),
                    text: "Let us finalize SQLite schema v2.".to_string(),
                    timestamp_offset_secs: 5,
                    is_user: true,
                    seq: 1,
                })
                .unwrap();
        }
        let reopened = StoreService::new_at_path(path.clone()).unwrap();
        let meetings = reopened.list_meetings_with_segments().unwrap();
        assert_eq!(meetings.len(), 1);
        assert_eq!(meetings[0].0.title, "Architecture Review");
        assert_eq!(meetings[0].1.len(), 1);
        assert_eq!(meetings[0].1[0].seq, 1);

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn test_claim_due_reminders_fires_once_and_skips_future() {
        let path = temp_db("due_reminders");
        let store = StoreService::new_at_path(path.clone()).unwrap();
        let now = 1_700_000_000_000i64;
        store
            .upsert_reminder(&ReminderRecord {
                id: "rem_due".to_string(),
                title: "15 min before: Standup".to_string(),
                remind_at_ms: now - 1000,
                timezone: "local".to_string(),
                status: "scheduled".to_string(),
                recurrence: "none".to_string(),
                linked_entity_type: Some("commitment".to_string()),
                linked_entity_id: Some("commit_1".to_string()),
                source: "auto_meeting_reminder".to_string(),
                created_at_ms: now - 60_000,
                updated_at_ms: now - 60_000,
                deleted_at_ms: None,
            })
            .unwrap();
        store
            .upsert_reminder(&ReminderRecord {
                id: "rem_future".to_string(),
                title: "Future reminder".to_string(),
                remind_at_ms: now + 600_000,
                timezone: "local".to_string(),
                status: "scheduled".to_string(),
                recurrence: "none".to_string(),
                linked_entity_type: None,
                linked_entity_id: None,
                source: "voice".to_string(),
                created_at_ms: now,
                updated_at_ms: now,
                deleted_at_ms: None,
            })
            .unwrap();

        let first = store.claim_due_reminders(now).unwrap();
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].id, "rem_due");

        let second = store.claim_due_reminders(now).unwrap();
        assert!(second.is_empty());

        let all = store.list_reminders(false).unwrap();
        let future = all.iter().find(|r| r.id == "rem_future").unwrap();
        assert_eq!(future.status, "scheduled");
        let _ = std::fs::remove_file(&path);
    }
}
