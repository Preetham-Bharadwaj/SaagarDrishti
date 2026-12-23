'use client';

import {
  greatCircleKm,
  type AlertFeedReport,
  type CoastalFeature,
  type MarineAlert,
  type PfzAdvisory,
} from '@saagardrishti/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

import * as api from '@/lib/api';
import { keepAppReady } from '@/lib/offlineApp';
import {
  packTrip,
  readTrip,
  removeTrip,
  storeTrip,
  tripOwner,
  type OfflineTrip,
} from '@/lib/offlineTrip';
import type { Held, RoutePlanner } from './useRoutePlanner';

/** A trip that began this near a harbour began from it. */
const HARBOUR_KM = 3;

/**
 * The one trip kept on this phone for use without internet: saving it, showing it again
 * and taking it away. The route planner holds what is shown; this holds what is kept.
 */
export function useOfflineTrip({
  planner,
  features,
  zones,
  advisories,
  warnings,
  account,
}: {
  planner: RoutePlanner;
  features: CoastalFeature[];
  zones: api.ZoneGeometry[];
  advisories: PfzAdvisory[];
  /** The warnings on screen, for when they cannot be read again for the trip. */
  warnings: { list: MarineAlert[]; feed: Pick<AlertFeedReport, 'status' | 'checkedAt'> };
  /** Changes when somebody signs in or out. */
  account: string | null;
}) {
  const [pack, setPack] = useState<OfflineTrip<Held> | null>(null);
  const [saving, setSaving] = useState(false);
  const [trouble, setTrouble] = useState<'no_room' | 'app_not_ready' | null>(null);
  const { keep, restore, clear, kept, onMap } = planner;

  const latest = useRef({ features, zones, advisories, warnings });
  useEffect(() => {
    latest.current = { features, zones, advisories, warnings };
  });

  // Read after mounting, so that server and client markup match. Another account's trip
  // is not this one's: the route on screen goes as well when the account changes.
  const owner = useRef<string | null>(null);
  useEffect(() => {
    const now = tripOwner();
    const changed = owner.current !== null && owner.current !== now;
    owner.current = now;
    setPack(readTrip<Held>());
    setTrouble(null);
    if (changed) clear();
  }, [account, clear]);

  const save = useCallback(async (): Promise<void> => {
    const held = keep();
    const option = held?.assessment.options.find(({ id }) => id === held.chosenId);
    if (!held || !option?.plan) return;
    const { origin, departure } = held.assessment;
    setSaving(true);
    setTrouble(null);
    // Each is read once more for this trip. One that fails is kept as "not read".
    const [forecast, near] = await Promise.all([
      api.getForecast(option.destination.point, 2).catch(() => null),
      api.listAlertsNear(origin, 250).catch(() => null),
    ]);
    const {
      features: harbours,
      zones: lines,
      advisories: listed,
      warnings: shown,
    } = latest.current;
    const harbour =
      harbours.find(({ properties }) => properties.id === departure?.id) ??
      harbours
        .map((feature) => {
          const [longitude, latitude] = feature.geometry.coordinates;
          return { feature, km: greatCircleKm(origin, { latitude, longitude }) };
        })
        .filter(({ km }) => km <= HARBOUR_KM)
        .sort((a, b) => a.km - b.km)[0]?.feature ??
      null;
    const next = packTrip({
      held,
      harbour,
      zone: listed.find(({ id }) => id === option.destination.id) ?? null,
      forecast,
      alerts: near?.alerts ?? shown.list,
      feed: near?.feed ?? shown.feed,
      zones: lines,
    });
    if (!storeTrip(next)) {
      setTrouble('no_room');
      setSaving(false);
      return;
    }
    setPack(next);
    // Only a phone that also has the app itself may be told that this opens offline.
    const ready = await keepAppReady();
    setTrouble(ready ? null : 'app_not_ready');
    setSaving(false);
  }, [keep]);

  const open = useCallback((): boolean => {
    // Its day may have passed while the page stood open.
    const trip = readTrip<Held>();
    setPack(trip);
    if (!trip) return false;
    restore(trip.held);
    return true;
  }, [restore]);

  const remove = useCallback(() => {
    removeTrip();
    setPack(null);
    setTrouble(null);
    if (kept) clear();
  }, [clear, kept]);

  return { pack, saving, trouble, save, open, remove, isOpen: pack !== null && kept && onMap };
}
