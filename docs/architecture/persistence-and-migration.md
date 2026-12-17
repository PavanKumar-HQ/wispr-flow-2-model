# VoxQuest — Phase 2 Persistence Architecture and Migration Design

**Status:** DESIGN GATE — Awaiting explicit user approval before any schema changes, data migrations, or dual-writes are implemented.  
**Date:** 2026-12-17  
**Author:** Antigravity (VoxQuest Recovery & Production Engineering)

---

## A. Inventory and Ownership (Current State)

VoxQuest currently fragments application state across **four** separate persistence mechanisms and one in-memory-only store:

| Store | Location / Identifier | Current Entities & Fields | Read/Write Call Sites | Ownership / Status | Existing IDs & Uniqueness | Risks & Conflicts |
|---|---|---|---|---|---|---|
| **SQLite** (`voxquest_history.db`) | `~/Library/Application Support/VoxQuest/voxquest_history.db` (`src-tauri/src/history_service.rs`) | `transcript_history`, `personal_vocabulary`, `correction_events`, `context_snapshots`, `learned_candidates`, `training_samples`, `voice_snippets` | `HistoryDatabase` in `history_service.rs`, invoked by `commands.rs` | **Authoritative** for dictation history, vocabulary, corrections, and training samples | `INTEGER PRIMARY KEY AUTOINCREMENT` (`id`), `session_id TEXT` (not unique-constrained on `transcript_history`) | No formal `schema_migrations` table; schema changes rely on ad-hoc `ALTER TABLE` / `CREATE TABLE IF NOT EXISTS`. |
| **IndexedDB / Dexie** (`PersonalLifeOS_DB`) | Browser WebView IndexedDB (`src/saral/db/db.ts`) | 43 tables: `tasks`, `reminders`, `notes`, `ideas`, `dontForget`, `people`, `followups`, `events`, `commitments`, `meetingNotes`, `habits`, `expenses`, `budgets`, `vaultResources`, `auditHistory`, etc. | `src/saral/repositories/*` and Saral UI views | **Authoritative** for Saral Life OS rich workspace UI, **disconnected** from Rust backend | String UUID `id` primary keys | Completely invisible to Rust backend (`commands.rs`, `action_engine.rs`, `context`). Cannot be queried or mutated by voice commands in Rust. |
| **`localStorage`** | WebView `window.localStorage` | `voxquest_saral_todos` (`TodoWidget.tsx`), `voxquest_saved_commitments` (`ScheduleWidget.tsx`), `voxquest_marked_calendar_dates` (`CalendarClockWidget.tsx`) | Capsule utility widgets in `src/components/capsule/` | **Duplicate / Conflicting** store for tasks & commitments | `Date.now().toString()` string IDs | `TodoWidget` (`voxquest_saral_todos`) duplicates Saral `tasks` (`PersonalLifeOS_DB`). `ScheduleWidget` (`voxquest_saved_commitments`) duplicates Saral `commitments`/`events`. Neither syncs with Rust or Dexie. |
| **JSON + macOS Keychain** | `~/Library/Application Support/VoxQuest/settings.json` + Keychain service `com.voxquest.app` (`src-tauri/src/settings_service.rs`) | `AppSettings` (model, shortcut, language, insertion policy, etc.); `cloud_api_key` migrated to Keychain in Phase 1A | `load_settings`, `save_settings`, `get_settings`, `save_settings_cmd` | **Authoritative** for user preferences & secrets | Singleton config file | Safe post-Phase 1A (`cloud_api_key` stripped from JSON after Keychain readback verification). |
| **In-Memory Only** | `AppState.meetings` (`src-tauri/src/meeting_service.rs`) | `active_session`, `past_sessions` (`MeetingSession` with segments & heuristic summary) | `meeting_service.rs`, `commands.rs` | **Ephemeral (Data Loss Risk)** | In-memory UUID `id` | **All meeting transcripts and summaries are lost on app quit.** Disconnected from `PersonalLifeOS_DB.meetingNotes`. |

---

## B. Target Architecture

### 1. Authoritative Source-of-Truth Decision

- **SQLite (`voxquest_history.db`) becomes the single authoritative store** for all shared desktop and voice-actionable entities:
  1. Dictation & learning records (`transcript_history`, `personal_vocabulary`, `correction_events`, `context_snapshots`, `learned_candidates`, `training_samples`, `voice_snippets` — existing).
  2. **Unified Tasks** (`tasks` — consolidating `voxquest_saral_todos` and voice-created tasks).
  3. **Unified Reminders** (`reminders` — supporting deterministic local scheduling and voice/UI CRUD).
  4. **Unified Commitments / Scheduled Events** (`commitments` — consolidating `voxquest_saved_commitments`, voice-scheduled meetings, and calendar slots).
  5. **Meetings** (`meetings` and `meeting_segments` — persisting `MeetingService` sessions so meetings survive restart).
