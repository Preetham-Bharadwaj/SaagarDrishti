'use client';

import {
  aboutKm,
  describeSafetyAlert,
  safetyAction,
  safetyLimitation,
  DEFAULT_SIMULATION_CLEARANCE,
  DEFAULT_SIMULATION_GPS_ACCURACY,
  shownMetres,
  SIMULATION_CLEARANCES,
  SIMULATION_GPS_ACCURACIES,
  SIMULATION_LABEL,
  SIMULATION_SCENARIOS,
  SUPPORTED_LOCALES,
  type GeofenceSimulation,
  type SafetyAlert,
  type SimulationClearance,
  type SimulationFrame,
  type SimulationGpsAccuracy,
  type SimulationScenarioId,
} from '@saagardrishti/shared';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Fragment, useCallback, useEffect, useState } from 'react';

import { safetyAlertTitle, spokenAlert } from './SafetyWatchPanel';
import * as api from '@/lib/api';
import { uiText, type Translate } from '@/lib/i18n';
import { routeLines, shownLimitations, type SimulationLine } from '@/lib/simulationText';
import { isVoiceOutputSupported, speakText, stopSpeaking } from '@/lib/speech';

const FAILURE_TEXT = {
  migration:
    'The boundary tables are missing. Run "npm run db:migrate" on a development or test database first.',
  not_here: 'The simulation is not available here. It needs the API in development mode.',
  test_database:
    'This API is not on the demonstration\'s own test database, so nothing was run. Start the demonstration with "npm run demo:geofencing" and open http://127.0.0.1:3100/simulation.',
  unreachable: 'The simulation could not be run: the API did not answer.',
} as const;

const SimulationMap = dynamic(() => import('./SimulationMap'), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-[#a9d3e4]" aria-hidden />,
});

const SCENARIO_NAMES: Readonly<Record<SimulationScenarioId, string>> = {
  far_from_boundary: 'Far from any boundary',
  approaching_boundary: 'Approaching a boundary',
  approaching_restriction: 'Approaching a restricted area',
  moving_away: 'Moving away',
  possible_crossing: 'Possible crossing',
  gps_uncertain: 'GPS uncertain',
  inside_restricted: 'Inside a restricted area',
  pfz_restricted: 'Fishing zone in a restricted area',
  route_around: 'Route around a restricted area',
  no_route: 'No safe route',
  expired_restriction: 'Expired restriction',
  connection_lost: 'Connection lost',
  dataset_missing: 'Boundary data missing',
  datasets_conflict: 'Sources disagree',
};

const MOVEMENT_TEXT: Readonly<Record<string, string>> = {
  approaching: 'getting closer',
  moving_away: 'moving away',
  steady: 'keeping its distance',
  unknown: 'movement not known',
};

/** Between two steps of the boat when it plays by itself. */
const STEP_MS = 2500;

const heading = 'text-sm font-semibold text-ink';

/**
 * Runs an invented boat through the real geofencing code. Its position never
 * comes from, or goes to, the real safety watch: this page has its own state
 * and the API stores nothing of it.
 */
