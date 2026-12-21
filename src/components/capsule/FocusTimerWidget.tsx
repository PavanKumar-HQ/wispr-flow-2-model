import React, { useState, useEffect } from 'react';
import { Clock, Play, Pause, RotateCcw } from 'lucide-react';
import { safeInvoke } from '../../lib/ipc';

const MAX_TIMER_SECS = 12 * 3600 + 59 * 60 + 59; // 12h 59m 59s

export const FocusTimerWidget: React.FC = () => {
  const [hours, setHours] = useState<number>(0);
  const [minutes, setMinutes] = useState<number>(25);
  const [seconds, setSeconds] = useState<number>(0);
  const [initialSeconds, setInitialSeconds] = useState<number>(25 * 60);
  const [secondsLeft, setSecondsLeft] = useState<number>(25 * 60);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [mode, setMode] = useState<'focus' | 'break'>('focus');

  const applyHMS = (h: number, m: number, s: number, nextMode: 'focus' | 'break' = mode) => {
    const ch = Math.max(0, Math.min(12, Math.floor(h || 0)));
    const cm = Math.max(0, Math.min(59, Math.floor(m || 0)));
    const cs = Math.max(0, Math.min(59, Math.floor(s || 0)));
    const total = Math.max(1, Math.min(MAX_TIMER_SECS, ch * 3600 + cm * 60 + cs));
    const nh = Math.floor(total / 3600);
    const nm = Math.floor((total % 3600) / 60);
    const ns = total % 60;
    setMode(nextMode);
    setHours(nh);
    setMinutes(nm);
    setSeconds(ns);
    setIsRunning(false);
    setInitialSeconds(total);
    setSecondsLeft(total);
  };

  // Voice command integration for timer ("set timer for 1 hour 25 minutes", "pause timer", "reset timer")
  useEffect(() => {
    const onTimerCmd = (e: Event) => {
      const detail = (e as CustomEvent<{ action: 'start' | 'pause' | 'reset'; minutes?: number; seconds?: number }>).detail;
      if (!detail) return;
      if (detail.action === 'pause') {
        setIsRunning(false);
      } else if (detail.action === 'reset') {
        setIsRunning(false);
        setSecondsLeft(initialSeconds);
      } else if (detail.action === 'start') {
        let total = 0;
        if (detail.seconds && detail.seconds > 0) {
          total = Math.max(1, Math.min(MAX_TIMER_SECS, detail.seconds));
        } else if (detail.minutes && detail.minutes > 0) {
          total = Math.max(1, Math.min(MAX_TIMER_SECS, detail.minutes * 60));
        }
        if (total > 0) {
          setHours(Math.floor(total / 3600));
          setMinutes(Math.floor((total % 3600) / 60));
          setSeconds(total % 60);
          setInitialSeconds(total);
          setSecondsLeft(total);
        }
        setIsRunning(true);
      }
    };
    window.addEventListener('voxquest-timer-command', onTimerCmd);
    return () => window.removeEventListener('voxquest-timer-command', onTimerCmd);
  }, [initialSeconds]);

  // Sync active timer to VoxBot visor display
  useEffect(() => {
    try {
      if (isRunning && secondsLeft > 0) {
        const endAt = Date.now() + secondsLeft * 1000;
        localStorage.setItem(
          'voxquest_active_timer',
          JSON.stringify({ endAt, label: mode === 'break' ? 'Break' : 'Focus Timer' })
        );
      } else {
        localStorage.removeItem('voxquest_active_timer');
      }
      window.dispatchEvent(new Event('voxquest-timer-sync'));
    } catch {}
  }, [isRunning, mode]);

  // Timestamp-based ticker so background throttling/hidden windows never drift
  useEffect(() => {
    if (!isRunning || secondsLeft <= 0) return;
    const endAt = Date.now() + secondsLeft * 1000;
    const interval = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining <= 0) {
        setIsRunning(false);
        safeInvoke('send_system_notification_cmd', {
          title: 'Focus Timer Complete',
          message: mode === 'focus' ? 'Deep Focus session complete! Time for a break.' : 'Break finished! Ready to resume.',
        });
      }
    }, 500);
    return () => clearInterval(interval);
  }, [isRunning, mode]);

  const handleReset = () => {
    setIsRunning(false);
    setSecondsLeft(initialSeconds);
  };

  const formatTimer = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) {
      return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const progressPercent = initialSeconds > 0 ? Math.max(0, Math.min(100, ((initialSeconds - secondsLeft) / initialSeconds) * 100)) : 0;

  return (
    <div
      data-tauri-no-drag
      className="bg-white dark:bg-darkTealSurface rounded-2xl p-4 sm:p-5 border border-charcoal/15 dark:border-darkTealBorder shadow-sm space-y-4"
    >
      {/* Top Mode Segmented Switch + Status */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-stone-100 dark:bg-darkTealCanvas border border-charcoal/12 dark:border-darkTealBorder">
          <button
            type="button"
            onClick={() => applyHMS(mode === 'focus' ? hours : 0, mode === 'focus' ? minutes : 25, mode === 'focus' ? seconds : 0, 'focus')}
            className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
              mode === 'focus'
                ? 'bg-darkTeal text-white shadow-xs'
                : 'text-charcoal/70 dark:text-sage hover:text-darkTeal'
            }`}
          >
            Focus
          </button>
          <button
            type="button"
            onClick={() => applyHMS(0, 5, 0, 'break')}
            className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
              mode === 'break'
                ? 'bg-terracotta text-white shadow-xs'
                : 'text-charcoal/70 dark:text-sage hover:text-terracotta'
            }`}
          >
            Break
          </button>
        </div>

        <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold text-charcoal/60 dark:text-sage">
          <Clock className="w-3.5 h-3.5 text-terracotta" />
          <span>{isRunning ? 'RUNNING' : mode === 'break' ? 'BREAK' : 'READY'}</span>
        </div>
      </div>

      {/* Main Countdown Display + Primary Controls */}
      <div className="flex items-center justify-between gap-3">
        <div className="font-mono text-4xl sm:text-5xl font-extrabold text-darkTeal dark:text-cream tracking-tight tabular-nums leading-none">
          {formatTimer(secondsLeft)}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsRunning(!isRunning)}
            className={`h-11 px-4 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all active:scale-95 cursor-pointer ${
              isRunning
                ? 'bg-terracotta border-terracotta text-white hover:bg-terracotta/90'
                : 'bg-darkTeal border-darkTeal text-white hover:bg-[#0D6E67]'
            }`}
            title={isRunning ? 'Pause' : 'Start'}
            aria-label={isRunning ? 'Pause timer' : 'Start timer'}
          >
            {isRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
            <span>{isRunning ? 'Pause' : 'Start'}</span>
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="w-11 h-11 rounded-xl bg-stone-100 dark:bg-darkTealCanvas border border-charcoal/20 dark:border-darkTealBorder text-charcoal/80 dark:text-cream hover:border-darkTeal hover:bg-stone-200 flex items-center justify-center transition-all active:scale-95 cursor-pointer shadow-2xs"
            title="Reset"
            aria-label="Reset timer"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="w-full h-2 bg-stone-100 dark:bg-darkTealElevated rounded-full overflow-hidden border border-charcoal/10">
        <div
          className={`h-full rounded-full transition-all duration-300 ${mode === 'break' ? 'bg-amber' : 'bg-terracotta'}`}
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      {/* Custom Hours / Minutes / Seconds Inputs */}
      <div className="space-y-2.5 pt-2 border-t border-charcoal/10 dark:border-darkTealBorder">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { label: 'hr', val: hours, max: 12, onChange: (v: number) => applyHMS(v, minutes, seconds, mode) },
            { label: 'min', val: minutes, max: 59, onChange: (v: number) => applyHMS(hours, v, seconds, mode) },
            { label: 'sec', val: seconds, max: 59, onChange: (v: number) => applyHMS(hours, minutes, v, mode) },
          ].map((field) => (
            <div key={field.label} className="flex items-center gap-1 bg-stone-50 dark:bg-darkTealCanvas border border-charcoal/15 dark:border-darkTealBorder rounded-xl px-1.5 py-1">
              <button
                type="button"
                onClick={() => field.onChange(field.val - (field.label === 'min' ? 5 : 1))}
                aria-label={`Decrease ${field.label}`}
                className="w-6 h-6 rounded-lg bg-white dark:bg-darkTealSurface border border-charcoal/15 text-xs font-bold text-charcoal dark:text-cream hover:border-darkTeal/50 cursor-pointer flex items-center justify-center"
              >
                −
              </button>
              <input
                type="number"
                min={0}
                max={field.max}
                value={field.val}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  field.onChange(isNaN(v) ? 0 : v);
                }}
                aria-label={`Timer ${field.label}`}
                className="w-10 text-center font-mono font-bold text-xs bg-transparent focus:outline-none text-darkTeal dark:text-cream [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
              <span className="text-[10px] font-mono font-bold text-charcoal/55 dark:text-sage pr-0.5">
                {field.label}
              </span>
              <button
                type="button"
                onClick={() => field.onChange(field.val + (field.label === 'min' ? 5 : 1))}
                aria-label={`Increase ${field.label}`}
                className="w-6 h-6 rounded-lg bg-white dark:bg-darkTealSurface border border-charcoal/15 text-xs font-bold text-charcoal dark:text-cream hover:border-darkTeal/50 cursor-pointer flex items-center justify-center"
              >
                +
              </button>
            </div>
          ))}
        </div>

        {/* Preset Buttons (supports >1h sessions too) */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {[
            { h: 0, m: 15, label: '15m' },
            { h: 0, m: 25, label: '25m' },
            { h: 0, m: 45, label: '45m' },
            { h: 1, m: 0, label: '1h' },
            { h: 1, m: 25, label: '1h 25m' },
            { h: 1, m: 30, label: '1h 30m' },
            { h: 2, m: 0, label: '2h' },
          ].map((preset) => {
            const active = hours === preset.h && minutes === preset.m && seconds === 0;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => applyHMS(preset.h, preset.m, 0, 'focus')}
                className={`px-2.5 py-1 rounded-lg border font-mono font-bold cursor-pointer transition-all active:scale-95 ${
                  active
                    ? 'bg-darkTeal text-white border-darkTeal shadow-xs'
                    : 'bg-stone-50 dark:bg-darkTealCanvas text-charcoal/75 dark:text-sage border-charcoal/15 dark:border-darkTealBorder hover:border-darkTeal/50 hover:text-darkTeal'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
