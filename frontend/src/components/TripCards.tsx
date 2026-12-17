'use client';

import type { GeoPoint, RiskLevel } from '@saagardrishti/shared';
import { useState } from 'react';

import { uiText, type UiKey } from '@/lib/i18n';
import type { PressureLevel, RankedPfz } from '@/lib/pfzRanking';

const SEA_TEXT: Record<RiskLevel, UiKey> = {
  low: 'seasCalm',
  moderate: 'seasModerate',
  high: 'seasRough',
  severe: 'seasSevere',
  unknown: 'seasUnknown',
};

const PRESSURE_TEXT: Record<PressureLevel, UiKey> = {
  high: 'pressureBusy',
  medium: 'pressureModerate',
  low: 'pressureQuiet',
};

const WHY_TEXT: Record<RankedPfz['whyKind'], UiKey> = {
  old: 'pfzWhyOld',
  far: 'pfzWhyFar',
  unchecked: 'pfzWhyUnchecked',
  avoid: 'pfzWhyAvoid',
  rough: 'pfzWhyRough',
  closestQuiet: 'pfzWhyClosestQuiet',
  bestBalance: 'pfzWhyBestBalance',
  quieterAlt: 'pfzWhyQuieterAlt',
  alternative: 'pfzWhyAlternative',
};

/** Cards shown by default; the rest are one tap away under "Compare". */
const SHOWN = 3;

function formatDate(iso: string, locale: string): string {
  const date = new Date(`${iso}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString(`${locale}-IN`, { day: 'numeric', month: 'short', year: 'numeric' });
}

interface TripCardsProps {
  zones: RankedPfz[];
  /** The answer's own sea-state reading for the area, when it made one. */
  seaState: RiskLevel | null;
  canRoute: boolean;
  selectedPfzId: string | null;
  onShowOnMap: (advisoryId: string, point: GeoPoint) => void;
  onCompare: () => void;
  locale?: string;
}

/**
 * The fishing zones an answer named, as simple cards.
 *
 * Every field comes from the answer's own data: INCOIS geometry and date, the
 * PostGIS geofence warning, the forecast read at the zone itself, the answer's
 * hazard reading, and the shared
 * ranking (distance + freshness), whose crowding figure is labelled as an
 * estimate. Fields the backend does not provide are not shown — except
 * community reports, which say plainly that they are not available yet.
 */
export function TripCards({
  zones,
  seaState,
  canRoute,
  selectedPfzId,
  onShowOnMap,
  onCompare,
  locale = 'en',
}: TripCardsProps) {
  const t = uiText(locale);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  if (zones.length === 0) {
    return null;
  }

  const visible = showAll ? zones : zones.slice(0, SHOWN);

  return (
    <section className="space-y-2" aria-label={t('tripTitle')}>
      <h3 className="text-sm font-semibold text-foam-100">{t('tripTitle')}</h3>
      <ul className="space-y-2">
        {visible.map((zone) => {
          const id = zone.advisory.id;
          const expanded = expandedId === id;
          const selected = selectedPfzId === id;
          const distance =
            zone.distanceKm === null
              ? t('distanceUnknown')
              : t('distanceAway', { d: zone.distanceKm.toFixed(0) });
          const { conditions } = zone.advisory;
          const why = t(WHY_TEXT[zone.whyKind], {
            d: distance,
            w: zone.advisory.geofenceWarning ?? '',
          });

          return (
            <li
              key={id}
              className={`rounded-xl border p-3 ${
                selected
                  ? 'border-signal-teal/70 bg-signal-teal/10'
                  : 'border-abyss-700 bg-abyss-900/70'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold text-foam-100">
                  {t('routeZoneWord')} {zone.rank}
                </span>
                {zone.recommended ? (
                  <span className="rounded-full bg-signal-lime px-2 py-0.5 text-xs font-semibold text-abyss-950">
                    {t('pfzRecommended')}
                  </span>
                ) : null}
                {zone.usable ? null : (
                  <span className="rounded-full bg-signal-amber px-2 py-0.5 text-xs font-semibold text-abyss-950">
                    {t('pfzOldBadge')}
                  </span>
                )}
                {zone.advisory.geofenceWarning ? (
                  <span className="rounded-full bg-signal-coral px-2 py-0.5 text-xs font-semibold text-abyss-950">
                    {t('pfzAvoidBadge')}
                  </span>
                ) : null}
                <span className="ml-auto text-sm font-medium text-foam-100">{distance}</span>
              </div>

              <p className="mt-1 text-sm text-foam-300">{why}</p>
              {conditions?.maxWaveHeightM != null && conditions.maxWindKmh != null ? (
                <p className="mt-1 text-sm text-foam-300">
                  {t('tripZoneSea', {
                    w: conditions.maxWaveHeightM.toFixed(1),
                    k: conditions.maxWindKmh.toFixed(0),
                  })}
                </p>
              ) : null}
              {/* The authority's own words, so quoted rather than translated. */}
              {conditions?.officialWarning ? (
                <p className="mt-1 text-sm text-signal-coral">⚠ {conditions.officialWarning}</p>
              ) : null}

              {expanded ? (
                <dl className="mt-2 space-y-1 border-t border-abyss-700 pt-2 text-sm text-foam-300">
                  <div>
                    <dd>
                      {zone.advisory.advisoryDate
                        ? t('tripAdvisory', { d: formatDate(zone.advisory.advisoryDate, locale) })
                        : t('tripAdvisoryUndated')}
                    </dd>
                    {zone.usable && !zone.advisory.validTo ? <dd>{t('pfzNoEndDate')}</dd> : null}
                  </div>
                  {seaState && seaState !== 'unknown' ? (
                    <div className="flex gap-1.5">
                      <dt>{t('tripSeaState')}:</dt>
                      <dd className="font-medium text-foam-100">{t(SEA_TEXT[seaState])}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dd>{t(PRESSURE_TEXT[zone.pressure.level])}</dd>
                  </div>
                  {zone.advisory.geofenceWarning ? (
                    <div>
                      <dd className="text-signal-coral">⚠ {zone.advisory.geofenceWarning}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dd>{canRoute ? t('tripRouteReady') : t('tripRouteNeedsLocation')}</dd>
                  </div>
                </dl>
              ) : null}

              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  // An old advisory is kept for reference, never as somewhere to go.
                  hidden={!zone.usable}
                  onClick={() => onShowOnMap(id, zone.point)}
                  className="min-h-11 rounded-lg bg-signal-teal px-3 text-sm font-semibold text-abyss-950 hover:brightness-110"
                >
                  {t('tripShowOnMap')}
                </button>
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : id)}
                  aria-expanded={expanded}
                  className="min-h-11 rounded-lg border border-abyss-600 px-3 text-sm text-foam-100 hover:border-signal-teal/60"
                >
                  {expanded ? t('tripHideDetails') : t('tripDetails')}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {zones.length > 1 ? (
        <button
          type="button"
          onClick={() => {
            setShowAll(true);
            onCompare();
          }}
          className="min-h-11 w-full rounded-lg border border-abyss-600 px-3 text-sm text-foam-100 hover:border-signal-teal/60"
        >
          {t('tripCompare')}
        </button>
      ) : null}
    </section>
  );
}
