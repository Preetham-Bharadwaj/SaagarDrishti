/** One test for each fault found in the browser audit. */
import type { ChatMessage, CoastalFeature, RouteAssessment } from '@saagardrishti/shared';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChatPanel } from '@/components/ChatPanel';
import { CommunityControls } from '@/components/CommunityControls';
import { Header } from '@/components/Header';
import { LocationDialog, placeLabel } from '@/components/LocationDialog';
import { ViewDirector } from '@/components/map/ViewDirector';
import { optionName } from '@/components/RouteCards';
import { RoutePanel } from '@/components/RoutePanel';
import type { WatchControls } from '@/components/SafetyAlerts';
import { SafetyPanel } from '@/components/SafetyPanel';
import { SeaStatus } from '@/components/SeaStatus';
import { AuthProvider } from '@/hooks/useAuth';
import { useGeolocation, type GeolocationControls } from '@/hooks/useGeolocation';
import { useRoutePlanner, type RoutePlanner } from '@/hooks/useRoutePlanner';
import { uiText } from '@/lib/i18n';
import { isFarFromTrip, tripMoved } from '@/lib/tripPlace';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
const fakeMap = vi.hoisted(() => {
  const heard: Record<string, (() => void)[]> = {};
  let box: HTMLElement | undefined;
  return {
    on: (names: string, run: () => void) =>
      names.split(' ').forEach((name) => (heard[name] ??= []).push(run)),
    off: () => undefined,
    fire: (name: string) => heard[name]?.forEach((run) => run()),
    getContainer: () => (box ??= document.createElement('div')),
    getSize: () => ({ x: 820, y: 700 }),
    fitBounds: vi.fn<(bounds: unknown, options: { paddingTopLeft: [number, number] }) => void>(),
    invalidateSize: () => undefined,
  };
});
vi.mock('react-leaflet', () => ({ useMap: () => fakeMap }));
afterEach(cleanup);

const t = uiText('en');

function renderChat(messages: ChatMessage[], locale = 'en') {
  Element.prototype.scrollIntoView = vi.fn();
  return render(
    <ChatPanel
      messages={messages}
      isSending={false}
      progress={null}
      isReady
      error={null}
      onSend={vi.fn()}
      onReturnToShore={vi.fn()}
      location={null}
      mode="sea"
      latestTrip={null}
      collapsed={false}
      locale={locale}
      restoreDraft={null}
      onDraftRestored={vi.fn()}
      onComposerFocus={vi.fn()}
    />,
  );
}
const CHENNAI = { latitude: 13.1, longitude: 80.3 };
const MANGALURU = { latitude: 12.93, longitude: 74.8 };

describe('when the trip starts somewhere else', () => {
  it('counts a picked harbour at once, and a boat under way never', () => {
    const at = (point: typeof CHENNAI, status: 'gps' | 'manual') => ({
      point,
      status: status === 'gps' ? ('granted' as const) : ('manual' as const),
    });
    expect(tripMoved(null, at(CHENNAI, 'manual'))).toBe(false);
    expect(tripMoved(at(CHENNAI, 'gps'), at(MANGALURU, 'manual'))).toBe(true);
    expect(tripMoved(at(CHENNAI, 'manual'), at(MANGALURU, 'gps'))).toBe(true);
    expect(tripMoved(at(CHENNAI, 'manual'), at(CHENNAI, 'manual'))).toBe(false);
    const further = { ...MANGALURU, longitude: 74.79 };
    expect(tripMoved(at(MANGALURU, 'gps'), at(further, 'gps'))).toBe(false);
    expect(tripMoved(at(CHENNAI, 'gps'), at(MANGALURU, 'gps'))).toBe(true);
  });

  it('knows a kept trip on the other coast', () => {
    const path: [number, number][] = [
      [80.3, 13.1],
      [80.9, 13.6],
    ];
    expect(isFarFromTrip(MANGALURU, path)).toBe(true);
    expect(isFarFromTrip(CHENNAI, path)).toBe(false);
  });
});

const kept = (): { assessment: RouteAssessment } & Record<string, unknown> => ({
  assessment: {
    requestId: 'r1',
    assessedAt: new Date(Date.now() - 3_600_000).toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    mode: 'outbound',
    origin: CHENNAI,
    departure: { id: 'h1', name: 'Chennai Port' },
    options: [
      {
        id: 'o1',
        status: 'candidate_for_comparison',
        destination: { type: 'fishing_zone', id: 'z', name: 'fishing zone 1', point: CHENNAI },
        plan: {
          path: [
            [80.3, 13.1],
            [80.9, 13.6],
          ],
          totalDistanceKm: 103,
        },
        worst: {},
      },
    ],
    selectedId: 'o1',
  } as unknown as RouteAssessment,
  chosenId: 'o1',
  trip: { mode: 'outbound' },
  saved: false,
});

