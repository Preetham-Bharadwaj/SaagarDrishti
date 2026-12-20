'use client';

import {
  greatCircleKm,
  SAFETY_RULES,
  type GeoPoint,
  type PositionFix,
} from '@saagardrishti/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { UiKey } from '@/lib/i18n';

/**
 * `manual` is a harbour the fisherman picked from the list: a position they
 * stated, not one we measured, and the UI must say so wherever it shows it.
 */
export type GeolocationStatus = 'idle' | 'locating' | 'granted' | 'manual' | 'error';

export type LocationProblem = 'denied' | 'unavailable' | 'timeout' | 'unsupported';

/** A fix worse than this is flagged: distances to zones become unreliable. */
export const LOW_ACCURACY_METRES = 1_000;

export const LOCATION_PROBLEM_TEXT: Record<LocationProblem, UiKey> = {
  denied: 'locationDenied',
  unavailable: 'locationUnavailable',
  timeout: 'locationTimeout',
  unsupported: 'locationUnsupported',
};

interface GeolocationState {
  position: GeoPoint | null;
  /** When the fix was measured (ISO). Null for a harbour the user picked. */
  locatedAt: string | null;
  accuracyMetres: number | null;
  status: GeolocationStatus;
  problem: LocationProblem | null;
  /** Name of the harbour the user picked, when status is `manual`. */
  manualLabel: string | null;
}

const INITIAL_STATE: GeolocationState = {
  position: null,
  locatedAt: null,
  accuracyMetres: null,
  status: 'idle',
  problem: null,
  manualLabel: null,
};

function stateFrom(position: GeolocationPosition): GeolocationState {
  return {
    position: {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
    },
    locatedAt: new Date(position.timestamp).toISOString(),
    accuracyMetres: Math.round(position.coords.accuracy),
    status: 'granted',
    problem: null,
    manualLabel: null,
  };
}

/** One measurement, with course and speed where the device reports them. */
function fixFrom(position: GeolocationPosition): PositionFix {
  const { latitude, longitude, accuracy, heading, speed } = position.coords;
  const known = (value: number | null): value is number => value !== null && Number.isFinite(value);
  return {
    point: { latitude, longitude },
    accuracyM: Math.round(accuracy),
    at: new Date(position.timestamp).toISOString(),
    headingDeg: known(heading) && heading >= 0 && heading <= 360 ? Math.round(heading) : null,
    // Metres per second from the device. 200 km/h is a glitch, not a boat.
    speedKmh: known(speed) ? Math.min(200, Math.round(Math.max(0, speed) * 36) / 10) : null,
  };
}

/**
 * While watching, the app-wide position follows the boat in steps of this
 * size. Every step re-reads alerts, zones and distances, and the advice in
 * them does not change within a kilometre; the marker and the safety checks
 * use every fix.
 */
const POSITION_STEP_KM = 1;

/** A fix older than this is taken again before a question is sent. */
const REFRESH_AFTER_MS = 5 * 60_000;
/** How long a question may wait for a newer fix before going with the old one. */
const REFRESH_TIMEOUT_MS = 5_000;
/** How long a safety check may wait for a new fix. */
const FRESH_FIX_TIMEOUT_MS = 12_000;

function problemFor(error: GeolocationPositionError): LocationProblem {
  switch (error.code) {
    case error.PERMISSION_DENIED:
      return 'denied';
    case error.TIMEOUT:
      return 'timeout';
    default:
      return 'unavailable';
  }
}

/**
 * Thin wrapper over the browser Geolocation API.
 *
 * Never assumes a position: it asks only when the user taps, except when the
 * browser reports that permission was already granted on an earlier visit, in
 * which case asking again would just be a needless extra tap.
 */
