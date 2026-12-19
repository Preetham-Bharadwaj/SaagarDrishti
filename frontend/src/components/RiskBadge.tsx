'use client';

import type { RiskLevel } from '@saagardrishti/shared';

import { uiText } from '@/lib/i18n';

/**
 * A mark on an answer when conditions are bad, and only then: a badge on a
 * calm day would look like an all-clear. The reading behind it, with its
 * figures, is in the answer's details.
 */
export function RiskBadge({ level, locale }: { level: RiskLevel; locale: string }) {
  if (level !== 'high' && level !== 'severe') return null;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold text-signal-coral ${
        level === 'severe'
          ? 'border-signal-coral bg-signal-coral/25'
          : 'border-signal-coral/50 bg-signal-coral/15'
      }`}
    >
      <span aria-hidden>⚠</span>
      {uiText(locale)(level === 'severe' ? 'badgeSevere' : 'badgeHigh')}
    </span>
  );
}
