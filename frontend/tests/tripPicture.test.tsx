/** The question after a trip, the harbour's record, and the trip card as a picture. */
import { SUPPORTED_LOCALES, type FamilyTrip } from '@saagardrishti/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FamilyTripCard } from '@/components/FamilyTripCard';
import { TripPictureCard } from '@/components/TripPictureCard';
import { FAMILY_KEY, useFamilyTrip } from '@/hooks/useFamilyTrip';
import * as api from '@/lib/api';
import { RECORD_EN, RECORD_KEYS, RECORD_TRANSLATIONS } from '@/lib/i18nRecord';
import * as picture from '@/lib/tripPicture';

const NOW = Date.parse('2026-12-28T06:00:00Z');
const HOUR = 3_600_000;
const HARBOUR = { name: 'Malpe', point: { latitude: 13.35, longitude: 74.7 } };
const BACK = new Date(NOW + 5 * HOUR).toISOString();
const wait = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('has every sentence in ten languages, with the same blanks', () => {
  const blanks = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();
  for (const { code } of SUPPORTED_LOCALES) {
    const table = code === 'en' ? RECORD_EN : RECORD_TRANSLATIONS[code];
    for (const key of RECORD_KEYS) {
      expect(table?.[key], `${code} ${key}`).toBeTruthy();
      expect(blanks(table![key]), `${code} ${key}`).toBe(blanks(RECORD_EN[key]));
    }
  }
});

describe('whether the forecast was right', () => {
  const Card = () => (
    <FamilyTripCard kit={useFamilyTrip()} harbour="Malpe" zone={null} locale="en" />
  );
  const home = (ask: FamilyTrip['ask']): void =>
    window.localStorage.setItem(
      FAMILY_KEY,
      JSON.stringify({
        viewKey: 'v',
        ownerKey: 'o',
        homeWaiting: false,
        showing: false,
        trip: {
          name: null,
          harbour: 'Malpe',
          zone: null,
          sharedAt: new Date(NOW - 5 * HOUR).toISOString(),
          backBy: new Date(NOW).toISOString(),
          homeAt: new Date(NOW).toISOString(),
          place: null,
          ask,
          now: new Date(NOW).toISOString(),
        },
      }),
    );
  const ready = () =>
    vi.spyOn(api, 'familyReady').mockResolvedValue({ ready: true, place: true, record: true });
  const counts = { calmer: 1, same: 18, rougher: 1 };
  const record = { harbour: 'Malpe', days: 90, answers: 20, counts };

  it('is asked once he is back, and thanked for once it was sent', async () => {
    ready();
    vi.spyOn(api, 'forecastRecord').mockResolvedValue(record);
    const answer = vi
      .spyOn(api, 'answerForecast')
      .mockRejectedValueOnce(new Error('no signal'))
      .mockResolvedValue();
    home({ waveM: 0.4, windKmh: 7.3 });
    render(<Card />);
    await wait();
    expect(screen.getByText(/waves up to 0\.4 m, wind up to 7 km\/h/)).toBeTruthy();
    fireEvent.click(screen.getByText('Rougher'));
    await wait();
    expect(screen.queryByText(RECORD_EN.recThanks)).toBeNull();
    fireEvent.click(screen.getByText('Rougher'));
    await wait();
    expect(answer).toHaveBeenLastCalledWith('o', 'rougher');
    expect(screen.getByText(RECORD_EN.recThanks)).toBeTruthy();
    expect(screen.queryByText('Like that')).toBeNull();
    expect(screen.getByText(/right 18 of 20 times\. Rougher: 1\. Calmer: 1/)).toBeTruthy();
  });

  it('is not asked without figures', async () => {
    ready();
    home(null);
    render(<Card />);
    await wait();
    expect(screen.queryByText('Like that')).toBeNull();
  });

  it('shows no record while too few have answered, and never calls it safe', async () => {
    ready();
    const read = vi
      .spyOn(api, 'forecastRecord')
      .mockResolvedValue({ ...record, answers: 4, counts: null });
    const { container, unmount } = render(<Card />);
    await wait();
    expect(container.querySelector('[data-record]')).toBeNull();
    unmount();
    read.mockResolvedValue(record);
    render(<Card />);
    await wait();
    expect(screen.getByText(/does not mean that the sea is safe/)).toBeTruthy();
  });
});

