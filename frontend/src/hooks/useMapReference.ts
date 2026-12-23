import {
  DEFAULT_SEARCH_RADIUS_KM,
  type CoastalFeature,
  type GeoPoint,
} from '@saagardrishti/shared';
import { useCallback, useEffect, useState } from 'react';

import * as api from '@/lib/api';

/** What the map is drawn with besides an answer, each read on its own. */
export type MapReference = 'harbours' | 'lines' | 'distances';

/** How often something that could not be read is asked for again, unasked. */
const RETRY_MS = 30_000;

/** After this a list counts as not read, and is asked for again by itself. */
const GIVE_UP_MS = 25_000;

const isAbort = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'AbortError';

const withoutDistances = (features: CoastalFeature[]): CoastalFeature[] =>
  features.some(({ properties }) => properties.distanceKm !== undefined)
    ? features.map(({ properties, ...feature }) => {
        const { distanceKm, ...rest } = properties;
        void distanceKm;
        return { ...feature, properties: rest };
      })
    : features;

/**
 * Harbours, boundary lines, and how far each harbour is.
 *
 * Each failure is kept under its own name, so that the map can say what is
 * missing and one success never hides another failure. One failed try used to
 * leave "Could not be read" over the map until the place changed, without saying
 * what, for a list that was there again a second later.
 */
export function useMapReference(position: GeoPoint | null) {
  const [features, setFeatures] = useState<CoastalFeature[]>([]);
  const [zones, setZones] = useState<api.ZoneGeometry[]>([]);
  const [unread, setUnread] = useState<readonly MapReference[]>([]);
  const [distanceTry, setDistanceTry] = useState(0);

  const mark = useCallback((what: MapReference, failed: boolean) => {
    setUnread((before) =>
      before.includes(what) === failed
        ? before
        : failed
          ? [...before, what]
          : before.filter((item) => item !== what),
    );
  }, []);

  const readHarbours = useCallback(async (): Promise<void> => {
    try {
      setFeatures(await api.listFeatures(AbortSignal.timeout(GIVE_UP_MS)));
      mark('harbours', false);
    } catch {
      mark('harbours', true);
    }
  }, [mark]);
  const readLines = useCallback(async (): Promise<void> => {
    try {
      setZones(await api.listZones(AbortSignal.timeout(GIVE_UP_MS)));
      mark('lines', false);
    } catch {
      mark('lines', true);
    }
  }, [mark]);

  // Distances are put on the harbours, so they wait for them.
  const haveHarbours = features.length > 0;
  useEffect(() => {
    // What failed for the last place says nothing about this one.
    mark('distances', false);
    if (!position) {
      setFeatures(withoutDistances);
      return;
    }
    if (!haveHarbours) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const nearby = await api.listNearbyFeatures(
          { origin: position, radiusKm: DEFAULT_SEARCH_RADIUS_KM },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const distanceById = new Map(
          nearby.map(({ properties }) => [properties.id, properties.distanceKm]),
        );
        setFeatures((previous) =>
          previous.map((feature) => {
            const distanceKm = distanceById.get(feature.properties.id);
            return distanceKm === undefined
              ? feature
              : { ...feature, properties: { ...feature.properties, distanceKm } };
          }),
        );
      } catch (error) {
        if (isAbort(error) || controller.signal.aborted) return;
        // Those still there are from the place before.
        setFeatures(withoutDistances);
        mark('distances', true);
      }
    })();
    return () => controller.abort();
  }, [position, haveHarbours, distanceTry, mark]);

  const retry = useCallback(() => {
    if (unread.includes('harbours')) void readHarbours();
    if (unread.includes('lines')) void readLines();
    if (unread.includes('distances')) setDistanceTry((count) => count + 1);
  }, [unread, readHarbours, readLines]);

  useEffect(() => {
    if (unread.length === 0) return;
    const timer = setInterval(() => {
      if (!document.hidden) retry();
    }, RETRY_MS);
    window.addEventListener('online', retry);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', retry);
    };
  }, [unread, retry]);

  return { features, zones, unread, readHarbours, readLines, retry };
}
