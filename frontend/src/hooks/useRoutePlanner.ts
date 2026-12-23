'use client';

import {
  compareAssessments,
  distanceToPath,
  greatCircleKm,
  ROUTE_RULES,
  routeTrigger,
  snapshotAlerts,
  type AlertSnapshot,
  type CoastalFeature,
  type DepartureChoice,
  type GeoPoint,
  type RouteAssessment,
  type RouteChange,
  type RouteOption,
  type RouteRequest,
  type RouteTrigger,
  type SafetyAlert,
} from '@saagardrishti/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import * as api from '@/lib/api';
import type { UiKey } from '@/lib/i18n';
import { HOME_KEY, ROUTE_KEY, tripOwner } from '@/lib/offlineTrip';
import { isFarFromTrip } from '@/lib/tripPlace';
import type { GeolocationControls } from './useGeolocation';

const SPEED_KEY = 'saagardrishti.speedKmh';

/** A trip that began this near a harbour began from it. */
const HOME_KM = 3;
/** After this the harbour a boat left from is no longer "this trip's". */
const HOME_MAX_AGE_MS = 7 * 86_400_000;
const TICK_MS = 20_000;

/** The trip, without where the boat is: that is measured again each time. */
type Trip = Omit<
  RouteRequest,
  'origin' | 'originSource' | 'locatedAt' | 'accuracyM' | 'speedKmh' | 'preferCalm'
>;

export interface Held {
  assessment: RouteAssessment;
  chosenId: string | null;
  trip: Trip;
  /** Read back from this phone, so not checked since the page was opened. */
  saved: boolean;
  /**
   * Set when the trip starts at a place that was asked about and is not where
   * the user leaves from. It is checked again from there, and that place never
   * becomes the harbour to come home to.
   */
  from?: GeoPoint;
  /** Kept on purpose with "Save trip offline": it stays however far off the user is. */
  kept?: boolean;
  /** Whose route it is. One stored before this was written belongs to nobody signed in. */
  owner?: string;
}

export interface RouteUpdate {
  held: Held;
  changes: RouteChange[];
}

export interface HomeHarbour {
  id: string;
  name: string;
  at: string;
}

/** What to say when a check failed: our own wording, or the API's. */
export type RouteProblem = { key: UiKey } | { text: string };

function readStored<T>(key: string, accept: (value: unknown) => value is T): T | null {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? 'null');
    return accept(value) ? value : null;
  } catch {
    return null;
  }
}

function store(key: string, value: unknown): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or a full phone: the route is simply not kept.
  }
}

const isHeld = (value: unknown): value is Held => {
  const held = value as Held | null;
  return (
    typeof held?.assessment?.assessedAt === 'string' &&
    Array.isArray(held.assessment.options) &&
    (held.owner ?? 'guest') === tripOwner() &&
    Date.now() - Date.parse(held.assessment.assessedAt) < ROUTE_RULES.savedMaxAgeMs
  );
};
const isHome = (value: unknown): value is HomeHarbour => {
  const home = value as HomeHarbour | null;
  return (
    typeof home?.id === 'string' &&
    typeof home.name === 'string' &&
    Date.now() - Date.parse(home.at) < HOME_MAX_AGE_MS
  );
};
const isSpeed = (value: unknown): value is number =>
  typeof value === 'number' && value >= 3 && value <= 80;

const chosenOf = (held: Held | null): RouteOption | null =>
  held?.assessment.options.find((option) => option.id === held.chosenId) ?? null;

/** The option to show first: the suggested one, else any that has a path. */
const firstOption = (assessment: RouteAssessment): string | null =>
  assessment.selectedId ?? assessment.options.find((option) => option.plan)?.id ?? null;

