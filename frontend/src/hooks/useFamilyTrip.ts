'use client';

import {
  familyState,
  greatCircleKm,
  type FamilyState,
  type FamilyTrip,
  type FamilyTripKeys,
  type GeoPoint,
  type SeaAnswer,
} from '@saagardrishti/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

import * as api from '@/lib/api';

/** Kept through a sign-out: the family is waiting for this phone, whoever is signed in. */
export const FAMILY_KEY = 'saagardrishti.family';
const RETRY_MS = 30_000;
/** A place is sent when the boat has moved, at most this often, and else now and then. */
const SEND_MOVED_MS = 60_000;
const SEND_STILL_MS = 5 * 60_000;
const MOVED_KM = 0.1;

interface Kept extends FamilyTripKeys {
  trip: FamilyTrip;
  /** "I'm back safe" was tapped, and the server has not heard it yet. */
  homeWaiting: boolean;
  /** He chose to show where he is. */
  showing: boolean;
}

function readKept(): Kept | null {
  try {
    const kept = JSON.parse(window.localStorage.getItem(FAMILY_KEY) ?? 'null') as Kept | null;
    const whole =
      kept &&
      typeof kept.viewKey === 'string' &&
      typeof kept.ownerKey === 'string' &&
      typeof kept.trip?.harbour === 'string' &&
      !Number.isNaN(Date.parse(kept.trip.backBy));
    // Home since yesterday: the server has let it go, and the next trip starts clean.
    if (!whole || Date.now() - Date.parse(kept.trip.homeAt ?? '') > 86_400_000) return null;
    return { ...kept, homeWaiting: kept.homeWaiting === true, showing: kept.showing === true };
  } catch {
    return null;
  }
}

const isGone = (error: unknown): boolean =>
  error instanceof api.ApiRequestError && error.status === 404;

export interface FamilyKit {
  /** False until the server says that it can keep a trip. */
  available: boolean;
  trip: FamilyTrip | null;
  viewKey: string | null;
  state: FamilyState | null;
  homeWaiting: boolean;
  busy: boolean;
  failed: boolean;
  /** The server can keep a place too. */
  placeAvailable: boolean;
  showing: boolean;
  /** The phone does not give its location. */
  placeProblem: boolean;
  show: (on: boolean) => void;
  share: (input: {
    name: string | null;
    harbour: string;
    zone: GeoPoint | null;
    backBy: string;
    showing: boolean;
  }) => Promise<void>;
  sayHome: () => void;
  later: (hours: number) => void;
  stop: () => void;
  /** The server can ask about the forecast too. */
  recordAvailable: boolean;
  answer: (sea: SeaAnswer) => void;
}

