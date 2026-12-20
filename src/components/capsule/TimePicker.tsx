import React from 'react';

interface TimePickerProps {
  /** 24-hour "HH:MM" string */
  value: string;
  onChange: (nextHHMM: string) => void;
  compact?: boolean;
}

function parse24(value: string): { h12: number; minute: number; period: 'AM' | 'PM' } {
  const [hStr, mStr] = (value || '09:00').split(':');
  const h24 = Math.max(0, Math.min(23, parseInt(hStr || '9', 10) || 0));
  const minute = Math.max(0, Math.min(59, parseInt(mStr || '0', 10) || 0));
  return {
    h12: h24 % 12 || 12,
    minute,
    period: h24 >= 12 ? 'PM' : 'AM',
  };
}

function to24(h12: number, minute: number, period: 'AM' | 'PM'): string {
  let h = Math.max(1, Math.min(12, h12 || 12));
  const m = Math.max(0, Math.min(59, minute || 0));
  if (period === 'PM' && h < 12) h += 12;
  if (period === 'AM' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export const TimePicker: React.FC<TimePickerProps> = ({ value, onChange, compact = false }) => {
  const { h12, minute, period } = parse24(value);
  const inputCls = compact
    ? 'w-10 py-1 text-center font-mono font-bold text-[11px] bg-white dark:bg-darkTealCanvas border border-charcoal/25 dark:border-darkTealBorder focus:border-darkTeal rounded-lg focus:outline-none text-darkTeal dark:text-cream shadow-2xs [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none'
    : 'w-11 py-1.5 text-center font-mono font-bold text-xs bg-white dark:bg-darkTealCanvas border border-charcoal/25 dark:border-darkTealBorder focus:border-darkTeal rounded-lg focus:outline-none text-darkTeal dark:text-cream shadow-2xs [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';
  const periodBtnCls = (active: boolean) =>
    `${compact ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1.5 text-[11px]'} font-bold transition-all cursor-pointer active:scale-95 ${
      active
        ? 'bg-darkTeal text-white'
        : 'bg-white dark:bg-darkTealCanvas text-charcoal/70 dark:text-sage hover:text-darkTeal hover:bg-stone-100'
    }`;

  return (
    <div className="inline-flex items-center gap-1" role="group" aria-label="Time picker">
      <input
        type="number"
        min={1}
        max={12}
        value={h12}
        aria-label="Hour (1 to 12)"
        onChange={(e) => {
          const v = parseInt(e.target.value, 10);
          if (!Number.isNaN(v)) onChange(to24(v, minute, period));
        }}
        className={inputCls}
      />
      <span className="font-bold text-charcoal/50 dark:text-sage">:</span>
      <input
        type="number"
        min={0}
        max={59}
        value={String(minute).padStart(2, '0')}
        aria-label="Minute (0 to 59)"
        onChange={(e) => {
          const v = parseInt(e.target.value, 10);
          if (!Number.isNaN(v)) onChange(to24(h12, v, period));
        }}
        className={inputCls}
      />
      <div className="inline-flex rounded-lg border border-charcoal/25 dark:border-darkTealBorder overflow-hidden shadow-2xs ml-0.5">
        <button
          type="button"
          onClick={() => onChange(to24(h12, minute, 'AM'))}
          aria-pressed={period === 'AM'}
          className={periodBtnCls(period === 'AM')}
        >
          AM
        </button>
        <button
          type="button"
          onClick={() => onChange(to24(h12, minute, 'PM'))}
          aria-pressed={period === 'PM'}
          className={`${periodBtnCls(period === 'PM')} border-l border-charcoal/20 dark:border-darkTealBorder`}
        >
          PM
        </button>
      </div>
    </div>
  );
};
