'use client';

import type { CoastalFeature } from '@saagardrishti/shared';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Dialog } from './CommunityControls';
import {
  LOCATION_PROBLEM_TEXT,
  type GeolocationStatus,
  type LocationProblem,
} from '@/hooks/useGeolocation';
import type { TripMode } from '@/hooks/useTripMode';
import { uiText } from '@/lib/i18n';

/** Every coastal feature here is a harbour, port or landing centre. */
const isHarbour = (feature: CoastalFeature): boolean => Boolean(feature.properties.name);

/**
 * The label the header shows for "where I am", in words, never coordinates.
 * A harbour picked from the list is where the trip leaves from; a GPS fix is
 * "your current location", or "near X" when a harbour is within a few km.
 * The two are kept apart on purpose: a chosen harbour is not a position.
 */
export function locationLabel(
  t: ReturnType<typeof uiText>,
  status: GeolocationStatus,
  manualLabel: string | null,
  located: boolean,
  harbours: CoastalFeature[],
): string {
  return placeLabel(t, status, manualLabel, located, harbours).long;
}

/** The same, with `short` for a narrow phone header: just the harbour's name. */
export function placeLabel(
  t: ReturnType<typeof uiText>,
  status: GeolocationStatus,
  manualLabel: string | null,
  located: boolean,
  harbours: CoastalFeature[],
): { long: string; short: string } {
  const both = (text: string) => ({ long: text, short: text });
  if (status === 'manual' && manualLabel) {
    return { long: t('locLeavingFrom', { name: manualLabel }), short: manualLabel };
  }
  if (status === 'locating') return both(t('locating'));
  if (!located) return both(t('locNotSet'));
  const near = harbours
    .filter((feature) => isHarbour(feature) && (feature.properties.distanceKm ?? Infinity) <= 5)
    .sort((a, b) => (a.properties.distanceKm ?? 0) - (b.properties.distanceKm ?? 0))[0];
  return near
    ? { long: t('locNearHarbour', { name: near.properties.name }), short: near.properties.name }
    : { long: t('locYourLocation'), short: t('myLocation') };
}

interface LocationDialogProps {
  locale: string;
  harbours: CoastalFeature[];
  status: GeolocationStatus;
  problem: LocationProblem | null;
  located: boolean;
  lowAccuracy: boolean;
  accuracyMetres: number | null;
  mode: TripMode | null;
  onModeChange: (mode: TripMode) => void;
  onUseGps: () => void;
  onChoose: (feature: CoastalFeature) => void;
  onClear: () => void;
  onClose: () => void;
}

/**
 * "Which harbour are you planning to leave from?" — a searchable list, the
 * GPS button, and the shore/sea question. Choosing a harbour never sets the
 * mode to "at sea": a picked harbour says where the trip starts, not where
 * the boat is.
 */
export function LocationDialog({
  locale,
  harbours,
  status,
  problem,
  located,
  lowAccuracy,
  accuracyMetres,
  mode,
  onModeChange,
  onUseGps,
  onChoose,
  onClear,
  onClose,
}: LocationDialogProps) {
  const t = uiText(locale);
  const [query, setQuery] = useState('');
  // Closes once the position is there. While it is looked for, or when it was
  // refused, it stays: the reason and the list of harbours are in it.
  const asked = useRef(false);
  const before = useRef(status);
  useEffect(() => {
    if (asked.current && before.current === 'locating' && status === 'granted') onClose();
    before.current = status;
  }, [status, onClose]);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return harbours
      .filter(isHarbour)
      .filter(
        (feature) =>
          q.length === 0 ||
          feature.properties.name.toLowerCase().includes(q) ||
          feature.properties.state.toLowerCase().includes(q),
      )
      .sort(
        (a, b) =>
          (a.properties.distanceKm ?? Infinity) - (b.properties.distanceKm ?? Infinity) ||
          a.properties.name.localeCompare(b.properties.name),
      )
      .slice(0, 40);
  }, [harbours, query]);

  return (
    <Dialog title={t('locDialogTitle')} onClose={onClose}>
      <div className="space-y-3">
        {problem !== 'unsupported' ? (
          <button
            type="button"
            onClick={() => {
              asked.current = true;
              onUseGps();
            }}
            disabled={status === 'locating'}
            className="flex min-h-12 w-full items-center gap-3 rounded-xl bg-ocean px-4 text-left text-base font-semibold text-white hover:bg-ocean-dark disabled:opacity-70"
          >
            <span aria-hidden>📍</span>
            {status === 'locating' ? t('locating') : t('locUseGps')}
          </button>
        ) : null}
        {problem ? (
          <p
            role="alert"
            className="rounded-xl bg-caution-soft px-3 py-2.5 text-sm font-medium text-caution-ink"
          >
            {t(LOCATION_PROBLEM_TEXT[problem])}
          </p>
        ) : (
          <p className="text-sm text-muted">{t('locGpsNote')}</p>
        )}

        {located ? (
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold text-ink">{t('locModeTitle')}</legend>
            <div
              role="radiogroup"
              aria-label={t('locModeTitle')}
              className="grid grid-cols-2 gap-2"
            >
              {(['shore', 'sea'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={mode === option}
                  onClick={() => onModeChange(option)}
                  className={`min-h-12 rounded-xl border text-sm font-semibold ${
                    mode === option
                      ? 'border-ocean bg-ocean text-white'
                      : 'border-line bg-surface text-ink hover:border-ocean'
                  }`}
                >
                  {option === 'shore' ? `🏠 ${t('modeShore')}` : `⛵ ${t('modeSea')}`}
                </button>
              ))}
            </div>
          </fieldset>
        ) : null}
        {lowAccuracy && accuracyMetres !== null ? (
          <p className="text-sm text-caution-ink">
            {t('locLowAccuracy', { n: (accuracyMetres / 1000).toFixed(1) })}
          </p>
        ) : null}

        <label className="block">
          <span className="sr-only">{t('locSearch')}</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('locSearch')}
            className="min-h-12 w-full rounded-xl border border-line bg-surface px-3 text-base text-ink placeholder:text-muted focus:border-ocean focus:outline-none"
          />
        </label>
        <ul className="max-h-[40dvh] divide-y divide-line overflow-y-auto rounded-xl border border-line">
          {matches.length === 0 ? (
            <li className="p-3 text-sm text-muted">{t('locNoMatch', { q: query })}</li>
          ) : (
            matches.map((feature) => (
              <li key={feature.properties.id}>
                <button
                  type="button"
                  onClick={() => {
                    onChoose(feature);
                    onClose();
                  }}
                  className="flex min-h-12 w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-surface-2"
                >
                  <span>
                    <span className="block text-base font-medium text-ink">
                      <span aria-hidden>⚓ </span>
                      {feature.properties.name}
                    </span>
                    <span className="block text-xs text-muted">{feature.properties.state}</span>
                  </span>
                  {feature.properties.distanceKm !== undefined ? (
                    <span className="shrink-0 text-sm text-muted">
                      {feature.properties.distanceKm.toFixed(0)} km
                    </span>
                  ) : null}
                </button>
              </li>
            ))
          )}
        </ul>

        {located ? (
          <button
            type="button"
            onClick={() => {
              onClear();
              onClose();
            }}
            className="min-h-11 text-sm font-medium text-muted underline underline-offset-2 hover:text-ink"
          >
            {t('locClear')}
          </button>
        ) : null}
      </div>
    </Dialog>
  );
}
