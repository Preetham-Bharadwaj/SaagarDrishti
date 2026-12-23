/** Other boats near a fishing zone: on the card, in its details, side by side. */
import {
  SIMULATION_LABEL,
  SUPPORTED_LOCALES,
  type PfzAdvisory,
  type ZoneActivity,
  type ZoneSimulation,
} from '@saagardrishti/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TripCards } from '@/components/TripCards';
import { ZoneActivityNote } from '@/components/ZoneActivityNote';
import { ZoneComparison } from '@/components/ZoneComparison';
import { ZoneSimulationView } from '@/components/ZoneSimulationView';
import { uiText } from '@/lib/i18n';
import { ACTIVITY_EN, ACTIVITY_KEYS, ACTIVITY_TRANSLATIONS } from '@/lib/i18nActivity';
import { rankPfz } from '@/lib/pfzRanking';

const simulate = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  simulateZones: simulate,
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
afterEach(cleanup);

const t = uiText('en');
const HERE = { latitude: 13.35, longitude: 74.66 };
const shared = (level: ZoneActivity['level'], over: Partial<ZoneActivity> = {}): ZoneActivity => ({
  level,
  boats: null,
  observedAt: null,
  radiusKm: 10,
  reports: {},
  ...over,
});
const now = (minutesAgo = 5) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const zone = (id: string, km: number, activity?: ZoneActivity, waves = 0.6): PfzAdvisory => ({
  id,
  advisoryDate: new Date().toISOString().slice(0, 10),
  lines: [[[74.5, 13.3 + km / 1000]]] as never,
  nearestPoint: { latitude: 13.3 + km / 1000, longitude: 74.5 },
  distanceKm: km,
  bearingDeg: 270,
  description: null,
  geofenceWarning: null,
  conditions: {
    windowLabel: 'today',
    maxWaveHeightM: waves,
    maxWindKmh: 12,
    level: 'low',
    officialWarning: null,
    warningsChecked: true,
  },
  ...(activity ? { activity } : {}),
});
const TWO = [
  zone('a', 18, shared('higher', { boats: 12, observedAt: now() })),
  zone('b', 21, shared('lower', { boats: 4, observedAt: now() })),
];
const FIXED = 'No one has reported';

const cards = (zones: PfzAdvisory[], way: { zoneId: string; km: number } | null = null) =>
  render(
    <TripCards
      zones={rankPfz(zones, HERE)}
      trip={null}
      seaState={null}
      canRoute
      selectedPfzId={null}
      onShowOnMap={() => undefined}
      onCompare={() => undefined}
      locale="en"
      way={way}
    />,
  );

describe('the card of a zone', () => {
  it('shows the label for fewer boats only where it is earned', () => {
    const { container } = cards(TWO);
    expect(container.textContent?.split(t('tagFewerBoats')).length).toBe(2);
    cleanup();
    const unknown = TWO.map((entry) => ({ ...entry, activity: shared('insufficient') }));
    expect(cards(unknown).container.textContent).not.toContain(t('tagFewerBoats'));
  });

  it('drops the label from an answer left open, whose boats have moved on', () => {
    const old = TWO.map((entry) => ({
      ...entry,
      activity: { ...entry.activity!, observedAt: now(90) },
    }));
    expect(cards(old).container.textContent).not.toContain(t('tagFewerBoats'));
  });
});

describe('what the details say about other boats', () => {
  const note = (activity?: ZoneActivity) =>
    render(
      <ZoneActivityNote zone={rankPfz([zone('a', 18, activity)], HERE)[0]!} t={t} locale="en" />,
    ).container.textContent ?? '';

  it('says what was reported instead of a fixed sentence', () => {
    const text = note(shared('higher', { boats: 12, observedAt: now() }));
    expect(text).toContain('More reported');
    expect(text).toContain('12');
    expect(text).not.toContain(FIXED);
  });

  it('never calls an unknown zone empty', () => {
    for (const activity of [undefined, shared('insufficient'), shared('unavailable')]) {
      expect(note(activity)).not.toMatch(/\b0\b|empty|quiet|no boats/i);
      cleanup();
    }
  });

  it('shows reports as reports, not as boats', () => {
    const text = note(shared('insufficient', { reports: { ROUGH_SEA: 2 } }));
    expect(text).toContain(`${t('catROUGH_SEA')} (2)`);
  });
});

describe('the zones side by side', () => {
  const compare = (zones: PfzAdvisory[], ways: Record<string, number> = {}) =>
    render(
      <ZoneComparison
        zones={rankPfz(zones, HERE)}
        trip={null}
        ways={ways}
        speedKmh={null}
        t={t}
        locale="en"
      />,
    ).container;

  it('gives a time only for a way that was checked', () => {
    const { textContent } = compare(TWO, { b: 21.5 });
    expect(textContent?.split(t('cmpRouteUnchecked')).length).toBe(2);
  });

  it('says unknown, never zero, for what was not read', () => {
    const blank = zone('c', 25);
    blank.conditions = undefined;
    const text = compare([...TWO, blank]).textContent ?? '';
    expect(text).toContain(t('cmpUnknown'));
    expect(text).not.toMatch(/\b0(\.0)? (m|km\/h)\b/);
  });
});

describe('the words', () => {
  it('are there in all ten languages with the same figures', () => {
    const figures = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();
    for (const { code } of SUPPORTED_LOCALES) {
      if (code === 'en') continue;
      for (const key of ACTIVITY_KEYS) {
        const own = ACTIVITY_TRANSLATIONS[code]?.[key];
        expect(own, `${code}.${key}`).toBeTruthy();
        expect(figures(own!), `${code}.${key}`).toBe(figures(ACTIVITY_EN[key]));
      }
    }
  });
});

describe('the demonstration page', () => {
  const simulation: ZoneSimulation = {
    label: SIMULATION_LABEL,
    id: 'comparable',
    title: 'Two alike zones',
    setup: 'Invented.',
    frames: [
      {
        note: 'First.',
        origin: HERE,
        question: 'Where should I go fishing today?',
        answer: 'I would look at zone 1 first.',
        zones: TWO,
        cells: [],
        trip: null,
        selectedId: 'b',
        route: null,
      },
    ],
    checks: [{ text: 'Zone B comes first', ok: true }],
  };

  it('is labelled before, during and after an answer, and when it fails', async () => {
    simulate.mockResolvedValue(simulation);
    render(<ZoneSimulationView />);
    expect(screen.getByRole('status').textContent).toBe('SIMULATION — NOT LIVE MARINE DATA');
    await waitFor(() => screen.getByText('I would look at zone 1 first.'));
    expect(screen.getByRole('status').textContent).toBe(SIMULATION_LABEL);
    simulate.mockRejectedValue(new Error('no'));
    fireEvent.change(screen.getByLabelText('Scenario'), { target: { value: 'privacy' } });
    await waitFor(() => screen.getByRole('alert'));
    expect(screen.getByRole('status').textContent).toBe(SIMULATION_LABEL);
  });
});
