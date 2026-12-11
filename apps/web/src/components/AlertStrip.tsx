'use client';

import type { AlertSeverity, MarineAlert } from '@saagardrishti/shared';
import { useState } from 'react';

import { ALERT_COLORS } from './mapLayers';
import { uiText, type Translate } from '@/lib/i18n';

const SEVERITY_ORDER: Record<AlertSeverity, number> = {
  extreme: 3,
  severe: 2,
  moderate: 1,
  minor: 0,
  unknown: -1,
};

interface GroupedAlert {
  headline: string;
  severity: AlertSeverity;
  /** All distinct issuers sharing this exact headline, e.g. one per state. */
  issuers: string[];
  nearestKm: number | undefined;
}

/**
 * Real feeds (SACHET in particular) issue the same headline once per affected
 * state, so the same sentence can appear a dozen times. Grouping by headline
 * keeps every alert honestly represented — nothing is dropped, just shown
 * once with its issuer count — instead of repeating one sentence many times.
 */
function groupAlerts(alerts: MarineAlert[]): GroupedAlert[] {
  const byHeadline = new Map<string, GroupedAlert>();

  for (const alert of alerts) {
    const key = alert.headline;
    const existing = byHeadline.get(key);
    if (existing) {
      if (!existing.issuers.includes(alert.issuedBy)) {
        existing.issuers.push(alert.issuedBy);
      }
      if (SEVERITY_ORDER[alert.severity] > SEVERITY_ORDER[existing.severity]) {
        existing.severity = alert.severity;
      }
      if (
        alert.distanceKm !== undefined &&
        (existing.nearestKm === undefined || alert.distanceKm < existing.nearestKm)
      ) {
        existing.nearestKm = alert.distanceKm;
      }
      continue;
    }
    byHeadline.set(key, {
      headline: alert.headline,
      severity: alert.severity,
      issuers: [alert.issuedBy],
      nearestKm: alert.distanceKm,
    });
  }

  return [...byHeadline.values()].sort(
    (a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity],
  );
}

function issuerLabel(issuers: string[], t: Translate): string {
  if (issuers.length === 1) {
    return issuers[0] as string;
  }
  // The issuer names themselves are official agency names (IMD, INCOIS, a
  // state authority) and are left as issued — only the "+n more" is ours.
  return `${issuers[0]} ${t('alertsMore', { n: issuers.length - 1 })}`;
}

/**
 * Official alerts affecting the user. Starts collapsed to a single-line count
 * no matter how urgent the feed is — a real severe alert still deserves the
 * user's attention, but a wall of near-duplicate sentences is not how to get
 * it. Expanding shows the grouped, de-duplicated list.
 */
export function AlertStrip({ alerts, locale = 'en' }: { alerts: MarineAlert[]; locale?: string }) {
  const t = uiText(locale);
  const [expanded, setExpanded] = useState(false);

  if (alerts.length === 0) {
    return null;
  }

  const grouped = groupAlerts(alerts);
  const severeCount = grouped.filter(
    (group) => group.severity === 'extreme' || group.severity === 'severe',
  ).length;
  const worst = grouped[0];
  const worstColor = worst ? (ALERT_COLORS[worst.severity] ?? '#94a3b8') : '#94a3b8';

  if (!expanded) {
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className="flex w-full shrink-0 items-center gap-2 border-b border-abyss-800 bg-abyss-900/40 px-4 py-1.5 text-left text-[11px] text-foam-300/70 transition hover:text-foam-100"
      >
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: worstColor }}
        />
        <span>
          {grouped.length === 1 ? t('alertsCountOne') : t('alertsCount', { n: grouped.length })}
          {severeCount > 0 ? ` · ${t('alertsSevere', { n: severeCount })}` : ''} — {t('alertsShow')}
        </span>
      </button>
    );
  }

  return (
    <div className="shrink-0 border-b border-abyss-800 bg-abyss-900/50">
      <div className="flex items-center justify-between px-4 py-1.5">
        <span className="text-[11px] font-medium text-foam-100">
          {t('alertsOfficial')} ({grouped.length})
        </span>
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="text-[11px] text-foam-300/60 transition hover:text-foam-100"
        >
          {t('alertsCollapse')}
        </button>
      </div>
      <ul className="max-h-28 space-y-1 overflow-y-auto px-4 pb-2">
        {grouped.map((group) => (
          <li key={group.headline} className="flex items-start gap-2 text-[11px]">
            <span
              className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: ALERT_COLORS[group.severity] ?? '#94a3b8' }}
              aria-hidden
            />
            <span className="text-foam-300/85">
              {group.headline}
              <span className="text-foam-300/45">
                {' '}
                · {issuerLabel(group.issuers, t)}
                {group.nearestKm !== undefined ? ` · ${group.nearestKm.toFixed(0)} km` : ''}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
