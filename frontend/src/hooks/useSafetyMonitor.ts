'use client';

import {
  alertsToAnnounce,
  monitoringState,
  needsEarlyCheck,
  nextCheckDelayMs,
  SAFETY_RULES,
  TRACK_FIXES,
  type GeoPoint,
  type MonitoringState,
  type Position,
  type PositionFix,
  type SafetyAlert,
  type SafetyCheckRequest,
  type SafetyCheckResult,
  type SafetyLimitationCode,
  type TrackFix,
} from '@saagardrishti/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

import * as api from '@/lib/api';
import type { GeolocationControls } from './useGeolocation';
import type { TripMode } from './useTripMode';

/** Before the first check there is no interval from the server yet. */
const FALLBACK_INTERVAL_S = 45;
/** How often the state shown is worked out again (a fix or a check gets old). */
const TICK_MS = 15_000;
/** How soon to look again for a first GPS fix. */
const WAIT_FOR_FIX_MS = 3_000;
/** A request that hangs on a weak signal is given up on, and tried again. */
const CHECK_TIMEOUT_MS = 45_000;

/** Two fixes closer in time than this say nothing more than one. */
const TRACK_GAP_MS = 15_000;
/** What somebody listening has to hear, because they may think it is watched. */
const SPOKEN_GAPS: ReadonlySet<SafetyLimitationCode> = new Set([
  'position_inaccurate',
  'zones_unavailable',
  'boundary_unresolved',
  'boundary_not_loaded',
]);

/** `track` with one more fix, and only as many as a check may carry. */
function withFix(track: TrackFix[], { point, accuracyM, at }: PositionFix): TrackFix[] {
  const last = track.at(-1);
  if (last && Date.parse(at) - Date.parse(last.at) < TRACK_GAP_MS) return track;
  return [...track, { ...point, accuracyM, at }].slice(-TRACK_FIXES);
}

export interface SafetyWatch {
  running: boolean;
  state: MonitoringState;
  result: SafetyCheckResult | null;
  checking: boolean;
  /** Set when the last check did not go through. */
  failed: boolean;
  start: () => void;
  stop: () => void;
  checkNow: () => void;
  acknowledge: (alertId: string) => void;
}

interface Options {
  geolocation: GeolocationControls;
  mode: TripMode | null;
  /** The fishing zone the user has open, and the route on the map. */
  destination: GeoPoint | null;
  route: Position[] | null;
  /**
   * Called with alerts the user has not been told about, worst first, and with
   * what the watch can no longer tell them about boundaries.
   */
  onNews: (alerts: SafetyAlert[], gaps: SafetyLimitationCode[]) => void;
}

/**
 * The safety watch on the phone: watches the GPS, asks the API at a steady
 * pace, and stops both the moment the watch is stopped, the page is hidden or
 * the component goes away. It starts only when the user starts it, and has
 * nothing to do with sharing a position with other fishermen.
 *
 * Foreground only: a browser suspends timers and GPS in the background, so a
 * hidden page is shown as paused rather than as watching.
 */
