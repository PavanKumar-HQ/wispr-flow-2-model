import React, { useState, useEffect, useMemo } from 'react';
import {
  CheckSquare,
  Square,
  Plus,
  Trash2,
  Calendar,
  AlertCircle,
  Inbox,
  Repeat,
  ChevronDown,
  ChevronUp,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';

import {
  listTasksFromSqlite,
  upsertTaskInSqlite,
  deleteTaskInSqlite,
  type SqliteTaskRecord,
} from '../../lib/sqliteStore';

type SaralEntityType = 'task' | 'reminder' | 'idea' | 'dont_forget' | 'followup' | 'event' | 'expense';
type Priority = 'low' | 'medium' | 'high';
type RecurrenceType = 'none' | 'daily' | 'weekly' | 'monthly';
type FilterTab = 'today' | 'upcoming' | 'overdue' | 'inbox' | 'all' | 'completed';

interface Subtask {
  id: string;
  title: string;
  completed: boolean;
}

interface SaralTaskItem {
  id: string;
  title: string;
  entityType: SaralEntityType;
  completed: boolean;
  priority: Priority;
  dueDate?: string; // YYYY-MM-DD
  recurrence: RecurrenceType;
  category?: string;
  amountMinor?: number;
  subtasks: Subtask[];
  createdAt: number;
  completedAt?: number;
}

const STORAGE_KEY = 'voxquest_saral_todos';

function getTodayDateString(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function calculateNextOccurrence(baseDate: string, recurrence: RecurrenceType): string {
  const [y, m, d] = baseDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  if (recurrence === 'daily') dt.setDate(dt.getDate() + 1);
  else if (recurrence === 'weekly') dt.setDate(dt.getDate() + 7);
  else if (recurrence === 'monthly') dt.setMonth(dt.getMonth() + 1);
  const ny = dt.getFullYear();
  const nm = String(dt.getMonth() + 1).padStart(2, '0');
  const nd = String(dt.getDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

// Ported from PavanKumar-HQ/to-do-list (Saral Life OS naturalParser.ts)
function parseNaturalQuickInput(rawText: string): {
  detectedType: SaralEntityType;
  title: string;
  category?: string;
  amountMinor?: number;
  dueDate?: string;
} {
  const text = rawText.trim();
  const lower = text.toLowerCase();
  const today = getTodayDateString();

  const moneyMatch =
    text.match(/(?:[₹$€£]|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)/i) ||
    text.match(/^([\d,]+(?:\.\d+)?)\s*(?:[₹$€£]|rs\.?|inr)/i);
  if (moneyMatch) {
    const rawVal = moneyMatch[1].replace(/,/g, '');
    const amountMinor = Math.round(parseFloat(rawVal) * 100);
    const cleanNotes = text.replace(moneyMatch[0], '').trim();
    let cat = 'Other';
    if (/food|lunch|dinner|breakfast|snack|coffee|tea|cafe|restaurant|burger|pizza/i.test(cleanNotes)) cat = 'Food';
    else if (/cab|uber|ola|auto|metro|train|bus|fuel|petrol|diesel|flight/i.test(cleanNotes)) cat = 'Transport';
    else if (/bill|recharge|wifi|electricity|water|rent|maintenance/i.test(cleanNotes)) cat = 'Bills';
    else if (/shop|amazon|flipkart|cloth|shoes|groceries/i.test(cleanNotes)) cat = 'Shopping';
    return {
      detectedType: 'expense',
      title: cleanNotes || text,
      category: cat,
      amountMinor,
      dueDate: today,
    };
  }

  if (lower.startsWith('idea:') || lower.startsWith('idea ')) {
    return { detectedType: 'idea', title: text.replace(/^idea:?\s*/i, '').trim() };
  }
  if (lower.startsWith("don't forget") || lower.startsWith('dont forget') || lower.startsWith('remember')) {
    return {
      detectedType: 'dont_forget',
      title: text.replace(/^(?:don't forget|dont forget|remember)\s*(?:to\s*)?/i, '').trim(),
    };
  }
  if (lower.startsWith('follow up with') || lower.startsWith('waiting for')) {
    return { detectedType: 'followup', title: text };
  }
  if (/meeting|appointment|interview|workshop|flight|webinar/i.test(lower)) {
    return { detectedType: 'event', title: text, dueDate: today };
  }
  if (lower.startsWith('remind me to') || lower.startsWith('reminder:')) {
    return {
      detectedType: 'reminder',
      title: text.replace(/^(?:remind me to|reminder:)\s*/i, '').trim(),
      dueDate: today,
    };
  }

  let dueDate: string | undefined;
  if (/\btoday\b/i.test(lower)) dueDate = today;
  else if (/\btomorrow\b/i.test(lower)) dueDate = calculateNextOccurrence(today, 'daily');

  return { detectedType: 'task', title: text, dueDate };
}

const ENTITY_BADGE: Record<SaralEntityType, string> = {
  task: 'Task',
  reminder: 'Reminder',
  idea: 'Idea',
  dont_forget: "Don't Forget",
  followup: 'Follow-up',
  event: 'Event',
  expense: 'Expense',
};

export const TodoWidget: React.FC = () => {
  const todayStr = getTodayDateString();
  const [todos, setTodos] = useState<SaralTaskItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.map((t: any) => ({
            id: String(t.id),
            title: String(t.title || ''),
            entityType: (t.entityType as SaralEntityType) || 'task',
            completed: Boolean(t.completed),
            priority: (t.priority as Priority) || 'medium',
            dueDate: t.dueDate,
            recurrence: (t.recurrence as RecurrenceType) || 'none',
            category: t.category,
            amountMinor: t.amountMinor,
            subtasks: Array.isArray(t.subtasks) ? t.subtasks : [],
            createdAt: Number(t.createdAt || Date.now()),
            completedAt: t.completedAt,
          }));
        }
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [activeTab, setActiveTab] = useState<FilterTab>('today');
  const [input, setInput] = useState('');
  const [priority, setPriority] = useState<Priority>('medium');
  const [dueDate, setDueDate] = useState<string>(todayStr);
  const [recurrence, setRecurrence] = useState<RecurrenceType>('none');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [subtaskDrafts, setSubtaskDrafts] = useState<Record<string, string>>({});
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const toSqliteRecord = (t: SaralTaskItem): SqliteTaskRecord => ({
    id: t.id,
    title: t.title,
    entity_type: t.entityType,
    status: t.completed ? 'completed' : 'pending',
    priority: t.priority,
    due_date: t.dueDate ?? null,
    recurrence: t.recurrence,
    category: t.category ?? null,
    amount_minor: t.amountMinor ?? null,
    subtasks_json: JSON.stringify(t.subtasks ?? []),
    source: 'voxquest_ui',
    created_at_ms: t.createdAt,
    updated_at_ms: Date.now(),
    completed_at_ms: t.completedAt ?? null,
    deleted_at_ms: null,
  });

  useEffect(() => {
    let active = true;
    listTasksFromSqlite()
      .then((rows) => {
        if (!active || !Array.isArray(rows)) return;
        const mapped: SaralTaskItem[] = rows.map((r) => ({
          id: r.id,
          title: r.title,
          entityType: (r.entity_type as SaralEntityType) || 'task',
          completed: r.status === 'completed',
          priority: (r.priority as Priority) || 'medium',
          dueDate: r.due_date ?? undefined,
          recurrence: (r.recurrence as RecurrenceType) || 'none',
          category: r.category ?? undefined,
          amountMinor: r.amount_minor ?? undefined,
          subtasks: (() => {
            try {
              return JSON.parse(r.subtasks_json || '[]');
            } catch {
              return [];
            }
          })(),
          createdAt: r.created_at_ms,
          completedAt: r.completed_at_ms ?? undefined,
        }));
        setTodos(mapped);
      })
      .catch((e) => console.warn('SQLite task load failed:', e));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    // Only write legacy localStorage if Tauri SQLite migration has not completed
    if (localStorage.getItem('voxquest_sqlite_v2_migrated') === '1') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(todos));
    } catch {
      // ignore
    }
  }, [todos]);

  const showNotice = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 2600);
  };

  const addTodo = () => {
    const raw = input.trim();
    if (!raw) return;
    const parsed = parseNaturalQuickInput(raw);
    const resolvedDue = parsed.dueDate ?? (activeTab === 'inbox' ? undefined : dueDate || undefined);
    const item: SaralTaskItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: parsed.title || raw,
      entityType: parsed.detectedType,
      completed: false,
      priority,
      dueDate: resolvedDue,
      recurrence,
      category: parsed.category,
      amountMinor: parsed.amountMinor,
      subtasks: [],
      createdAt: Date.now(),
    };
    setTodos((prev) => [item, ...prev]);
    upsertTaskInSqlite(toSqliteRecord(item)).catch((e) => console.warn('SQLite upsert task failed:', e));
    setInput('');
    if (parsed.detectedType !== 'task') {
      showNotice(`Captured as ${ENTITY_BADGE[parsed.detectedType]}`);
    }
  };

  const toggleTodo = (item: SaralTaskItem) => {
    const nowDone = !item.completed;
    if (nowDone && item.recurrence !== 'none') {
      const nextDate = calculateNextOccurrence(item.dueDate || todayStr, item.recurrence);
      const nextItem: SaralTaskItem = {
        ...item,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        completed: false,
        dueDate: nextDate,
        subtasks: item.subtasks.map((s) => ({ ...s, completed: false })),
        createdAt: Date.now(),
        completedAt: undefined,
      };
      setTodos((prev) => [
        nextItem,
        ...prev.map((t) => (t.id === item.id ? { ...t, completed: true, completedAt: Date.now() } : t)),
      ]);
      upsertTaskInSqlite(toSqliteRecord(nextItem)).catch(() => {});
      upsertTaskInSqlite(toSqliteRecord({ ...item, completed: true, completedAt: Date.now() })).catch(() => {});
      showNotice(`Recurring task scheduled for ${nextDate}`);
      return;
    }

    const updatedItem = { ...item, completed: nowDone, completedAt: nowDone ? Date.now() : undefined };
    setTodos((prev) =>
      prev.map((t) => (t.id === item.id ? updatedItem : t))
    );
    upsertTaskInSqlite(toSqliteRecord(updatedItem)).catch(() => {});
  };

  const deleteTodo = (id: string) => {
    setTodos((prev) => prev.filter((t) => t.id !== id));
    deleteTaskInSqlite(id).catch(() => {});
  };

  const addSubtask = (taskId: string) => {
    const text = (subtaskDrafts[taskId] || '').trim();
    if (!text) return;
    setTodos((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? {
              ...t,
              subtasks: [
                ...t.subtasks,
                { id: `${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, title: text, completed: false },
              ],
            }
          : t
      )
    );
    setSubtaskDrafts((prev) => ({ ...prev, [taskId]: '' }));
  };

  const toggleSubtask = (taskId: string, subId: string) => {
    setTodos((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? {
              ...t,
              subtasks: t.subtasks.map((s) => (s.id === subId ? { ...s, completed: !s.completed } : s)),
            }
          : t
      )
    );
  };

  const counts = useMemo(() => {
    const active = todos.filter((t) => !t.completed);
    return {
      today: active.filter((t) => t.dueDate === todayStr).length,
      upcoming: active.filter((t) => !!t.dueDate && t.dueDate > todayStr).length,
      overdue: active.filter((t) => !!t.dueDate && t.dueDate < todayStr).length,
      inbox: active.filter((t) => !t.dueDate).length,
      all: active.length,
      completed: todos.filter((t) => t.completed).length,
    };
  }, [todos, todayStr]);

  const filteredTodos = useMemo(() => {
    return todos.filter((t) => {
      if (activeTab === 'completed') return t.completed;
      if (t.completed) return false;
      if (activeTab === 'today') return t.dueDate === todayStr;
      if (activeTab === 'upcoming') return !!t.dueDate && t.dueDate > todayStr;
      if (activeTab === 'overdue') return !!t.dueDate && t.dueDate < todayStr;
      if (activeTab === 'inbox') return !t.dueDate;
      return true;
    });
  }, [todos, activeTab, todayStr]);

  const tabs: Array<{ id: FilterTab; label: string; count: number; icon: React.ReactNode }> = [
    { id: 'today', label: 'Today', count: counts.today, icon: <Calendar className="w-3 h-3" /> },
    { id: 'upcoming', label: 'Upcoming', count: counts.upcoming, icon: <Calendar className="w-3 h-3" /> },
    { id: 'overdue', label: 'Overdue', count: counts.overdue, icon: <AlertCircle className="w-3 h-3" /> },
    { id: 'inbox', label: 'Inbox', count: counts.inbox, icon: <Inbox className="w-3 h-3" /> },
    { id: 'all', label: 'All', count: counts.all, icon: <CheckSquare className="w-3 h-3" /> },
    { id: 'completed', label: 'Done', count: counts.completed, icon: <CheckCircle2 className="w-3 h-3" /> },
  ];

  return (
    <div className="arcade-panel p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CheckSquare className="w-4 h-4 text-darkTeal dark:text-amber" />
          <span className="text-xs font-extrabold text-charcoal dark:text-cream">
            Saral Life OS — Tasks &amp; Quick Capture
          </span>
        </div>
        <div className="flex items-center gap-2">
          {toastMsg && (
            <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-amber/15 text-amber">
              <Sparkles className="w-2.5 h-2.5" />
              {toastMsg}
            </span>
          )}
          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-darkTeal/10 text-darkTeal dark:text-amber">
            {counts.all} active
          </span>
        </div>
      </div>

      {/* Saral Filter Tabs */}
      <div className="flex flex-wrap gap-1.5">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold transition-colors cursor-pointer ${
              activeTab === tab.id
                ? 'bg-darkTeal text-white'
                : 'bg-stone-100 dark:bg-darkTealElevated text-charcoal/70 dark:text-sage hover:text-charcoal dark:hover:text-cream'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
            <span className="opacity-75">({tab.count})</span>
          </button>
        ))}
      </div>

      {/* Natural-Language Quick Capture Bar */}
      <div className="space-y-2">
        <div className="flex gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addTodo();
            }}
            placeholder='Try "Remind me to call", "₹450 lunch", "Idea: dark mode"...'
            className="flex-1 px-3 py-1.5 rounded-xl border border-charcoal/15 dark:border-darkTealBorder bg-stone-50 dark:bg-darkTealElevated text-xs text-charcoal dark:text-cream focus:border-darkTeal focus:outline-none"
          />
          <button
            type="button"
            onClick={addTodo}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-darkTeal hover:bg-[#0D6E67] text-white text-xs font-mono font-bold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add</span>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 text-[11px]">
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            aria-label="Due date"
            className="w-full px-2 py-1.5 rounded-lg border border-charcoal/15 dark:border-darkTealBorder bg-stone-50 dark:bg-darkTealElevated font-mono text-xs text-charcoal dark:text-cream"
          />
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value as Priority)}
            aria-label="Task priority"
            className="w-full px-2 py-1.5 rounded-lg border border-charcoal/15 dark:border-darkTealBorder bg-stone-50 dark:bg-darkTealElevated font-mono text-xs text-charcoal dark:text-cream"
          >
            <option value="low">Low</option>
            <option value="medium">Med</option>
            <option value="high">High</option>
          </select>
          <select
            value={recurrence}
            onChange={(e) => setRecurrence(e.target.value as RecurrenceType)}
            aria-label="Recurrence"
            className="w-full px-2 py-1.5 rounded-lg border border-charcoal/15 dark:border-darkTealBorder bg-stone-50 dark:bg-darkTealElevated font-mono text-xs text-charcoal dark:text-cream"
          >
            <option value="none">One-time</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select>
        </div>
      </div>

      {/* Task List */}
      {filteredTodos.length === 0 ? (
        <p className="text-[11px] text-charcoal/50 dark:text-sage text-center py-3">
          No items in {activeTab}. Capture a task, reminder, idea, or expense above.
        </p>
      ) : (
        <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
          {filteredTodos.map((item) => {
            const isExpanded = Boolean(expandedIds[item.id]);
            const doneSubs = item.subtasks.filter((s) => s.completed).length;
            return (
              <div
                key={item.id}
                className="p-2 rounded-xl bg-stone-50 dark:bg-darkTealElevated border border-charcoal/10 dark:border-darkTealBorder space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => toggleTodo(item)}
                    className="flex items-center gap-2 text-left min-w-0 flex-1 cursor-pointer"
                  >
                    {item.completed ? (
                      <CheckSquare className="w-4 h-4 text-darkTeal dark:text-[#34A89E] shrink-0" />
                    ) : (
                      <Square className="w-4 h-4 text-charcoal/40 dark:text-sage shrink-0" />
                    )}
                    <span
                      className={`text-xs truncate ${
                        item.completed
                          ? 'line-through text-charcoal/45 dark:text-sage/50'
                          : 'text-charcoal dark:text-cream font-medium'
                      }`}
                    >
                      {item.title}
                    </span>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.entityType !== 'task' && (
                      <span className="text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded bg-darkTeal/10 text-darkTeal dark:text-[#34A89E]">
                        {ENTITY_BADGE[item.entityType]}
                      </span>
                    )}
                    {item.recurrence !== 'none' && (
                      <span className="inline-flex items-center gap-0.5 text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber/15 text-amber">
                        <Repeat className="w-2.5 h-2.5" />
                        {item.recurrence}
                      </span>
                    )}
                    {item.dueDate && (
                      <span className="text-[9px] font-mono text-charcoal/55 dark:text-sage">
                        {item.dueDate === todayStr ? 'Today' : item.dueDate}
                      </span>
                    )}
                    <span
                      className={`text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded ${
                        item.priority === 'high'
                          ? 'bg-terracotta/15 text-terracotta'
                          : item.priority === 'medium'
                          ? 'bg-amber/15 text-amber'
                          : 'bg-charcoal/10 text-charcoal/60 dark:text-sage'
                      }`}
                    >
                      {item.priority}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                      }
                      className="p-1 text-charcoal/50 hover:text-darkTeal dark:text-sage cursor-pointer"
                      aria-label="Toggle subtasks"
                      title="Subtasks"
                    >
                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteTodo(item.id)}
                      className="p-1 text-charcoal/40 hover:text-terracotta cursor-pointer"
                      aria-label="Delete task"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {item.subtasks.length > 0 && !isExpanded && (
                  <div className="pl-6 text-[10px] font-mono text-charcoal/55 dark:text-sage">
                    {doneSubs}/{item.subtasks.length} subtasks done
                  </div>
                )}

                {isExpanded && (
                  <div className="pl-6 space-y-1.5 pt-1 border-t border-charcoal/10 dark:border-darkTealBorder">
                    {item.subtasks.map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => toggleSubtask(item.id, sub.id)}
                        className="flex items-center gap-1.5 text-left w-full cursor-pointer"
                      >
                        {sub.completed ? (
                          <CheckSquare className="w-3.5 h-3.5 text-darkTeal dark:text-[#34A89E] shrink-0" />
                        ) : (
                          <Square className="w-3.5 h-3.5 text-charcoal/40 dark:text-sage shrink-0" />
                        )}
                        <span
                          className={`text-[11px] ${
                            sub.completed
                              ? 'line-through text-charcoal/45 dark:text-sage/50'
                              : 'text-charcoal/80 dark:text-cream/90'
                          }`}
                        >
                          {sub.title}
                        </span>
                      </button>
                    ))}
                    <div className="flex gap-1.5 pt-0.5">
                      <input
                        type="text"
                        value={subtaskDrafts[item.id] || ''}
                        onChange={(e) =>
                          setSubtaskDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') addSubtask(item.id);
                        }}
                        placeholder="Add subtask..."
                        className="flex-1 px-2 py-1 rounded-lg border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealCanvas text-[11px] text-charcoal dark:text-cream focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => addSubtask(item.id)}
                        className="px-2 py-1 rounded-lg bg-darkTeal text-white text-[10px] font-mono font-bold cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
