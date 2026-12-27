'use client';

import type { MarineAlert } from '@saagardrishti/shared';

import type { Link } from '@/hooks/useConnection';
import { uiText, type UiKey } from '@/lib/i18n';
import { dayText } from '@/lib/tripContext';

export type NetState = 'online' | 'weak' | 'offline' | 'updating';

const NET_TEXT: Record<NetState, UiKey> = {
  online: 'netOnline',
  weak: 'netWeak',
  offline: 'netOffline',
  updating: 'netUpdating',
};
const NET_DOT: Record<NetState, string> = {
  online: 'bg-ocean',
  weak: 'bg-caution',
  offline: 'bg-danger',
  updating: 'animate-pulse bg-ocean',
};

/** A dot in the header, with its word wherever there is room or something is wrong. */
export function NetDot({ state, locale }: { state: NetState; locale: string }) {
  const text = uiText(locale)(NET_TEXT[state]);
  return (
    <span
      role="status"
      title={text}
      data-net={state}
      className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted"
    >
      <span
        aria-hidden
        className={`h-2.5 w-2.5 rounded-full ${NET_DOT[state]} ${
          // Nothing is wrong: a phone's narrow header needs the room.
          state === 'online' ? 'max-lg:hidden' : ''
        }`}
      />
      <span className={state === 'online' ? 'sr-only' : 'max-md:sr-only'}>{text}</span>
    </span>
  );
}

/** What is known of the boat's own position, for the strip. */
export type GpsNote =
  | { kind: 'fix' | 'poor' | 'old'; at: string; accuracyM: number }
  | { kind: 'harbour'; name: string }
  | { kind: 'none'; problem: UiKey | null };

function gpsText(gps: GpsNote, t: ReturnType<typeof uiText>, locale: string): string {
  if (gps.kind === 'harbour') return t('offGpsHarbour', { name: gps.name });
  if (gps.kind === 'none') return gps.problem ? t(gps.problem) : t('offGpsNone');
  const values = { d: dayText(gps.at, locale, true), m: gps.accuracyM };
  return t(
    gps.kind === 'old' ? 'offGpsOld' : gps.kind === 'poor' ? 'offGpsPoor' : 'offGpsFix',
    values,
  );
}

/**
 * Says that there is no connection, how old everything is, and what still works. In the
 * order it matters at sea: help, the last warning, the position, the saved trip.
 */
export function OfflineStrip({
  link,
  lastAt,
  warning,
  gps,
  hasTrip,
  tripOpen,
  onEmergency,
  onOpenTrip,
  onRetry,
  locale,
}: {
  link: Link;
  lastAt: string | null;
  /** The worst warning last read that has not ended, with when it was read. */
  warning: { alert: MarineAlert; readAt: string | null } | null;
  gps: GpsNote;
  hasTrip: boolean;
  tripOpen: boolean;
  onEmergency: () => void;
  onOpenTrip: () => void;
  onRetry: () => void;
  locale: string;
}) {
  const t = uiText(locale);
  const button = 'min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold';
  return (
    <div
      role="alert"
      data-offline
      className="shrink-0 space-y-1 border-b border-danger/30 bg-danger-soft px-4 py-2 text-sm text-danger-ink"
    >
      <p>
        <strong>{t(link === 'server_down' ? 'offServer' : 'offTitle')}</strong> {t('offLive')}{' '}
        {lastAt ? t('offLast', { d: dayText(lastAt, locale, true) }) : null}
      </p>
      {warning ? (
        <p className="line-clamp-2 font-semibold">
          ⚠ {warning.alert.headline}
          {warning.readAt ? (
            <span className="font-normal">
              {' '}
              ({t('offWarnAt', { d: dayText(warning.readAt, locale, true) })})
            </span>
          ) : null}
        </p>
      ) : null}
      <p className="text-xs text-ink">{gpsText(gps, t, locale)}</p>
      <div className="no-scrollbar flex gap-2 overflow-x-auto">
        <button
          type="button"
          onClick={onEmergency}
          className={`${button} bg-danger-ink text-white`}
        >
          <span aria-hidden>🆘 </span>
          {t('safetyEmergency')}
        </button>
        {hasTrip && !tripOpen ? (
          <button type="button" onClick={onOpenTrip} className={`${button} bg-ocean text-white`}>
            {t('offOpen')}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onRetry}
          className={`${button} border border-danger-ink/50 hover:bg-white`}
        >
          {t('tryAgain')}
        </button>
      </div>
    </div>
  );
}

/** One quiet line: a weak signal, a connection that is back, or a newer version. */
export function NetNote({
  text,
  action,
}: {
  text: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div
      role="status"
      className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-ocean-soft px-4 py-1 text-sm text-ocean-dark"
    >
      <span>{text}</span>
      {action ? (
        <button type="button" onClick={action.onClick} className="min-h-11 font-semibold underline">
          {action.label}
        </button>
      ) : null}
    </div>
  );
}
