'use client';

import type { GeoPoint, LocationShareStatus } from '@saagardrishti/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

import * as api from '@/lib/api';
import type { UiKey } from '@/lib/i18n';

/** How often a sharing phone refreshes its position while the page is open. */
const REFRESH_MS = 3 * 60_000;

/**
 * Opt-in location sharing for Community Insights.
 *
 * Off unless the person turns it on, and only from the consent dialog's
 * explicit "I agree" — `start` is the only call that sends `consent: true`.
 * Refreshes only while the page is open; the server drops a position that is
 * not refreshed within half an hour, and the whole share at its expiry time,
 * so closing the app can never leave a boat "visible" for long.
 */
export function useLocationSharing(signedIn: boolean) {
  const [status, setStatus] = useState<LocationShareStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiKey | null>(null);
  const sharing = status?.sharing === true;

  // Read the server's view on sign-in, so a share started on another visit
  // shows here and can be stopped.
  useEffect(() => {
    if (!signedIn) {
      setStatus(null);
      return;
    }
    const controller = new AbortController();
    api
      .getSharingStatus(controller.signal)
      .then(setStatus)
      .catch(() => setStatus(null));
    return () => controller.abort();
  }, [signedIn]);

  // End locally at the expiry time, matching the server.
  useEffect(() => {
    if (!sharing || !status?.expiresAt) {
      return;
    }
    const remaining = Date.parse(status.expiresAt) - Date.now();
    const timer = window.setTimeout(
      () => setStatus((current) => (current ? { ...current, sharing: false } : current)),
      Math.max(0, remaining),
    );
    return () => window.clearTimeout(timer);
  }, [sharing, status?.expiresAt]);

  // While sharing, send a fresh GPS fix every few minutes.
  useEffect(() => {
    if (!sharing || typeof navigator === 'undefined' || !navigator.geolocation) {
      return;
    }
    const timer = window.setInterval(() => {
      navigator.geolocation.getCurrentPosition(
        (fix) => {
          api
            .updateSharedPosition(
              { latitude: fix.coords.latitude, longitude: fix.coords.longitude },
              Math.min(10_000, Math.round(fix.coords.accuracy)),
            )
            .then(setStatus)
            .catch((caught: unknown) => {
              // 409: the share ended on the server; reflect that, do not retry.
              if (caught instanceof api.ApiRequestError && caught.status === 409) {
                setStatus((current) => (current ? { ...current, sharing: false } : current));
              }
            });
        },
        () => undefined,
        { enableHighAccuracy: true, maximumAge: 60_000, timeout: 20_000 },
      );
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [sharing]);

  const busyRef = useRef(false);
  const run = useCallback(async (action: () => Promise<void>): Promise<boolean> => {
    if (busyRef.current) {
      return false;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch {
      setError('sharingFailed');
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const start = useCallback(
    (position: GeoPoint, accuracyM: number, durationMinutes: number) =>
      run(async () => {
        setStatus(
          await api.startSharing({
            position,
            accuracyM: Math.min(10_000, Math.round(accuracyM)),
            durationMinutes,
          }),
        );
      }),
    [run],
  );

  const stop = useCallback(
    () =>
      run(async () => {
        await api.stopSharing();
        setStatus((current) => (current ? { ...current, sharing: false } : current));
      }),
    [run],
  );

  return { status, sharing, busy, error, start, stop };
}