/** The trip an answer's assessment was about, so that it can be checked again. */
function tripOf(assessment: RouteAssessment, home: HomeHarbour | null): Trip {
  const goal = assessment.options[0]?.destination;
  const single = new Set(assessment.options.map(({ destination }) => destination.id)).size === 1;
  return {
    mode: assessment.mode,
    ...(Date.parse(assessment.departAt) > Date.now() ? { departAt: assessment.departAt } : {}),
    ...(home ? { homeHarbourId: home.id } : {}),
    ...(assessment.departure ? { departureHarbourId: assessment.departure.id } : {}),
    // Several harbours were compared: compare them again, not just the first.
    ...(goal && (single || assessment.mode === 'outbound')
      ? {
          destinationType: goal.type,
          ...(goal.id ? { destinationId: goal.id } : {}),
          destination: goal.point,
          ...(goal.name ? { destinationName: goal.name } : {}),
        }
      : {}),
  };
}

interface Options {
  geolocation: GeolocationControls;
  /** When the trip being talked about leaves. Null is now. */
  departAt?: string | null;
  /** A place named in a question, when there is no position. */
  fallbackOrigin: GeoPoint | null;
  harbours: CoastalFeature[];
  /** What the safety watch knows, or null while it is not running. */
  watched: SafetyAlert[] | null;
  /** The boundary data the last safety check used. */
  boundaryVersion?: string | null;
}

/**
 * The route on this phone: asks for an assessment, remembers which option the
 * user chose, and notices when it no longer holds.
 *
 * An outdated route is marked and a new check is *offered*. It never replaces
 * the chosen one by itself. Checks by itself happen only while the safety
 * watch runs (that is where the consent for the GPS was given), and never more
 * often than `ROUTE_RULES.cooldownMs`.
 */