const plannerAt = (position: typeof CHENNAI | null) =>
  renderHook(() =>
    useRoutePlanner({
      geolocation: { position, live: null } as unknown as GeolocationControls,
      fallbackOrigin: null,
      harbours: [] as CoastalFeature[],
      watched: null,
    }),
  ).result;

describe('a trip kept on the phone', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem('saagardrishti.route', JSON.stringify(kept()));
  });

  it('is offered, and drawn only when opened', () => {
    const planner = plannerAt(CHENNAI);
    expect(planner.current.saved).toBe(true);
    expect(planner.current.onMap).toBe(false);
    act(() => planner.current.open());
    expect(planner.current.onMap).toBe(true);
  });

  it('is let go on another coast', () => {
    const planner = plannerAt(MANGALURU);
    expect(planner.current.assessment).toBeNull();
    expect(window.localStorage.getItem('saagardrishti.route')).toBeNull();
  });

  it('says it is a saved trip and from where, without an old zone number', () => {
    const planner = plannerAt(CHENNAI);
    render(
      <RoutePanel
        rankedPfz={[]}
        pfzUnread={false}
        selectedPfzId={null}
        onSelectPfz={vi.fn()}
        planner={planner.current as RoutePlanner}
        onNextBest={vi.fn()}
        watching={false}
        onOpenWatch={vi.fn()}
      />,
    );
    const pill = screen.getByRole('button', { name: /Saved trip from Chennai Port/ });
    expect(pill.textContent).toContain('103 km');
    expect(pill.textContent).not.toContain('Zone 1');
    expect(optionName(planner.current.chosen!, t, true)).toBe(t('routeZoneWord'));
  });

  it('has the harbour picked by hand as the one to come back to', () => {
    const planner = plannerAt(null);
    act(() => planner.current.leaveFrom({ id: 'h2', name: 'New Mangalore Port' }));
    expect(planner.current.home?.name).toBe('New Mangalore Port');
  });
});

describe('a button tapped in another language', () => {
  it('stands in the chat as it was labelled, not in English', () => {
    const asked = { id: '1', role: 'user', content: 'Can I go fishing today?', metadata: {} };
    const { container } = renderChat([asked as unknown as ChatMessage], 'ta');
    const bubble = container.querySelector('[data-role=user]');
    expect(bubble?.textContent).toContain(uiText('ta')('qaGoToday'));
    expect(bubble?.textContent).not.toMatch(/fishing/);
  });
});

describe('what to ask next', () => {
  it('never offers the question that was just answered', () => {
    const turn = (id: string, role: string, content: string, metadata = {}) =>
      ({ id, role, content, metadata, createdAt: new Date().toISOString() }) as ChatMessage;
    renderChat([
      turn('1', 'user', 'take me back to shore'),
      turn('2', 'assistant', 'You could head back.', {
        phase: 6,
        trace: [],
        evidence: [],
        sources: [],
        understanding: { primary: 'RETURN_TO_SHORE' },
      }),
    ]);
    expect(screen.getByText(t('askNext'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: new RegExp(t('qaReturnShore')) })).toBeNull();
  });
});

describe('when the phone refuses its position', () => {
  const dialog = (over: Partial<Parameters<typeof LocationDialog>[0]>) => (
    <LocationDialog
      locale="en"
      harbours={[]}
      status="idle"
      problem={null}
      located={false}
      lowAccuracy={false}
      accuracyMetres={null}
      mode={null}
      onModeChange={vi.fn()}
      onUseGps={vi.fn()}
      onChoose={vi.fn()}
      onClear={vi.fn()}
      onClose={vi.fn()}
      {...over}
    />
  );

  it('says so where the harbours are, and closes only once there is a position', () => {
    const onClose = vi.fn();
    const { rerender } = render(dialog({ onClose }));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('locUseGps')) }));
    rerender(dialog({ onClose, status: 'locating' }));
    rerender(dialog({ onClose, status: 'error', problem: 'denied' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(t('locationDenied'));
    rerender(dialog({ onClose, status: 'locating' }));
    rerender(dialog({ onClose, status: 'granted' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps the harbour that was picked', () => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (_: unknown, fail: (error: unknown) => void) =>
          fail({ code: 1, PERMISSION_DENIED: 1, TIMEOUT: 3 }),
      },
    });
    const { result } = renderHook(() => useGeolocation());
    act(() => result.current.setManualPosition(CHENNAI, 'Chennai Port'));
    act(() => result.current.requestPosition());
    expect(result.current).toMatchObject({
      status: 'manual',
      manualLabel: 'Chennai Port',
      position: CHENNAI,
      problem: 'denied',
    });
    vi.unstubAllGlobals();
  });
});

