'use client';

import {
  askDeparture,
  DEFAULT_VESSEL_SPEED_KMH,
  describeSafetyAlert,
  durationText,
  kmhToKnots,
  kmToNm,
  routeChangeText,
  routeSentence,
  routeStatusLabel,
  routeTriggerText,
  type RouteNote,
  type RouteOption,
  type RouteStatus,
  type TripAssessment,
} from '@saagardrishti/shared';
import { useState } from 'react';

import { SavedTripCard, SaveTripButton, type OfflineKit } from './SavedTripCard';
import { TripNote } from './TripNote';
import type { RoutePlanner } from '@/hooks/useRoutePlanner';
import { uiText, type Translate } from '@/lib/i18n';
import { dayText } from '@/lib/tripContext';

/** Shape and word as well as colour: many readers cannot tell amber from green. */
export const ROUTE_STATUS_STYLE: Record<RouteStatus, { sign: string; color: string }> = {
  // Blue, not green: green would read as "safe".
  // Darker steps, for text on the light cards and map popups.
  candidate_for_comparison: { sign: '◆', color: '#0b62a4' },
  caution: { sign: '⚠', color: '#9a5b00' },
  insufficient_evidence: { sign: '?', color: '#475569' },
  excluded: { sign: '⛔', color: '#c93636' },
};

/** Speeds a small boat may make, km/h. */
const SPEEDS = [8, 10, 12, 15, 20, 25, 30, 40];

const BUTTON =
  'min-h-11 rounded-lg border px-3 text-sm font-medium transition disabled:cursor-wait disabled:opacity-60';
const QUIET = `${BUTTON} border-abyss-600 bg-abyss-800 text-foam-100 hover:border-signal-teal/60`;
const STRONG = `${BUTTON} border-transparent bg-signal-teal text-abyss-950 hover:brightness-110`;

interface RouteCardsProps {
  planner: RoutePlanner;
  /** The one judgement of the trip, when this is the way to its zone. */
  trip?: TripAssessment | null;
  /** The safety watch runs, so changes on this route are noticed. */
  watching: boolean;
  onOpenWatch: () => void;
  onShowOnMap: () => void;
  locale: string;
  /** Keeping the trip for use without internet. */
  offline?: OfflineKit | null;
}

export function optionName(option: RouteOption, t: Translate, saved = false): string {
  const { type, name } = option.destination;
  // "Zone 1", the same words as the answer, the cards and the map chips.
  if (type === 'fishing_zone') {
    // Zones are numbered afresh for each list, so a kept trip has no number.
    const n = saved ? undefined : /\d+$/.exec(name ?? '')?.[0];
    return n ? t('spotTitle', { n }) : t('routeZoneWord');
  }
  return name ?? t('routeZoneWord');
}

