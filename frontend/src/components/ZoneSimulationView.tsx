'use client';

import {
  SIMULATION_LABEL,
  SUPPORTED_LOCALES,
  ZONE_SCENARIOS,
  type ZoneScenarioId,
  type ZoneSimulation,
} from '@saagardrishti/shared';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';

import { TripCards } from './TripCards';
import * as api from '@/lib/api';
import { rankPfz } from '@/lib/pfzRanking';
import { isVoiceOutputSupported, speakText, stopSpeaking } from '@/lib/speech';

const ZoneSimulationMap = dynamic(() => import('./ZoneSimulationMap'), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-[#a9d3e4]" aria-hidden />,
});

const NAMES: Readonly<Record<ZoneScenarioId, string>> = {
  comparable: '1. Alike zones, fewer boats at one',
  no_reports: '2. No community reports',
  less_busy_dangerous: '3. Fewer boats, but dangerous',
  expired_reports: '4. Expired positions',
  privacy: '5. Group too small to publish',
  new_activity: '6. Boats move during a trip',
  no_bulletin: '7. Official bulletin missing',
  overlapping: '8. Overlapping zones',
  preferences: '9. Nearest, fewer boats, lower waves',
  coast_change: '10. Another coast',
};

const heading = 'text-sm font-semibold text-ink';
const field = 'min-h-11 w-full rounded-lg border border-line bg-white px-2';

/**
 * Invented zones and boats, answered by the real code and shown in the app's own
 * cards. Nothing of it is stored, and nothing on this page can reach the live app.
 */
export function ZoneSimulationView() {
  const [scenario, setScenario] = useState<ZoneScenarioId>('comparable');
  const [locale, setLocale] = useState<string>('en');
  const [simulation, setSimulation] = useState<ZoneSimulation | null>(null);
  const [failed, setFailed] = useState(false);
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [canSpeak, setCanSpeak] = useState(false);

  useEffect(() => {
    setCanSpeak(isVoiceOutputSupported());
    return stopSpeaking;
  }, []);
  useEffect(() => {
    setStep(0);
  }, [scenario]);
  useEffect(() => {
    const controller = new AbortController();
    setSimulation(null);
    setFailed(false);
    stopSpeaking();
    api
      .simulateZones(scenario, locale, controller.signal)
      .then(setSimulation)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [scenario, locale]);
  useEffect(() => {
    setPicked(null);
  }, [step, simulation]);

  const frame = simulation?.frames[step] ?? null;
  // Numbered again here, exactly as the live page does with an answer's zones.
  const zones = useMemo(() => (frame ? rankPfz(frame.zones, frame.origin) : []), [frame]);
  const selectedId = picked ?? frame?.selectedId ?? null;

  return (
    <main className="flex h-dvh flex-col bg-surface text-ink">
      <p
        role="status"
        className="shrink-0 bg-danger-ink px-4 py-2 text-center text-sm font-bold tracking-wide text-white"
      >
        {SIMULATION_LABEL}
      </p>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="relative h-[36%] shrink-0 md:order-2 md:h-auto md:flex-1">
          {frame ? <ZoneSimulationMap frame={frame} selectedId={selectedId} /> : null}
          <p className="pointer-events-none absolute bottom-6 left-2 z-[1000] rounded bg-danger-ink px-2 py-1 text-xs font-bold text-white">
            SIMULATED
          </p>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 md:w-[28rem] md:flex-none">
          <header className="flex items-baseline justify-between gap-3">
            <h1 className="text-lg font-bold">Fishing zones and other boats</h1>
            <span className="flex shrink-0 gap-3 text-sm text-ocean underline">
              <Link href="/simulation">Boundaries</Link>
              <Link href="/">Live app</Link>
            </span>
          </header>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 text-sm">
              <span className={heading}>Scenario</span>
              <select
                value={scenario}
                onChange={(event) => setScenario(event.target.value as ZoneScenarioId)}
                className={field}
              >
                {ZONE_SCENARIOS.map((id) => (
                  <option key={id} value={id}>
                    {NAMES[id]}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className={heading}>Language</span>
              <select
                value={locale}
                onChange={(event) => setLocale(event.target.value)}
                className={field}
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
              The simulation could not be run. Start it with &quot;npm run demo:geofencing&quot;.
            </p>
          ) : !simulation || !frame ? (
            <p className="text-sm text-muted">Running…</p>
          ) : (
            <>
              <section className="space-y-1 text-sm">
                <h2 className={heading}>{simulation.title}</h2>
                <p className="text-muted">{simulation.setup}</p>
              </section>
              {simulation.frames.length > 1 ? (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Steps">
                  {simulation.frames.map((entry, index) => (
                    <button
                      key={entry.note}
                      type="button"
                      aria-pressed={index === step}
                      onClick={() => setStep(index)}
                      className={`min-h-11 rounded-lg border px-3 text-sm ${index === step ? 'border-ocean bg-ocean-soft font-semibold' : 'border-line bg-white'}`}
                    >
                      Step {index + 1}
                    </button>
                  ))}
                </div>
              ) : null}
              <p className="text-sm text-muted">{frame.note}</p>
              <section className="space-y-2" aria-label="Conversation">
                <p className="ml-auto w-fit max-w-[85%] rounded-2xl bg-ocean px-3 py-2 text-sm text-white">
                  {frame.question}
                </p>
                <div
                  data-answer
                  className="max-w-[95%] rounded-2xl bg-surface-2 px-3 py-2 text-sm whitespace-pre-line"
                >
                  {frame.answer}
                </div>
                {canSpeak ? (
                  <button
                    type="button"
                    onClick={() => speakText(frame.answer, locale)}
                    className="min-h-11 rounded-lg border border-line bg-white px-3 text-sm"
                  >
                    🔊 Listen
                  </button>
                ) : null}
              </section>
              <TripCards
                key={`${scenario}-${step}`}
                zones={zones}
                trip={frame.trip}
                seaState={null}
                canRoute
                selectedPfzId={selectedId}
                onShowOnMap={(id) => setPicked(id)}
                onCompare={() => undefined}
                locale={locale}
                way={frame.route ? { zoneId: frame.route.zoneId, km: frame.route.km } : null}
              />
              <section className="space-y-1 text-sm" aria-label="Checks">
                <h2 className={heading}>Checked from this result</h2>
                <ul className="space-y-1">
                  {simulation.checks.map(({ text, ok }) => (
                    <li key={text} data-check={ok ? 'ok' : 'failed'}>
                      {ok ? '✓' : '✗ FAILED:'} {text}
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