describe('a report without an account', () => {
  it('says what is needed above the buttons, where it is seen', () => {
    const { container } = render(
      <CommunityControls
        variant="panel"
        signedIn={false}
        position={CHENNAI}
        hasGps
        accuracyMetres={10}
        locale="en"
        onChanged={vi.fn()}
      />,
    );
    const button = screen.getAllByRole('button')[0]!;
    fireEvent.click(button);
    const notice = screen.getByText(new RegExp(t('communityNeedsSignIn').slice(0, 12)));
    expect(notice.compareDocumentPosition(button)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(container.querySelector('a[href="/login"]')).not.toBeNull();
  });
});

describe('the map, when the plan opens over the route just drawn', () => {
  it('is fitted again once the running zoom has ended', () => {
    const props = {
      results: [
        [74.6, 12.85],
        [74.8, 12.93],
      ] as [number, number][],
      focus: null,
      asked: 'route',
      fitRef: { current: null },
    };
    // The opened plan, as it is drawn: measured, and not a number kept here.
    const plan = document.createElement('div');
    plan.setAttribute('data-map-cover', '');
    plan.getBoundingClientRect = () => new DOMRect(12, 12, 336, 400);
    const box = fakeMap.getContainer();
    box.getBoundingClientRect = () => new DOMRect(0, 0, 900, 600);
    const { rerender } = render(<ViewDirector {...props} cover={null} />);
    box.append(plan);
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1);
    fakeMap.fire('zoomanim');
    rerender(<ViewDirector {...props} cover="plan" />);
    // Leaflet would drop it now.
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1);
    fakeMap.fire('moveend');
    expect(fakeMap.fitBounds).toHaveBeenCalledTimes(2);
    const { paddingTopLeft } = fakeMap.fitBounds.mock.calls[1]![1];
    expect(paddingTopLeft[0]).toBeGreaterThan(336);
  });
});

describe('the safety panel', () => {
  it('offers the way back once, also while the watch shows a warning', () => {
    const now = new Date().toISOString();
    const controls = {
      watch: {
        running: true,
        state: 'active',
        checking: false,
        result: {
          monitorId: 'm',
          checkedAt: now,
          location: { setting: 'sea' },
          alerts: [
            {
              id: 'a',
              hazardClass: 'official_warning',
              kind: 'high_wave',
              severity: 'severe',
              code: 'official_warning',
              description: 'TEST warning',
              params: {},
              action: 'follow_issuer',
              distanceKm: null,
              location: {},
              source: { name: 'TEST' },
              evidence: [],
              verified: true,
              acknowledgedAt: null,
              lastCheckedAt: now,
            },
          ],
          limitations: [],
          mapFeatures: [],
        },
      },
      manualLabel: null,
      accuracyMetres: 10,
      locationProblem: null,
      speaking: false,
      onSpeakingChange: vi.fn(),
      onAskWhy: vi.fn(),
      onReturnToShore: vi.fn(),
    } as unknown as WatchControls;
    render(
      <SafetyPanel
        locale="en"
        alerts={[]}
        status="ok"
        checkedAt={now}
        watchOpen
        onWatchOpenChange={vi.fn()}
        onRetry={vi.fn()}
        controls={controls}
        hasOfficialBoundary={false}
        onEmergency={vi.fn()}
      />,
    );
    expect(screen.getAllByRole('button', { name: new RegExp(t('qaReturnShore')) })).toHaveLength(1);
  });
});

describe('the shell', () => {
  it('has no second button for the question in the cards', () => {
    const { container } = render(
      <SeaStatus state="ask" locale="en" onOpenSafety={vi.fn()} watch="stopped" />,
    );
    expect(container.textContent).toBe('');
  });

  it('does not say "watch on" while nothing can be checked', () => {
    const { container, rerender } = render(
      <SeaStatus state="ask" locale="en" onOpenSafety={vi.fn()} watch="location_unavailable" />,
    );
    expect(container.textContent).toBe(t('watchNoLocation'));
    rerender(<SeaStatus state="ask" locale="en" onOpenSafety={vi.fn()} watch="active" />);
    expect(container.textContent).toBe(t('safetyWatchOn'));
  });

  it('never reads out "Warnings: 0", which would sound like all clear', () => {
    render(
      <AuthProvider>
        <Header
          locale="en"
          onLocaleChange={vi.fn()}
          englishOnly={false}
          locationStatus="granted"
          locationLabel="x"
          onOpenLocation={vi.fn()}
          warningCount={0}
          warningCritical={false}
          onOpenWarnings={vi.fn()}
        />
      </AuthProvider>,
    );
    expect(screen.queryByRole('button', { name: /0/ })).toBeNull();
  });

  it('has a place name short enough for a phone header', () => {
    expect(placeLabel(t, 'granted', null, true, [])).toEqual({
      long: t('locYourLocation'),
      short: t('myLocation'),
    });
  });
});
