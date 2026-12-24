/** The connection, and the page while there is none. The network here is a stand-in. */
import { dangerAsked, dangerGuide } from '@saagardrishti/shared';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomePage from '@/app/page';
import { SavedTripCard } from '@/components/SavedTripCard';
import { AuthProvider } from '@/hooks/useAuth';
import { REFRESH_EVERY_MS, RETRY_AFTER_MS, useConnection } from '@/hooks/useConnection';
import type { Held } from '@/hooks/useRoutePlanner';
import * as api from '@/lib/api';
import { uiText } from '@/lib/i18n';
import { TRIP_KEY, type OfflineTrip } from '@/lib/offlineTrip';
import { at, saved, savedWarning } from './savedTripFixture';

vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

const t = uiText('en');
let phoneOnline = true;
const network = (online: boolean): void => {
  phoneOnline = online;
  window.dispatchEvent(new Event(online ? 'online' : 'offline'));
};

beforeEach(() => {
  phoneOnline = true;
  window.localStorage.clear();
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => phoneOnline);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the connection', () => {
  const start = () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-23T02:00:00Z') });
    const health = vi.spyOn(api, 'getHealth').mockResolvedValue({ status: 'ok' } as never);
    const onReturn = vi.fn();
    const { result, unmount } = renderHook(() => useConnection(onReturn));
    const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    return { health, onReturn, result, unmount, wait };
  };

  it('tells a phone without a network from a server that does not answer', async () => {
    const { health, result, wait } = start();
    act(() => network(false));
    expect(result.current.link).toBe('device_offline');
    health.mockRejectedValue(new TypeError('no answer'));
    act(() => network(true));
    await wait(1_000);
    expect(result.current.link).toBe('server_down');
    expect(result.current.lost).toBe(true);
  });

  it('is back only once the server has answered, not when the phone says so', async () => {
    const { health, onReturn, result, wait } = start();
    act(() => network(false));
    health.mockRejectedValue(new TypeError('no answer'));
    act(() => network(true));
    await wait(1_000);
    expect(onReturn).not.toHaveBeenCalled();
    health.mockResolvedValue({ status: 'ok' } as never);
    await wait(RETRY_AFTER_MS[0]);
    expect(result.current.link).toBe('online');
    expect(result.current.justBack).toBe(true);
    expect(onReturn).toHaveBeenCalledTimes(1);
  });

  it('asks less and less often while nothing answers', async () => {
    const { health, wait } = start();
    health.mockRejectedValue(new TypeError('no answer'));
    act(() => network(false));
    act(() => network(true));
    await wait(1_000);
    const first = health.mock.calls.length;
    await wait(10 * 60_000);
    expect(health.mock.calls.length - first).toBeLessThanOrEqual(13);
  });

  it('does not read everything again each time a poor network comes and goes', async () => {
    const { onReturn, health, wait } = start();
    for (let turn = 0; turn < 10; turn += 1) {
      act(() => network(false));
      await wait(200);
      act(() => network(true));
      await wait(1_100);
    }
    expect(onReturn.mock.calls.length).toBeLessThanOrEqual(1);
    expect(health.mock.calls.length).toBeLessThanOrEqual(10);
    await wait(REFRESH_EVERY_MS);
    expect(onReturn.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('stops asking once the page is gone', async () => {
    const { health, unmount, wait } = start();
    act(() => network(false));
    unmount();
    phoneOnline = true;
    await wait(5 * 60_000);
    expect(health).not.toHaveBeenCalled();
  });
});

describe('the saved trip', () => {
  const show = (trip: OfflineTrip<Held>) =>
    render(<SavedTripCard trip={trip} onRemove={vi.fn()} locale="en" t={t} />).container;

  it('puts the warnings before everything else, with when they were read', () => {
    const text = show(saved()).textContent ?? '';
    expect(text.indexOf('High waves off Karnataka')).toBeLessThan(text.indexOf('34 km'));
    expect(text).toContain(t('offForecastOver'));
    expect(text).toContain(t('offRoute'));
  });

  it('never turns warnings that were not read into none', () => {
    const text =
      show(saved({ warnings: { status: 'unavailable', checkedAt: null, list: [] } })).textContent ??
      '';
    expect(text).toContain(t('offWarnUnread'));
    expect(text).not.toContain(t('offWarnNone'));
  });

  it('says when a warning has ended and when the zone advice is too old', () => {
    const text =
      show(
        saved({
          warnings: {
            status: 'checked',
            checkedAt: at(-20),
            list: [{ ...savedWarning(), expiresAt: at(-2) }],
          },
          zone: { id: 'z1', advisoryDate: at(-24 * 5).slice(0, 10), lines: [] } as never,
        }),
      ).textContent ?? '';
    expect(text).toMatch(/ended/i);
    expect(text).toContain(t('offZoneOld'));
  });
});

const settle = (ms = 80) =>
  act(async () => void (await new Promise((done) => setTimeout(done, ms))));
async function ask(text: string) {
  const box = document.querySelector('textarea')!;
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await settle(200);
}
const page = () => document.body.textContent ?? '';

describe('the page with no connection', () => {
  const open = async () => {
    render(<HomePage />, { wrapper: AuthProvider });
    await settle();
  };
  const down = () => {
    phoneOnline = false;
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  };

  it('opens with nothing saved, and offers help first', async () => {
    down();
    await open();
    const strip = document.querySelector('[data-offline]')!;
    expect(strip.textContent).toContain("You're offline.");
    expect(strip.querySelector('button')?.textContent).toContain(t('safetyEmergency'));
    expect(screen.queryByRole('button', { name: t('offOpen') })).toBeNull();
    fireEvent.click(strip.querySelector('button')!);
    await settle();
    expect(document.querySelector('a[href="tel:1554"]')).not.toBeNull();
    expect(document.querySelector('a[href="tel:112"]')).not.toBeNull();
  });

  it('answers from the saved trip, and never for the sea as it is now', async () => {
    window.localStorage.setItem(TRIP_KEY, JSON.stringify(saved()));
    down();
    await open();
    expect(document.querySelector('[data-offline]')?.textContent).toContain(
      'High waves off Karnataka',
    );
    await ask('Is it safe to go now?');
    expect(page()).toContain(t('ocSea'));
    await ask('Show my saved trip');
    expect(page()).toMatch(/You are leaving from Malpe Fishing Harbour|Malpe Fishing Harbour/);
    expect(page()).toContain('34 km');
    expect(page()).not.toMatch(/you can plan to go/i);
  });

  it('never sends a question later that was asked with no connection', async () => {
    down();
    await open();
    await ask('Is there a cyclone now?');
    expect(page()).toContain(t('ocCyclone'));
    const send = vi.spyOn(api, 'sendMessage');
    vi.spyOn(api, 'getHealth').mockResolvedValue({ status: 'ok' } as never);
    vi.spyOn(api, 'createSession').mockResolvedValue({ id: 's', locale: 'en' } as never);
    act(() => network(true));
    await settle(1_500);
    expect(send).not.toHaveBeenCalled();
  });

  it('shows nothing of a trip saved by another account', async () => {
    window.localStorage.setItem(TRIP_KEY, JSON.stringify(saved({ owner: 'someone-else' })));
    down();
    await open();
    expect(screen.queryByRole('button', { name: t('offOpen') })).toBeNull();
    expect(page()).not.toContain('Malpe Fishing Harbour');
  });

  it('takes a distress message before anything else', async () => {
    down();
    await open();
    await ask('my boat is sinking');
    expect(document.querySelector('a[href="tel:1554"]')).not.toBeNull();
    expect(page()).not.toContain(t('ocOther'));
    // Beside a call for help nothing else is offered.
    expect(screen.queryByText(t('qaFindZones'))).toBeNull();
    expect(screen.queryByText(t('qaGoToday'))).toBeNull();
  });

  it('asks about a call it may have misread, and believes the answer', async () => {
    down();
    await open();
    await ask('my boat is thinking');
    expect(document.querySelector('a[href="tel:1554"]')).not.toBeNull();
    const [yes, no] = dangerAsked('en').options;
    fireEvent.click(screen.getByRole('button', { name: no }));
    await settle(200);
    expect(document.querySelector('a[href="tel:1554"]')).toBeNull();
    expect(page()).toContain('What would you like to know?');

    await ask('Is my boat sinking?');
    fireEvent.click(screen.getByRole('button', { name: yes }));
    await settle(200);
    expect(document.querySelector('a[href="tel:112"]')).not.toBeNull();
    expect(page()).toContain('MAYDAY');
  });

  it('tells what to do if a boat sinks, and does not say that one is', async () => {
    down();
    await open();
    await ask('What should I do if a boat sinks?');
    expect(document.querySelector('a[href="tel:1554"]')).toBeNull();
    expect(page()).toContain(dangerGuide('en'));
  });
});
