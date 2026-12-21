import React, { useState, useEffect } from 'react';
import { Clock, Play, Pause, RotateCcw } from 'lucide-react';
import { safeInvoke } from '../../lib/ipc';

export const FocusTimerWidget: React.FC = () => {
  const [unit, setUnit] = useState<'min' | 'sec'>('min');
  const [customVal, setCustomVal] = useState<number>(25);
  const [initialSeconds, setInitialSeconds] = useState<number>(25 * 60);
  const [secondsLeft, setSecondsLeft] = useState<number>(25 * 60);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [mode, setMode] = useState<'focus' | 'break'>('focus');

  // Voice command integration for timer ("set timer for 20 seconds", "start timer for 17 minutes", "pause timer", "reset timer")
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
        if (detail.seconds && detail.seconds > 0) {
          const clampedSecs = Math.max(1, Math.min(10800, detail.seconds));
          if (clampedSecs < 60 || clampedSecs % 60 !== 0) {
            setUnit('sec');
            setCustomVal(clampedSecs);
          } else {
            setUnit('min');
            setCustomVal(Math.round(clampedSecs / 60));
          }
          setInitialSeconds(clampedSecs);
          setSecondsLeft(clampedSecs);
        } else if (detail.minutes && detail.minutes > 0) {
          const clamped = Math.max(1, Math.min(180, detail.minutes));
          const secs = clamped * 60;
          setUnit('min');
          setCustomVal(clamped);
          setInitialSeconds(secs);
          setSecondsLeft(secs);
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

  const applyDuration = (val: number, nextUnit: 'min' | 'sec' = unit, nextMode: 'focus' | 'break' = mode) => {
    const clamped = Math.max(1, Math.min(nextUnit === 'sec' ? 3600 : 180, val || 1));
    const secs = nextUnit === 'sec' ? clamped : clamped * 60;
    setMode(nextMode);
    setUnit(nextUnit);
    setCustomVal(clamped);
    setIsRunning(false);
    setInitialSeconds(secs);
    setSecondsLeft(secs);
  };

  const handleReset = () => {
    setIsRunning(false);
    setSecondsLeft(initialSeconds);
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const progressPercent = initialSeconds > 0 ? Math.max(0, Math.min(100, ((initialSeconds - secondsLeft) / initialSeconds) * 100)) : 0;

  return (
    <div
      data-tauri-no-drag
      className="bg-white dark:bg-darkTealSurface rounded-2xl p-4 sm:p-5 border border-charcoal/15 dark:border-darkTealBorder shadow-sm space-y-4"
    >
      {/* Top Mode Segmented Switch + Reset */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-stone-100 dark:bg-darkTealCanvas border border-charcoal/12 dark:border-darkTealBorder">
          <button
            type="button"
            onClick={() => applyDuration(mode === 'focus' ? customVal : 25, unit, 'focus')}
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
            onClick={() => applyDuration(5, 'min', 'break')}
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

      {/* Custom Duration Stepper + Unit Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-charcoal/10 dark:border-darkTealBorder">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => applyDuration(Math.max(1, customVal - 5), unit, mode)}
            aria-label="Decrease timer"
            className="w-8 h-8 rounded-lg bg-stone-100 dark:bg-darkTealCanvas border border-charcoal/20 dark:border-darkTealBorder text-sm font-bold text-charcoal dark:text-cream hover:bg-stone-200 hover:border-darkTeal/40 cursor-pointer flex items-center justify-center shadow-2xs"
          >
            −
          </button>
          <input
            type="number"
            min={1}
            max={unit === 'sec' ? 3600 : 180}
            value={customVal}
            onChange={(e) => {
              const v = parseInt(e.target.value, 10);
              if (!isNaN(v)) applyDuration(v, unit, mode);
            }}
            aria-label="Timer value"
            title="Type custom duration"
            className="w-14 py-1.5 text-center font-mono font-bold text-xs bg-white dark:bg-darkTealCanvas border border-charcoal/25 dark:border-darkTealBorder focus:border-darkTeal rounded-lg focus:outline-none text-darkTeal dark:text-cream shadow-2xs [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
          />
          <button
            type="button"
            onClick={() => applyDuration(Math.min(unit === 'sec' ? 3600 : 180, customVal + 5), unit, mode)}
            aria-label="Increase timer"
            className="w-8 h-8 rounded-lg bg-stone-100 dark:bg-darkTealCanvas border border-charcoal/20 dark:border-darkTealBorder text-sm font-bold text-charcoal dark:text-cream hover:bg-stone-200 hover:border-darkTeal/40 cursor-pointer flex items-center justify-center shadow-2xs"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => applyDuration(customVal, unit === 'min' ? 'sec' : 'min', mode)}
            className="px-2.5 py-1.5 rounded-lg bg-stone-100 dark:bg-darkTealCanvas border border-charcoal/20 dark:border-darkTealBorder hover:border-darkTeal text-darkTeal dark:text-mint font-mono text-xs font-bold cursor-pointer shadow-2xs"
            title="Switch between seconds and minutes"
          >
            {unit}
          </button>
        </div>

        {/* Preset Buttons */}
        <div className="grid grid-cols-6 sm:flex items-center gap-1 text-[11px] w-full sm:w-auto">
          {[
            { val: 5, u: 'min' as const, label: '5m' },
            { val: 10, u: 'min' as const, label: '10m' },
            { val: 15, u: 'min' as const, label: '15m' },
            { val: 25, u: 'min' as const, label: '25m' },
            { val: 45, u: 'min' as const, label: '45m' },
            { val: 60, u: 'min' as const, label: '60m' },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => applyDuration(item.val, item.u, item.u === 'min' && item.val <= 5 && mode === 'break' ? 'break' : 'focus')}
              className={`px-2 py-1.5 rounded-lg border font-mono font-bold cursor-pointer transition-all active:scale-95 text-center ${
                customVal === item.val && unit === item.u
                  ? 'bg-darkTeal text-white border-darkTeal shadow-xs'
                  : 'bg-stone-50 dark:bg-darkTealCanvas text-charcoal/75 dark:text-sage border-charcoal/15 dark:border-darkTealBorder hover:border-darkTeal/50 hover:text-darkTeal'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