describe('the trip card as a picture', () => {
  const hours = (values: object, count = 48) =>
    Array.from({ length: count }, (_, index) => ({
      time: new Date(NOW + index * HOUR).toISOString(),
      ...values,
    }));
  const sea = (wave: number | null, wind: number | null, gust: number | null, count?: number) =>
    ({
      marine: { hours: hours({ waveHeightM: wave }, count) },
      weather: { hours: hours({ windSpeedKmh: wind, windGustKmh: gust }, count) },
      sources: [],
    }) as unknown as api.ForecastResult;
  const alert = (headline: string, over: object = {}) => ({
    id: headline,
    headline,
    severity: 'severe',
    expiresAt: null,
    ...over,
  });
  const feed = (status: string, alerts: object[] = []) =>
    ({ alerts, feed: { status, checkedAt: null } }) as unknown as Awaited<
      ReturnType<typeof api.listAlertsNear>
    >;
  const read = () => picture.readPicture(HARBOUR, BACK, 'en');

  it('gives the highest figures, rounded up, and marks rough ones', async () => {
    vi.spyOn(api, 'getForecast').mockResolvedValue(sea(2.61, 31.2, 7));
    vi.spyOn(api, 'listAlertsNear').mockResolvedValue(feed('checked'));
    const text = await read();
    expect(text.figures).toEqual([
      { label: 'Waves up to', value: '2.7 m', tone: 'danger' },
      { label: 'Wind up to', value: '32 km/h', tone: 'caution' },
      { label: 'Gusts up to', value: '7 km/h', tone: 'plain' },
    ]);
    expect(text.note).toBe(RECORD_EN.picWarnNone);
    expect(text.ask).toMatch(/does not say that it is safe/);
  });

  it('says "not known" for what was not read, never none or 0', async () => {
    vi.spyOn(api, 'getForecast').mockResolvedValue(sea(0.4, 7, null));
    const near = vi.spyOn(api, 'listAlertsNear').mockResolvedValue(feed('partial'));
    expect((await read()).figures.map(({ value }) => value)).toEqual([
      '0.4 m',
      '7 km/h',
      'Not known',
    ]);
    expect((await read()).note).toBe(RECORD_EN.picWarnUnread);
    near.mockRejectedValue(new Error('down'));
    expect((await read()).note).toBe(RECORD_EN.picWarnUnread);
    vi.spyOn(api, 'getForecast').mockResolvedValue(sea(0.4, 7, 9, 2));
    expect((await read()).figures.every(({ value }) => value === 'Not known')).toBe(true);
    vi.spyOn(api, 'getForecast').mockRejectedValue(new Error('down'));
    await expect(read()).rejects.toThrow();
  });

  it('shows the warnings in force near here, and how many more', async () => {
    vi.spyOn(api, 'getForecast').mockResolvedValue(sea(0.4, 7, 9));
    vi.spyOn(api, 'listAlertsNear').mockResolvedValue(
      feed('stale', [
        alert('Over', { expiresAt: new Date(NOW - HOUR).toISOString() }),
        alert('Far', { distanceKm: 240 }),
        alert('One'),
        alert('Two'),
        alert('Three'),
      ]),
    );
    const text = await read();
    expect(text.warnings).toEqual(['One', 'Two', '+1']);
    expect(text.note).toBe(RECORD_EN.picWarnUnread);
  });

  it('wraps by words and marks what was cut', () => {
    const pen = { measureText: (words: string) => ({ width: words.length }) as TextMetrics };
    expect(picture.wrap(pen, 'high waves near the coast', 10, 4)).toEqual([
      'high waves',
      'near the',
      'coast',
    ]);
    expect(picture.wrap(pen, 'high waves near the coast', 10, 2)).toEqual([
      'high waves',
      'near the…',
    ]);
  });

  it('is made on request, sent from the phone, and gone when the harbour changes', async () => {
    const text = {} as picture.PictureText;
    const reading = vi.spyOn(picture, 'readPicture').mockResolvedValue(text);
    vi.spyOn(picture, 'drawPicture').mockResolvedValue('data:image/png;base64,AAAA');
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { share, canShare: () => true });
    const { rerender } = render(<TripPictureCard harbour={HARBOUR} backBy={BACK} locale="en" />);
    fireEvent.click(screen.getByText(RECORD_EN.picMake));
    fireEvent.click(screen.getByText(RECORD_EN.picMake));
    await wait();
    expect(reading).toHaveBeenCalledWith(HARBOUR, BACK, 'en');
    fireEvent.click(screen.getByText(RECORD_EN.picShare));
    const [[sent]] = share.mock.calls as [[{ files: File[] }]];
    expect(Object.keys(sent)).toEqual(['files']);
    expect(sent.files[0]?.type).toBe('image/png');
    rerender(<TripPictureCard harbour={{ ...HARBOUR, name: 'Kochi' }} backBy={BACK} locale="en" />);
    await wait();
    expect(screen.queryByRole('img')).toBeNull();
    rerender(<TripPictureCard harbour={null} backBy={null} locale="en" />);
    expect(screen.getByText(RECORD_EN.picHarbour)).toBeTruthy();
    Reflect.deleteProperty(navigator, 'share');
    Reflect.deleteProperty(navigator, 'canShare');
  });
});
