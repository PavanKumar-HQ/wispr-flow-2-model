import React from 'react';
import { Flame } from 'lucide-react';
import { HistoryRecord } from '../types';

/**
 * Clean minimal SVG semicircle WPM speedometer (40 WPM keyboard baseline -> 160 WPM max).
 * Zero external charting libraries.
 */
export const WpmSpeedometer: React.FC<{ wpm: number; size?: number }> = ({ wpm, size = 104 }) => {
  const maxWpm = 160;
  const pct = Math.max(0, Math.min(1, wpm / maxWpm));
  const r = 38;
  const cx = 50;
  const cy = 50;
  const endAngle = Math.PI * (1 - pct);
  const needleX = cx + r * 0.78 * Math.cos(endAngle);
  const needleY = cy - r * 0.78 * Math.sin(endAngle);

  const arcLen = Math.PI * r;
  const dashOffset = arcLen * (1 - pct);

  // Typing benchmark tick at 40 WPM (25% of arc)
  const benchAngle = Math.PI * (1 - 40 / maxWpm);
  const bx1 = cx + (r - 5) * Math.cos(benchAngle);
  const by1 = cy - (r - 5) * Math.sin(benchAngle);
  const bx2 = cx + (r + 5) * Math.cos(benchAngle);
  const by2 = cy - (r + 5) * Math.sin(benchAngle);

  const arcColor = wpm >= 110 ? '#07514C' : wpm >= 60 ? '#1E8F86' : '#E59A24';

  return (
    <svg
      width={size}
      height={Math.round(size * 0.6)}
      viewBox="0 0 100 60"
      aria-label={`Speedometer ${wpm} WPM`}
      className="shrink-0 overflow-visible"
    >
      {/* Background track */}
      <path
        d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
        fill="none"
        stroke="#E6E4DC"
        strokeWidth="8"
        strokeLinecap="round"
      />
      {/* Active speed arc */}
      {pct > 0 && (
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke={arcColor}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={arcLen}
          strokeDashoffset={dashOffset}
          style={{ transition: 'stroke-dashoffset 600ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        />
      )}
      {/* 40 WPM typing benchmark tick */}
      <line x1={bx1} y1={by1} x2={bx2} y2={by2} stroke="#9A9E99" strokeWidth="1.5" strokeLinecap="round" />
      {/* Needle */}
      <line
        x1={cx}
        y1={cy}
        x2={needleX}
        y2={needleY}
        stroke="#1A1D1B"
        strokeWidth="2.5"
        strokeLinecap="round"
        style={{ transition: 'all 600ms cubic-bezier(0.22, 1, 0.36, 1)' }}
      />
      <circle cx={cx} cy={cy} r="3.5" fill="#07514C" />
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

  return (
    <div className="space-y-1 w-full">
      <div className="h-1.5 w-full rounded-full bg-[#EAE8E0] overflow-hidden">
        <div
          className="h-full rounded-full bg-gradient-to-r from-darkTeal to-[#2CA399] transition-all duration-500"
          style={{ width: `${progressPct}%` }}
        />
      </div>
      <div className="flex items-center justify-between text-[10px] font-mono text-[#666B66]">
        <span>{progressPct}%</span>
        <span>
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
    <div className="flex items-center gap-1 pt-0.5" title={`${streakDays} consecutive day streak`}>
      {days.map((day) => (
        <div
          key={day.key}
          className={`w-5 h-5 rounded-md flex items-center justify-center text-[9px] font-bold border transition-all ${
            day.active
              ? 'bg-terracotta text-white border-terracotta'
              : day.isToday
              ? 'bg-stone-100 text-charcoal/70 border-charcoal/25'
              : 'bg-[#F2F1EC] text-[#9A9E99] border-transparent'
          }`}
        >
          {day.active ? <Flame className="w-2.5 h-2.5 fill-current" /> : day.label}
        </div>
      ))}
    </div>
  );
};