export function SimulationView() {
  const [scenario, setScenario] = useState<SimulationScenarioId>('approaching_boundary');
  const [simulation, setSimulation] = useState<GeofenceSimulation | null>(null);
  // Why it failed, chosen by status, never the API's own text. A developer page, so English.
  const [failed, setFailed] = useState<keyof typeof FAILURE_TEXT | null>(null);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [locale, setLocale] = useState<string>('en');
  const [sound, setSound] = useState(false);
  const [canSpeak, setCanSpeak] = useState(false);
  const [clearanceM, setClearanceM] = useState<SimulationClearance>(DEFAULT_SIMULATION_CLEARANCE);
  const [gpsAccuracyM, setGpsAccuracyM] = useState<SimulationGpsAccuracy>(
    DEFAULT_SIMULATION_GPS_ACCURACY,
  );
  const t = uiText(locale);
  const say = ({ key, values }: SimulationLine): string => t(key, values);

  useEffect(() => {
    setCanSpeak(isVoiceOutputSupported());
    return stopSpeaking;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setSimulation(null);
    setFailed(null);
    setStep(0);
    setPlaying(false);
    stopSpeaking();
    api
      .simulateGeofence(scenario, clearanceM, gpsAccuracyM, controller.signal)
      .then(setSimulation)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const status = error instanceof api.ApiRequestError ? error.status : null;
        setFailed(
          status === 400
            ? 'migration'
            : status === 404
              ? 'not_here'
              : status === 409
                ? 'test_database'
                : 'unreachable',
        );
      });
    return () => controller.abort();
  }, [scenario, clearanceM, gpsAccuracyM]);

  const frames = simulation?.frames ?? [];
  const frame = frames[step] ?? null;
  const last = step >= frames.length - 1;

  useEffect(() => {
    if (!playing) return undefined;
    if (last) {
      setPlaying(false);
      return undefined;
    }
    const timer = setTimeout(() => setStep((now) => now + 1), STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, step, last]);

  const speak = useCallback(
    (shown: SimulationFrame) => {
      const words = [
        // The warnings first, worst first as the watch sends them; each said once.
        ...shown.alerts.map((alert) => spokenAlert(alert, locale)),
        ...shownLimitations(shown).map((code) => safetyLimitation(code, locale)),
      ].join(' ');
      if (words) speakText(words, locale);
    },
    [locale],
  );
  useEffect(() => {
    if (sound && frame) speak(frame);
  }, [sound, frame, speak]);

  return (
    <main className="flex h-dvh flex-col bg-surface text-ink">
      <p
        role="status"
        className="shrink-0 bg-danger-ink px-4 py-2 text-center text-sm font-bold tracking-wide text-white"
      >
        {SIMULATION_LABEL}
      </p>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="relative h-[45%] shrink-0 md:order-2 md:h-auto md:flex-1">
          {simulation ? <SimulationMap simulation={simulation} step={step} /> : null}
          <p className="pointer-events-none absolute bottom-6 left-2 z-[1000] rounded bg-danger-ink px-2 py-1 text-xs font-bold text-white">
            SIMULATED
          </p>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 md:w-[26rem] md:flex-none">
          <header className="flex items-baseline justify-between gap-3">
            <h1 className="text-lg font-bold">Geofencing demonstration</h1>
            <span className="flex gap-3 text-sm text-ocean underline">
              <Link href="/simulation/zones">Fishing zones</Link>
              <Link href="/">Live app</Link>
            </span>
          </header>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 text-sm">
              <span className={heading}>Scenario</span>
              <select
                value={scenario}
                onChange={(event) => setScenario(event.target.value as SimulationScenarioId)}
                className="min-h-11 w-full rounded-lg border border-line bg-white px-2"
              >
                {SIMULATION_SCENARIOS.map((id) => (
                  <option key={id} value={id}>
                    {SCENARIO_NAMES[id]}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className={heading}>Language of the warnings</span>
              <select
                value={locale}
                onChange={(event) => setLocale(event.target.value)}
                className="min-h-11 w-full rounded-lg border border-line bg-white px-2"
              >
                {SUPPORTED_LOCALES.map(({ code, endonym }) => (
                  <option key={code} value={code}>
                    {endonym}
                  </option>
                ))}
              </select>
            </label>
            {ROUTE_SCENARIOS.has(scenario) ? (
              <label className="space-y-1 text-sm">
                <span className={heading}>{t('simMargin')}</span>
                <select
                  value={clearanceM}
                  onChange={(event) =>
                    setClearanceM(Number(event.target.value) as SimulationClearance)
                  }
                  className="min-h-11 w-full rounded-lg border border-line bg-white px-2"
                >
                  {SIMULATION_CLEARANCES.map((metres) => (
                    <option key={metres} value={metres}>
                      {metres} m
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {ROUTE_SCENARIOS.has(scenario) ? (
              <label className="space-y-1 text-sm">
                <span className={heading}>{t('simGpsSetting')}</span>
                <select
                  value={gpsAccuracyM}
                  onChange={(event) =>
                    setGpsAccuracyM(Number(event.target.value) as SimulationGpsAccuracy)
                  }
                  className="min-h-11 w-full rounded-lg border border-line bg-white px-2"
                >
                  {SIMULATION_GPS_ACCURACIES.map((metres) => (
                    <option key={metres} value={metres}>
                      ± {metres} m
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>

          {failed ? (
            <p role="alert" className="text-sm text-danger-ink">
              {FAILURE_TEXT[failed]}
            </p>
          ) : !simulation ? (
            <p className="text-sm text-muted">Running…</p>
          ) : (
            <>
              <section className="space-y-1 text-sm">
                <h2 className={heading}>{simulation.title}</h2>
                <p>{simulation.setup}</p>
                <p className="text-muted">Expected: {simulation.expected}</p>
              </section>

              {frames.length > 0 && frame ? (
                <section className="space-y-2" aria-label="Boat">
                  <div className="flex flex-wrap items-center gap-2">
                    <StepButton onClick={() => setStep(step - 1)} disabled={step === 0}>
                      Back
                    </StepButton>
                    <StepButton onClick={() => setPlaying(!playing)} disabled={last}>
                      {playing ? 'Pause' : 'Play'}
                    </StepButton>
                    <StepButton onClick={() => setStep(step + 1)} disabled={last}>
                      Next
                    </StepButton>
                    {canSpeak ? (
                      <StepButton
                        pressed={sound}
                        onClick={() => {
                          if (sound) stopSpeaking();
                          setSound(!sound);
                        }}
                      >
                        {sound ? 'Sound on' : 'Sound off'}
                      </StepButton>
                    ) : null}
                  </div>
                  <p className="text-sm">
                    Step {step + 1} of {frames.length}: minute {frame.minute}
                  </p>
                  <StepWarnings frame={frame} locale={locale} />
                  <FrameDetails frame={frame} locale={locale} t={t} />
                </section>
              ) : null}

              {simulation.zones.length > 0 ? (
                <section className="space-y-1 text-sm">
                  <h2 className={heading}>Fishing zones</h2>
                  <ul className="space-y-1">
                    {simulation.zones.map(({ name, restriction }) => (
                      <li key={name}>
                        {name}:{' '}
                        {restriction
                          ? `not offered (${restriction.name}, ${restriction.code.replace(/_/g, ' ')})`
                          : 'nothing found against it'}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {simulation.route ? <RouteCard route={simulation.route} say={say} t={t} /> : null}
            </>
          )}
          <p className="border-t border-line pt-3 text-xs text-muted">{t('safetyAdvisory')}</p>
        </div>
      </div>
    </main>
  );
}

/** Scenarios that plan a trip: only they have a margin to choose. */
const ROUTE_SCENARIOS: ReadonlySet<SimulationScenarioId> = new Set(['route_around', 'no_route']);

// The same rounding as the sentences: down, so a refused route never reads as keeping its margin.
const metres = (value: number | null | undefined): string =>
  value === null || value === undefined ? '—' : `${shownMetres(value)} m`;

/**
 * The trip, said in a few short sentences from the same route that is drawn.
 * The figures behind them are under Details, for whoever wants to check them.
 */
function RouteCard({
  route,
  say,
  t,
}: {
  route: NonNullable<GeofenceSimulation['route']>;
  say: (line: SimulationLine) => string;
  t: Translate;
}) {
  const lines = routeLines(route);
  return (
    <section className="space-y-2 text-sm" aria-label="Route">
      <ul className="space-y-1.5" aria-live="polite">
        {lines.map((line) => (
          <li
            key={line.key}
            className={
              line.key === 'simNoRoute' || line.key === 'simTooClose'
                ? 'font-semibold text-danger-ink'
                : line.key === 'simFoundAround'
                  ? 'font-semibold'
                  : ''
            }
          >
            {say(line)}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">
        {t('simMarginNote', { d: route.clearanceM })} {t('simGpsApart')}
      </p>
      <details className="rounded-lg bg-surface-2 p-3 text-xs">
        <summary className="cursor-pointer font-semibold">{t('simDetails')}</summary>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt>Margin asked</dt>
          <dd>{route.clearanceM} m (demonstration setting, not an official limit)</dd>
          <dt>Planned without a margin</dt>
          <dd>
            {route.planned
              ? `${route.planned.distanceKm.toFixed(2)} km, closest ${metres(route.planned.closestM)}${route.planned.tooClose ? ' — too close, not drawn' : ''}`
              : 'none found'}
          </dd>
          <dt>Suggested</dt>
          <dd>
            {route.path && route.distanceKm !== null
              ? `${route.distanceKm.toFixed(2)} km, closest ${metres(route.closestM)}, ${route.path.length - 1} segments`
              : 'none'}
          </dd>
          <dt>Boat&apos;s GPS</dt>
          <dd>
            ± {route.gpsAccuracyM} m (demonstration setting).{' '}
            {route.gpsBeyondMargin
              ? 'As large as the margin or larger: whether the boat keeps the margin cannot be confirmed.'
              : 'Smaller than the margin. The figures above are for the planned line, not the boat.'}
          </dd>
          <dt>Straight line</dt>
          <dd>
            {route.straightCrosses.length > 0
              ? `runs through ${route.straightCrosses.join(', ')}`
              : 'crosses no closed area'}
          </dd>
          {route.reason ? (
            <>
              <dt>Reason</dt>
              <dd>{route.reason}</dd>
            </>
          ) : null}
          <dt>How measured</dt>
          <dd>
            PostGIS, on the globe, from every segment of the drawn line to the closed area, after
            smoothing. GPS error is not part of the margin.
          </dd>
        </dl>
      </details>
    </section>
  );
}

function StepButton({
  pressed,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { pressed?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className="min-h-11 rounded-lg border border-line bg-white px-4 text-sm font-semibold disabled:opacity-40"
      {...props}
    />
  );
}

export function FrameReading({ frame }: { frame: SimulationFrame }) {
  if (!frame.checked) return <span>No connection: not checked.</span>;
  if (!frame.nearest) {
    // Nothing measured is not nothing there: missing data is said as missing.
    return (
      <span>
        {frame.limitations.includes('boundary_not_loaded')
          ? 'No boundary in our data for this water, so no distance.'
          : 'Nothing in our data within reach.'}
      </span>
    );
  }
  const { name, distanceKm, movement, uncertain, possibleCrossing, inside } = frame.nearest;
  // With the GPS error larger than the distance, no distance is said at all.
  if (uncertain) {
    return <span>{name}: position too uncertain to give a distance</span>;
  }
  return (
    <span>
      {/* Inside an area its distance is to the edge, so "moving away" would mean further in. */}
      {name}:{' '}
      {inside ? 'inside' : `${aboutKm(distanceKm)} km away, ${MOVEMENT_TEXT[movement] ?? movement}`}
      {possibleCrossing ? ', possible crossing' : ''}
    </span>
  );
}

/**
 * What one step says to the fisherman: a card per warning (what, how far, what
 * to do) and only the notices no card already says. Read out as it changes.
 */
export function StepWarnings({ frame, locale }: { frame: SimulationFrame; locale: string }) {
  return (
    <div aria-live="polite" className="space-y-2">
      {frame.checked ? null : (
        <p className="text-sm font-semibold text-caution-ink">No connection: not checked.</p>
      )}
      {frame.alerts.map((alert) => (
        <AlertCard key={alert.id} alert={alert} locale={locale} />
      ))}
      {shownLimitations(frame).map((code) => (
        <p key={code} className="rounded-lg bg-surface-2 p-3 text-sm">
          {safetyLimitation(code, locale)}
        </p>
      ))}
      {frame.ended.length > 0 ? (
        <p className="text-sm text-muted">Warnings ended in this step: {frame.ended.length}</p>
      ) : null}
    </div>
  );
}

/**
 * The figures behind a step, for whoever wants to check them: the GPS error,
 * the measured reading, and each warning's severity and source. Folded away, so
 * the card above stays short.
 */
function FrameDetails({
  frame,
  locale,
  t,
}: {
  frame: SimulationFrame;
  locale: string;
  t: Translate;
}) {
  return (
    <details className="rounded-lg bg-surface-2 p-3 text-xs">
      <summary className="cursor-pointer font-semibold">{t('simDetails')}</summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt>GPS accuracy</dt>
        <dd>± {frame.accuracyM} m</dd>
        <dt>Reading</dt>
        <dd>
          <FrameReading frame={frame} />
        </dd>
        {frame.alerts.map((alert) => (
          <Fragment key={alert.id}>
            <dt>Warning</dt>
            <dd>
              {alert.code}, {alert.severity}, from {alert.source.name}
              {alert.source.official ? '' : ' (not an official source)'}
            </dd>
          </Fragment>
        ))}
        {frame.limitations.length > 0 ? (
          <>
            <dt>Limits</dt>
            <dd>{frame.limitations.map((code) => safetyLimitation(code, locale)).join(' ')}</dd>
          </>
        ) : null}
      </dl>
    </details>
  );
}

function AlertCard({ alert, locale }: { alert: SafetyAlert; locale: string }) {
  const critical = alert.severity === 'extreme' || alert.severity === 'severe';
  return (
    <article
      className={`rounded-lg border-l-4 bg-surface-2 p-3 text-sm ${critical ? 'border-danger' : 'border-caution'}`}
    >
      <h3 className="font-semibold">{safetyAlertTitle(alert, uiText(locale))}</h3>
      <p>{describeSafetyAlert(alert, locale)}</p>
      <p className="font-medium">{safetyAction(alert, locale)}</p>
    </article>
  );
}
