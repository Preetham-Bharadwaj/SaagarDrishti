import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomePage from '@/app/page';
import { AuthProvider } from '@/hooks/useAuth';
import * as api from '@/lib/api';
import { uiText } from '@/lib/i18n';

// Leaflet needs a real browser, and the map is not what is tested here.
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

const coverage = { retrieved: 100, valid: 100, rejected: 0, unresolved: 0, gap: false };
const reply = (status: 'stale' | 'checked') =>
  ({
    alerts: [],
    bySeverity: {},
    feed: { status, checkedAt: '2026-01-01T06:00:00Z', coverage },
  }) as unknown as Awaited<ReturnType<typeof api.listAlerts>>;

const settle = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  // Everything else the page loads is out of reach.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Promise.reject(new TypeError('offline'))),
  );
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('warnings that could not be read when the page opened', () => {
  it('are asked for again until the feed has been read, then left alone', async () => {
    const list = vi
      .spyOn(api, 'listAlerts')
      .mockResolvedValueOnce(reply('stale'))
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValue(reply('checked'));
    const { container } = render(<HomePage />, { wrapper: AuthProvider });
    const notLoaded = uiText('en')('alertsUnavailable');

    await settle(1_000);
    expect(container.textContent).toContain(notLoaded);
    const first = list.mock.calls.length;

    await settle(30_000);
    expect(list.mock.calls.length).toBe(first + 1);
    expect(container.textContent).toContain(notLoaded);

    await settle(30_000);
    expect(container.textContent).not.toContain(notLoaded);
    const done = list.mock.calls.length;

    await settle(120_000);
    expect(list.mock.calls.length).toBe(done);
  });
});
