'use client';

import type { GeoPoint } from '@saagardrishti/shared';
import { greatCircleKm } from '@saagardrishti/shared';
import { useEffect, useRef, useState } from 'react';

import * as api from '@/lib/api';
import type { GeolocationStatus } from './useGeolocation';

export type TripMode = 'shore' | 'sea';

/** Maritime zones whose polygons cover water only (the land mask is excluded). */
const SEA_ZONE_KINDS = new Set(['territorial_waters', 'contiguous_zone', 'eez']);

/** Within this distance of a harbour, "at sea" and "at shore" cannot be told apart. */
const HARBOUR_AMBIGUITY_KM = 3;

/** A position this far off is a new place, not the same boat under way. */
const SAME_TRIP_KM = 25;

/**
 * Works out whether the fisherman is at shore (planning a trip) or at sea
 * (on a trip, and may need to get back).
 *
 * Uses only the backend's own geometry: the geofence check says whether the
 * point lies inside India's sea zones, and the nearby-features query says
 * whether it is right beside a harbour. When those disagree or the fix is
 * poor, it returns `null` and the UI asks — a wrong guess here would put the
 * "return to shore" help out of reach of someone who needs it.
 */
export function useTripMode(
  position: GeoPoint | null,
  status: GeolocationStatus,
  lowAccuracy: boolean,
) {
  const [detected, setDetected] = useState<TripMode | null>(null);
  const [chosen, setChosen] = useState<TripMode | null>(null);
  const placeOf = useRef<{ point: GeoPoint; manual: boolean } | null>(null);

  useEffect(() => {
    // A new place, or a new source of one, re-opens the question. A boat
    // under way does not: while the safety watch runs the position moves every
    // few minutes, and the fisherman has already said whether they are at sea.
    const before = placeOf.current;
    const sameTrip =
      before !== null &&
      position !== null &&
      before.manual === (status === 'manual') &&
      greatCircleKm(before.point, position) < SAME_TRIP_KM;
    placeOf.current = position ? { point: position, manual: status === 'manual' } : null;
    if (!sameTrip) setChosen(null);

    if (!position) {
      setDetected(null);
      return;
    }
    // A harbour the user picked from the list is, by definition, ashore.
    if (status === 'manual') {
      setDetected('shore');
      return;
    }
    if (lowAccuracy) {
      setDetected(null);
      return;
    }

    const controller = new AbortController();
    void (async () => {
      try {
        const [report, nearby] = await Promise.all([
          api.checkGeofence(position, controller.signal),
          api.listNearbyFeatures(
            { origin: position, radiusKm: HARBOUR_AMBIGUITY_KM },
            controller.signal,
          ),
        ]);
        const inSeaZone = report.checks.some(
          (check) => check.inside && SEA_ZONE_KINDS.has(check.zone.kind),
        );
        if (!inSeaZone) {
          setDetected('shore');
        } else if (nearby.length === 0) {
          setDetected('sea');
        } else {
          setDetected(null);
        }
      } catch {
        if (!controller.signal.aborted) {
          setDetected(null);
        }
      }
    })();
    return () => controller.abort();
  }, [position, status, lowAccuracy]);

  return { mode: chosen ?? detected, detected, setMode: setChosen };
}
