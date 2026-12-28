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
    const ready = vi.spyOn(api, 'familyReady').mockResolvedValue(false);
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
    vi.spyOn(api, 'familyReady').mockResolvedValue(true);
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
    vi.spyOn(api, 'familyReady').mockResolvedValue(true);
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

  it('does not call a link that has ended good news', async () => {
    vi.spyOn(api, 'viewFamilyTrip').mockRejectedValue(
      new api.ApiRequestError('gone', 404, 'NOT_FOUND'),
    );
    const box = await open();
    expect(screen.getByText(t('famEnded'))).toBeTruthy();
    expect(stateOf(box)).toBeUndefined();
  });
});
