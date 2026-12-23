'use client';

import { durationText } from '@saagardrishti/shared';
import { useState } from 'react';

import type { Held, RoutePlanner } from '@/hooks/useRoutePlanner';
import type { Translate } from '@/lib/i18n';
import {
  hoursAhead,
  tripGoneAt,
  warningEnded,
  zoneStillCurrent,
  type OfflineTrip,
} from '@/lib/offlineTrip';
import { dayText } from '@/lib/tripContext';

/** Everything the saved trip needs from the page. */
export interface OfflineKit {
  /** There is no connection now. */
  offline: boolean;
  /** The trip kept on this phone, if any. */
  pack: OfflineTrip<Held> | null;
  /** The kept trip is the one being shown. */
  open: boolean;
  saving: boolean;
  /** Why the last try did not work out, or not all of it. */
  trouble: 'no_room' | 'app_not_ready' | null;
  onSave: () => void;
  onOpen: () => void;
  onRemove: () => void;
}

/** Hours shown at once. More would be a table nobody reads at sea. */
const SHOWN_HOURS = 4;
const EVERY_HOURS = 3;

/**
 * What the kept trip holds, warnings first, each with the time it was read. Nothing is
 * judged here: whether a zone may still be gone by is worked out again from INCOIS's own
 * date, and whether the sea is fit cannot be said at all.
 */
export function SavedTripCard({
  trip,
  onRemove,
  locale,
  t,
}: {
  trip: OfflineTrip<Held>;
  onRemove: () => void;
  locale: string;
  t: Translate;
}) {
  const [now] = useState(() => Date.now());
  const when = (iso: string): string => dayText(iso, locale, true);
  const { warnings, zone, forecast } = trip;
  const [option] = trip.held.assessment.options;
  const plan = option?.plan;
  const ahead = hoursAhead(trip, now)
    .filter((_, index) => index % EVERY_HOURS === 0)
    .slice(0, SHOWN_HOURS);
  const read = warnings.status !== 'unavailable' && warnings.checkedAt !== null;
  return (
    <div className="space-y-2 text-sm text-ink" data-saved-trip>
      <section className="rounded-lg border border-caution/50 bg-caution-soft px-3 py-2">
        <p className="font-semibold text-caution-ink">
          ⚠{' '}
          {read && warnings.checkedAt
            ? t('offWarnAt', { d: when(warnings.checkedAt) })
            : t('offWarnUnread')}
        </p>
        {read && warnings.list.length === 0 ? <p>{t('offWarnNone')}</p> : null}
        {read && warnings.status !== 'checked' ? <p>{t('alertsPartial')}</p> : null}
        {warnings.list.length > 0 ? (
          <ul className="mt-1 list-disc space-y-1 pl-4">
            {warnings.list.map((alert) => {
              const ended = warningEnded(alert, now);
              return (
                <li key={alert.id} className={ended ? 'text-muted' : 'font-medium'}>
                  {alert.headline}
                  <span className="block text-xs font-normal text-muted">
                    {[
                      alert.issuedBy,
                      alert.issuedAt ? t('alertIssued', { d: when(alert.issuedAt) }) : null,
                      alert.expiresAt
                        ? ended
                          ? t('offWarnEnded', { d: when(alert.expiresAt) })
                          : t('alertUntil', { d: when(alert.expiresAt) })
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}
      </section>

      {plan ? (
        <p>
          <strong>
            {[
              `${plan.totalDistanceKm.toFixed(0)} km`,
              ...(plan.estimatedHours === null ? [] : [durationText(plan.estimatedHours, locale)]),
            ].join(' · ')}
          </strong>{' '}
          {t('offRoute')}
        </p>
      ) : null}

      {zone ? (
        <p>
          {zone.advisoryDate ? t('offZoneDated', { d: dayText(zone.advisoryDate, locale) }) : null}
          {zoneStillCurrent(zone, new Date(now)) ? null : (
            <strong className="block text-danger-ink">⚠ {t('offZoneOld')}</strong>
          )}
        </p>
      ) : null}

      {forecast ? (
        <div>
          <p>
            {t('offForecast', { d: when(forecast.readAt) })}.{' '}
            {ahead.length > 0 ? t('offMayChange') : <strong>{t('offForecastOver')}</strong>}
          </p>
          {ahead.length > 0 ? (
            <table className="mt-1 w-full text-left text-sm">
              <thead className="text-xs text-muted">
                <tr>
                  <th className="font-medium" />
                  <th className="font-medium">{t('metricMaxWave')}</th>
                  <th className="font-medium">{t('routeMetricWind')}</th>
                </tr>
              </thead>
              <tbody>
                {ahead.map((hour) => (
                  <tr key={hour.time}>
                    <td>{when(hour.time)}</td>
                    <td>{hour.waveM === null ? '—' : `${hour.waveM.toFixed(1)} m`}</td>
                    <td>{hour.windKmh === null ? '—' : `${Math.round(hour.windKmh)} km/h`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      ) : (
        <p>{t('offForecastNone')}</p>
      )}

      <details className="text-xs text-muted">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm">
          {t('tabSources')}
        </summary>
        <ul className="space-y-0.5">
          {trip.sources.map(({ name, url, readAt }) => (
            <li key={name}>
              {url ? (
                <a href={url} target="_blank" rel="noreferrer" className="underline">
                  {name}
                </a>
              ) : (
                name
              )}
              {readAt ? ` · ${when(readAt)}` : ' · —'}
            </li>
          ))}
        </ul>
      </details>
      <p className="text-xs text-muted">
        {t('offSaved', { d: when(new Date(tripGoneAt(trip)).toISOString()) })}
      </p>
      <button
        type="button"
        onClick={onRemove}
        className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm font-medium text-danger-ink hover:border-danger"
      >
        {t('offRemove')}
      </button>
    </div>
  );
}

/** Keeps the route on screen for use without internet, and says what came of it. */
export function SaveTripButton({
  kit,
  planner,
  locale,
  t,
}: {
  kit: OfflineKit;
  planner: RoutePlanner;
  locale: string;
  t: Translate;
}) {
  const { pack, saving, trouble } = kit;
  const { assessment, chosen, loading } = planner;
  // A route read back from the phone was checked before: only a new one is worth keeping.
  if (!assessment || !chosen?.plan || planner.saved) return null;
  // Already kept as it stands.
  const isKept =
    pack?.held.assessment.requestId === assessment.requestId && pack.held.chosenId === chosen.id;
  return (
    <div
      className={`min-w-0 space-y-1 ${isKept || trouble ? 'basis-full' : 'flex-1'}`}
      aria-live="polite"
    >
      {isKept && pack && !saving ? (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-ocean-soft px-3 text-sm text-ocean-dark">
          <span>
            ✓{' '}
            {t('offSaved', { d: dayText(new Date(tripGoneAt(pack)).toISOString(), locale, true) })}
          </span>
          <button type="button" onClick={kit.onRemove} className="min-h-11 underline">
            {t('offRemove')}
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={saving || loading || kit.offline}
          onClick={kit.onSave}
          className="min-h-11 w-full rounded-lg border border-ocean/40 bg-ocean-soft px-3 text-sm font-semibold text-ocean-dark hover:border-ocean disabled:opacity-60"
        >
          <span aria-hidden>⬇ </span>
          {t(saving ? 'offSaving' : 'offSave')}
        </button>
      )}
      {trouble && !saving ? (
        <p role="alert" className="text-sm text-caution-ink">
          {t(trouble === 'no_room' ? 'offNoRoom' : 'offSavedOnly')}
        </p>
      ) : null}
    </div>
  );
}