- **JSON + macOS Keychain** remains authoritative for `AppSettings` and `cloud_api_key`.
- **Dexie (`PersonalLifeOS_DB`)** retains ownership of Saral-only personal-vault UI tables (`canvases`, `journalEntries`, `studySubjects`, `expenses`, `budgets`, `warranties`, `familyMembers`, etc.) that are not part of the VoxQuest voice/OS assistant core, **while Tasks, Reminders, and Commitments in the Capsule UI and voice engine read/write through Tauri commands backed by SQLite**.
- **`localStorage` (`voxquest_saral_todos`, `voxquest_saved_commitments`)** is retired as a primary store after one-time verified migration into SQLite. (`voxquest_marked_calendar_dates` can remain UI-only or be derived from SQLite `commitments`/`reminders`.)

### 2. Schema & Stable-ID Strategy

- Every migrated/shared entity uses a **stable UUID v4 string (`id TEXT PRIMARY KEY`)** preserved across restarts and renames.
- New SQLite tables (to be added in Phase 2 implementation via versioned migration `v2`):
  - `schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at_ms INTEGER NOT NULL, checksum TEXT)`
  - `tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, entity_type TEXT NOT NULL, status TEXT NOT NULL, priority TEXT NOT NULL, due_date TEXT, recurrence TEXT NOT NULL, category TEXT, amount_minor INTEGER, subtasks_json TEXT NOT NULL, source TEXT NOT NULL, created_at_ms INTEGER NOT NULL, updated_at_ms INTEGER NOT NULL, completed_at_ms INTEGER, deleted_at_ms INTEGER)`
  - `reminders (id TEXT PRIMARY KEY, title TEXT NOT NULL, remind_at_ms INTEGER NOT NULL, timezone TEXT NOT NULL, status TEXT NOT NULL, recurrence TEXT NOT NULL, linked_entity_type TEXT, linked_entity_id TEXT, created_at_ms INTEGER NOT NULL, updated_at_ms INTEGER NOT NULL, deleted_at_ms INTEGER)`
  - `commitments (id TEXT PRIMARY KEY, title TEXT NOT NULL, platform TEXT NOT NULL, meeting_url TEXT, start_at_ms INTEGER, duration_mins INTEGER NOT NULL, day_key TEXT, time_str TEXT, status TEXT NOT NULL, created_at_ms INTEGER NOT NULL, updated_at_ms INTEGER NOT NULL, deleted_at_ms INTEGER)`
  - `meetings (id TEXT PRIMARY KEY, title TEXT NOT NULL, platform TEXT NOT NULL, status TEXT NOT NULL, started_at_ms INTEGER NOT NULL, ended_at_ms INTEGER, summary_text TEXT, action_items_json TEXT)`
  - `meeting_segments (id TEXT PRIMARY KEY, meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, speaker TEXT NOT NULL, text TEXT NOT NULL, timestamp_ms INTEGER NOT NULL, is_user INTEGER NOT NULL)`
- **Indexes justified by query patterns:**
  - `idx_tasks_status_due ON tasks(status, due_date)`
  - `idx_reminders_remind_at ON reminders(status, remind_at_ms)`
  - `idx_commitments_day_key ON commitments(day_key, start_at_ms)`
  - `idx_meeting_segments_meeting ON meeting_segments(meeting_id, timestamp_ms)`
- **Concurrency & Transactions:**
  - Enable SQLite `PRAGMA journal_mode = WAL;` and `PRAGMA foreign_keys = ON;`.
  - All multi-row migrations and entity updates execute inside explicit `BEGIN IMMEDIATE ... COMMIT` transactions.
  - All reads/writes go through `HistoryDatabase` (or a dedicated `StoreService` sharing the same DB pool/path) via typed Tauri commands; frontend components never mutate SQLite directly or maintain competing business rules.

---

## C. Migration Strategy

1. **Migration Entry Point:** Runs explicitly once during backend/frontend initialization (`migrate_legacy_stores_cmd`) before Capsule widgets render migrated lists, and is **idempotent** on every subsequent launch via `schema_migrations` + deterministic deduplication keys.
2. **Pre-Migration Checks:**
   - Verify SQLite DB opens cleanly (`PRAGMA quick_check`).
   - Snapshot `voxquest_history.db` to `voxquest_history.db.pre_v2.bak` before applying DDL or importing legacy records.
   - Export raw JSON snapshots of `localStorage` keys (`voxquest_saral_todos`, `voxquest_saved_commitments`) and any legacy Dexie `tasks`/`reminders`/`commitments` to a local backup file (`~/Library/Application Support/VoxQuest/legacy_frontend_backup.json`) before importing.
