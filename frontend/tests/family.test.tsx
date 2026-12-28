/** "Tell my family": the card in the Safety tab, and the page behind the link. */
import { SUPPORTED_LOCALES, type FamilyTrip } from '@saagardrishti/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import FamilyTripPage from '@/app/trip/page';
import { FamilyTripCard } from '@/components/FamilyTripCard';
import { FAMILY_KEY, useFamilyTrip } from '@/hooks/useFamilyTrip';
import * as api from '@/lib/api';
import { uiText } from '@/lib/i18n';
import { FAMILY_EN, FAMILY_KEYS, FAMILY_TRANSLATIONS } from '@/lib/i18nFamily';

vi.mock('next/dynamic', () => ({
  default: () => (props: { old: boolean }) => <div data-map={props.old ? 'old' : 'new'} />,
}));

const t = uiText('en');
const NOW = Date.parse('2026-12-28T06:00:00Z');
const MINUTE = 60_000;
const trip = (over: Partial<FamilyTrip> = {}): FamilyTrip => ({
  name: 'Ravi',
  harbour: 'Malpe',
  zone: null,
  sharedAt: new Date(NOW).toISOString(),
  backBy: new Date(NOW + 60 * MINUTE).toISOString(),
  homeAt: null,
  place: null,
  ask: null,
  now: new Date(NOW).toISOString(),
  ...over,
});
const keys = { viewKey: 'v'.repeat(43), ownerKey: 'o'.repeat(43) };
const wait = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

function Card() {
  const kit = useFamilyTrip();
  return (
    <FamilyTripCard
      kit={kit}
      harbour="Malpe"
      zone={{ latitude: 13.3, longitude: 74.4 }}
      locale="en"
    />
  );
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the words', () => {
  it('are there in all ten languages, with the same blanks', () => {
    const blanks = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();
    for (const { code } of SUPPORTED_LOCALES) {
      const table = code === 'en' ? FAMILY_EN : FAMILY_TRANSLATIONS[code];
      for (const key of FAMILY_KEYS) {
        expect(table?.[key], `${code} ${key}`).toBeTruthy();
        expect(blanks(table![key]), `${code} ${key}`).toBe(blanks(FAMILY_EN[key]));
      }
    }
  });
});

describe('the card', () => {
  it('is not there while the server cannot keep a trip, or does not say', async () => {
    const ready = vi
      .spyOn(api, 'familyReady')
      .mockResolvedValue({ ready: false, place: false, record: false });
    const { container, unmount } = render(<Card />);
    await wait();
    expect(container.innerHTML).toBe('');
    unmount();
    ready.mockRejectedValue(new Error('no answer'));
    const again = render(<Card />);
    await wait();
    expect(again.container.innerHTML).toBe('');
  });

  it('makes a link whose key is after the #, and shows no key of his own', async () => {
    vi.spyOn(api, 'familyReady').mockResolvedValue({ ready: true, place: false, record: false });
    const share = vi.spyOn(api, 'shareFamilyTrip').mockResolvedValue({ ...keys, trip: trip() });
    render(<Card />);
    await wait();
    fireEvent.click(screen.getByText(t('famStart')));
    fireEvent.click(screen.getByText(t('famStart')));
    await wait();
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({ harbour: 'Malpe', zone: { latitude: 13.3, longitude: 74.4 } }),
    );
    const href = screen.getByText(t('famWhatsapp')).getAttribute('href') ?? '';
    const text = decodeURIComponent(href);
    expect(text).toContain(`/trip?lang=en#key=${keys.viewKey}`);
    expect(text).not.toContain(keys.ownerKey);
  });

  it('refuses a time that has gone by', async () => {
    vi.spyOn(api, 'familyReady').mockResolvedValue({ ready: true, place: false, record: false });
    const share = vi.spyOn(api, 'shareFamilyTrip');
    render(<Card />);
    await wait();
    fireEvent.click(screen.getByText(t('famStart')));
    fireEvent.change(screen.getByLabelText(t('famBack')), {
      target: { value: '2026-12-27T10:00' },
    });
    fireEvent.click(screen.getByText(t('famStart')));
    expect(screen.getByText(t('famBadTime'))).toBeTruthy();
    expect(share).not.toHaveBeenCalled();
  });

  it('keeps "back safe" without a signal, and sends it until it is heard', async () => {
    window.localStorage.setItem(FAMILY_KEY, JSON.stringify({ ...keys, trip: trip() }));
    vi.spyOn(api, 'familyReady').mockRejectedValue(new Error('no signal'));
    const home = vi.spyOn(api, 'sayHomeSafe').mockRejectedValue(new Error('no signal'));
    const first = render(<Card />);
    await wait();
    fireEvent.click(screen.getByText(`✓ ${t('famHome')}`));
    expect(home).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(t('famYes')));
    await wait();
    expect(home).toHaveBeenCalledTimes(1);
    expect(screen.getByText(t('famWaiting'))).toBeTruthy();
    // The app was closed and opened again before the signal came back.
    first.unmount();
    render(<Card />);
    await wait();
    home.mockResolvedValue(trip({ homeAt: new Date(NOW).toISOString() }));
    await wait(30_000);
    expect(screen.queryByText(t('famWaiting'))).toBeNull();
    expect(screen.getByText(/back safe/)).toBeTruthy();
    const sent = home.mock.calls.length;
    await wait(120_000);
    expect(home).toHaveBeenCalledTimes(sent);
  });
});

