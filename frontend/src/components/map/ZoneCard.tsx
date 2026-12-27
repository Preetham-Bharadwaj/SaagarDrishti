'use client';

import {
  durationText,
  routeStatusLabel,
  zoneStanding,
  type TripAssessment,
} from '@saagardrishti/shared';

import { ROUTE_STATUS_STYLE } from '../RouteCards';
import { SaveTripButton, type OfflineKit } from '../SavedTripCard';
import { SpotLabels } from '../SpotLabels';
import { TripNote } from '../TripNote';
import { ZoneActivityNote } from '../ZoneActivityNote';
import type { RoutePlanner } from '@/hooks/useRoutePlanner';
import { uiText } from '@/lib/i18n';
import type { RankedPfz } from '@/lib/pfzRanking';
import { distanceText, whyText } from '@/lib/spotText';
import { dayText } from '@/lib/tripContext';

const KNOWN_ACTIVITY: ReadonlySet<string> = new Set(['lower', 'similar', 'higher']);

/**
 * The fishing zone picked on the map or in the chat. Same number, distance and
 * tags as its chat card, from the same `rankPfz`; the way there comes from the
 * planner. "Recommended" is the whole trip's judgement (`zoneStanding`), never
 * the zone's place in the list.
 */
export function ZoneCard({
  zone,
  trip,
  planner,
  onPlan,
  onClose,
  locale,
  compact = false,
  offline = null,
}: {
  zone: RankedPfz;
  /** The one judgement of the trip, or null when no answer made one. */
  trip: TripAssessment | null;
  planner: RoutePlanner;
  onPlan: () => void;
  onClose: () => void;
  locale: string;
  /** A phone with its sheet open: the map is a strip, and must stay a map. */
  compact?: boolean;
  /** For keeping the trip on the phone, once a way there has been drawn. */
  offline?: OfflineKit | null;
}) {
  const t = uiText(locale);
  const { conditions, geofenceWarning } = zone.advisory;
  const { chosen } = planner;
  const way =
    chosen?.destination.type === 'fishing_zone' && chosen.destination.id === zone.advisory.id
      ? chosen
      : null;
  const outdated = planner.saved || planner.trigger !== null;
  const name = t('spotTitle', { n: zone.rank });
  const extra = compact ? 'max-lg:hidden' : '';
  const about = trip?.zone?.id === zone.advisory.id ? trip : null;
  const withheld = about?.verdict === 'not_verified' || about?.verdict === 'not_advised';
  const from = zone.advisory.checkedFor?.from ?? null;
  const later = from !== null && Date.parse(from) > Date.now() ? from : null;

  return (
    <section
      aria-label={name}
      data-map-cover
      className="absolute bottom-7 left-3 z-[1001] w-[21rem] max-w-[calc(100%-1.5rem)] rounded-3xl bg-surface p-4 shadow-float max-lg:right-2 max-lg:left-2 max-lg:bottom-10 max-lg:w-auto max-lg:max-w-none max-lg:rounded-2xl max-lg:p-2.5"
    >
      <div
        className={`flex items-start gap-3 max-lg:gap-2.5 ${compact ? 'max-lg:items-center' : ''}`}
      >
        <span
          aria-hidden
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#005f56] text-base font-bold text-white max-lg:h-8 max-lg:w-8"
        >
          {zone.rank}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-lg leading-tight font-semibold text-ink max-lg:text-base">{name}</p>
          {/* By sea once a way is drawn, and only then how long it takes. */}
          <p className="text-sm text-muted max-lg:text-[13px] max-lg:leading-snug">
            {way?.plan?.estimatedHours && compact ? (
              // Beside a button on a narrow phone the whole sentence stood four lines high.
              <span className="lg:hidden">
                {way.plan.totalDistanceKm.toFixed(0)} km ·{' '}
                {durationText(way.plan.estimatedHours, locale)}
              </span>
            ) : null}
            <span className={way?.plan?.estimatedHours ? extra : ''}>
              {way?.plan?.estimatedHours
                ? t('zoneBySea', {
                    d: way.plan.totalDistanceKm.toFixed(0),
                    h: durationText(way.plan.estimatedHours, locale),
                  })
                : distanceText(zone, t)}
            </span>
            {later ? ` · ${t('answerFor', { d: dayText(later, locale) })}` : ''}
          </p>
        </div>
        {/* One row over a low map. All of the card is there once the sheet is folded. */}
        {compact ? (
          <button
            type="button"
            onClick={onPlan}
            className="min-h-11 shrink-0 rounded-full bg-ocean px-3 font-semibold text-white lg:hidden"
          >
            {t('viewDetails')}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onClose}
          aria-label={t('closeLabel')}
          className="-mt-2 -mr-2 flex h-11 w-11 max-lg:-my-1.5 max-lg:-mr-1 max-lg:w-9 max-lg:text-base shrink-0 items-center justify-center rounded-full text-xl text-muted hover:text-ink"
        >
          ✕
        </button>
      </div>

      {/* One decision: the sentence at the foot of the card, or else this badge. */}
      <div className={`mt-2 ${extra}`}>
        <SpotLabels
          zone={zone}
          standing={zoneStanding(trip, zone.advisory.id)}
          decided={withheld && !geofenceWarning}
          t={t}
        />
      </div>

      <div
        className={`mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-sm font-medium text-ink max-lg:text-[13px] ${extra}`}
      >
        {conditions?.maxWaveHeightM != null ? (
          <span>🌊 {t('spotWaves', { w: conditions.maxWaveHeightM.toFixed(1) })}</span>
        ) : null}
        {conditions?.maxWindKmh != null ? (
          <span>💨 {t('spotWind', { k: conditions.maxWindKmh.toFixed(0) })}</span>
        ) : null}
        {conditions?.maxWaveHeightM == null && conditions?.maxWindKmh == null ? (
          <span className="text-caution-ink">{t('spotSeaUnread')}</span>
        ) : zone.check === 'partial' ? (
          <span className="text-caution-ink">{t('spotWarningsUnread')}</span>
        ) : null}
      </div>
      {/* The authority's and the boundary check's own words, always in view. */}
      {conditions?.officialWarning ? (
        <p className="mt-1 text-sm font-medium text-danger-ink">⚠ {conditions.officialWarning}</p>
      ) : null}
      {geofenceWarning ? (
        <p className="mt-1 text-sm font-medium text-danger-ink">{whyText(zone, t, locale)}</p>
      ) : null}

      {/* Only for the zone that was picked, and only when there is something to say. */}
      {conditions && zone.usable && KNOWN_ACTIVITY.has(zone.advisory.activity?.level ?? '') ? (
        <dl className={`mt-1 text-sm text-ink ${extra}`}>
          <ZoneActivityNote zone={zone} t={t} locale={locale} />
        </dl>
      ) : null}

      <div aria-live="polite" className={`mt-1 text-sm ${extra}`}>
        {planner.loading ? (
          <p className="text-ocean">{t(way ? 'tripUpdating' : 'routePlanning')}</p>
        ) : way && (outdated || !withheld) ? (
          <p
            className="font-semibold"
            style={{ color: outdated ? '#9a5b00' : ROUTE_STATUS_STYLE[way.status].color }}
          >
            {outdated
              ? `⟳ ${t('routeOutdated')}`
              : `${ROUTE_STATUS_STYLE[way.status].sign} ${routeStatusLabel(way.status, locale)}`}
          </p>
        ) : null}
      </div>

      {planner.loading ? null : (
        <div className={`mt-2 ${extra}`}>
          <TripNote trip={about} t={t} />
        </div>
      )}

      <div
        className={`mt-2 flex flex-wrap items-start gap-2 lg:mt-3 lg:flex-col lg:items-stretch ${extra}`}
      >
        <button
          type="button"
          onClick={onPlan}
          className="min-h-11 flex-1 rounded-full bg-ocean px-4 text-base font-semibold text-white hover:bg-ocean-dark lg:min-h-12 lg:flex-none"
        >
          {t('viewDetails')}
        </button>
        {/* With no connection there is nothing to save, and little room. */}
        {offline && way && !offline.offline ? (
          <SaveTripButton kit={offline} planner={planner} locale={locale} t={t} />
        ) : null}
      </div>
    </section>
  );
}
