import type { SafetyCheckResult } from '@saagardrishti/shared';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SafetyWatchDetails } from '@/components/SafetyWatchPanel';
import type { WatchControls } from '@/components/SafetyAlerts';
import type { GeolocationControls } from '@/hooks/useGeolocation';
import { useSafetyMonitor } from '@/hooks/useSafetyMonitor';
import * as api from '@/lib/api';
import { uiText } from '@/lib/i18n';

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  checkSafety: vi.fn(),
  stopSafetyWatch: vi.fn(async () => undefined),
}));

const t = uiText('en');

/** Simulated GPS: test data, never a real position. */
const gps = () => {
  const fix = {
    point: { latitude: 12.9, longitude: 74.6 },
    at: new Date().toISOString(),
    accuracyM: 10,
    headingDeg: null,
    speedKmh: null,
  };
  return {
    status: 'granted',
    position: fix.point,
    live: fix,
    watchProblem: null,
    startWatching: vi.fn(),
    stopWatching: vi.fn(),
    freshFix: vi.fn(async () => fix),
  };
};

const checked = (over: object = {}) =>
  ({
    monitorId: 'watch-1',
    checkedAt: new Date().toISOString(),
    nextCheckSeconds: 45,
    assessment: { status: 'none_found', level: 'low', missing: [] },
    location: { status: 'ok', setting: 'sea', accuracyM: 10, ageSeconds: 1 },
    alerts: [],
    ended: [],
    geofence: [],
    forecast: null,
    sources: [],
    mapFeatures: [],
    limitations: [],
    ...over,
  }) as unknown as SafetyCheckResult;

const monitor = (geo: ReturnType<typeof gps>) =>
  renderHook(() =>
    useSafetyMonitor({
      geolocation: geo as unknown as GeolocationControls,
      mode: 'sea',
      destination: null,
      route: null,
      onNews: vi.fn(),
    }),
  );

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));

beforeEach(() => {
  vi.mocked(api.checkSafety).mockReset().mockResolvedValue(checked());
  vi.mocked(api.stopSafetyWatch).mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the safety watch', () => {
  it('reads no position and asks nothing until it is started', async () => {
    const geo = gps();
    const { result } = monitor(geo);
    await settle();
    expect(result.current.state).toBe('stopped');
    expect(geo.startWatching).not.toHaveBeenCalled();
    expect(api.checkSafety).not.toHaveBeenCalled();
  });

  it('stops the GPS and tells the server as soon as it is stopped', async () => {
    const geo = gps();
    const { result } = monitor(geo);
    act(() => result.current.start());
    await settle();
    expect(geo.startWatching).toHaveBeenCalledTimes(1);
    expect(result.current.state).toBe('active');

    act(() => result.current.stop());
    expect(geo.stopWatching).toHaveBeenCalled();
    expect(result.current.state).toBe('stopped');
    expect(api.stopSafetyWatch).toHaveBeenCalledWith('watch-1');
    const asked = vi.mocked(api.checkSafety).mock.calls.length;
    await settle();
    expect(api.checkSafety).toHaveBeenCalledTimes(asked);
  });

  it('stops the GPS when the page goes away', async () => {
    const geo = gps();
    const { result, unmount } = monitor(geo);
    act(() => result.current.start());
    await settle();
    unmount();
    expect(geo.stopWatching).toHaveBeenCalled();
  });

  it('says it is offline rather than that nothing was found', async () => {
    const geo = gps();
    const { result } = monitor(geo);
    act(() => result.current.start());
    await settle();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event('offline')));
    expect(result.current.state).toBe('offline');
  });

  it('does not stay "active" when the server cannot be reached', async () => {
    vi.mocked(api.checkSafety).mockRejectedValue(new Error('network'));
    const { result } = monitor(gps());
    act(() => result.current.start());
    await settle();
    expect(result.current.failed).toBe(true);
    expect(result.current.state).not.toBe('active');
  });
});

describe('the watch panel', () => {
  const panel = (over: object) => {
    const watch = {
      running: false,
      state: 'stopped',
      result: null,
      checking: false,
      failed: false,
      start: vi.fn(),
      stop: vi.fn(),
      checkNow: vi.fn(),
      acknowledge: vi.fn(),
      ...over,
    };
    const controls = {
      watch,
      manualLabel: null,
      accuracyMetres: 10,
      locationProblem: null,
      speaking: false,
      onSpeakingChange: vi.fn(),
      onAskWhy: vi.fn(),
      onReturnToShore: vi.fn(),
    } as unknown as WatchControls;
    const { container } = render(
      <SafetyWatchDetails controls={controls} onClose={vi.fn()} locale="en" />,
    );
    return { watch, text: container.textContent ?? '' };
  };

  it('says what it does with the position before the button that starts it', () => {
    const { watch, text } = panel({});
    expect(text.indexOf(t('watchConsent'))).toBeGreaterThanOrEqual(0);
    expect(text.indexOf(t('watchConsent'))).toBeLessThan(text.lastIndexOf(t('watchStart')));
    expect(watch.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t('watchStart') }));
    expect(watch.start).toHaveBeenCalledTimes(1);
  });

  it('never calls the sea safe, and lists what could not be checked', () => {
    const { text } = panel({
      running: true,
      state: 'active',
      result: checked({ limitations: ['no_lightning_feed'] }),
    });
    expect(text).toContain(t('watchGaps'));
    expect(text).not.toMatch(/\bis safe\b|\ball clear\b/i);
  });
});
