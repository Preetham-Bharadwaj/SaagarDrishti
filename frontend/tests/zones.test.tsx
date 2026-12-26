import {
  assessTrip,
  levelAsRead,
  rankPfz,
  tripZoneOf,
  type ChatMessage,
  type PfzAdvisory,
  type RiskLevel,
  type TripFacts,
} from '@saagardrishti/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { ChatPanel } from '@/components/ChatPanel';
import { RoutePanel } from '@/components/RoutePanel';
import { TripCards } from '@/components/TripCards';
import type { RoutePlanner } from '@/hooks/useRoutePlanner';
import { uiText } from '@/lib/i18n';

afterEach(cleanup);
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn() as typeof Element.prototype.scrollTo;
});

const t = uiText('en');
const HOUR = 3_600_000;
const boat = { latitude: 12.9, longitude: 74.6 };

/** An advisory published `daysOld` days before the trip it was checked for. */
const advisory = (id: string, daysOld: number): PfzAdvisory => ({
  id,
  advisoryDate: new Date(Date.now() - daysOld * 24 * HOUR).toISOString().slice(0, 10),
  validFrom: null,
  validTo: null,
  checkedFor: {
    from: new Date().toISOString(),
    to: new Date(Date.now() + 6 * HOUR).toISOString(),
  },
  lines: [
    [
      [74.5, 12.9],
      [74.45, 12.95],
    ],
  ],
  nearestPoint: { latitude: 12.9, longitude: 74.5 },
  distanceKm: 11,
  bearingDeg: 270,
  description: null,
  geofenceWarning: null,
  conditions: {
    windowLabel: 'today',
    maxWaveHeightM: 0.8,
    maxWindKmh: 12,
    level: 'low',
    officialWarning: null,
    warningsChecked: true,
  },
});

const cards = (
  zone: PfzAdvisory,
  facts: Partial<TripFacts> = {},
  seaState: RiskLevel | null = 'low',
) =>
  render(
    <TripCards
      zones={rankPfz([zone], boat, [])}
      trip={assessTrip({
        advisory: 'current',
        zone: tripZoneOf(rankPfz([zone], boat, [])[0]!),
        sea: 'low',
        seaComplete: true,
        feedRead: true,
        bulletinRead: true,
        stayAshore: false,
        route: 'candidate_for_comparison',
        ...facts,
      })}
      seaState={seaState}
      canRoute
      selectedPfzId={null}
      onShowOnMap={vi.fn()}
      onCompare={vi.fn()}
    />,
  ).container;

describe('fishing-zone cards', () => {
  it('recommends a current zone whose water was checked', () => {
    expect(cards(advisory('today', 0)).textContent).toContain(t('pfzRecommended'));
    expect(screen.getByRole('button', { name: t('tripShowOnMap') })).toBeTruthy();
  });

  it('recommends nothing while the way there or the bulletin is not known', () => {
    for (const missing of [
      { route: 'insufficient_evidence' },
      { route: 'not_checked' },
      { bulletinRead: false },
    ] as const) {
      const text = cards(advisory('today', 0), missing).textContent;
      expect(text).not.toContain(t('pfzRecommended'));
      // The zone itself stays, to be looked at.
      expect(text).toContain('11 km');
      cleanup();
    }
  });

  it('calls the sea calm only when the waves and the wind were both read', () => {
    const details = (level: RiskLevel, incomplete: boolean): string => {
      cleanup();
      const { textContent } = (() => {
        const container = cards(advisory('today', 0), {}, levelAsRead({ level, incomplete }));
        fireEvent.click(screen.getByRole('button', { name: t('tripDetails') }));
        return container;
      })();
      return textContent ?? '';
    };
    expect(details('low', false)).toContain(`${t('tripSeaState')}:${t('seasCalm')}`);
    expect(details('low', true)).not.toContain(t('seasCalm'));
    expect(details('low', true)).not.toContain(t('tripSeaState'));
    // One of them alone is enough to call it rough.
    expect(details('high', true)).toContain(t('seasRough'));
    expect(levelAsRead(null)).toBeNull();
  });

  it('marks an old zone, does not recommend it and offers no way to it', () => {
    const text = cards(advisory('old', 9)).textContent;
    expect(text).toContain(t('pfzOldBadge'));
    expect(text).not.toContain(t('pfzRecommended'));
    expect(screen.queryByRole('button', { name: t('tripShowOnMap') })).toBeNull();
  });
});

describe('the zone list on the map', () => {
  const list = (pfzUnread: boolean): string => {
    const planner = {
      assessment: null,
      chosen: null,
      trigger: null,
      update: null,
      loading: false,
      problem: null,
      departures: null,
      home: null,
      canPlan: true,
    } as unknown as RoutePlanner;
    const { container } = render(
      <RoutePanel
        rankedPfz={[]}
        pfzUnread={pfzUnread}
        selectedPfzId={null}
        onSelectPfz={vi.fn()}
        planner={planner}
        onNextBest={vi.fn()}
        watching={false}
        onOpenWatch={vi.fn()}
      />,
    );
    // Folded by default, so that the map is in view.
    fireEvent.click(screen.getAllByRole('button')[0]!);
    return container.textContent ?? '';
  };

  it('tells an advisory that could not be read from one with no zones', () => {
    const unread = list(true);
    expect(unread).toContain(t('pfzUnread'));
    expect(unread).not.toContain(t('routeNoZones'));
    cleanup();
    expect(list(false)).toContain(t('routeNoZones'));
  });
});

describe('a question about a place nobody could be sure of', () => {
  it('offers real places, and sends the one that is picked', () => {
    const onSend = vi.fn();
    const asked = {
      id: 'm1',
      sessionId: 's1',
      role: 'assistant',
      content: 'Which place did you mean?',
      createdAt: new Date().toISOString(),
      metadata: {
        clarification: { missing: 'location', question: '', options: ['Kavaratti', 'Minicoy'] },
      },
    } as unknown as ChatMessage;
    render(
      <ChatPanel
        messages={[asked]}
        isSending={false}
        isReady
        error={null}
        onSend={onSend}
        onReturnToShore={vi.fn()}
        location={null}
        locationStatus="idle"
        locationProblem={null}
        lowAccuracy={false}
        accuracyMetres={null}
        manualLabel={null}
        onRequestLocation={vi.fn()}
        onClearLocation={vi.fn()}
        harbours={[]}
        onChooseHarbour={vi.fn()}
        mode={null}
        onModeChange={vi.fn()}
        latestTrip={null}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Minicoy' }));
    expect(onSend).toHaveBeenCalledWith('Minicoy');
    // The standing safety note, once and always in view.
    expect(screen.getAllByText(`⚠ ${t('safetyDisclaimer')}`)).toHaveLength(1);
  });
});
