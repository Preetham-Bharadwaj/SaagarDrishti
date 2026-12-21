'use client';

import {
  durationText,
  zoneStanding,
  type GeoPoint,
  type RiskLevel,
  type TripAssessment,
} from '@saagardrishti/shared';
import { useState } from 'react';

import { SpotLabels } from './SpotLabels';
import { TripNote } from './TripNote';
import { uiText, type UiKey } from '@/lib/i18n';
import { tripHours, type RankedPfz } from '@/lib/pfzRanking';
import { restrictionReason } from '@/lib/boundaryLook';
import { whyText } from '@/lib/spotText';
import { dayText, GAP_TEXT } from '@/lib/tripContext';

const SEA_TEXT: Record<RiskLevel, UiKey> = {
  low: 'seasCalm',
  moderate: 'seasModerate',
  high: 'seasRough',
  severe: 'seasSevere',
  unknown: 'seasUnknown',
};

/** Cards shown by default; the rest are one tap away. */
const SHOWN = 3;

function formatDate(iso: string, locale: string): string {
  const date = new Date(`${iso}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString(`${locale}-IN`, { day: 'numeric', month: 'short', year: 'numeric' });
}

interface TripCardsProps {
  zones: RankedPfz[];
  /** The one judgement of the trip. Without it nothing is "Recommended". */
  trip?: TripAssessment | null;
  /** The route has been looked at since the answer was written. */
  news?: boolean;
  /** The day the answer is for, when that is not today. */
  day?: string | null;
  /** The answer's own sea-state reading for the area, when it made one. */
  seaState: RiskLevel | null;
  canRoute: boolean;
  selectedPfzId: string | null;
  onShowOnMap: (advisoryId: string, point: GeoPoint) => void;
  onCompare: () => void;
  locale?: string;
  /** The boat speed the user set in the route planner, if they did. */
  speedKmh?: number | null;
  /** The checked way by sea that is drawn, and the zone it goes to. */
  way?: { zoneId: string; km: number } | null;
}

/**
 * The fishing spots an answer named, as compact cards.
 *
 * Numbering, distance, "nearest", "lower waves" and the reason line all come
 * from the shared `rankPfz` through `spotText`, the same source the chat
 * sentence and the map labels use, so the three can never disagree. Nothing
 * here says a spot is quieter: crowding is known only from community
 * reports, and says so when there are none.
 */
export function TripCards({
  zones,
  trip: assessed = null,
  news = false,
  day = null,
  seaState,
  canRoute,
  selectedPfzId,
  onShowOnMap,
  onCompare,
  locale = 'en',
  speedKmh = null,
  way = null,
}: TripCardsProps) {
  const t = uiText(locale);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [comparing, setComparing] = useState(false);

  if (zones.length === 0) {
    return null;
  }

  const visible = showAll ? zones : zones.slice(0, SHOWN);
  const hidden = zones.length - visible.length;

  return (
    <section className="space-y-2" aria-label={t('spotsHeading')}>
      <h3 className="text-sm font-semibold text-ink">
        {t('spotsHeading')}
        {day ? (
          <span className="font-normal text-muted">
            {' '}
            · {t('answerFor', { d: dayText(day, locale) })}
          </span>
        ) : null}
      </h3>
      {news ? <TripNote trip={assessed} t={t} /> : null}
      <ul className="space-y-2">
        {visible.map((zone) => {
          const id = zone.advisory.id;
          const expanded = expandedId === id;
          const selected = selectedPfzId === id;
          const { conditions } = zone.advisory;
          const standing = zoneStanding(assessed, id);
          // Hours only from a checked way by sea: nobody sails a straight line.
          const trip = way?.zoneId === id ? tripHours(way.km, speedKmh) : null;

          return (
            <li
              key={id}
              className={`rounded-2xl border bg-surface p-3.5 shadow-soft transition-colors ${
                selected ? 'border-ocean ring-2 ring-ocean/25' : 'border-line'
              }`}
            >
              <div className="flex items-start gap-3">
                <span
                  aria-hidden
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-base font-bold ${
                    standing === 'recommended'
                      ? 'bg-ocean text-white'
                      : 'bg-ocean-soft text-ocean-dark'
                  }`}
                >
                  {zone.rank}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="text-base font-semibold text-ink">
                      {t('spotTitle', { n: zone.rank })}
                    </span>
                    {zone.distanceKm !== null ? (
                      <span className="text-base font-semibold text-ink">
                        {zone.distanceKm.toFixed(0)} km
                      </span>
                    ) : (
                      <span className="text-sm text-muted">{t('distanceUnknown')}</span>
                    )}
                  </div>
                  <div className="mt-1">
                    <SpotLabels zone={zone} standing={standing} t={t} />
                  </div>
                </div>
              </div>

              <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink">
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
              <p className="mt-1 text-sm text-muted">{whyText(zone, t, locale)}</p>
              {/* Why the decision is what it is, unless it is said above already. */}
              {!news && assessed?.gaps[0] && standing !== null && standing !== 'recommended' ? (
                <p className="mt-1 text-sm text-caution-ink">{t(GAP_TEXT[assessed.gaps[0]])}</p>
              ) : null}
              {/* The authority's own words, so quoted rather than translated. */}
              {conditions?.officialWarning ? (
                <p className="mt-1 text-sm font-medium text-danger-ink">
                  ⚠ {conditions.officialWarning}
                </p>
              ) : null}

              {expanded ? (
                <dl className="mt-2.5 space-y-1.5 rounded-xl bg-surface-2 p-3 text-sm text-ink">
                  {trip ? (
                    <div>
                      <dd className="font-medium">
                        {t('spotTrip', {
                          h: durationText(trip.outHours, locale),
                          r: durationText(trip.roundTripHours, locale),
                          s: trip.speedKmh,
                        })}
                      </dd>
                      <dd className="text-muted">
                        {trip.assumed ? t('spotTripAssumed') : t('spotTripOwn')}
                      </dd>
                    </div>
                  ) : null}
                  <div>
                    <dd>
                      {zone.advisory.advisoryDate
                        ? t('tripAdvisory', { d: formatDate(zone.advisory.advisoryDate, locale) })
                        : t('tripAdvisoryUndated')}
                    </dd>
                    {zone.usable && !zone.advisory.validTo ? (
                      <dd className="text-muted">{t('pfzNoEndDate')}</dd>
                    ) : null}
                  </div>
                  {seaState && seaState !== 'unknown' ? (
                    <div className="flex gap-1.5">
                      <dt>{t('tripSeaState')}:</dt>
                      <dd className="font-medium">{t(SEA_TEXT[seaState])}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dd className="text-muted">{t('spotsCrowdUnknown')}</dd>
                  </div>
                  {zone.advisory.geofenceWarning ? (
                    <div>
                      <dd className="text-danger-ink">
                        ⚠{' '}
                        {restrictionReason(zone.advisory.restriction, t, locale) ??
                          zone.advisory.geofenceWarning}
                      </dd>
                    </div>
                  ) : null}
                  <div>
                    <dd className="text-muted">
                      {canRoute ? t('tripRouteReady') : t('tripRouteNeedsLocation')}
                    </dd>
                  </div>
                </dl>
              ) : null}

              <div className="mt-2.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  // An old advisory is kept for reference, never as somewhere to go.
                  hidden={!zone.usable}
                  onClick={() => onShowOnMap(id, zone.point)}
                  className="min-h-11 rounded-full bg-ocean px-4 text-sm font-semibold text-white hover:bg-ocean-dark"
                >
                  {t('tripShowOnMap')}
                </button>
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : id)}
                  aria-expanded={expanded}
                  className="min-h-11 rounded-full border border-line px-4 text-sm font-medium text-ink hover:border-ocean hover:text-ocean"
                >
                  {expanded ? t('tripHideDetails') : t('tripDetails')}
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap gap-2">
        {hidden > 0 ? (
          <button
            type="button"
            onClick={() => setShowAll(true)}
            className="min-h-11 rounded-full border border-line px-4 text-sm font-medium text-ink hover:border-ocean"
          >
            {t('spotsMore', { n: hidden })}
          </button>
        ) : null}
        {zones.length > 1 ? (
          <button
            type="button"
            aria-expanded={comparing}
            onClick={() => {
              setComparing(!comparing);
              if (!comparing) onCompare();
            }}
            className="min-h-11 rounded-full border border-line px-4 text-sm font-medium text-ink hover:border-ocean"
          >
            {comparing ? t('spotsCompareClose') : t('spotsCompare')}
          </button>
        ) : null}
      </div>

      {comparing ? (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full text-left text-sm text-ink">
            <thead className="bg-surface-2 text-xs font-semibold text-muted">
              <tr>
                <th className="px-3 py-2">{t('cmpSpot')}</th>
                <th className="px-3 py-2">km</th>
                <th className="px-3 py-2">{t('cmpWaves')}</th>
                <th className="px-3 py-2">{t('cmpWind')}</th>
              </tr>
            </thead>
            <tbody>
              {zones.map((zone) => (
                <tr key={zone.advisory.id} className="border-t border-line">
                  <td className="px-3 py-2 font-semibold">
                    {zone.rank}
                    {zoneStanding(assessed, zone.advisory.id) === 'recommended' ? ' ★' : ''}
                    {zone.usable ? '' : ` (${t('pfzOldBadge')})`}
                  </td>
                  <td className="px-3 py-2">{zone.distanceKm?.toFixed(0) ?? '—'}</td>
                  <td className="px-3 py-2">
                    {zone.advisory.conditions?.maxWaveHeightM?.toFixed(1) ?? '—'} m
                  </td>
                  <td className="px-3 py-2">
                    {zone.advisory.conditions?.maxWindKmh?.toFixed(0) ?? '—'} km/h
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
