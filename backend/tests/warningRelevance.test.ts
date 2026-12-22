import { describe, expect, it } from 'vitest';
import {
  bearsOnTrip,
  decidesTrip,
  effectOf,
  readWarning,
  type MarineAlert,
  type Position,
  type WarningRelevance,
  type WarningTrip,
} from '@saagardrishti/shared';

/** Deterministic, SIMULATED warnings in the feed's own shape. None was ever issued. */
const NOW = new Date('2026-12-22T06:00:00Z');
const JAKHAU = { latitude: 23.22, longitude: 68.72 };
const at = (hours: number): string => new Date(NOW.getTime() + hours * 3_600_000).toISOString();

const warning = (over: Partial<MarineAlert>): MarineAlert => ({
  id: 'sim',
  sourceId: 'ndma-sachet',
  kind: 'other',
  severity: 'severe',
  headline: 'SIMULATED warning',
  description: null,
  areas: ['Gujarat'],
  polygon: null,
  centroid: null,
  issuedAt: at(-2),
  effectiveFrom: at(-2),
  expiresAt: at(48),
  issuedBy: 'Gujarat-SDMA',
  sourceUrl: null,
  ...over,
});
const box = (lat: number, lon: number, half: number): Position[] => [
  [lon - half, lat - half],
  [lon + half, lat - half],
  [lon + half, lat + half],
  [lon - half, lat + half],
  [lon - half, lat - half],
];
const TRIP: WarningTrip = { places: [JAKHAU], fromIso: at(0), toIso: at(18), now: NOW };
const FIRE = {
  event: 'Pre Fire Alert',
  issuedBy: 'FSI',
  headline:
    'Very High Forest Fire Risk is likely to occur over forest area near you, in next 7 days.',
};

const MATRIX: Array<[string, Partial<MarineAlert>, WarningRelevance]> = [
  ['state-wide forest fire', FIRE, 'land'],
  ['forest fire at a harbour, by outline', { ...FIRE, polygon: box(23.22, 68.74, 0.05) }, 'access'],
  [
    'forest fire at a harbour, by words',
    { ...FIRE, headline: 'Forest fire near Jakhau harbour. The harbour road is closed.' },
    'access',
  ],
  ['forest fire drawn elsewhere', { ...FIRE, polygon: box(21.1, 70.6, 0.2) }, 'outside_area'],
  ['smoke over the sea', { ...FIRE, headline: 'Smoke over the sea off Kutch' }, 'access'],
  ['smoke, place not said', { ...FIRE, headline: 'Dense smoke and low visibility' }, 'uncertain'],
  ['inland flood', { event: 'Flood', headline: 'River Narmada above danger level' }, 'land'],
  ['coastal flooding', { event: 'Coastal Flood' }, 'marine'],
  ['heat wave', { event: 'Heat Wave', headline: 'Heat wave over coastal Gujarat' }, 'personal'],
  ['cold wave', { event: 'Severe Cold Wave' }, 'personal'],
  ['cyclone', { event: 'Cyclone Warning' }, 'marine'],
  ['high waves', { event: 'High Wave Alert', issuedBy: 'INCOIS' }, 'marine'],
  ['tsunami', { event: 'Tsunami Warning' }, 'marine'],
  ['thunderstorm', { event: 'Thunderstorm with Lightning' }, 'coastal'],
  ['cold day with dense fog', { event: 'Cold Day condition with Dense Fog' }, 'coastal'],
  [
    'fishermen told to stay ashore, under any event',
    { event: 'Pre Fire Alert', headline: 'Fishermen are advised not to venture into the sea' },
    'marine',
  ],
  [
    'fishermen told in the instruction',
    { ...FIRE, instruction: 'Fishermen must not venture into sea' },
    'marine',
  ],
  ['fishermen named in Gujarati', { ...FIRE, mentions: ['fishermen'] }, 'access'],
  ['unknown event', { event: 'Zorb Alert' }, 'uncertain'],
  ['no event read', { event: null }, 'uncertain'],
  ['no event, but a wave warning by kind', { event: null, kind: 'high_wave' }, 'marine'],
  ['no outline', { event: 'High Wave Alert', polygon: null }, 'marine'],
  ['expired', { event: 'High Wave Alert', expiresAt: at(-1) }, 'outside_time'],
  ['not yet in force', { event: 'High Wave Alert', effectiveFrom: at(40) }, 'outside_time'],
  ['dates unreadable', { event: 'High Wave Alert', effectiveFrom: 'x', expiresAt: null }, 'marine'],
];

describe('what an official warning has to do with a trip', () => {
  it.each(MATRIX)('%s', (_name, over, relevance) => {
    const reading = readWarning(warning(over), TRIP);
    expect(reading.relevance).toBe(relevance);
    expect(reading.basis.length).toBeGreaterThan(0);
  });

  it('takes a warning nobody read at full weight', () => {
    expect(decidesTrip(warning(FIRE))).toBe(true);
  });

  it('holds back a go-ahead for what it cannot understand, without a ban', () => {
    const alert = warning({ event: 'Zorb Alert' });
    const read = { ...alert, reading: readWarning(alert, TRIP) };
    expect(effectOf(read)).toBe('withholds');
    expect(bearsOnTrip(read)).toBe(true);
    expect(decidesTrip(read)).toBe(false);
  });

  it('is the same warning, words unchanged', () => {
    const alert = warning(FIRE);
    readWarning(alert, TRIP);
    expect(alert).toEqual(warning(FIRE));
  });

  it('never lets a land warning hide a marine one', () => {
    const both = [warning(FIRE), warning({ id: 'wave', event: 'High Wave Alert' })].map((a) => ({
      ...a,
      reading: readWarning(a, TRIP),
    }));
    expect(both.filter(decidesTrip).map(({ id }) => id)).toEqual(['wave']);
  });
});
