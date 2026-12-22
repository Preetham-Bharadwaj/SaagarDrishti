'use client';

import {
  greatCircleKm,
  type CoastalFeature,
  type GeoPoint,
  type LocationCategory,
  type PlaceMatch,
  type PlaceSearchResult,
} from '@saagardrishti/shared';
import { useEffect, useMemo, useState } from 'react';

import { searchPlaces } from '@/lib/api';
import { uiText, type UiKey } from '@/lib/i18n';

const CATEGORY_TEXT: Readonly<Record<LocationCategory, UiKey>> = {
  fishing_harbour: 'catFishingHarbour',
  fish_landing_centre: 'catLandingCentre',
  commercial_port: 'catCommercialPort',
  coastal_fishing_village: 'catFishingVillage',
  coastal_village: 'catVillage',
  coastal_town: 'catTown',
  beach: 'catBeach',
  island: 'catIsland',
  coastal_district: 'catDistrict',
  estuary: 'catEstuary',
  creek: 'catCreek',
  maritime_region: 'catSea',
};
const KIND: Readonly<Record<CoastalFeature['properties']['kind'], LocationCategory>> = {
  fishing_harbour: 'fishing_harbour',
  landing_centre: 'fish_landing_centre',
  major_port: 'commercial_port',
};
const WAIT_MS = 200;

const asMatch = ({ geometry, properties }: CoastalFeature): PlaceMatch => ({
  id: `harbour:${properties.id}`,
  name: properties.name,
  matchedName: null,
  district: null,
  state: properties.state,
  category: KIND[properties.kind],
  point: { latitude: geometry.coordinates[1], longitude: geometry.coordinates[0] },
  verification: 'single_source',
  straightKm: null,
  harbourId: properties.id,
  nearestHarbour: null,
});

/**
 * "Search your village or fishing harbour." A harbour is somewhere to leave
 * from, and a tap picks it. Any other place is only somewhere to ask about: the
 * nearest harbour we know is offered beside it, under its own name, because a
 * village is not a harbour. Where the phone is stays on the phone: distances
 * are worked out here, in a straight line, and said to be so.
 */
export function PlaceSearch({
  locale,
  harbours,
  from,
  onChoose,
  onAsk,
}: {
  locale: string;
  harbours: CoastalFeature[];
  from: GeoPoint | null;
  onChoose: (feature: CoastalFeature) => void;
  onAsk: (place: PlaceMatch) => void;
}) {
  const t = uiText(locale);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<PlaceSearchResult | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const typed = query.trim();
  const asks = typed.length >= 2;

  useEffect(() => {
    if (!asks) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchPlaces(typed, controller.signal)
        .then(setFound)
        .catch(() => {
          // The harbours the phone already has can still be searched.
          if (!controller.signal.aborted) setFailed(typed);
        });
    }, WAIT_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [asks, typed]);

  const byId = useMemo(
    () => new Map(harbours.map((harbour) => [harbour.properties.id, harbour])),
    [harbours],
  );
  const own = useMemo(() => {
    const q = typed.toLowerCase();
    return harbours
      .filter(
        ({ properties: { name, state } }) =>
          q === '' || name.toLowerCase().includes(q) || state.toLowerCase().includes(q),
      )
      .map(asMatch);
  }, [harbours, typed]);

  const answered = asks && found?.query === typed ? found : null;
  const waiting = asks && !answered && failed !== typed;
  const kmTo = (point: GeoPoint): number | null => (from ? greatCircleKm(from, point) : null);
  const listed = (answered?.matches ?? own).map((match) => ({ match, km: kmTo(match.point) }));
  if (!answered) {
    listed.sort(
      (a, b) => (a.km ?? Infinity) - (b.km ?? Infinity) || a.match.name.localeCompare(b.match.name),
    );
  }
  const measured = listed.some(({ km, match }) => km !== null || match.nearestHarbour);

  return (
    <div className="space-y-2">
      <label className="block">
        <span className="sr-only">{t('locSearch')}</span>
        <input
          type="search"
          value={query}
          maxLength={80}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('locSearch')}
          className="min-h-12 w-full rounded-xl border border-line bg-surface px-3 text-base text-ink placeholder:text-muted focus:border-ocean focus:outline-none"
        />
      </label>
      <p role="status" className="sr-only">
        {waiting ? t('locSearching') : ''}
      </p>
      {answered?.similar && listed.length > 0 ? (
        <p className="text-sm text-caution-ink">{t('locSimilar')}</p>
      ) : null}
      <ul
        aria-busy={waiting}
        className="max-h-[40dvh] divide-y divide-line overflow-y-auto rounded-xl border border-line"
      >
        {listed.length === 0 ? (
          <li className="p-3 text-sm text-muted">
            {waiting ? t('locSearching') : t('locNoMatch', { q: query })}
          </li>
        ) : (
          listed.map(({ match, km }) => {
            const harbour = match.harbourId ? byId.get(match.harbourId) : undefined;
            const near = match.nearestHarbour;
            const nearest = near ? byId.get(near.id) : undefined;
            return (
              <li key={match.id}>
                <button
                  type="button"
                  onClick={() => (harbour ? onChoose(harbour) : onAsk(match))}
                  className="flex min-h-12 w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-surface-2"
                >
                  <span className="min-w-0">
                    <span className="block text-base font-medium text-ink">
                      <span aria-hidden>{harbour ? '⚓ ' : '🏠 '}</span>
                      {match.name}
                      {match.matchedName ? ` (${match.matchedName})` : ''}
                    </span>
                    <span className="block text-xs text-muted">
                      {[match.district, match.state].filter(Boolean).join(', ')} ·{' '}
                      {t(CATEGORY_TEXT[match.category])}
                    </span>
                    {harbour ? null : (
                      <span className="block text-sm font-medium text-ocean-dark">
                        {t('locAskAbout')}
                      </span>
                    )}
                  </span>
                  {km !== null ? (
                    <span className="shrink-0 text-sm text-muted">{km.toFixed(0)} km</span>
                  ) : null}
                </button>
                {harbour ? null : (
                  <div className="flex items-center justify-between gap-2 bg-ocean-soft px-3 py-1.5 text-xs text-ink">
                    <span>
                      {near
                        ? t('locNearestHarbour', { name: near.name, d: near.straightKm.toFixed(0) })
                        : t('locNoHarbourNear')}
                    </span>
                    {nearest ? (
                      <button
                        type="button"
                        onClick={() => onChoose(nearest)}
                        aria-label={`${t('viewLeaveHere')}: ${nearest.properties.name}`}
                        className="min-h-11 shrink-0 text-sm font-semibold text-ocean hover:text-ocean-dark"
                      >
                        {t('viewLeaveHere')}
                      </button>
                    ) : null}
                  </div>
                )}
              </li>
            );
          })
        )}
      </ul>
      {measured ? <p className="text-xs text-muted">{t('locStraight')}</p> : null}
      {/* The licences of the place names ask for this. Agency names stay as they are. */}
      <p className="text-xs text-muted">
        <a href="https://www.geonames.org" target="_blank" rel="noreferrer" className="underline">
          GeoNames
        </a>
        {' · '}
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
          className="underline"
        >
          © OpenStreetMap
        </a>
        {' · Wikidata'}
      </p>
    </div>
  );
}
