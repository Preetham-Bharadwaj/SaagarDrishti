'use client';

import {
  describeSafetyAlert,
  safetyAction,
  safetyLimitation,
  SIMULATION_LABEL,
  SIMULATION_SCENARIOS,
  SUPPORTED_LOCALES,
  type GeofenceSimulation,
  type SafetyAlert,
  type SimulationFrame,
  type SimulationScenarioId,
} from '@saagardrishti/shared';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

import { safetyAlertTitle, spokenAlert } from './SafetyWatchPanel';
import * as api from '@/lib/api';
import { uiText } from '@/lib/i18n';
import { isVoiceOutputSupported, speakText, stopSpeaking } from '@/lib/speech';

const FAILURE_TEXT = {
  migration:
    'The boundary tables are missing. Run "npm run db:migrate" on a development or test database first.',
  not_here: 'The simulation is not available here. It needs the API in development mode.',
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
  const [failed, setFailed] = useState<'migration' | 'not_here' | 'unreachable' | null>(null);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [locale, setLocale] = useState<string>('en');
  const [sound, setSound] = useState(false);
  const [canSpeak, setCanSpeak] = useState(false);
  const t = uiText(locale);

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
      .simulateGeofence(scenario, controller.signal)
      .then(setSimulation)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const status = error instanceof api.ApiRequestError ? error.status : null;
        setFailed(status === 400 ? 'migration' : status === 404 ? 'not_here' : 'unreachable');
      });
    return () => controller.abort();
  }, [scenario]);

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
        ...shown.alerts.map((alert) => spokenAlert(alert, locale)),
        ...shown.limitations.map((code) => safetyLimitation(code, locale)),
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
            <Link href="/" className="text-sm text-ocean underline">
              Live app
            </Link>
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
                    Step {step + 1} of {frames.length}: minute {frame.minute}, GPS within{' '}
                    {frame.accuracyM} m
                  </p>
                  <FrameReading frame={frame} />
                  <div aria-live="polite" className="space-y-2">
                    {frame.alerts.map((alert) => (
                      <AlertCard key={alert.id} alert={alert} locale={locale} />
                    ))}
                    {frame.limitations.map((code) => (
                      <p key={code} className="rounded-lg bg-surface-2 p-3 text-sm">
                        {safetyLimitation(code, locale)}
                      </p>
                    ))}
                    {frame.ended.length > 0 ? (
                      <p className="text-sm text-muted">
                        Warnings ended in this step: {frame.ended.length}
                      </p>
                    ) : null}
                  </div>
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

              {simulation.route ? (
                <section className="space-y-1 text-sm">
                  <h2 className={heading}>Route</h2>
                  <p>
                    {simulation.route.path && simulation.route.distanceKm !== null
                      ? `${simulation.route.distanceKm.toFixed(0)} km by sea`
                      : `No route offered. ${simulation.route.reason ?? ''}`}
                  </p>
                  {simulation.route.straightCrosses.length > 0 ? (
                    <p>
                      The straight line would run through:{' '}
                      {simulation.route.straightCrosses.join(', ')}
                    </p>
                  ) : null}
                </section>
              ) : null}
            </>
          )}
          <p className="border-t border-line pt-3 text-xs text-muted">{t('safetyAdvisory')}</p>
        </div>
      </div>
    </main>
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
  if (!frame.checked) {
    return <p className="text-sm font-semibold text-caution-ink">No connection: not checked.</p>;
  }
  if (!frame.nearest) {
    // Nothing measured is not nothing there: missing data is said as missing.
    return (
      <p className="text-sm">
        {frame.limitations.includes('boundary_not_loaded')
          ? 'No boundary in our data for this water, so no distance.'
          : 'Nothing in our data within reach.'}
      </p>
    );
  }
  const { name, distanceKm, movement, uncertain, possibleCrossing, inside } = frame.nearest;
  return (
    <p className="text-sm">
      {/* Inside an area its distance is to the edge, so "moving away" would mean further in. */}
      {name}:{' '}
      {inside
        ? 'inside'
        : `${distanceKm.toFixed(1)} km away, ${MOVEMENT_TEXT[movement] ?? movement}`}
      {possibleCrossing ? ', possible crossing' : ''}
      {uncertain ? ', position too uncertain to say' : ''}
    </p>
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