/** The trip this phone has shared with the family, if any. */
export function useFamilyTrip(): FamilyKit {
  const [available, setAvailable] = useState(false);
  const [placeAvailable, setPlaceAvailable] = useState(false);
  const [recordAvailable, setRecordAvailable] = useState(false);
  const [placeProblem, setPlaceProblem] = useState(false);
  const [kept, setKept] = useState<Kept | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const working = useRef(false);
  const latest = useRef<Kept | null>(null);

  const keep = useCallback((next: Kept | null) => {
    latest.current = next;
    setKept(next);
    try {
      if (next) window.localStorage.setItem(FAMILY_KEY, JSON.stringify(next));
      else window.localStorage.removeItem(FAMILY_KEY);
    } catch {
      // Storage refused: the trip still works while the page is open.
    }
  }, []);

  useEffect(() => {
    latest.current = readKept();
    setKept(latest.current);
    const abort = new AbortController();
    const ask = (): void => {
      api
        .familyReady(abort.signal)
        .then(({ ready, place, record }) => {
          setAvailable(ready);
          setPlaceAvailable(place);
          setRecordAvailable(record);
          window.removeEventListener('online', ask);
        })
        .catch(() => undefined);
    };
    ask();
    window.addEventListener('online', ask);
    const timer = window.setInterval(() => setNow(Date.now()), RETRY_MS);
    return () => {
      abort.abort();
      window.removeEventListener('online', ask);
      window.clearInterval(timer);
    };
  }, []);

  /** One thing at a time; a trip the server no longer has is let go here too. */
  const run = useCallback(
    async (work: () => Promise<void>, quiet = false): Promise<void> => {
      if (working.current) return;
      working.current = true;
      if (!quiet) setBusy(true);
      setFailed(false);
      try {
        await work();
      } catch (error) {
        if (isGone(error)) keep(null);
        else if (!quiet) setFailed(true);
      } finally {
        working.current = false;
        setBusy(false);
      }
    },
    [keep],
  );

  // The tap is kept, and sent again until the server has it.
  const waiting = kept?.homeWaiting ? kept : null;
  useEffect(() => {
    if (!waiting) return;
    const send = (): void =>
      void run(async () => {
        const trip = await api.sayHomeSafe(waiting.ownerKey);
        keep({ ...waiting, trip, homeWaiting: false });
      }, true);
    send();
    const timer = window.setInterval(send, RETRY_MS);
    window.addEventListener('online', send);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', send);
    };
  }, [keep, run, waiting]);

  // Where the phone is, while he shows it and has not said that he is back.
  const showingFor =
    kept?.showing && placeAvailable && !kept.homeWaiting && !kept.trip.homeAt
      ? kept.ownerKey
      : null;
  useEffect(() => {
    setPlaceProblem(false);
    if (!showingFor) return;
    if (!('geolocation' in navigator)) {
      setPlaceProblem(true);
      return;
    }
    let newest: GeolocationPosition | null = null;
    let sent: { point: GeoPoint; at: number } | null = null;
    let sending = false;
    let over = false;
    const send = (): void => {
      if (!newest || sending || over) return;
      const { latitude, longitude, accuracy } = newest.coords;
      const point = { latitude, longitude };
      if (sent) {
        const since = Date.now() - sent.at;
        const moved = greatCircleKm(sent.point, point) >= MOVED_KM;
        if (since < (moved ? SEND_MOVED_MS : SEND_STILL_MS)) return;
      }
      sending = true;
      const ageSeconds = Math.min(86_400, Math.max(0, (Date.now() - newest.timestamp) / 1000));
      api
        .showFamilyPlace(showingFor, { point, accuracyM: accuracy, ageSeconds })
        .then((trip) => {
          sent = { point, at: Date.now() };
          const now = latest.current;
          // Only the place: anything else he did meanwhile stands.
          if (!over && now?.ownerKey === showingFor) {
            keep({ ...now, trip: { ...now.trip, place: trip.place } });
          }
        })
        .catch((error: unknown) => {
          // Without a signal the newest place is sent once it is back.
          if (isGone(error) && !over && latest.current?.ownerKey === showingFor) keep(null);
        })
        .finally(() => {
          sending = false;
        });
    };
    const watch = navigator.geolocation.watchPosition(
      (position) => {
        newest = position;
        setPlaceProblem(false);
        send();
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED || !newest) setPlaceProblem(true);
      },
      { enableHighAccuracy: true, timeout: 30_000, maximumAge: 10_000 },
    );
    const timer = window.setInterval(send, RETRY_MS);
    window.addEventListener('online', send);
    return () => {
      over = true;
      navigator.geolocation.clearWatch(watch);
      window.clearInterval(timer);
      window.removeEventListener('online', send);
    };
  }, [keep, showingFor]);

  return {
    available,
    trip: kept?.trip ?? null,
    viewKey: kept?.viewKey ?? null,
    state: kept ? (kept.homeWaiting ? 'home' : familyState(kept.trip, now)) : null,
    homeWaiting: kept?.homeWaiting ?? false,
    busy,
    failed,
    placeAvailable,
    showing: kept?.showing ?? false,
    placeProblem,
    show: (on) => {
      if (!kept) return;
      if (on) {
        keep({ ...kept, showing: true });
        return;
      }
      void run(async () => {
        const trip = await api.showFamilyPlace(kept.ownerKey, null);
        keep({ ...kept, trip, showing: false });
      });
    },
    share: ({ showing, ...input }) =>
      run(async () => {
        const made = await api.shareFamilyTrip(input);
        setNow(Date.now());
        keep({ ...made, homeWaiting: false, showing });
      }),
    sayHome: () => {
      if (kept) keep({ ...kept, homeWaiting: true });
    },
    later: (hours) =>
      void run(async () => {
        if (!kept) return;
        // From the time agreed, or from now once that has gone by.
        const from = Math.max(Date.now(), Date.parse(kept.trip.backBy));
        const backBy = new Date(from + hours * 3_600_000).toISOString();
        const trip = await api.comeLater(kept.ownerKey, backBy);
        setNow(Date.now());
        keep({ ...(latest.current ?? kept), trip });
      }),
    recordAvailable,
    answer: (sea) =>
      void run(async () => {
        if (!kept) return;
        await api.answerForecast(kept.ownerKey, sea);
        keep({ ...kept, trip: { ...kept.trip, ask: null } });
      }),
    stop: () =>
      void run(async () => {
        if (!kept) return;
        await api.endFamilyTrip(kept.ownerKey);
        keep(null);
      }),
  };
}
