'use client';

import type { HealthResponse } from '@saagardrishti/shared';

import { uiText, type UiKey } from '@/lib/i18n';

export type ConnectionState = 'checking' | 'online' | 'degraded' | 'offline';

interface StatusBadgeProps {
  state: ConnectionState;
  health: HealthResponse | null;
  locale?: string;
}

const PRESENTATION: Record<ConnectionState, { textKey: UiKey; dot: string; text: string }> = {
  checking: { textKey: 'statusChecking', dot: 'bg-foam-300 animate-pulse', text: 'text-foam-300' },
  online: { textKey: 'statusOnline', dot: 'bg-signal-lime', text: 'text-signal-lime' },
  degraded: { textKey: 'statusDegraded', dot: 'bg-signal-amber', text: 'text-signal-amber' },
  offline: { textKey: 'statusOffline', dot: 'bg-signal-coral', text: 'text-signal-coral' },
};

export function StatusBadge({ state, health, locale = 'en' }: StatusBadgeProps) {
  const t = uiText(locale);
  const presentation = PRESENTATION[state];
  const label = t(presentation.textKey);

  const detail =
    state === 'degraded' && health
      ? `db ${health.dependencies.database} · postgis ${health.dependencies.postgis}`
      : state === 'online' && health?.dependencies.postgisVersion
        ? `PostGIS ${health.dependencies.postgisVersion}`
        : null;

  return (
    <div
      className="flex items-center gap-2 rounded-full border border-abyss-700 bg-abyss-900/70 px-3 py-1.5"
      title={detail ?? label}
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${presentation.dot}`} aria-hidden />
      <span className={`text-xs font-medium ${presentation.text}`}>{label}</span>
      {detail ? (
        <span className="hidden text-xs text-foam-300/60 sm:inline">· {detail}</span>
      ) : null}
    </div>
  );
}
