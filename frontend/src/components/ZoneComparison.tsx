import { durationText, zoneStanding, type TripAssessment } from '@saagardrishti/shared';
import type { ReactNode } from 'react';

import { ACTIVITY_TEXT } from './ZoneActivityNote';
import { restrictionReason } from '@/lib/boundaryLook';
import type { Translate } from '@/lib/i18n';
import { tripHours, type RankedPfz } from '@/lib/pfzRanking';
import { activityIsOld } from '@/lib/spotText';
import { GAP_TEXT } from '@/lib/tripContext';

/**
 * The zones side by side, one block each, so that nothing has to be scrolled
 * sideways on a phone. What is not known says so and is never a zero; what sets a
 * zone apart is marked with a sign as well as a colour.
 */
export function ZoneComparison({
  zones,
  trip,
  ways,
  speedKmh,
  t,
  locale,
}: {
  zones: RankedPfz[];
  trip: TripAssessment | null;
  /** Km by sea of each zone whose way was checked. */
  ways: Readonly<Record<string, number>>;
  speedKmh: number | null;
  t: Translate;
  locale: string;
}) {
  return (
    <div className="space-y-2" data-comparison>
      <div className="grid gap-2 sm:grid-cols-2">
        {zones.map((zone) => {
          const { id, conditions, activity } = zone.advisory;
          const hours = ways[id] === undefined ? null : tripHours(ways[id], speedKmh);
          const waves = conditions?.maxWaveHeightM;
          const wind = conditions?.maxWindKmh;
          const note = zone.advisory.geofenceWarning
            ? (restrictionReason(zone.advisory.restriction, t, locale) ??
              zone.advisory.geofenceWarning)
            : (conditions?.officialWarning ??
              (zone.check === 'none'
                ? t('spotSeaUnread')
                : zone.check === 'partial'
                  ? t('spotWarningsUnread')
                  : conditions?.level === 'high' || conditions?.level === 'severe'
                    ? t('seasRough')
                    : null));
          // Beside a time by sea, what about that way is still open.
          const wayGap =
            hours && trip?.zone?.id === id
              ? trip.gaps.find((gap) => gap.startsWith('route'))
              : undefined;
          const row = (label: string, value: ReactNode, best = false) => (
            <div className="flex items-baseline justify-between gap-3 py-0.5">
              <dt className="text-muted">{label}</dt>
              <dd className={`text-right ${best ? 'font-semibold text-ocean-dark' : ''}`}>
                {best ? '✓ ' : ''}
                {value ?? <span className="text-muted">{t('cmpUnknown')}</span>}
              </dd>
            </div>
          );
          return (
            <section
              key={id}
              aria-label={t('spotTitle', { n: zone.rank })}
              className="rounded-xl border border-line bg-surface p-3 text-sm text-ink"
            >
              <h4 className="font-semibold">
                {t('spotTitle', { n: zone.rank })}
                {zoneStanding(trip, id) === 'recommended' ? ' ★' : ''}
                {zone.usable ? '' : ` (${t('pfzOldBadge')})`}
              </h4>
              <dl className="mt-1">
                {row(
                  t('cmpDistance'),
                  zone.distanceKm === null ? null : `${zone.distanceKm.toFixed(0)} km`,
                  zone.nearest,
                )}
                {row(
                  t('cmpTime'),
                  hours ? (
                    durationText(hours.outHours, locale)
                  ) : (
                    <span className="text-muted">{t('cmpRouteUnchecked')}</span>
                  ),
                )}
                {row(
                  t('cmpWaves'),
                  waves == null ? null : `${waves.toFixed(1)} m`,
                  zone.lowerWaves,
                )}
                {row(t('cmpWind'), wind == null ? null : `${wind.toFixed(0)} km/h`)}
                {row(
                  t('cmpActivity'),
                  activity && !activityIsOld(zone) ? t(ACTIVITY_TEXT[activity.level]) : null,
                  zone.fewerBoats && !activityIsOld(zone),
                )}
              </dl>
              {wayGap ? <p className="mt-1 text-caution-ink">{t(GAP_TEXT[wayGap])}</p> : null}
              {note ? (
                <p className="mt-1 text-caution-ink">
                  ⚠ {t('cmpNote')}: {note}
                </p>
              ) : null}
            </section>
          );
        })}
      </div>
      <p className="text-xs text-muted">{t('orderNote')}</p>
    </div>
  );
}