export function useRoutePlanner(options: Options) {
  const { geolocation, watched, boundaryVersion = null } = options;
  const { live } = geolocation;

  const [held, setHeld] = useState<Held | null>(null);
  const [update, setUpdate] = useState<RouteUpdate | null>(null);
  const [trigger, setTrigger] = useState<RouteTrigger | null>(null);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<RouteProblem | null>(null);
  const [choices, setChoices] = useState<{ trip: Trip; list: DepartureChoice[] } | null>(null);
  const [home, setHome] = useState<HomeHarbour | null>(null);
  const [speedKmh, setSpeedState] = useState<number | null>(null);
  const [preferCalm, setPreferCalmState] = useState(false);
  // A trip read back from the phone is offered, not drawn, until it is opened.
  const [opened, setOpened] = useState(false);

  const latest = useRef({ ...options, held, home, speedKmh, preferCalm });
  useEffect(() => {
    latest.current = { ...options, held, home, speedKmh, preferCalm };
  });

  // Only the newest request counts: a slow earlier one must not replace it.
  const ticket = useRef(0);
  const lastRunMs = useRef(0);
  /** Alerts known when the held route was assessed; null until the watch says. */
  const known = useRef<AlertSnapshot | null>(null);
  /** The newest check, accepted or not, so one change is not looked up twice. */
  const newest = useRef<{ held: Held; known: AlertSnapshot | null } | null>(null);
  /** The boat has been on the path. Before that it cannot have left it. */
  const joined = useRef(false);

  // Read after mounting, so that server and client markup match.
  useEffect(() => {
    setHome(readStored(HOME_KEY, isHome));
    setSpeedState(readStored(SPEED_KEY, isSpeed));
    const saved = readStored(ROUTE_KEY, isHeld);
    if (saved) {
      const restored = { ...saved, saved: true };
      newest.current = { held: restored, known: null };
      setHeld(restored);
    } else {
      store(ROUTE_KEY, null);
    }
  }, []);

  const hold = useCallback((next: Held): void => {
    const { watched: alerts, harbours: all } = latest.current;
    known.current = alerts ? snapshotAlerts(alerts) : null;
    newest.current = { held: next, known: known.current };
    joined.current = false;
    setHeld(next);
    setUpdate(null);
    setTrigger(null);
    setChoices(null);
    setProblem(null);
    store(ROUTE_KEY, { ...next, owner: tripOwner() });

    const { assessment } = next;
    if (assessment.mode !== 'outbound' || next.from) return;
    const beside = all
      .map((feature) => ({
        feature,
        km: greatCircleKm(assessment.origin, {
          latitude: feature.geometry.coordinates[1],
          longitude: feature.geometry.coordinates[0],
        }),
      }))
      .filter(({ km }) => km <= HOME_KM)
      .sort((a, b) => a.km - b.km)[0]?.feature.properties;
    const from = assessment.departure ?? beside;
    if (!from) return;
    const left: HomeHarbour = { id: from.id, name: from.name, at: assessment.assessedAt };
    setHome(left);
    store(HOME_KEY, left);
  }, []);

  const run = useCallback(
    async (trip: Trip, how: { from?: GeoPoint; quiet?: boolean } = {}): Promise<void> => {
      ticket.current += 1;
      const mine = ticket.current;
      lastRunMs.current = Date.now();
      setLoading(true);
      setProblem(null);
      if (!how.quiet) {
        setChoices(null);
        setUpdate(null);
      }
      try {
        const fix = await latest.current.geolocation.positionForQuestion();
        if (ticket.current !== mine) return;
        const { speedKmh: speed, preferCalm: calm, fallbackOrigin } = latest.current;
        const stated = how.from ?? (fix.position ? null : fallbackOrigin);
        const origin = stated ?? fix.position;
        if (!origin) {
          setProblem({ key: 'routeShareLocation' });
          return;
        }
        // A day further off than the forecast reaches is not planned as today.
        const leaves = trip.departAt ? Date.parse(trip.departAt) : 0;
        if (leaves > Date.now() + ROUTE_RULES.maxDepartureHours * 3_600_000) {
          setProblem({ key: 'routeNoForecast' });
          return;
        }
        const { departAt, ...rest } = trip;
        const result = await api.planRoute({
          ...rest,
          // A route kept past its hour is asked again for now.
          ...(departAt && leaves > Date.now() ? { departAt } : {}),
          origin,
          ...(stated || fix.status === 'manual'
            ? { originSource: 'manual' as const }
            : {
                originSource: 'gps' as const,
                ...(fix.locatedAt ? { locatedAt: fix.locatedAt } : {}),
                ...(fix.accuracyMetres !== null ? { accuracyM: fix.accuracyMetres } : {}),
              }),
          ...(speed ? { speedKmh: speed } : {}),
          ...(calm ? { preferCalm: true } : {}),
        });
        if (ticket.current !== mine) return;
        if (!result.assessment) {
          if (!how.quiet) setChoices({ trip, list: result.departureChoices ?? [] });
          return;
        }
        const next: Held = {
          assessment: result.assessment,
          chosenId: firstOption(result.assessment),
          trip,
          saved: false,
          ...(how.from && latest.current.geolocation.position ? { from: how.from } : {}),
        };
        const before = chosenOf(latest.current.held);
        if (!how.quiet || !before) {
          hold(next);
          return;
        }
        // Found while watching: shown beside the chosen route, not instead of it.
        const { current, changes } = compareAssessments(before, result.assessment);
        if (current?.plan) next.chosenId = current.id;
        const alerts = latest.current.watched;
        newest.current = { held: next, known: alerts ? snapshotAlerts(alerts) : null };
        setUpdate({ held: next, changes });
      } catch (error) {
        if (ticket.current !== mine) return;
        // A route already shown stays, marked with when it was checked.
        setProblem(
          error instanceof api.ApiRequestError && error.status > 0 && error.status < 500
            ? { text: error.message }
            : { key: latest.current.held ? 'routeOffline' : 'offlineNotice' },
        );
      } finally {
        if (ticket.current === mine) setLoading(false);
      }
    },
    [hold],
  );

  const chosen = useMemo(() => chosenOf(held), [held]);
  const path = chosen?.plan?.path ?? null;

  const toZone = useCallback(
    (id: string, point: GeoPoint, rank: number | null, from?: GeoPoint) =>
      void run(
        {
          mode: 'outbound',
          destinationType: 'fishing_zone',
          destinationId: id,
          destination: point,
          ...(latest.current.departAt ? { departAt: latest.current.departAt } : {}),
          ...(rank ? { destinationName: `fishing zone ${rank}` } : {}),
        },
        from ? { from } : {},
      ),
    [run],
  );

  const toShore = useCallback(() => {
    const from = latest.current.home;
    void run({ mode: 'return', ...(from ? { homeHarbourId: from.id } : {}) });
  }, [run]);

  const toHome = useCallback(() => {
    const from = latest.current.home;
    if (!from) return;
    void run({
      mode: 'return',
      destinationType: 'harbour',
      destinationId: from.id,
      homeHarbourId: from.id,
    });
  }, [run]);

  const departFrom = useCallback(
    (harbourId: string) => {
      if (choices) void run({ ...choices.trip, departureHarbourId: harbourId });
    },
    [choices, run],
  );

  /** The same trip from where the boat is now. */
  const tripNow = useCallback((): Trip | null => {
    const trip = latest.current.held?.trip;
    if (!trip) return null;
    if (!joined.current) return trip;
    // Under way: the harbour it left from is behind it.
    const { departureHarbourId, ...rest } = trip;
    void departureHarbourId;
    return rest;
  }, []);

  /** Where that trip starts, when it is neither the boat nor the harbour picked. */
  const startOf = useCallback((): { from?: GeoPoint } => {
    const from = latest.current.held?.from;
    return from && !joined.current ? { from } : {};
  }, []);

  const checkAgain = useCallback(() => {
    const trip = tripNow();
    if (trip) void run(trip, { quiet: true, ...startOf() });
  }, [run, startOf, tripNow]);

  const choose = useCallback((id: string) => {
    const before = latest.current.held;
    if (!before?.assessment.options.some((option) => option.id === id && option.plan)) return;
    const next = { ...before, chosenId: id };
    if (newest.current?.held.assessment === before.assessment) newest.current.held = next;
    joined.current = false;
    setHeld(next);
    store(ROUTE_KEY, { ...next, owner: tripOwner() });
  }, []);

  const clear = useCallback(() => {
    ticket.current += 1;
    newest.current = null;
    setHeld(null);
    setUpdate(null);
    setTrigger(null);
    setChoices(null);
    setProblem(null);
    setLoading(false);
    store(ROUTE_KEY, null);
  }, []);

  // A trip kept from another coast is nobody's trip here.
  const { position } = geolocation;
  useEffect(() => {
    if (held?.saved && !held.kept && position && path && isFarFromTrip(position, path)) clear();
  }, [held, position, path, clear]);

  /** The trip as it stands, to be kept for use without internet. */
  const keep = useCallback((): Held | null => latest.current.held, []);

  /** Puts a kept trip back, as something read earlier and not checked since. */
  const restore = useCallback((trip: Held) => {
    ticket.current += 1;
    const { assessment } = trip;
    const next: Held = {
      ...trip,
      saved: true,
      kept: true,
      // Checked again, it starts where it started: not at a phone since carried home.
      ...(assessment.mode === 'outbound' ? { from: trip.from ?? assessment.origin } : {}),
    };
    newest.current = { held: next, known: null };
    known.current = null;
    joined.current = false;
    setHeld(next);
    setUpdate(null);
    setTrigger(null);
    setChoices(null);
    setProblem(null);
    setLoading(false);
    setOpened(true);
  }, []);

  /** The harbour the next trip leaves from, as picked from the list. */
  const leaveFrom = useCallback((harbour: { id: string; name: string }) => {
    const next: HomeHarbour = { ...harbour, at: new Date().toISOString() };
    setHome(next);
    store(HOME_KEY, next);
  }, []);

  /** A route the assistant answered with becomes the one on the map. */
  const adopt = useCallback(
    (assessment: RouteAssessment, from?: GeoPoint) => {
      ticket.current += 1;
      setLoading(false);
      hold({
        assessment,
        chosenId: firstOption(assessment),
        trip: tripOf(assessment, latest.current.home),
        saved: false,
        ...(from ? { from } : {}),
      });
    },
    [hold],
  );

  // A changed setting asks the same trip again, at once.
  const setSpeed = useCallback(
    (next: number | null) => {
      setSpeedState(next);
      store(SPEED_KEY, next);
      latest.current.speedKmh = next;
      const trip = tripNow();
      if (trip) void run(trip, startOf());
    },
    [run, startOf, tripNow],
  );
  const setPreferCalm = useCallback(
    (next: boolean) => {
      setPreferCalmState(next);
      latest.current.preferCalm = next;
      const trip = tripNow();
      if (trip) void run(trip, startOf());
    },
    [run, startOf, tripNow],
  );

  useEffect(() => {
    if (!held) return;
    const look = (): void => {
      const { watched: alerts } = latest.current;
      if (alerts && known.current === null) {
        known.current = snapshotAlerts(alerts);
        if (newest.current) newest.current.known ??= known.current;
      }
      if (live && path && !joined.current) {
        const off = distanceToPath(live.point, path);
        joined.current = off !== null && off.km <= ROUTE_RULES.deviationKm;
      }
      const fix = joined.current ? live : null;
      const ask = (of: Held, snapshot: AlertSnapshot | null): RouteTrigger | null =>
        routeTrigger({
          assessment: of.assessment,
          path: chosenOf(of)?.plan?.path ?? [],
          fix,
          alerts: alerts ?? [],
          known: snapshot ?? {},
          boundaryVersion,
          nowMs: Date.now(),
        });
      const found = ask(held, known.current);
      setTrigger((previous) =>
        previous?.code === found?.code && previous?.params.d === found?.params.d ? previous : found,
      );
      const due =
        newest.current !== null && ask(newest.current.held, newest.current.known) !== null;
      const trip = tripNow();
      if (
        due &&
        trip &&
        alerts !== null &&
        navigator.onLine &&
        document.visibilityState === 'visible' &&
        Date.now() - lastRunMs.current >= ROUTE_RULES.cooldownMs
      ) {
        void run(trip, { quiet: true, ...startOf() });
      }
    };
    look();
    const timer = window.setInterval(look, TICK_MS);
    return () => window.clearInterval(timer);
  }, [held, live, path, watched, boundaryVersion, run, startOf, tripNow]);

  return {
    assessment: held?.assessment ?? null,
    /** The option on the map. */
    chosen,
    saved: held?.saved ?? false,
    /** This route is the one kept for use without internet. */
    kept: held?.kept ?? false,
    keep,
    restore,
    /** Whether the chosen option belongs on the map yet. */
    onMap: held !== null && (!held.saved || opened),
    open: () => setOpened(true),
    /** The harbour a kept trip left from, when that is known. */
    savedFrom: held?.saved
      ? (held.assessment.departure?.name ??
        (home?.at === held.assessment.assessedAt ? home.name : null))
      : null,
    /** Why the route shown should not be relied on any more, or null. */
    trigger,
    update,
    loading,
    problem,
    departures: choices?.list ?? null,
    home,
    speedKmh,
    preferCalm,
    canPlan: geolocation.position !== null || options.fallbackOrigin !== null,
    toZone,
    toShore,
    toHome,
    departFrom,
    checkAgain,
    choose,
    clear,
    leaveFrom,
    adopt,
    acceptUpdate: () => {
      if (update) hold(update.held);
    },
    dismissUpdate: () => setUpdate(null),
    setSpeed,
    setPreferCalm,
  };
}

export type RoutePlanner = ReturnType<typeof useRoutePlanner>;
