import { invoke } from '@tauri-apps/api/core';

export interface SqliteTaskRecord {
  id: string;
  title: string;
  entity_type: string;
  status: string;
  priority: string;
  due_date?: string | null;
  recurrence: string;
  category?: string | null;
  amount_minor?: number | null;
  subtasks_json: string;
  source: string;
  created_at_ms: number;
  updated_at_ms: number;
  completed_at_ms?: number | null;
  deleted_at_ms?: number | null;
}

export interface SqliteCommitmentRecord {
  id: string;
  title: string;
  platform: string;
  meeting_url?: string | null;
  start_at_ms?: number | null;
  duration_mins: number;
  day_key?: string | null;
  time_str?: string | null;
  status: string;
  source: string;
  created_at_ms: number;
  updated_at_ms: number;
  deleted_at_ms?: number | null;
}

let migrationPromise: Promise<void> | null = null;

/**
 * Runs idempotent one-time migration from legacy localStorage keys into SQLite.
 * Preserves legacy keys read-only until retention policy retires them, and stops
 * operational writes to those legacy keys once verified.
 */
export function ensureLegacyMigrated(): Promise<void> {
  if (migrationPromise) return migrationPromise;
  migrationPromise = (async () => {
    try {
      const rawTodos = localStorage.getItem('voxquest_saral_todos');
      const rawCommitments = localStorage.getItem('voxquest_saved_commitments');
      const local_todos = rawTodos ? JSON.parse(rawTodos) : [];
      const local_commitments = rawCommitments ? JSON.parse(rawCommitments) : [];
      await invoke('migrate_legacy_stores_cmd', {
        payload: {
          local_todos: Array.isArray(local_todos) ? local_todos : [],
          local_commitments: Array.isArray(local_commitments) ? local_commitments : [],
          dexie_tasks: [],
          dexie_reminders: [],
        },
      });
      localStorage.setItem('voxquest_sqlite_v2_migrated', '1');
    } catch (e) {
      console.warn('[VoxQuest] Legacy store migration deferred/unavailable:', e);
    }
  })();
  return migrationPromise;
}

export async function listTasksFromSqlite(): Promise<SqliteTaskRecord[]> {
  await ensureLegacyMigrated();
  return invoke<SqliteTaskRecord[]>('list_tasks_cmd');
}

export async function upsertTaskInSqlite(task: SqliteTaskRecord): Promise<void> {
  await invoke('upsert_task_cmd', { task });
}

export async function deleteTaskInSqlite(id: string): Promise<boolean> {
  return invoke<boolean>('delete_task_cmd', { id });
}

export async function listCommitmentsFromSqlite(): Promise<SqliteCommitmentRecord[]> {
  await ensureLegacyMigrated();
  return invoke<SqliteCommitmentRecord[]>('list_commitments_cmd');
}

export async function upsertCommitmentInSqlite(commitment: SqliteCommitmentRecord): Promise<void> {
  await invoke('upsert_commitment_cmd', { commitment });
}

export async function deleteCommitmentInSqlite(id: string): Promise<boolean> {
  return invoke<boolean>('delete_commitment_cmd', { id });
}

export interface SqliteReminderRecord {
  id: string;
  title: string;
  remind_at_ms: number;
  timezone: string;
  status: string;
  recurrence: string;
  linked_entity_type: string | null;
  linked_entity_id: string | null;
  source: string;
  created_at_ms: number;
  updated_at_ms: number;
  deleted_at_ms: number | null;
}

export async function listRemindersFromSqlite(): Promise<SqliteReminderRecord[]> {
  await ensureLegacyMigrated();
  return invoke<SqliteReminderRecord[]>('list_reminders_cmd');
}

export async function upsertReminderInSqlite(reminder: SqliteReminderRecord): Promise<void> {
  await invoke('upsert_reminder_cmd', { reminder });
}
