'use client';

import {
  familyState,
  type FamilyState,
  type FamilyTrip,
  type FamilyTripKeys,
  type GeoPoint,
} from '@saagardrishti/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

import * as api from '@/lib/api';

/** Kept through a sign-out: the family is waiting for this phone, whoever is signed in. */
export const FAMILY_KEY = 'saagardrishti.family';
const RETRY_MS = 30_000;

interface Kept extends FamilyTripKeys {
  trip: FamilyTrip;
  /** "I'm back safe" was tapped, and the server has not heard it yet. */
  homeWaiting: boolean;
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
    return { ...kept, homeWaiting: kept.homeWaiting === true };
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
  share: (input: {
    name: string | null;
    harbour: string;
    zone: GeoPoint | null;
    backBy: string;
  }) => Promise<void>;
  sayHome: () => void;
  later: (hours: number) => void;
  stop: () => void;
}

/** The trip this phone has shared with the family, if any. */
export function useFamilyTrip(): FamilyKit {
  const [available, setAvailable] = useState(false);
  const [kept, setKept] = useState<Kept | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const working = useRef(false);

  const keep = useCallback((next: Kept | null) => {
    setKept(next);
    try {
      if (next) window.localStorage.setItem(FAMILY_KEY, JSON.stringify(next));
      else window.localStorage.removeItem(FAMILY_KEY);
    } catch {
      // Storage refused: the trip still works while the page is open.
    }
  }, []);

  useEffect(() => {
    setKept(readKept());
    const abort = new AbortController();
    const ask = (): void => {
      api
        .familyReady(abort.signal)
        .then((ready) => {
          setAvailable(ready);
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

  return {
    available,
    trip: kept?.trip ?? null,
    viewKey: kept?.viewKey ?? null,
    state: kept ? (kept.homeWaiting ? 'home' : familyState(kept.trip, now)) : null,
    homeWaiting: kept?.homeWaiting ?? false,
    busy,
    failed,
    share: (input) =>
      run(async () => {
        const made = await api.shareFamilyTrip(input);
        setNow(Date.now());
        keep({ ...made, homeWaiting: false });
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
        keep({ ...kept, trip });
      }),
    stop: () =>
      void run(async () => {
        if (!kept) return;
        await api.endFamilyTrip(kept.ownerKey);
        keep(null);
      }),
  };
}