/** What was found for each place a boat could head for, and what to do next. */
export function RouteCards({
  planner,
  trip = null,
  watching,
  onOpenWatch,
  onShowOnMap,
  locale,
  offline = null,
}: RouteCardsProps) {
  const t = uiText(locale);
  const { assessment, chosen, trigger, update, loading, problem, departures, home } = planner;
  const [comparing, setComparing] = useState(false);
  // Folded, the card says where, how far, how long and what speaks against it.
  const [detailed, setDetailed] = useState(false);

  const clock = (iso: string): string =>
    new Intl.DateTimeFormat(locale === 'en' ? 'en-IN' : `${locale}-IN`, {
      hour: '2-digit',
      minute: '2-digit',
      ...(Date.now() - Date.parse(iso) > 12 * 3_600_000 ? { day: 'numeric', month: 'short' } : {}),
    }).format(new Date(iso));

  const homeOption = assessment?.options.find((option) => option.destination.home) ?? null;
  const others = assessment?.options.filter((option) => option.id !== chosen?.id) ?? [];

  return (
    <div className="space-y-2" aria-live="polite">
      {loading ? <p className="text-sm text-signal-teal">{t('routePlanning')}</p> : null}
      {problem ? (
        <p
          role="alert"
          className="rounded-lg border border-signal-coral/40 bg-signal-coral/10 px-3 py-2 text-sm text-signal-coral"
        >
          {'key' in problem ? t(problem.key) : problem.text}
        </p>
      ) : null}

      {departures ? (
        <div className="space-y-2 rounded-lg border border-signal-amber/50 bg-signal-amber/10 p-2.5">
          <p className="text-sm font-medium text-foam-100">{askDeparture(locale)}</p>
          {departures.map((harbour) => (
            <button
              key={harbour.id}
              type="button"
              disabled={loading}
              onClick={() => planner.departFrom(harbour.id)}
              className={`${QUIET} flex w-full items-center justify-between gap-2 text-left`}
            >
              <span>⚓ {harbour.name}</span>
              <span className="shrink-0 text-xs text-foam-300">{harbour.distanceKm} km</span>
            </button>
          ))}
        </div>
      ) : null}

      {/* An older route under the question would look like its answer. */}
      {assessment && !departures ? (
        <>
          <p className="text-xs text-foam-300">
            {Date.parse(assessment.departAt) > Date.parse(assessment.assessedAt) + 3_600_000 ? (
              <strong className="text-foam-100">
                {t('answerFor', { d: dayText(assessment.departAt, locale, true) })} ·{' '}
              </strong>
            ) : null}
            {t('routeChecked', { d: clock(assessment.assessedAt) })}
            {planner.saved ? (
              <strong className="text-signal-amber"> · {t('routeSaved')}</strong>
            ) : null}
          </p>

          {trigger ? (
            <div className="rounded-lg border border-signal-amber/60 bg-signal-amber/10 px-3 py-2 text-sm">
              <p className="font-semibold text-signal-amber">⟳ {t('routeOutdated')}</p>
              <p className="text-foam-100">{routeTriggerText(trigger, locale)}</p>
            </div>
          ) : null}

          {update ? (
            <div className="space-y-2 rounded-lg border border-signal-teal/60 bg-signal-teal/10 px-3 py-2 text-sm">
              <p className="font-semibold text-signal-teal">{t('routeUpdateReady')}</p>
              <ul className="list-disc space-y-0.5 pl-4 text-foam-100">
                {update.changes.map((change) => (
                  <li key={change.code}>{routeChangeText(change, locale)}</li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={planner.acceptUpdate} className={STRONG}>
                  {t('routeUseNew')}
                </button>
                <button type="button" onClick={planner.dismissUpdate} className={QUIET}>
                  {t('routeKeepOld')}
                </button>
              </div>
            </div>
          ) : null}

          {planner.kept && offline?.pack ? (
            <SavedTripCard trip={offline.pack} onRemove={offline.onRemove} locale={locale} t={t} />
          ) : null}
          {trip ? <TripNote trip={trip} t={t} /> : null}
          {assessment.selectedId === null && (!trip || detailed) ? (
            <p className="rounded-lg border border-signal-amber/50 bg-signal-amber/10 px-3 py-2 text-sm text-signal-amber">
              {routeSentence(assessment.selection, locale)}
            </p>
          ) : null}

          {chosen ? (
            <OptionCard
              option={chosen}
              saved={planner.saved}
              why={chosen.id === assessment.selectedId ? assessment.selection : null}
              locale={locale}
              t={t}
              open
              detailed={detailed}
            />
          ) : null}

          {home && assessment.mode === 'return' && homeOption?.id !== chosen?.id ? (
            <button
              type="button"
              disabled={loading || (homeOption !== null && !homeOption.plan)}
              onClick={() => (homeOption?.plan ? planner.choose(homeOption.id) : planner.toHome())}
              className={`${QUIET} w-full`}
            >
              ⚓ {t('routeBackHome', { name: home.name })}
            </button>
          ) : null}
          {trigger && !update && !detailed ? (
            <button
              type="button"
              disabled={loading}
              onClick={planner.checkAgain}
              className={`${STRONG} w-full`}
            >
              {t('routeAgain')}
            </button>
          ) : null}
          <button
            type="button"
            aria-expanded={detailed}
            onClick={() => setDetailed((value) => !value)}
            className={`${QUIET} w-full`}
          >
            {detailed ? t('tripHideDetails') : t('viewDetails')}{' '}
            <span aria-hidden>{detailed ? '▴' : '▾'}</span>
          </button>
          {offline ? (
            <SaveTripButton kit={offline} planner={planner} locale={locale} t={t} />
          ) : null}
          <p className="text-xs leading-snug text-signal-amber">⚠ {t('safetyDisclaimer')}</p>
        </>
      ) : null}

      {assessment && !departures && detailed ? (
        <>
          <div className="flex items-center gap-1 rounded-lg bg-abyss-800/60 p-0.5 text-sm">
            {([false, true] as const).map((calm) => (
              <button
                key={String(calm)}
                type="button"
                aria-pressed={planner.preferCalm === calm}
                onClick={() => planner.setPreferCalm(calm)}
                className={`min-h-11 flex-1 rounded-md px-2 transition ${
                  Boolean(planner.preferCalm) === calm
                    ? 'bg-abyss-700 text-foam-100'
                    : 'text-foam-300 hover:text-foam-100'
                }`}
              >
                {t(calm ? 'routeCalmest' : 'routeShortest')}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2">
            {others.length > 0 ? (
              <button
                type="button"
                aria-expanded={comparing}
                onClick={() => setComparing((value) => !value)}
                className={`${QUIET} col-span-2`}
              >
                {t('routeOptions', { n: assessment.options.length })} {comparing ? '▾' : '▸'}
              </button>
            ) : null}
          </div>
          {comparing ? (
            <ul className="space-y-2">
              {others.map((option) => (
                <li key={option.id}>
                  <OptionCard
                    option={option}
                    saved={planner.saved}
                    why={null}
                    locale={locale}
                    t={t}
                  >
                    {option.plan ? (
                      <button
                        type="button"
                        onClick={() => {
                          planner.choose(option.id);
                          onShowOnMap();
                        }}
                        className={`${QUIET} mt-2 w-full`}
                      >
                        {t('routeShow')}
                      </button>
                    ) : null}
                  </OptionCard>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={planner.checkAgain}
              className={trigger && !update ? STRONG : QUIET}
            >
              {t('routeAgain')}
            </button>
            <button type="button" onClick={planner.clear} className={QUIET}>
              {t('routeStop')}
            </button>
          </div>

          <label className="flex min-h-11 items-center justify-between gap-2 text-sm text-foam-300">
            {t('routeSpeed')}
            <select
              value={planner.speedKmh ?? ''}
              onChange={(event) =>
                planner.setSpeed(event.target.value ? Number(event.target.value) : null)
              }
              className="min-h-11 rounded-lg border border-abyss-600 bg-abyss-800 px-2 text-sm text-foam-100"
            >
              <option value="">{t('routeSpeedAssumed', { v: DEFAULT_VESSEL_SPEED_KMH })}</option>
              {[...new Set([...SPEEDS, ...(planner.speedKmh ? [planner.speedKmh] : [])])]
                .sort((a, b) => a - b)
                .map((speed) => (
                  <option key={speed} value={speed}>
                    {speed} km/h · {kmhToKnots(speed).toFixed(0)} kn
                  </option>
                ))}
            </select>
          </label>

          {watching ? (
            <p className="text-xs text-foam-300">{t('routeWatched')}</p>
          ) : (
            <button
              type="button"
              onClick={onOpenWatch}
              className="min-h-11 w-full rounded-lg border border-dashed border-abyss-600 px-3 py-2 text-left text-xs text-foam-300 hover:text-foam-100"
            >
              {t('routeNotWatched')}
            </button>
          )}

          <details className="text-xs text-foam-300">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm">
              {t('routeLimits')}
            </summary>
            <NoteList notes={assessment.limitations} locale={locale} />
          </details>
        </>
      ) : null}
    </div>
  );
}

function NoteList({ notes, locale }: { notes: RouteNote[]; locale: string }) {
  return (
    <ul className="list-disc space-y-1 pl-4">
      {notes.map((note, index) => (
        <li key={`${note.code}-${index}`}>{routeSentence(note, locale)}</li>
      ))}
    </ul>
  );
}

function OptionCard({
  option,
  why,
  locale,
  t,
  open = false,
  detailed = open,
  saved = false,
  children,
}: {
  option: RouteOption;
  /** Read back from the phone. */
  saved?: boolean;
  /** Why this one is first. */
  why: RouteNote | null;
  locale: string;
  t: Translate;
  /** The chosen option: everything known about it. */
  open?: boolean;
  /** Its figures, limits and reasoning as well, not only what decides. */
  detailed?: boolean;
  children?: React.ReactNode;
}) {
  const { plan, worst, destination } = option;
  const style = ROUTE_STATUS_STYLE[option.status];
  const wind = worst.gustKmh ?? worst.windKmh;
  return (
    <div
      className={`rounded-lg border px-3 py-2.5 ${
        open ? 'border-signal-teal/50 bg-abyss-800/70' : 'border-abyss-700 bg-abyss-800/40'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-base font-semibold text-foam-100">{optionName(option, t, saved)}</p>
          <p className="text-xs text-foam-300">
            {[
              destination.state,
              destination.home ? t('routeHome') : null,
              option.strategy === 'calmer' ? t('routeCalmerPath') : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {/* How it stood when it was checked is not how it stands: a kept route says so. */}
        {saved && option.status !== 'excluded' ? (
          <span className="max-w-[55%] shrink-0 pt-1 text-right text-xs font-medium text-signal-amber">
            {t('routeSaved')}
          </span>
        ) : (
          <span className="shrink-0 pt-1 text-xs font-medium" style={{ color: style.color }}>
            <span aria-hidden>{style.sign}</span> {routeStatusLabel(option.status, locale)}
          </span>
        )}
      </div>

      {plan && open && !detailed ? (
        <p className="mt-1 text-sm font-medium text-foam-100">
          {[
            `${plan.totalDistanceKm.toFixed(0)} km`,
            ...(plan.estimatedHours === null ? [] : [durationText(plan.estimatedHours, locale)]),
          ].join(' · ')}
        </p>
      ) : plan ? (
        <dl className="mt-2 grid grid-cols-2 gap-1.5">
          <Fact
            label={t('metricDistance')}
            value={`${plan.totalDistanceKm.toFixed(0)} km`}
            note={`${kmToNm(plan.totalDistanceKm).toFixed(0)} nm`}
          />
          <Fact
            label={t('metricEta')}
            value={plan.estimatedHours === null ? '—' : durationText(plan.estimatedHours, locale)}
            note={plan.assumedSpeedKmh === null ? '' : `${plan.assumedSpeedKmh} km/h`}
          />
          <Fact
            label={t('metricMaxWave')}
            value={worst.waveM === null ? t('routeNoForecast') : `${worst.waveM.toFixed(1)} m`}
          />
          <Fact
            label={t('routeMetricWind')}
            value={wind === null ? t('routeNoForecast') : `${Math.round(wind)} km/h`}
          />
        </dl>
      ) : null}

      {option.warnings.length > 0 ? (
        <ul className="mt-2 space-y-1">
          {option.warnings.slice(0, open ? 6 : 2).map((warning) => (
            <li key={warning.id} className="text-sm text-signal-coral">
              ⚠ {describeSafetyAlert(warning, locale)}
            </li>
          ))}
        </ul>
      ) : null}

      {/* Why it is ruled out is never folded away; else the first two say enough. */}
      {option.reasons.length > 0 ? (
        <div className="mt-2 text-sm text-foam-100">
          <NoteList
            notes={
              open && !detailed && option.status !== 'excluded'
                ? option.reasons.slice(0, 2)
                : option.reasons
            }
            locale={locale}
          />
        </div>
      ) : null}

      {open && detailed ? (
        <>
          {why ? (
            <p className="mt-2 text-sm text-foam-100">
              <strong>{t('routeWhy')}:</strong> {routeSentence(why, locale)}
            </p>
          ) : null}
          <p className="mt-2 text-xs text-foam-300">
            {t('routeStraight', { d: destination.straightLineKm.toFixed(0) })}
          </p>
          {option.limitations.length > 0 ? (
            <div className="mt-1 text-xs text-foam-300">
              <NoteList notes={option.limitations} locale={locale} />
            </div>
          ) : null}
          {plan && plan.avoided.length > 1 ? (
            <p className="mt-1 text-xs text-foam-300">
              {t('routeAvoids')}: {plan.avoided.slice(1).join('; ')}
            </p>
          ) : null}
        </>
      ) : null}
      {children}
    </div>
  );
}

function Fact({ label, value, note = '' }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-md bg-abyss-900/60 px-2 py-1">
      <dt className="text-xs text-foam-300">{label}</dt>
      <dd className="text-sm font-semibold text-foam-100">
        {value} {note ? <span className="text-xs font-normal text-foam-300">{note}</span> : null}
      </dd>
    </div>
  );
}
