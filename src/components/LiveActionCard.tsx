import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertCircle, ShieldAlert, Loader2, X, Check } from 'lucide-react';
import { safeListen } from '../lib/ipc';

export type ActionRiskTier = 'auto' | 'preview' | 'confirm' | 'restricted';

export type ActionExecutionStage =
  | 'understanding'
  | 'planned'
  | 'awaiting_confirmation'
  | 'running'
  | 'verifying'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'verification_failed';

export interface LiveActionState {
  executionId: string;
  seq?: number;
  actionType: string;
  stage: ActionExecutionStage;
  riskTier: ActionRiskTier;
  message: string;
  verified?: boolean;
}

/**
 * Pure reducer guard: prevents stale/out-of-order events or events from another
 * execution from overwriting the active action card state.
 */
export function applyLiveActionEvent(
  current: LiveActionState | null,
  incoming: LiveActionState
): LiveActionState {
  if (!current) return incoming;
  if (current.executionId === incoming.executionId) {
    if (
      typeof current.seq === 'number' &&
      typeof incoming.seq === 'number' &&
      incoming.seq <= current.seq
    ) {
      return current;
    }
    return incoming;
  }
  // Allow a genuinely newer execution to replace a terminal or idle card;
  // don't let an unrelated finished event clobber an active awaiting_confirmation card.
  const incomingIsTerminal =
    incoming.stage === 'succeeded' ||
    incoming.stage === 'failed' ||
    incoming.stage === 'cancelled' ||
    incoming.stage === 'expired' ||
    incoming.stage === 'verification_failed';
  if (current.stage === 'awaiting_confirmation' && incomingIsTerminal) {
    return current;
  }
  return incoming;
}

export function useLiveActionEvents(): [
  LiveActionState | null,
  React.Dispatch<React.SetStateAction<LiveActionState | null>>
] {
  const [action, setAction] = useState<LiveActionState | null>(null);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    safeListen<LiveActionState>('live-action-update', (e) => {
      if (cancelled || !e.payload || !e.payload.executionId) return;
      setAction((prev) => applyLiveActionEvent(prev, e.payload));
      if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
      if (
        e.payload.stage === 'succeeded' ||
        e.payload.stage === 'cancelled' ||
        e.payload.stage === 'expired'
      ) {
        dismissTimerRef.current = setTimeout(() => {
          if (!cancelled) setAction((curr) => (curr?.executionId === e.payload.executionId ? null : curr));
        }, 4500);
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      cancelled = true;
      if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
      if (unlisten) unlisten();
    };
  }, []);

  return [action, setAction];
}

interface LiveActionCardProps {
  action: LiveActionState | null;
  onConfirm?: (executionId: string) => void;
  onCancel?: (executionId: string) => void;
  onDismiss?: () => void;
}

const STAGE_LABEL: Record<ActionExecutionStage, string> = {
  understanding: 'Understanding',
  planned: 'Planned',
  awaiting_confirmation: 'Needs Confirmation',
  running: 'Running',
  verifying: 'Verifying',
  succeeded: 'Verified',
  failed: 'Failed',
  cancelled: 'Cancelled',
  expired: 'Expired',
  verification_failed: 'Verification Failed',
};

const TIER_STYLE: Record<ActionRiskTier, string> = {
  auto: 'bg-emerald-500/15 text-emerald-200 border-emerald-400/30',
  preview: 'bg-cyan-500/15 text-cyan-100 border-cyan-300/30',
  confirm: 'bg-amber-500/20 text-amber-100 border-amber-300/35',
  restricted: 'bg-rose-500/20 text-rose-100 border-rose-300/35',
};

/**
 * Compact Live Action Card showing real backend execution state
 * (Understanding → Running → Verified / Failed) with zero simulated animations.
 * Renders nothing when idle so it adds zero GPU/CPU cost on MacBook Air.
 */
export const LiveActionCard: React.FC<LiveActionCardProps> = ({
  action,
  onConfirm,
  onCancel,
  onDismiss,
}) => {
  if (!action) return null;

  const isWorking =
    action.stage === 'understanding' ||
    action.stage === 'planned' ||
    action.stage === 'running' ||
    action.stage === 'verifying';
  const isOk = action.stage === 'succeeded' && action.verified !== false;
  const isUnverified = action.stage === 'succeeded' && action.verified === false;
  const isConfirm = action.stage === 'awaiting_confirmation';
  const isErr =
    action.stage === 'failed' ||
    action.stage === 'verification_failed' ||
    action.stage === 'expired';
  const displayLabel = isUnverified ? 'Done (Unverified)' : STAGE_LABEL[action.stage];

  return (
    <div
      data-tauri-no-drag
      className="w-full max-w-[300px] rounded-2xl p-2.5 text-white shadow-xl border border-cyan-300/30 font-sans select-none"
      style={{
        background: 'linear-gradient(135deg, rgba(9, 69, 82, 0.94) 0%, rgba(14, 107, 120, 0.92) 100%)',
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {isWorking ? (
            <Loader2 className="w-3.5 h-3.5 text-cyan-200 animate-spin shrink-0" />
          ) : isOk ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
          ) : isConfirm ? (
            <ShieldAlert className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          ) : (
            <AlertCircle className={`w-3.5 h-3.5 shrink-0 ${isErr ? 'text-rose-300' : 'text-white/60'}`} />
          )}
          <span className="text-[10.5px] font-extrabold tracking-tight truncate">
            {displayLabel}
          </span>
          <span
            className={`text-[8.5px] font-mono uppercase px-1.5 py-[1px] rounded-full border shrink-0 ${TIER_STYLE[action.riskTier]}`}
          >
            {action.riskTier}
          </span>
        </div>

        {onDismiss && !isWorking && (
          <button
            type="button"
            onClick={onDismiss}
            className="p-0.5 rounded hover:bg-white/15 text-white/70 hover:text-white cursor-pointer"
            aria-label="Dismiss action status"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>

      <div className="text-[10.5px] text-white/90 leading-snug mt-1.5 break-words">
        {action.message}
      </div>

      {isConfirm && (onConfirm || onCancel) && (
        <div className="flex items-center justify-end gap-1.5 mt-2 pt-1.5 border-t border-white/15">
          {onCancel && (
            <button
              type="button"
              onClick={() => onCancel(action.executionId)}
              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-bold text-white cursor-pointer transition-colors"
            >
              Cancel
            </button>
          )}
          {onConfirm && (
            <button
              type="button"
              onClick={() => onConfirm(action.executionId)}
              className="px-2.5 py-1 rounded-lg bg-white text-[#094552] hover:bg-cyan-100 text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors shadow-xs"
            >
              <Check className="w-3 h-3" />
              <span>Confirm</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
