'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import * as api from '@/lib/api';
import { onReach } from '@/lib/reach';

/**
 * How the phone and the server stand. `device_offline` is the phone's own network;
 * `server_down` is a phone with a network over which nothing of ours answers. One
 * source that fails (INCOIS, IMD) is neither: its own answer says so.
 */
export type Link = 'online' | 'weak' | 'device_offline' | 'server_down';

/** Waits between tries while nothing answers. The last one repeats. */
export const RETRY_AFTER_MS = [5_000, 10_000, 20_000, 40_000, 60_000] as const;
/** Slower than this for the smallest question there is: a weak signal. */
const SLOW_MS = 3_000;
const PROBE_TIMEOUT_MS = 10_000;
/** While all is well this is enough to notice that it no longer is. */
const HEARTBEAT_MS = 120_000;
const WEAK_AGAIN_MS = 30_000;
/** A network that comes and goes must settle before it is believed. */
const SETTLE_MS = 1_000;
/** However often it comes back, everything is read again at most this often. */
export const REFRESH_EVERY_MS = 15_000;
/** How long "connected again" stays on screen. */
const BACK_SHOWN_MS = 8_000;

const deviceOffline = (): boolean => typeof navigator !== 'undefined' && !navigator.onLine;

function slowNetwork(): boolean {
  const { connection } = navigator as Navigator & { connection?: { effectiveType?: string } };
  return /2g$/.test(connection?.effectiveType ?? '');
}

/**
 * Watches the connection and says when it is back. `onReturn` is called only after
 * the server itself has answered, never because the phone says it is online.
 */
export function useConnection(onReturn: () => void) {
  const [link, setLink] = useState<Link>('online');
  const [justBack, setJustBack] = useState(false);
  /** When the connection was lost; null while there is one. */
  const [lostSince, setLostSince] = useState<number | null>(null);

  const back = useRef(onReturn);
  useEffect(() => {
    back.current = onReturn;
  });
  const lost = useRef(false);
  const failures = useRef(0);
  const probing = useRef<AbortController | null>(null);
  const timer = useRef<number | null>(null);
  const refreshTimer = useRef<number | null>(null);
  const shownTimer = useRef<number | null>(null);
  const lastRefresh = useRef(0);
  const probeRef = useRef<() => Promise<void>>(async () => undefined);

  const after = useCallback((ms: number) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      // A phone in a pocket saves its battery. It is asked when it is looked at again.
      if (!document.hidden) void probeRef.current();
    }, ms);
  }, []);

  const refresh = useCallback(() => {
    if (refreshTimer.current !== null) return;
    const wait = Math.max(0, lastRefresh.current + REFRESH_EVERY_MS - Date.now());
    const go = (): void => {
      refreshTimer.current = null;
      if (lost.current) return;
      lastRefresh.current = Date.now();
      setJustBack(true);
      if (shownTimer.current !== null) window.clearTimeout(shownTimer.current);
      shownTimer.current = window.setTimeout(() => setJustBack(false), BACK_SHOWN_MS);
      back.current();
    };
    if (wait === 0) go();
    else refreshTimer.current = window.setTimeout(go, wait);
  }, []);

  const found = useCallback(
    (slow = false) => {
      failures.current = 0;
      const weak = slow || slowNetwork();
      setLink(weak ? 'weak' : 'online');
      setLostSince(null);
      after(weak ? WEAK_AGAIN_MS : HEARTBEAT_MS);
      if (!lost.current) return;
      lost.current = false;
      refresh();
    },
    [after, refresh],
  );

  const lose = useCallback(() => {
    if (!lost.current) setLostSince(Date.now());
    lost.current = true;
    setJustBack(false);
    setLink(deviceOffline() ? 'device_offline' : 'server_down');
    const step = Math.min(failures.current, RETRY_AFTER_MS.length - 1);
    failures.current += 1;
    after(RETRY_AFTER_MS[step] as number);
  }, [after]);

  const probe = useCallback(async (): Promise<void> => {
    if (probing.current) return;
    if (deviceOffline()) {
      lose();
      return;
    }
    const controller = new AbortController();
    probing.current = controller;
    const started = Date.now();
    const limit = window.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      await api.getHealth(controller.signal);
      if (probing.current === controller) found(Date.now() - started >= SLOW_MS);
    } catch {
      if (probing.current === controller) lose();
    } finally {
      window.clearTimeout(limit);
      if (probing.current === controller) probing.current = null;
    }
  }, [found, lose]);
  useEffect(() => {
    probeRef.current = probe;
  }, [probe]);

  useEffect(() => {
    // One request that fails may be bad luck: the server itself is asked.
    const stop = onReach((reached) => {
      if (!reached && !lost.current && !probing.current) after(0);
    });
    const gone = (): void => {
      probing.current?.abort();
      probing.current = null;
      failures.current = 0;
      lose();
    };
    const joined = (): void => {
      failures.current = 0;
      after(SETTLE_MS);
    };
    const looked = (): void => {
      if (!document.hidden && timer.current === null) after(0);
    };
    window.addEventListener('offline', gone);
    window.addEventListener('online', joined);
    document.addEventListener('visibilitychange', looked);
    return () => {
      stop();
      window.removeEventListener('offline', gone);
      window.removeEventListener('online', joined);
      document.removeEventListener('visibilitychange', looked);
      probing.current?.abort();
      probing.current = null;
      for (const held of [timer, refreshTimer, shownTimer]) {
        if (held.current !== null) window.clearTimeout(held.current);
        held.current = null;
      }
    };
  }, [after, lose]);

  const tryNow = useCallback(() => {
    failures.current = 0;
    void probeRef.current();
  }, []);

  return { link, lost: lostSince !== null, lostSince, justBack, lose, found, tryNow };
}