export function useGeolocation() {
  const [state, setState] = useState<GeolocationState>(INITIAL_STATE);
  // The newest fix of a running watch. Only ever the newest: no track is kept.
  const [live, setLive] = useState<PositionFix | null>(null);
  const [watchProblem, setWatchProblem] = useState<LocationProblem | null>(null);
  const liveRef = useRef<PositionFix | null>(null);
  const watchId = useRef<number | null>(null);

  const requestPosition = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setState({ ...INITIAL_STATE, status: 'error', problem: 'unsupported' });
      return;
    }

    setState((previous) => ({ ...previous, status: 'locating', problem: null }));

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setState(stateFrom(position));
      },
      (error) => {
        const problem = problemFor(error);
        // A harbour they picked is still where they leave from.
        setState((previous) =>
          previous.manualLabel !== null
            ? { ...previous, status: 'manual', problem }
            : { ...INITIAL_STATE, status: 'error', problem },
        );
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  }, []);

  // Re-use a permission granted on an earlier visit. Feature-detected inside
  // the effect, never during render, so server and client markup match.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
      return;
    }
    let cancelled = false;
    navigator.permissions
      .query({ name: 'geolocation' })
      .then((result) => {
        if (!cancelled && result.state === 'granted') {
          requestPosition();
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [requestPosition]);

  // The state as of now, for a callback that must not close over an old fix.
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  }, [state]);

  /**
   * The position to send with a question. Someone who opened the app in
   * harbour and asks again two hours later is no longer there, so an ageing
   * fix is measured again first. If that fails the old one goes out with its
   * own time, and the answer says how old it is.
   */
  const positionForQuestion = useCallback(async (): Promise<GeolocationState> => {
    const fix = liveRef.current;
    const current: GeolocationState =
      fix && latest.current.status === 'granted'
        ? {
            ...latest.current,
            position: fix.point,
            locatedAt: fix.at,
            accuracyMetres: fix.accuracyM,
          }
        : latest.current;
    const age = current.locatedAt ? Date.now() - Date.parse(current.locatedAt) : 0;
    if (current.status !== 'granted' || age < REFRESH_AFTER_MS) {
      return current;
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const next = stateFrom(position);
          setState(next);
          resolve(next);
        },
        () => resolve(current),
        { enableHighAccuracy: true, timeout: REFRESH_TIMEOUT_MS, maximumAge: 60_000 },
      );
    });
  }, []);

  /** Takes one measurement of a running watch. */
  const accept = useCallback((position: GeolocationPosition): PositionFix => {
    const fix = fixFrom(position);
    // A late answer must not replace a newer fix.
    if (liveRef.current && Date.parse(liveRef.current.at) > Date.parse(fix.at)) {
      return liveRef.current;
    }
    liveRef.current = fix;
    setLive(fix);
    setWatchProblem(null);
    setState((previous) => {
      const poor = (metres: number | null): boolean => (metres ?? 0) > LOW_ACCURACY_METRES;
      const same =
        previous.status === 'granted' &&
        previous.position !== null &&
        greatCircleKm(previous.position, fix.point) < POSITION_STEP_KM &&
        poor(previous.accuracyMetres) === poor(fix.accuracyM);
      return same ? previous : stateFrom(position);
    });
    return fix;
  }, []);

  /**
   * A phone lying still may take long over a new fix. While the last one is
   * recent enough to be checked, that is not a lost position, and saying
   * "nothing is being checked" would be wrong. A refusal always counts.
   */
  const reportProblem = useCallback((error: GeolocationPositionError): void => {
    const fix = liveRef.current;
    const usable = fix !== null && Date.now() - Date.parse(fix.at) <= SAFETY_RULES.positionMaxAgeMs;
    if (usable && error.code !== error.PERMISSION_DENIED) return;
    setWatchProblem(problemFor(error));
  }, []);

  const stopWatching = useCallback(() => {
    if (watchId.current !== null) {
      navigator.geolocation.clearWatch(watchId.current);
      watchId.current = null;
    }
    liveRef.current = null;
    setLive(null);
    setWatchProblem(null);
  }, []);

  /** Called only by the safety watch, and only after the user started it. */
  const startWatching = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setWatchProblem('unsupported');
      return;
    }
    if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = navigator.geolocation.watchPosition(
      accept,
      // Not fatal except for a refusal: the watch goes on and may recover.
      reportProblem,
      { enableHighAccuracy: true, timeout: 30_000, maximumAge: 10_000 },
    );
  }, [accept, reportProblem]);

  /**
   * The newest fix, measured again when it is older than `maxAgeMs`. Returns
   * the old one, with its own time on it, when no new one can be had.
   */
  const freshFix = useCallback(
    async (maxAgeMs: number): Promise<PositionFix | null> => {
      const fix = liveRef.current;
      if (fix && Date.now() - Date.parse(fix.at) <= maxAgeMs) return fix;
      if (watchId.current === null) return fix;
      return new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (position) => resolve(watchId.current === null ? null : accept(position)),
          (error) => {
            if (watchId.current !== null) reportProblem(error);
            resolve(liveRef.current);
          },
          { enableHighAccuracy: true, timeout: FRESH_FIX_TIMEOUT_MS, maximumAge: maxAgeMs },
        );
      });
    },
    [accept, reportProblem],
  );

  // Whatever happens to the page, the GPS does not outlive it.
  useEffect(
    () => () => {
      if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
      watchId.current = null;
    },
    [],
  );

  const setManualPosition = useCallback((point: GeoPoint, label: string) => {
    setState({
      position: point,
      locatedAt: null,
      accuracyMetres: null,
      status: 'manual',
      problem: null,
      manualLabel: label,
    });
  }, []);

  const clearPosition = useCallback(() => setState(INITIAL_STATE), []);

  const lowAccuracy =
    state.status === 'granted' &&
    state.accuracyMetres !== null &&
    state.accuracyMetres > LOW_ACCURACY_METRES;

  return {
    ...state,
    lowAccuracy,
    requestPosition,
    positionForQuestion,
    setManualPosition,
    clearPosition,
    live,
    watchProblem,
    startWatching,
    stopWatching,
    freshFix,
  };
}

export type GeolocationControls = ReturnType<typeof useGeolocation>;
