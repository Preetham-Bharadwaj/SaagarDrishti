/** A trip as the phone keeps it: simulated, and dated from the clock of the test. */
import type { MarineAlert } from '@saagardrishti/shared';

import type { OfflineTrip } from '@/lib/offlineTrip';
import type { Held } from '@/hooks/useRoutePlanner';
const HOUR = 3_600_000;
export const MALPE = { latitude: 13.35, longitude: 74.7 };
export const at = (hours: number): string => new Date(Date.now() + hours * HOUR).toISOString();
export const savedWarning = (): MarineAlert =>
  ({
    id: 'w',
    kind: 'high_wave',
    severity: 'severe',
    headline: 'High waves off Karnataka',
    description: null,
    areas: ['Karnataka'],
    issuedBy: 'INCOIS',
    issuedAt: at(-3),
    effectiveFrom: null,
    expiresAt: at(9),
    polygon: null,
    centroid: null,
    sourceId: 'ndma-sachet',
    sourceUrl: null,
  }) as unknown as MarineAlert;
export const saved = (over: Partial<OfflineTrip<Held>> = {}): OfflineTrip<Held> =>
  ({
    v: 1,
    owner: 'guest',
    savedAt: at(-1),
    held: {
      assessment: {
        requestId: 'r',
        assessedAt: at(-1),
        expiresAt: at(-0.5),
        departAt: at(-1),
        mode: 'outbound',
        origin: MALPE,
        departure: { id: 'malpe', name: 'Malpe Fishing Harbour' },
        speed: { kmh: 15, assumed: true },
        options: [
          {
            id: 'a',
            destination: {
              type: 'fishing_zone',
              id: 'z1',
              name: 'fishing zone 1',
              state: null,
              point: { latitude: 13.3, longitude: 74.4 },
              straightLineKm: 32,
              home: false,
            },
            strategy: 'shortest',
            status: 'candidate_for_comparison',
            plan: {
              path: [
                [74.7, 13.35],
                [74.4, 13.3],
              ],
              totalDistanceKm: 34,
              estimatedHours: 2.25,
              assumedSpeedKmh: 15,
              avoided: [],
            },
            reasons: [],
            limitations: [],
            samples: [],
            coverage: 1,
            worst: { level: 'low', waveM: 0.8, swellM: null, windKmh: 12, gustKmh: null },
            exposure: null,
            warnings: [],
          },
        ],
        selectedId: 'a',
        selection: { code: 'only_option', params: {} },
        limitations: [],
        sources: [],
        datasets: [],
      },
      chosenId: 'a',
      trip: { mode: 'outbound', origin: MALPE },
      saved: true,
    },
    harbour: {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [74.7, 13.35] },
      properties: {
        id: 'malpe',
        name: 'Malpe Fishing Harbour',
        state: 'Karnataka',
        kind: 'fishing_harbour',
      },
    },
    zone: null,
    forecast: { readAt: at(-1), at: MALPE, hours: [] },
    warnings: { status: 'checked', checkedAt: at(-1), list: [savedWarning()] },
    boundaries: [],
    sources: [],
    ...over,
  }) as unknown as OfflineTrip<Held>;