describe('showing where he is', () => {
  let give: (at?: object) => void = () => undefined;
  const cleared = vi.fn();
  const AT_SEA = { latitude: 13.3, longitude: 74.2 };
  const placeAt = (over: object = {}) => ({
    point: AT_SEA,
    accuracyM: 12,
    at: new Date(Date.now()).toISOString(),
    near: null,
    ashore: false,
    ...over,
  });
  beforeEach(() => {
    cleared.mockClear();
    vi.stubGlobal('navigator', {
      onLine: true,
      geolocation: {
        watchPosition: (ok: (position: object) => void) => {
          give = (coords = AT_SEA) =>
            ok({ coords: { ...coords, accuracy: 12 }, timestamp: Date.now() });
          return 7;
        },
        clearWatch: cleared,
      },
    });
    vi.spyOn(api, 'familyReady').mockResolvedValue({ ready: true, place: true, record: false });
  });
  afterEach(() => {
    // The page closes first: it still has a location to let go of.
    cleanup();
    vi.unstubAllGlobals();
  });
  const start = async (showing: boolean) => {
    window.localStorage.setItem(FAMILY_KEY, JSON.stringify({ ...keys, trip: trip(), showing }));
    render(<Card />);
    await wait();
  };

  it('sends nothing until he turns it on, and erases it when he turns it off', async () => {
    const send = vi
      .spyOn(api, 'showFamilyPlace')
      .mockImplementation((_key, fix) => Promise.resolve(trip({ place: fix ? placeAt() : null })));
    give = () => undefined;
    await start(false);
    act(() => give());
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(`📍 ${t('famShow')}`));
    await wait();
    act(() => give());
    await wait();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]).toEqual([
      keys.ownerKey,
      { point: AT_SEA, accuracyM: 12, ageSeconds: 0 },
    ]);
    fireEvent.click(screen.getByText(t('famShowOff')));
    await wait();
    expect(send).toHaveBeenLastCalledWith(keys.ownerKey, null);
    expect(cleared).toHaveBeenCalledWith(7);
  });

  it('spares the battery and the data, and sends the newest place once there is a signal', async () => {
    const send = vi.spyOn(api, 'showFamilyPlace').mockRejectedValue(new Error('no signal'));
    await start(true);
    act(() => give());
    await wait();
    const newer = { latitude: 13.4, longitude: 74.1 };
    act(() => give(newer));
    await wait();
    send.mockClear();
    send.mockImplementation(() => Promise.resolve(trip({ place: placeAt() })));
    await wait(30_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[1]).toMatchObject({ point: newer, ageSeconds: 30 });
    // Lying still: not again for five minutes.
    await wait(4 * MINUTE);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('asks him when the phone is back at the shore, and stops once he has said so', async () => {
    vi.spyOn(api, 'showFamilyPlace').mockImplementation(() =>
      Promise.resolve(trip({ place: placeAt({ ashore: true, near: 'Malpe' }) })),
    );
    vi.spyOn(api, 'sayHomeSafe').mockResolvedValue(trip({ homeAt: new Date(NOW).toISOString() }));
    await start(true);
    act(() => give());
    await wait();
    expect(screen.getByText(t('famAskShore'))).toBeTruthy();
    expect(screen.queryByText(/back safe:/)).toBeNull();
    fireEvent.click(screen.getByText(`✓ ${t('famHome')}`));
    fireEvent.click(screen.getByText(t('famYes')));
    await wait();
    expect(cleared).toHaveBeenCalledWith(7);
    expect(screen.queryByText(t('famAskShore'))).toBeNull();
  });
});

