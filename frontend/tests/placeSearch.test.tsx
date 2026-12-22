import { SUPPORTED_LOCALES, type CoastalFeature, type PlaceMatch } from '@saagardrishti/shared';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const searchPlaces = vi.fn();
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  searchPlaces: (...args: unknown[]) => searchPlaces(...args),
}));

import { PlaceSearch } from '@/components/PlaceSearch';
import { uiText } from '@/lib/i18n';
import { LOCATION_KEYS } from '@/lib/i18nLocation';

const t = uiText('en');
const harbour = (
  id: string,
  name: string,
  kind: CoastalFeature['properties']['kind'],
): CoastalFeature => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [74.7, 13.35] },
  properties: { id, name, state: 'Karnataka', kind },
});
const HARBOURS = [
  harbour('h1', 'Malpe Fishing Harbour', 'fishing_harbour'),
  harbour('h2', 'New Mangalore Port', 'major_port'),
];
const VILLAGE: PlaceMatch = {
  id: 'geonames:1',
  name: 'Gangolli',
  matchedName: null,
  district: 'Udupi',
  state: 'Karnataka',
  category: 'coastal_village',
  point: { latitude: 13.65, longitude: 74.67 },
  verification: 'single_source',
  straightKm: null,
  harbourId: null,
  nearestHarbour: { id: 'h1', name: 'Malpe Fishing Harbour', straightKm: 33.4 },
};
const onChoose = vi.fn();
const onAsk = vi.fn();
const show = (from: { latitude: number; longitude: number } | null = null, locale = 'en') =>
  render(
    <PlaceSearch
      locale={locale}
      harbours={HARBOURS}
      from={from}
      onChoose={onChoose}
      onAsk={onAsk}
    />,
  );
const type = (value: string) =>
  fireEvent.change(screen.getByRole('searchbox'), { target: { value } });

beforeEach(() => {
  searchPlaces.mockReset().mockImplementation(async (query: string) => ({
    query,
    matches: query === 'Gangolli' ? [VILLAGE] : [],
    similar: false,
  }));
  onChoose.mockReset();
  onAsk.mockReset();
});
afterEach(cleanup);

describe('searching for a village or harbour', () => {
  it('asks for a village or fishing harbour, and lists the harbours first', () => {
    show();
    expect(screen.getByPlaceholderText('Search your village or fishing harbour')).toBeTruthy();
    expect(screen.getByText(/Karnataka · Fishing harbour/)).toBeTruthy();
    expect(screen.getByText(/Karnataka · Commercial port/)).toBeTruthy();
    expect(searchPlaces).not.toHaveBeenCalled();
  });

  it('says what a village is, and offers its nearest harbour apart from it', async () => {
    show({ latitude: 13.35, longitude: 74.7 });
    type('Gangolli');
    const row = (await screen.findByText('Gangolli')).closest('li') as HTMLElement;
    expect(row.textContent).toContain('Udupi, Karnataka · Coastal village');
    expect(row.textContent).toContain('Nearest harbour on our list: Malpe Fishing Harbour, 33 km');
    expect(screen.getByText('Distances are in a straight line, not by road.')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: /Ask about this place/ }));
    expect(onAsk).toHaveBeenCalledWith(VILLAGE);
    // The village itself is never somewhere to leave from.
    expect(onChoose).not.toHaveBeenCalled();
    fireEvent.click(within(row).getByRole('button', { name: /Leave from here: Malpe/ }));
    expect(onChoose).toHaveBeenCalledWith(HARBOURS[0]);
  });

  it('credits the lists the names come from', () => {
    show();
    expect(screen.getByRole('link', { name: 'GeoNames' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /OpenStreetMap/ }).getAttribute('href')).toContain(
      'openstreetmap.org/copyright',
    );
  });

  it('never sends where the phone is', async () => {
    show({ latitude: 13.35, longitude: 74.7 });
    type('Gangolli');
    await waitFor(() => expect(searchPlaces).toHaveBeenCalled());
    expect(JSON.stringify(searchPlaces.mock.calls)).not.toMatch(/13\.35|74\.7/);
  });

  it('says when nothing is found, and only then', async () => {
    show();
    type('Qqzz');
    expect(screen.queryByText(t('locNoMatch', { q: 'Qqzz' }))).toBeNull();
    expect(await screen.findByText(t('locNoMatch', { q: 'Qqzz' }))).toBeTruthy();
  });

  it('still finds the harbours it has when the search cannot be reached', async () => {
    searchPlaces.mockRejectedValue(new Error('offline'));
    show();
    type('malpe');
    await waitFor(() => expect(searchPlaces).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /Malpe Fishing Harbour/ }));
    expect(onChoose).toHaveBeenCalledWith(HARBOURS[0]);
  });

  it('has every word in all ten languages, with its blanks', () => {
    for (const { code } of SUPPORTED_LOCALES) {
      for (const key of LOCATION_KEYS) {
        const blanks = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();
        expect(blanks(uiText(code)(key)), `${code} ${key}`).toBe(blanks(t(key)));
        if (code !== 'en') expect(uiText(code)(key), `${code} ${key}`).not.toBe(t(key));
      }
    }
  });
});
