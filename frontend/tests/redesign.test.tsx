import {
  SUPPORTED_LOCALES,
  type CommunityLayer,
  type MarineAlert,
  type PfzAdvisory,
  type RiskAssessment,
} from '@saagardrishti/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { activeNav, BottomNav } from '@/components/AppShell';
import { CommunityPanel } from '@/components/CommunityPanel';
import { SafetyPanel } from '@/components/SafetyPanel';
import type { WatchControls } from '@/components/SafetyAlerts';
import { seaState } from '@/components/SeaStatus';
import { TripCards } from '@/components/TripCards';
import { uiText } from '@/lib/i18n';
import { REDESIGN_EN, REDESIGN_KEYS, REDESIGN_TRANSLATIONS } from '@/lib/i18nRedesign';
import { rankPfz } from '@/lib/pfzRanking';
import { spotLabel, spotTags, whyText } from '@/lib/spotText';

afterEach(cleanup);

const t = uiText('en');
const HOUR = 3_600_000;
const chennai = { latitude: 13.08, longitude: 80.29 };

/** A current zone east of Chennai; `km` only moves it further out. */
function zone(
  id: string,
  km: number,
  conditions: Partial<NonNullable<PfzAdvisory['conditions']>> | null = {},
): PfzAdvisory {
  const lon = 80.29 + km / 108;
  return {
    id,
    advisoryDate: new Date().toISOString().slice(0, 10),
    validFrom: null,
    validTo: null,
    checkedFor: {
      from: new Date().toISOString(),
      to: new Date(Date.now() + 6 * HOUR).toISOString(),
    },
    lines: [
      [
        [lon, 13.08],
        [lon + 0.01, 13.09],
      ],
    ],
    nearestPoint: { latitude: 13.08, longitude: lon },
    distanceKm: km,
    bearingDeg: 90,
    description: null,
    geofenceWarning: null,
    ...(conditions === null
      ? {}
      : {
          conditions: {
            windowLabel: 'today',
            maxWaveHeightM: 0.9,
            maxWindKmh: 30,
            level: 'low',
            officialWarning: null,
            warningsChecked: true,
            ...conditions,
          },
        }),
  };
}

describe('one wording for a zone in the cards, the map and the reason line', () => {
  // The three zones of the Chennai answer that contradicted itself.
  const ranked = rankPfz(
    [
      zone('a', 113, { maxWaveHeightM: 1.1, maxWindKmh: 37 }),
      zone('b', 102, { maxWaveHeightM: 0.9, maxWindKmh: 32 }),
      zone('c', 111, { maxWaveHeightM: 0.9, maxWindKmh: 29, warningsChecked: false }),
    ],
    chennai,
    [],
  );

  it('numbers the nearest zone first and calls only that one nearest', () => {
    expect(ranked[0]?.advisory.id).toBe('b');
    expect(ranked.filter((entry) => entry.nearest).map((entry) => entry.advisory.id)).toEqual([
      'b',
    ]);
    expect(spotLabel(ranked[0]!, t)).toMatch(/^Zone 1 · 10[12] km$/);
  });

  it('never calls a zone quieter or less busy without community reports', () => {
    for (const entry of ranked) {
      const words = [whyText(entry, t), ...spotTags(entry).map((tag) => t(tag.key))].join(' ');
      expect(words).not.toMatch(/quiet|busy|crowd|fewer reported boats/i);
    }
  });

  it('says a zone with figures but no warnings check was partly read, not unchecked', () => {
    const partial = ranked.find((entry) => entry.advisory.id === 'c')!;
    expect(partial.check).toBe('partial');
    render(
      <TripCards
        zones={ranked}
        seaState={null}
        canRoute
        selectedPfzId={null}
        onShowOnMap={vi.fn()}
        onCompare={vi.fn()}
      />,
    );
    expect(screen.getAllByText(t('spotWarningsUnread')).length).toBe(1);
    expect(document.body.textContent).not.toContain(t('pfzWhyUnchecked'));
  });

  it('shows the same distance on the card as on the map label', () => {
    const { container } = render(
      <TripCards
        zones={ranked}
        seaState={null}
        canRoute
        selectedPfzId={null}
        onShowOnMap={vi.fn()}
        onCompare={vi.fn()}
      />,
    );
    for (const entry of ranked) {
      expect(container.textContent).toContain(`${entry.distanceKm!.toFixed(0)} km`);
    }
  });

  it('gives the hours of the checked way by sea only, and keeps crowding unknown', () => {
    const cards = (way: { zoneId: string; km: number } | null) => (
      <TripCards
        zones={ranked}
        seaState={null}
        canRoute
        selectedPfzId={null}
        onShowOnMap={vi.fn()}
        onCompare={vi.fn()}
        way={way}
      />
    );
    const { rerender } = render(cards(null));
    fireEvent.click(screen.getAllByRole('button', { name: t('tripDetails') })[0]!);
    const text = () => document.body.textContent ?? '';
    expect(text()).toContain(t('spotsCrowdUnknown'));
    expect(text()).not.toMatch(/there and back|each way/);
    // A way to another zone says nothing about this one.
    rerender(cards({ zoneId: ranked[1]!.advisory.id, km: 60 }));
    expect(text()).not.toMatch(/there and back|each way/);
    rerender(cards({ zoneId: ranked[0]!.advisory.id, km: 60 }));
    expect(text()).toContain(t('spotTripAssumed'));
    expect(text()).toMatch(/4 (hours|h).* there and back/);
  });

  it('recommends nothing when no zone was read at all', () => {
    const unread = rankPfz([zone('x', 40, null), zone('y', 50, null)], chennai, []);
    expect(unread.some((entry) => entry.recommended)).toBe(false);
    expect(unread.every((entry) => spotTags(entry).some((tag) => tag.key === 'tagMoreInfo'))).toBe(
      true,
    );
  });
});

