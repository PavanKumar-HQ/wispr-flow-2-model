import React, { useState, useEffect } from 'react';
import { Sparkles, Send, CheckCircle2, AlertTriangle, ShieldAlert, XCircle } from 'lucide-react';
import { listen } from '@tauri-apps/api/event';
import { safeInvoke } from '../lib/ipc';

interface EntityRef {
  kind: string;
  id: string;
  title: string;
  recorded_at_ms: number;
}

interface ActionExecutionResult {
  execution_id: string;
  status: 'Planned' | 'AwaitingConfirmation' | 'Running' | 'Succeeded' | 'Failed' | 'Cancelled' | 'VerificationFailed';
  action_type: string;
  target_id: string | null;
  message: string;
  verified: boolean;
  matched_paths: string[];
  clarification_candidates: EntityRef[];
}

export const AssistantCommandBar: React.FC = () => {
  const [utterance, setUtterance] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionExecutionResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const unlistenPromise = listen<ActionExecutionResult>('voxquest-typed-action-result', (event) => {
      if (event.payload) {
        setResult(event.payload);
        setErrorMsg(null);
      }
    });
    return () => {
      unlistenPromise.then((fn) => fn()).catch(() => {});
    };
  }, []);

  const runCommand = async (textOverride?: string) => {
    const text = (textOverride ?? utterance).trim();
    if (!text || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const idempotencyKey = `ui-${Date.now()}-${text.slice(0, 24)}`;
      const res = await safeInvoke<ActionExecutionResult>('execute_typed_action_cmd', {
        utterance: text,
        idempotencyKey,
      });
      setResult(res);
      if (res.status === 'Succeeded' && res.verified) {
        setUtterance('');
        window.dispatchEvent(new Event('voxquest-utility-updated'));
      }
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async (approve: boolean) => {
    if (!result || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await safeInvoke<ActionExecutionResult>('confirm_pending_action_cmd', {
        proposalId: result.execution_id,
        approve,
      });
      setResult(res);
      if (res.status === 'Succeeded' && res.verified) {
        window.dispatchEvent(new Event('voxquest-utility-updated'));
      }
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-tauri-no-drag
      className="rounded-2xl border border-charcoal/15 dark:border-darkTealBorder bg-white dark:bg-darkTealSurface p-4 shadow-xs space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-darkTeal dark:text-cream">
          <Sparkles className="w-4 h-4 text-amber" />
          <span>VoxQuest Action Assistant (SQLite-Backed &amp; Verified)</span>
        </div>
        <span className="text-[10px] font-mono text-charcoal/50 dark:text-sage">
          Try: &quot;Schedule a meeting with Sathvik tomorrow at 3 pm&quot; &rarr; &quot;Make it 45 minutes&quot;
        </span>
      </div>

      <div className="flex gap-2">
        <input
          type="text"
          value={utterance}
          onChange={(e) => setUtterance(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && runCommand()}
          placeholder='Ask VoxQuest to schedule, move, cancel, add a task, or open an app...'
          className="flex-1 bg-stone-50 dark:bg-darkTealElevated border border-charcoal/15 dark:border-darkTealBorder rounded-xl px-3.5 py-2 text-xs text-charcoal dark:text-cream focus:outline-none focus:border-darkTeal"
        />
        <button
          type="button"
          disabled={busy || !utterance.trim()}
          onClick={() => runCommand()}
          className="px-4 py-2 rounded-xl bg-darkTeal hover:bg-darkTeal/90 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all"
        >
          <Send className="w-3.5 h-3.5" />
          <span>{busy ? 'Running...' : 'Run'}</span>
        </button>
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2 text-xs text-terracotta bg-terracotta/10 border border-terracotta/25 rounded-xl px-3 py-2">
          <XCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {result && (
        <div className="rounded-xl border border-charcoal/10 dark:border-darkTealBorder bg-stone-50 dark:bg-darkTealElevated px-3.5 py-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-medium text-charcoal dark:text-cream">
              {result.status === 'Succeeded' && result.verified ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : result.status === 'AwaitingConfirmation' ? (
                <ShieldAlert className="w-4 h-4 text-amber shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-terracotta shrink-0" />
              )}
              <span>{result.message}</span>
            </div>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white dark:bg-darkTealSurface border border-charcoal/10 text-charcoal/70 dark:text-sage shrink-0">
              {result.action_type} · {result.verified ? 'Verified' : result.status}
            </span>
          </div>

          {result.status === 'AwaitingConfirmation' && (
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleConfirm(true)}
                className="px-3 py-1 rounded-lg bg-terracotta text-white text-xs font-bold cursor-pointer hover:bg-terracotta/90"
              >
                Confirm Action
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleConfirm(false)}
                className="px-3 py-1 rounded-lg bg-white dark:bg-darkTealSurface border border-charcoal/15 text-xs font-bold text-charcoal dark:text-cream cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          {result.clarification_candidates.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {result.clarification_candidates.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => runCommand(`${utterance} ${c.title}`)}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-darkTealSurface border border-darkTeal/30 text-[11px] font-medium text-darkTeal dark:text-amber hover:bg-darkTeal/5 cursor-pointer"
                >
                  {c.title}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