describe('the page the family sees', () => {
  const open = async () => {
    window.history.replaceState(null, '', `/trip?lang=en#key=${keys.viewKey}`);
    const view = render(<FamilyTripPage />);
    await wait();
    return view.container;
  };
  const stateOf = (box: HTMLElement) =>
    box.querySelector('[data-state]')?.getAttribute('data-state');

  it('turns late by itself, with the numbers to call, also when it cannot be read', async () => {
    const view = vi.spyOn(api, 'viewFamilyTrip').mockResolvedValue(trip());
    const box = await open();
    expect(stateOf(box)).toBe('out');
    expect(box.querySelector('a[href="tel:1554"]')).toBeNull();
    view.mockRejectedValue(new Error('no answer'));
    await wait(95 * MINUTE);
    expect(stateOf(box)).toBe('late');
    expect(box.querySelector('a[href="tel:1554"]')).toBeTruthy();
    expect(screen.getByText(t('famUnread'))).toBeTruthy();
    expect(box.textContent).not.toMatch(/safe/i);
  });

  it('goes by the server, not by a phone whose clock is wrong', async () => {
    vi.spyOn(api, 'viewFamilyTrip').mockResolvedValue(
      trip({ now: new Date(NOW + 100 * MINUTE).toISOString() }),
    );
    expect(stateOf(await open())).toBe('late');
  });

  it('says back safe only when he said so', async () => {
    vi.spyOn(api, 'viewFamilyTrip').mockResolvedValue(
      trip({ homeAt: new Date(NOW).toISOString() }),
    );
    expect(stateOf(await open())).toBe('home');
  });

  it('shows where the phone was, and says so when that is long ago', async () => {
    const place = {
      point: { latitude: 13.3, longitude: 74.2 },
      accuracyM: 12,
      at: new Date(NOW - 5 * MINUTE).toISOString(),
      near: null,
      ashore: false,
    };
    const view = vi.spyOn(api, 'viewFamilyTrip').mockResolvedValue(trip({ place }));
    const box = await open();
    expect(box.querySelector('[data-map="new"]')).toBeTruthy();
    expect(box.textContent).toContain('13.3000, 74.2000');
    view.mockRejectedValue(new Error('no answer'));
    await wait(15 * MINUTE);
    expect(box.querySelector('[data-map="old"]')).toBeTruthy();
    expect(screen.getByText(t('famOld'))).toBeTruthy();
  });

  it('says that the phone is back, and not that he is safe', async () => {
    vi.spyOn(api, 'viewFamilyTrip').mockResolvedValue(
      trip({
        now: new Date(NOW + 100 * MINUTE).toISOString(),
        place: {
          point: { latitude: 13.35, longitude: 74.7 },
          accuracyM: 12,
          at: new Date(NOW + 98 * MINUTE).toISOString(),
          near: 'Malpe',
          ashore: true,
        },
      }),
    );
    const box = await open();
    expect(stateOf(box)).toBe('ashore');
    expect(box.textContent).toContain('back near Malpe');
    expect(box.textContent).toContain(t('famNotSaid'));
  });

  it('does not call a link that has ended good news', async () => {
    vi.spyOn(api, 'viewFamilyTrip').mockRejectedValue(
      new api.ApiRequestError('gone', 404, 'NOT_FOUND'),
    );
    const box = await open();
    expect(screen.getByText(t('famEnded'))).toBeTruthy();
    expect(stateOf(box)).toBeUndefined();
  });
});