describe('the sea indicator', () => {
  const risk = (level: RiskAssessment['level'], incomplete = false): RiskAssessment => ({
    level,
    score: 0,
    factors: [],
    advice: '',
    incomplete,
  });
  const base = {
    official: 'checked' as const,
    nearbyAlerts: [] as MarineAlert[],
    watchAlerts: null,
    checking: false,
  };
  const severe = { severity: 'severe', headline: 'Cyclone', issuedBy: 'IMD' } as MarineAlert;

  it('is favourable only when the reading is low, complete and the feed was read', () => {
    expect(seaState({ ...base, risk: risk('low'), feed: 'ok' })).toBe('good');
    expect(seaState({ ...base, risk: risk('low', true), feed: 'ok' })).toBe('partial');
    expect(seaState({ ...base, risk: risk('low'), feed: 'unavailable' })).toBe('partial');
    expect(seaState({ ...base, risk: risk('low'), feed: 'partial' })).toBe('partial');
  });

  it('is not favourable over an answer that could not read the sea bulletin', () => {
    for (const official of ['partial', 'unavailable', null] as const) {
      expect(seaState({ ...base, official, risk: risk('low'), feed: 'ok' })).toBe('partial');
    }
  });

  it('never reads an unread feed as all clear', () => {
    expect(seaState({ ...base, risk: null, feed: 'unavailable' })).toBe('unread');
  });

  it('puts a severe warning here above any reading', () => {
    expect(seaState({ ...base, nearbyAlerts: [severe], risk: risk('low'), feed: 'ok' })).toBe(
      'danger',
    );
    expect(seaState({ ...base, risk: risk('high'), feed: 'ok' })).toBe('danger');
  });
});

describe('phone navigation', () => {
  it('lights Map when the sheet is folded and the panel otherwise', () => {
    expect(activeNav('community', 'collapsed')).toBe('map');
    expect(activeNav('community', 'half')).toBe('community');
  });

  it('has four working destinations', () => {
    const onSelect = vi.fn();
    render(<BottomNav locale="en" active="map" onSelect={onSelect} safetyBadge={null} />);
    for (const key of ['navAsk', 'navMap', 'navCommunity', 'navSafety'] as const) {
      fireEvent.click(screen.getByRole('button', { name: t(key) }));
    }
    expect(onSelect.mock.calls.map(([target]) => target)).toEqual([
      'ask',
      'map',
      'community',
      'safety',
    ]);
  });
});