3. **Stable ID Preservation & Deterministic Assignment:**
   - Existing UUIDs from Dexie are preserved verbatim.
   - Legacy `localStorage` items with numeric `Date.now()` IDs are mapped deterministically (`legacy-todo-<id>`, `legacy-commitment-<id>`) so re-running migration never inserts duplicates (`INSERT OR IGNORE` / `ON CONFLICT(id) DO NOTHING`).
4. **Conflict Detection & Handling:**
   - If two records share the same normalized `(title, due_date/day_key)` from different stores (`localStorage` vs Dexie) with conflicting completion status or timestamps, **both are preserved** with `source` tagged (`legacy_localstorage` vs `legacy_dexie`) and surfaced in a migration report rather than silently discarding either.
5. **Invalid Records:**
   - Records missing a non-empty `title` or failing JSON parse are quarantined into `migration_quarantine` (or logged in the migration report without sensitive user text) and skipped cleanly without aborting valid rows.
6. **Crash Recovery & Retries:**
   - Because DDL + data import run inside SQLite transactions and legacy IDs are deterministic, an interrupted migration leaves the DB at the prior version and retries cleanly on next launch with zero duplicates.
7. **Dual-Write Policy:**
   - **No continuous dual-write.** Once Phase 2 migration passes verification, `TodoWidget` and `ScheduleWidget` read/write exclusively via SQLite-backed Tauri commands.
8. **Legacy Store Retirement:**
   - Legacy `localStorage` keys and backup files are **retained read-only** for at least one release cycle and cleared only after integrity verification passes and retention policy permits.

---

## D. Backup, Rollback, and Recovery

- **Pre-migration backup:** `voxquest_history.db.pre_v2.bak` + `legacy_frontend_backup.json`.
- **Rollback:** If `v2` schema upgrade or post-migration verification fails, the transaction rolls back automatically; if an issue is discovered post-commit, `restore_pre_v2_backup` restores `voxquest_history.db.pre_v2.bak` and `localStorage` remains untouched until retirement.
- **Crash during subsequent launch:** `schema_migrations` version check ensures `v2` DDL is not re-executed; deterministic IDs prevent duplicate imports.

---

## E. Integrity Verification

After migration completes, an automated verification pass checks and records a `MigrationReport` (counts + status only, no transcript/title PII):
1. `source_count == imported_count + duplicate_merged_count + quarantined_count`.
2. Every imported row has non-empty `id`, valid `status`, and valid `created_at_ms`.
3. `PRAGMA foreign_key_check` returns 0 violations.
4. `PRAGMA integrity_check` returns `ok`.
5. Re-running migration on an already-migrated DB yields `0` new inserts and identical row counts.

---

## F. Testing & Rollout Plan (Isolated Tests)

Before shipping Phase 2 implementation, isolated tests will cover:
1. Fresh installation (empty DB -> `v2` schema created cleanly).
2. Populated `localStorage` (`voxquest_saral_todos`, `voxquest_saved_commitments`) -> SQLite migration.
3. Conflicting records across stores preserved without silent loss.
4. Invalid/malformed JSON records quarantined without crashing migration.
5. Forced interruption / transaction rollback leaving DB consistent.
6. Repeated idempotent migration runs producing identical row counts.
7. Backup & restore verification (`pre_v2.bak`).
8. Application restart reading unified SQLite records.

---

## Approval Checkpoint (Section 7.2)

- **Source-of-Truth Decision:** SQLite (`voxquest_history.db`) for shared dictation, tasks, reminders, commitments, and meetings; Keychain + `settings.json` for settings/secrets; Dexie retained only for Saral-specific personal-vault views.
- **What Will Change Upon Approval:** Add `schema_migrations`, `tasks`, `reminders`, `commitments`, `meetings`, and `meeting_segments` to `history_service.rs`; add Tauri commands for task/reminder/commitment/meeting CRUD + one-time idempotent migration; update `TodoWidget.tsx`, `ScheduleWidget.tsx`, and `MeetingService` to use SQLite.
- **Unresolved Risks/Assumptions:** Need to confirm whether the user wants Dexie `tasks`/`reminders` also migrated or only Capsule `localStorage` (`voxquest_saral_todos`, `voxquest_saved_commitments`) + `MeetingService` first.
- **Gate:** **Implementation has NOT started.** Awaiting explicit user approval to proceed with Phase 2 implementation.
