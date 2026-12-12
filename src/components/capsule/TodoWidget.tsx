import React, { useState, useEffect } from 'react';
import { CheckSquare, Square, Plus, Trash2 } from 'lucide-react';

interface TodoItem {
  id: string;
  title: string;
  completed: boolean;
  priority: 'low' | 'medium' | 'high';
  createdAt: number;
}

const STORAGE_KEY = 'voxquest_saral_todos';

export const TodoWidget: React.FC = () => {
  const [todos, setTodos] = useState<TodoItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return [];
  });
  const [input, setInput] = useState('');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high'>('medium');

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(todos));
    } catch {
      // ignore
    }
  }, [todos]);

  const addTodo = () => {
    const title = input.trim();
    if (!title) return;
    setTodos((prev) => [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title,
        completed: false,
        priority,
        createdAt: Date.now(),
      },
      ...prev,
    ]);
    setInput('');
  };

  const toggleTodo = (id: string) => {
    setTodos((prev) =>
      prev.map((t) => (t.id === id ? { ...t, completed: !t.completed } : t))
    );
  };

  const deleteTodo = (id: string) => {
    setTodos((prev) => prev.filter((t) => t.id !== id));
  };

  const pendingCount = todos.filter((t) => !t.completed).length;

  return (
    <div className="arcade-panel p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CheckSquare className="w-4 h-4 text-darkTeal dark:text-amber" />
          <span className="text-xs font-extrabold text-charcoal dark:text-cream">
            Saral Tasks &amp; To-Do
          </span>
        </div>
        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-darkTeal/10 text-darkTeal dark:text-amber">
          {pendingCount} pending
        </span>
      </div>

      <div className="flex gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') addTodo();
          }}
          placeholder="Add a task or action item..."
          className="flex-1 px-3 py-1.5 rounded-xl border border-charcoal/15 dark:border-darkTealBorder bg-stone-50 dark:bg-darkTealElevated text-xs text-charcoal dark:text-cream focus:border-darkTeal focus:outline-none"
        />
        <select
          value={priority}
          onChange={(e) => setPriority(e.target.value as 'low' | 'medium' | 'high')}
          aria-label="Task priority"
          className="px-2 py-1.5 rounded-xl border border-charcoal/15 dark:border-darkTealBorder bg-stone-50 dark:bg-darkTealElevated text-[11px] font-mono text-charcoal dark:text-cream"
        >
          <option value="low">Low</option>
          <option value="medium">Med</option>
          <option value="high">High</option>
        </select>
        <button
          type="button"
          onClick={addTodo}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-darkTeal hover:bg-[#0D6E67] text-white text-xs font-mono font-bold cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add</span>
        </button>
      </div>

      {todos.length === 0 ? (
        <p className="text-[11px] text-charcoal/50 dark:text-sage text-center py-3">
          No tasks yet. Add one above to track your day.
        </p>
      ) : (
        <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
          {todos.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-2 p-2 rounded-xl bg-stone-50 dark:bg-darkTealElevated border border-charcoal/10 dark:border-darkTealBorder"
            >
              <button
                type="button"
                onClick={() => toggleTodo(item.id)}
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
                  onClick={() => deleteTodo(item.id)}
                  className="p-1 text-charcoal/40 hover:text-terracotta cursor-pointer"
                  aria-label="Delete task"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
