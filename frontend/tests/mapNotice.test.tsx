/** The notice over the map: what is missing, by name, and gone once it is not. */
import { SUPPORTED_LOCALES } from '@saagardrishti/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomePage from '@/app/page';
import { AuthProvider } from '@/hooks/useAuth';
import * as api from '@/lib/api';
import { uiText } from '@/lib/i18n';

vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

const harbour = (name: string, longitude: number, latitude: number) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [longitude, latitude] },
  properties: { id: name, name, state: 'Test', kind: 'major_port' },
});
const HARBOURS = [
  harbour('Chennai Port', 80.3, 13.1),
  harbour('New Mangalore Port', 74.8, 12.93),
] as never;
const FAILED = new api.ApiRequestError('Could not reach the database', 503, 'DATABASE_UNAVAILABLE');

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 60))));
const open = async () => {
  render(<HomePage />, { wrapper: AuthProvider });
  await settle();
};
const pick = async (name: string) => {
  fireEvent.click(document.querySelector('header button')!);
  const row = [...document.querySelectorAll('[role="dialog"] li button')].find((button) =>
    button.textContent?.includes(name),
  );
  fireEvent.click(row!);
  await settle();
};
const switchLayer = async (name: RegExp) => {
  if (!screen.queryByRole('switch', { name })) {
    fireEvent.click(document.querySelector('.map-control')!);
  }
  fireEvent.click(screen.getByRole('switch', { name }));
  await settle();
};
const page = () => document.body.textContent ?? '';
const t = uiText('en');

beforeEach(() => {
  window.localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
  vi.spyOn(api, 'getHealth').mockResolvedValue({ status: 'ok' } as never);
  vi.spyOn(api, 'createSession').mockResolvedValue({ id: 's', locale: 'en' } as never);
  vi.spyOn(api, 'listFeatures').mockResolvedValue(HARBOURS);
  vi.spyOn(api, 'listZones').mockResolvedValue([]);
  vi.spyOn(api, 'listNearbyFeatures').mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('what the map could not be drawn with', () => {
  it('never keeps the chat waiting for a list that does not come', async () => {
    vi.mocked(api.listZones).mockReturnValue(new Promise(() => undefined));
    vi.mocked(api.listFeatures).mockReturnValue(new Promise(() => undefined));
    await open();
    const box = document.querySelector('textarea')!;
    expect(box.placeholder).toBe(t('placeholderSea'));
    expect(box.placeholder).not.toBe(t('connecting'));
  });

  it('says nothing when all of it was read', async () => {
    await open();
    await pick('Chennai Port');
    for (const key of ['mapHarboursUnread', 'mapLinesUnread', 'mapDistancesUnread'] as const) {
      expect(page()).not.toContain(t(key));
    }
  });

  it('names the harbours, and goes once "Try again" has read them', async () => {
    vi.mocked(api.listFeatures).mockRejectedValueOnce(FAILED);
    await open();
    expect(page()).toContain(t('mapHarboursUnread'));
    expect(page()).not.toContain('Could not reach the database');
    const notice = screen.getByText(t('mapHarboursUnread')).parentElement!;
    fireEvent.click(notice.querySelector('button')!);
    await settle();
    expect(page()).not.toContain(t('mapHarboursUnread'));
    await pick('Chennai Port');
  });

  it('names the distances, and drops that for another place', async () => {
    vi.mocked(api.listNearbyFeatures).mockRejectedValueOnce(FAILED);
    await open();
    await pick('Chennai Port');
    expect(page()).toContain(t('mapDistancesUnread'));
    await pick('New Mangalore Port');
    expect(page()).not.toContain(t('mapDistancesUnread'));
  });

  it('is not hidden by something else that was read', async () => {
    vi.mocked(api.listZones).mockRejectedValue(FAILED);
    await open();
    await pick('Chennai Port');
    expect(page()).not.toContain(t('mapLinesUnread'));
    await switchLayer(new RegExp(`^${t('layerZones')}`));
    expect(page()).toContain(t('mapLinesUnread'));
    await switchLayer(new RegExp(`^${t('layerZones')}`));
    expect(page()).not.toContain(t('mapLinesUnread'));
  });

  it('asks again by itself, and when the network is back', async () => {
    vi.mocked(api.listFeatures).mockRejectedValueOnce(FAILED).mockRejectedValueOnce(FAILED);
    await open();
    expect(page()).toContain(t('mapHarboursUnread'));
    act(() => void window.dispatchEvent(new Event('online')));
    await settle();
    expect(api.listFeatures).toHaveBeenCalledTimes(2);
    expect(page()).toContain(t('mapHarboursUnread'));
    act(() => void window.dispatchEvent(new Event('online')));
    await settle();
    expect(page()).not.toContain(t('mapHarboursUnread'));
  });

  it('leaves unread official warnings said where they are', async () => {
    vi.spyOn(api, 'listAlerts').mockRejectedValue(FAILED);
    await open();
    expect(page()).toContain(t('alertsUnavailable'));
  });

  it.each(SUPPORTED_LOCALES.map(({ code }) => code).filter((code) => code !== 'en'))(
    'is worded in %s',
    (locale) => {
      for (const key of ['mapHarboursUnread', 'mapLinesUnread', 'mapDistancesUnread'] as const) {
        expect(uiText(locale)(key)).not.toBe(t(key));
      }
    },
  );
});