export function useSafetyMonitor(options: Options): SafetyWatch {
  const { geolocation, destination, route } = options;
  const { live, watchProblem, startWatching, stopWatching } = geolocation;
  const manual = geolocation.status === 'manual';

  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SafetyCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [failures, setFailures] = useState(0);
  const [hidden, setHidden] = useState(false);
  const [online, setOnline] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Read by callbacks and timers that must see the present, not the render
  // they were created in.
  const latest = useRef(options);
  const on = useRef(false);
  const timer = useRef<number | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const monitorId = useRef<string | null>(null);
  const failuresRef = useRef(0);
  const intervalS = useRef(FALLBACK_INTERVAL_S);
  const told = useRef(new Map<string, number>());
  const toldGaps = useRef(new Set<SafetyLimitationCode>());
  // The last few fixes, to tell a crossing from a wild reading. Held here and
  // sent with a check, never stored: gone when the watch stops or the page does.
  const track = useRef<TrackFix[]>([]);
  const lastCheck = useRef<{
    point: GeoPoint;
    atMs: number;
    geofence: SafetyCheckResult['geofence'];
  } | null>(null);

  // A bad fix makes the trip mode unknown for a moment. That must not change
  // how far ahead the forecast is read, or alerts would come and go with it.
  const knownMode = useRef<TripMode | null>(null);

  useEffect(() => {
    latest.current = options;
    if (options.mode) knownMode.current = options.mode;
  });

  const halt = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    inFlight.current?.abort();
    inFlight.current = null;
  }, []);

  const check = useCallback(async (): Promise<void> => {
    if (!on.current || inFlight.current) return;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;

    const next = (ms: number): void => {
      if (on.current) timer.current = window.setTimeout(() => void check(), ms);
    };
    const controller = new AbortController();
    inFlight.current = controller;
    setChecking(true);
    let timedOut = false;
    const deadline = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CHECK_TIMEOUT_MS);
    try {
      const geo = latest.current.geolocation;
      const isManual = geo.status === 'manual';
      let fix: PositionFix | null = null;
      if (!isManual) {
        // A boat at anchor may get no new fix for minutes: measure again
        // rather than pass an old one off as the present.
        fix = await geo.freshFix(SAFETY_RULES.positionRefreshMs);
        if (controller.signal.aborted) return;
        if (!fix) {
          next(WAIT_FOR_FIX_MS);
          return;
        }
      } else if (!geo.position) {
        next(WAIT_FOR_FIX_MS);
        return;
      }

      const point = fix?.point ?? (geo.position as GeoPoint);
      const { destination: goal, route: path } = latest.current;
      const request: SafetyCheckRequest = {
        ...(monitorId.current ? { monitorId: monitorId.current } : {}),
        position: point,
        source: isManual ? 'manual' : 'gps',
        ...(fix
          ? {
              accuracyM: fix.accuracyM,
              locatedAt: fix.at,
              ...(fix.headingDeg === null ? {} : { headingDeg: fix.headingDeg }),
              ...(fix.speedKmh === null ? {} : { speedKmh: fix.speedKmh }),
            }
          : {}),
        ...(fix && track.current.length > 0 ? { track: track.current } : {}),
        ...(knownMode.current ? { mode: knownMode.current } : {}),
        ...(goal ? { destination: goal } : {}),
        ...(path && path.length >= 2 ? { route: path } : {}),
      };

      if (fix) track.current = withFix(track.current, fix);

      const checked = await api.checkSafety(request, controller.signal);
      if (controller.signal.aborted) return;
      monitorId.current = checked.monitorId;
      intervalS.current = checked.nextCheckSeconds;
      failuresRef.current = 0;
      lastCheck.current = { point, atMs: Date.now(), geofence: checked.geofence };
      setFailures(0);
      setResult(checked);
      setNowMs(Date.now());

      const news = alertsToAnnounce(checked.alerts, told.current);
      for (const alert of checked.alerts) told.current.set(alert.id, alert.revision);
      // Said once, and again only when it was known in between.
      const gaps = checked.limitations.filter((code) => SPOKEN_GAPS.has(code));
      const newGaps = gaps.filter((code) => !toldGaps.current.has(code));
      toldGaps.current = new Set(gaps);
      if (news.length > 0 || newGaps.length > 0) latest.current.onNews(news, newGaps);
      next(nextCheckDelayMs(checked.nextCheckSeconds, 0));
    } catch (error) {
      if (controller.signal.aborted && !timedOut) return;
      if (error instanceof api.ApiRequestError && error.status === 404 && monitorId.current) {
        // The server forgot this watch (it was idle too long). Begin a new one.
        monitorId.current = null;
        next(0);
        return;
      }
      failuresRef.current += 1;
      setFailures(failuresRef.current);
      next(nextCheckDelayMs(intervalS.current, failuresRef.current));
    } finally {
      window.clearTimeout(deadline);
      if (inFlight.current === controller) {
        inFlight.current = null;
        setChecking(false);
      }
    }
  }, []);

  const start = useCallback(() => {
    told.current.clear();
    toldGaps.current.clear();
    track.current = [];
    lastCheck.current = null;
    failuresRef.current = 0;
    setFailures(0);
    setResult(null);
    setNowMs(Date.now());
    setRunning(true);
  }, []);

  const stop = useCallback(() => {
    const id = monitorId.current;
    monitorId.current = null;
    track.current = [];
    setRunning(false);
    setResult(null);
    setChecking(false);
    // Deletes what the server remembered. If this fails it expires by itself.
    if (id) void api.stopSafetyWatch(id).catch(() => undefined);
  }, []);

  const checkNow = useCallback(() => {
    if (latest.current.geolocation.status !== 'manual') startWatching();
    void check();
  }, [check, startWatching]);

  const acknowledge = useCallback((alertId: string) => {
    const id = monitorId.current;
    if (!id) return;
    void api
      .acknowledgeSafetyAlert(id, alertId)
      .then((alert) =>
        setResult((previous) =>
          previous
            ? {
                ...previous,
                alerts: previous.alerts.map((item) => (item.id === alert.id ? alert : item)),
              }
            : previous,
        ),
      )
      // Left as it was: an alert must not look seen when the server was not told.
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const visibility = (): void => setHidden(document.visibilityState === 'hidden');
    const network = (): void => setOnline(navigator.onLine);
    visibility();
    network();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', network);
    window.addEventListener('offline', network);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', network);
      window.removeEventListener('offline', network);
    };
  }, []);

  // The GPS runs only while the watch does, and never for a picked harbour.
  const awake = running && !hidden;
  useEffect(() => {
    if (!awake || manual) return;
    startWatching();
    return stopWatching;
  }, [awake, manual, startWatching, stopWatching]);

  // Checking runs while awake and online; coming back checks at once.
  const polling = awake && online;
  useEffect(() => {
    if (!polling) return;
    on.current = true;
    void check();
    return () => {
      on.current = false;
      halt();
      setChecking(false);
    };
  }, [polling, manual, check, halt]);

  // A boat that has moved far enough does not wait for its turn, only for the
  // shortest gap allowed between two checks.
  useEffect(() => {
    const last = lastCheck.current;
    if (!polling || !live || !last) return;
    const soonest = Math.max(Date.now(), last.atMs + SAFETY_RULES.minCheckGapMs);
    if (!needsEarlyCheck(last, live, soonest)) return;
    const early = window.setTimeout(() => void check(), soonest - Date.now());
    return () => window.clearTimeout(early);
  }, [polling, live, check]);

  // A newly chosen zone or route is checked straight away.
  const errand = [
    destination ? `${destination.latitude},${destination.longitude}` : '',
    route ? `${route.length}:${route[route.length - 1]?.join()}` : '',
  ].join('|');
  useEffect(() => {
    if (lastCheck.current) void check();
  }, [errand, check]);

  useEffect(() => {
    if (!running) return;
    const ticker = window.setInterval(() => setNowMs(Date.now()), TICK_MS);
    return () => window.clearInterval(ticker);
  }, [running]);

  return {
    running,
    state: monitoringState({
      running,
      hidden,
      online,
      locationFailed: watchProblem !== null,
      fix: live,
      manual,
      lastCheck: result,
      failures,
      nowMs,
    }),
    result,
    checking,
    failed: failures > 0,
    start,
    stop,
    checkNow,
    acknowledge,
  };
}