const watchControls = {
  watch: {
    running: false,
    state: 'stopped',
    result: null,
    checking: false,
    failed: false,
    start: vi.fn(),
    stop: vi.fn(),
    checkNow: vi.fn(),
    acknowledge: vi.fn(),
  },
  manualLabel: null,
  accuracyMetres: null,
  locationProblem: null,
  speaking: false,
  onSpeakingChange: vi.fn(),
  onAskWhy: vi.fn(),
  onReturnToShore: vi.fn(),
} satisfies WatchControls;

describe('the Safety panel', () => {
  const panel = (props: Partial<Parameters<typeof SafetyPanel>[0]> = {}) =>
    render(
      <SafetyPanel
        locale="en"
        alerts={[]}
        status="ok"
        checkedAt={null}
        watchOpen={false}
        onWatchOpenChange={vi.fn()}
        onRetry={vi.fn()}
        controls={watchControls}
        hasOfficialBoundary={false}
        onEmergency={vi.fn()}
        {...props}
      />,
    ).container.textContent ?? '';

  it('shows a severe warning in full, not behind a fold', () => {
    const text = panel({
      alerts: [
        {
          id: 'w',
          kind: 'cyclone',
          severity: 'severe',
          headline: 'Deep depression over the Bay',
          description: null,
          areas: [],
          issuedBy: 'IMD',
          issuedAt: null,
          effectiveFrom: null,
          expiresAt: null,
          polygon: null,
          centroid: null,
          sourceId: 'imd',
          sourceUrl: null,
        },
      ],
    });
    expect(text).toContain('Deep depression over the Bay');
  });

  it('says plainly when warnings could not be read', () => {
    expect(panel({ status: 'unavailable' })).toContain(t('alertsUnavailable'));
  });

  it('says the international boundary is not covered unless an official line is loaded', () => {
    expect(panel()).toContain(t('safetyNoBoundary'));
    cleanup();
    expect(panel({ hasOfficialBoundary: true })).not.toContain(t('safetyNoBoundary'));
  });

  it('keeps emergency help one tap away', () => {
    const onEmergency = vi.fn();
    panel({ onEmergency });
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('safetyEmergency')) }));
    expect(onEmergency).toHaveBeenCalled();
  });
});

describe('the Community panel', () => {
  const panel = (props: Partial<Parameters<typeof CommunityPanel>[0]> = {}) =>
    render(
      <CommunityPanel
        locale="en"
        community={null}
        failed={false}
        hasPlace
        signedIn={false}
        position={chennai}
        hasGps={false}
        accuracyMetres={null}
        onChanged={vi.fn()}
        onWithdrawReport={vi.fn()}
        {...props}
      />,
    ).container.textContent ?? '';
  const empty: CommunityLayer = { reports: [], activity: [], evidence: null };

  it('never words no shared boats as an empty sea', () => {
    expect(panel({ community: empty })).toContain(t('commBoatsNone'));
  });

  it('keeps a failed read apart from no reports', () => {
    const text = panel({ failed: true });
    expect(text).toContain(t('commUnread'));
    expect(text).not.toContain(t('commNoReports'));
  });

  it('asks for sign-in before any report or sharing, and opens no form', () => {
    panel({ community: empty });
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('commReportCatch')) }));
    expect(document.body.textContent).toContain(t('communityNeedsSignIn'));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: new RegExp(t('shareLocation')) }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('every new screen string in all ten languages', () => {
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  it.each(SUPPORTED_LOCALES.filter(({ code }) => code !== 'en').map(({ code }) => code))(
    '%s has every key with the same placeholders',
    (code) => {
      const table = REDESIGN_TRANSLATIONS[code] ?? {};
      for (const key of REDESIGN_KEYS) {
        const text = table[key];
        expect(text, `${code}.${key}`).toBeTruthy();
        expect(placeholders(text!), `${code}.${key}`).toEqual(placeholders(REDESIGN_EN[key]));
      }
    },
  );
});
