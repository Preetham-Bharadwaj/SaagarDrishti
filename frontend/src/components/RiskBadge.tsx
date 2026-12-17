'use client';

import type { RiskLevel } from '@saagardrishti/shared';

const PRESENTATION: Record<RiskLevel, { label: string; className: string }> = {
  low: {
    label: 'Low hazard',
    className: 'border-signal-lime/40 bg-signal-lime/10 text-signal-lime',
  },
  moderate: {
    label: 'Moderate hazard',
    className: 'border-signal-amber/40 bg-signal-amber/10 text-signal-amber',
  },
  high: {
    label: 'High hazard',
    className: 'border-signal-coral/50 bg-signal-coral/15 text-signal-coral',
  },
  severe: {
    label: 'Severe hazard',
    className: 'border-signal-coral bg-signal-coral/25 text-signal-coral',
  },
  unknown: { label: 'Hazard unknown', className: 'border-abyss-600 bg-abyss-800 text-foam-300' },
};

export function RiskBadge({
  level,
  score,
  incomplete,
}: {
  level: RiskLevel;
  score?: number;
  incomplete?: boolean;
}) {
  const presentation = PRESENTATION[level];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${presentation.className}`}
      title={incomplete ? 'Some inputs were missing, so this reading is incomplete' : undefined}
    >
      {presentation.label}
      {score !== undefined && level !== 'unknown' ? (
        <span className="opacity-70">{score}</span>
      ) : null}
      {incomplete ? <span className="opacity-70">· partial</span> : null}
    </span>
  );
}
