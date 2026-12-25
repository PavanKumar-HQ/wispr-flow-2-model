import React from 'react';
import { Flame } from 'lucide-react';
import { HistoryRecord } from '../types';

/**
 * Crisp precision SVG semicircle WPM speedometer (0 → 180 WPM, 40 WPM keyboard baseline).
 * Zero external charting libraries.
 */
export const WpmSpeedometer: React.FC<{ wpm: number; size?: number }> = ({ wpm, size = 104 }) => {
  const maxWpm = 180;
  const pct = Math.max(0, Math.min(1, wpm / maxWpm));
  const r = 36;
  const cx = 50;
  const cy = 50;
  const arcLen = Math.PI * r;
  const dashOffset = arcLen * (1 - pct);
  const gradId = React.useId();

  // Graduated tick marks every 20 WPM (0..180)
  const ticks = Array.from({ length: 10 }, (_, i) => {
    const val = i * 20;
    const tPct = val / maxWpm;
    const angle = Math.PI * (1 - tPct);
    const isMajor = val % 40 === 0 || val === 180;
    const isTypingBench = val === 40;
    const inner = r - (isMajor ? 9.5 : 7);
    const outer = r - (isMajor ? 5 : 5.2);
    return {
      val,
      isTypingBench,
      isMajor,
      x1: cx + inner * Math.cos(angle),
      y1: cy - inner * Math.sin(angle),
      x2: cx + outer * Math.cos(angle),
      y2: cy - outer * Math.sin(angle),
    };
  });

  // Tapered needle polygon points rotated around (cx, cy)
  const needleDeg = -90 + pct * 180;

  return (
    <svg
      width={size}
      height={Math.round(size * 0.64)}
      viewBox="0 0 100 64"
      aria-label={`Speedometer ${wpm} WPM`}
      className="shrink-0 overflow-visible"
    >
      <defs>
        <linearGradient id={gradId} x1="14" y1="50" x2="86" y2="50" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E59A24" />
          <stop offset="45%" stopColor="#2CA399" />
          <stop offset="100%" stopColor="#0D9488" />
        </linearGradient>
      </defs>

      {/* Subtle outer halo ring */}
      <path
        d={`M ${cx - (r + 5)} ${cy} A ${r + 5} ${r + 5} 0 0 1 ${cx + (r + 5)} ${cy}`}
        fill="none"
        className="stroke-darkTeal/10 dark:stroke-mint/15"
        strokeWidth="1.5"
        strokeLinecap="round"
      />

      {/* Background track */}
      <path
        d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
        fill="none"
        className="stroke-[#EAE8E0] dark:stroke-[#2B313A]"
        strokeWidth="7.5"
        strokeLinecap="round"
      />

      {/* Active gradient speed arc */}
      {pct > 0 && (
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth="7.5"
          strokeLinecap="round"
          strokeDasharray={arcLen}
          strokeDashoffset={dashOffset}
          style={{ transition: 'stroke-dashoffset 650ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        />
      )}

      {/* Graduated dial ticks */}
      {ticks.map((t) => (
        <line
          key={t.val}
          x1={t.x1}
          y1={t.y1}
          x2={t.x2}
          y2={t.y2}
          stroke={t.isTypingBench ? '#E59A24' : t.isMajor ? '#6B726E' : '#B8BCB8'}
          strokeWidth={t.isTypingBench ? 2 : t.isMajor ? 1.4 : 0.9}
          strokeLinecap="round"
        />
      ))}

      {/* Crisp scale labels */}
      <text x="14" y="61" textAnchor="middle" fill="#8A8E8A" fontSize="6.5" fontFamily="monospace" fontWeight="700">
        0
      </text>
      <text x="27" y="29" textAnchor="middle" fill="#C47D10" fontSize="5.8" fontFamily="monospace" fontWeight="700">
        40
      </text>
      <text x="86" y="61" textAnchor="middle" fill="#8A8E8A" fontSize="6.5" fontFamily="monospace" fontWeight="700">
        180
      </text>

      {/* Tapered precision needle */}
      <g
        transform={`rotate(${needleDeg} ${cx} ${cy})`}
        style={{ transition: 'transform 650ms cubic-bezier(0.22, 1, 0.36, 1)' }}
      >
        <polygon points={`${cx - 2.2},${cy} ${cx},${cy - 28} ${cx + 2.2},${cy}`} className="fill-[#1A1D1B] dark:fill-[#F3F4F6]" />
      </g>

      {/* Pivot hub */}
      <circle cx={cx} cy={cy} r="5" className="fill-[#07514C] dark:fill-[#14B8A6] stroke-white dark:stroke-[#1A1D21]" strokeWidth="1.5" />
      <circle cx={cx} cy={cy} r="2" fill="#E59A24" />
    </svg>
  );
};

const WORD_MILESTONES = [100, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000];

export const WordMilestoneBar: React.FC<{ totalWords: number }> = ({ totalWords }) => {
  const nextMilestone =
    WORD_MILESTONES.find((m) => totalWords < m) ?? WORD_MILESTONES[WORD_MILESTONES.length - 1];
  const prevIdx = WORD_MILESTONES.indexOf(nextMilestone) - 1;
  const prevMilestone = prevIdx >= 0 ? WORD_MILESTONES[prevIdx] : 0;
  const span = Math.max(1, nextMilestone - prevMilestone);
  const progressPct = Math.max(
    totalWords > 0 ? 4 : 0,
    Math.min(100, Math.round(((totalWords - prevMilestone) / span) * 100))
  );
  const remaining = Math.max(0, nextMilestone - totalWords);
  const tierLabel =
    nextMilestone <= 1000
      ? 'Starter'
      : nextMilestone <= 10000
      ? 'Essayist'
      : nextMilestone <= 50000
      ? 'Novella'
      : 'Author';

  return (
    <div className="space-y-1.5 w-full">
      <div className="relative h-2.5 w-full rounded-full bg-[#EAE8E0] dark:bg-darkTealElevated p-0.5 shadow-inner">
        <div
          className="relative h-full rounded-full bg-gradient-to-r from-[#E59A24] via-[#1E8F86] to-[#07514C] transition-all duration-700"
          style={{ width: `${progressPct}%` }}
        >
          {progressPct >= 6 && (
            <span className="absolute right-0 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white border-2 border-darkTeal shadow-xs" />
          )}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[#666B66] dark:text-sage">
        <span className="inline-flex items-center gap-1 font-bold text-darkTeal dark:text-mint">
          <span>{progressPct}%</span>
          <span className="px-1.5 py-0.5 rounded bg-darkTeal/8 text-[8.5px] uppercase tracking-wider font-sans">
            {tierLabel}
          </span>
        </span>
        <span className="truncate">
          {remaining > 0 ? `${remaining.toLocaleString()} to ${nextMilestone.toLocaleString()}` : 'Max tier!'}
        </span>
      </div>
    </div>
  );
};

export const SevenDayStreakStrip: React.FC<{ history: HistoryRecord[]; streakDays: number }> = ({
  history,
  streakDays,
}) => {
  const activeKeys = new Set<string>();
  for (const h of history) {
    const d = new Date(h.timestamp_ms);
    activeKeys.add(
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    );
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today);
    d.setDate(today.getDate() - (6 - i));
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const label = d.toLocaleDateString('default', { weekday: 'narrow' });
    return { key, label, active: activeKeys.has(key), isToday: i === 6 };
  });

  return (
    <div className="grid grid-cols-7 gap-1.5 pt-0.5 w-full" title={`${streakDays} consecutive day streak`}>
      {days.map((day) => (
        <div key={day.key} className="flex flex-col items-center gap-1">
          <div
            className={`w-full h-7 rounded-lg flex items-center justify-center border transition-all ${
              day.active
                ? 'bg-gradient-to-br from-[#F28C5E] to-[#D95A2B] text-white border-[#C94E22] shadow-xs'
                : day.isToday
                ? 'bg-stone-100 text-charcoal/60 border-dashed border-terracotta/50'
                : 'bg-[#F2F1EC] text-[#9A9E99] border-charcoal/8'
            }`}
          >
            {day.active ? (
              <Flame className="w-3.5 h-3.5 fill-current drop-shadow-2xs" />
            ) : (
              <span className="w-1.5 h-1.5 rounded-full bg-charcoal/15" />
            )}
          </div>
          <span
            className={`text-[9px] font-mono leading-none ${
              day.isToday
                ? 'font-extrabold text-darkTeal dark:text-amber'
                : 'font-semibold text-[#7A7F7A] dark:text-sage'
            }`}
          >
            {day.label}
          </span>
        </div>
      ))}
    </div>
  );
};
