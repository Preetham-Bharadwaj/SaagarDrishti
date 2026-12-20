import {
  SEA_FRAMES,
  SUPPORTED_LOCALES,
  type CycloneTrack,
  type RegionAnswer,
  type SourceRef,
} from '@saagardrishti/shared';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { RegionNote } from '@/components/map/RegionNote';
import { freshnessLine, SourceChip } from '@/components/SourceChip';
import { PLACE_EN, PLACE_KEYS, PLACE_TRANSLATIONS } from '@/lib/i18nPlace';
import { regionPoints } from '@/lib/mapDetail';

/** Phase 8B.3: a whole-sea answer on the map, and how fresh each source is. */

afterEach(cleanup);

const storm = (name: string, latitude: number, longitude: number): CycloneTrack => ({
  name,
  observed: [
    {
      name,
      observedAt: '2026-12-20T00:00:00Z',
      position: { latitude, longitude },
      category: 'x',
      meanWindKmh: null,
    },
  ],
  forecast: [],
  nearestDistanceKm: null,
});

const BAY: RegionAnswer = {
  seas: ['bay_of_bengal'],
  frame: SEA_FRAMES.bay_of_bengal,
  outlook: {
    issuedAt: '2026-12-19T06:00:00Z',
    coversUntil: '2026-12-26T03:00:00Z',
    usableUntil: '2026-12-20T18:00:00Z',
  },
};

describe('the map of a whole sea', () => {
  it('frames the sea asked about, and only that sea’s storms', () => {
    const points = regionPoints(BAY, [storm('Bay', 12, 86.5), storm('Arabian', 15, 66)]);
    expect(points).toEqual([
      [78, 4],
      [95, 23],
      [86.5, 12],
    ]);
  });

  it('frames the sea with no storm at all, and draws none', () => {
    expect(regionPoints(BAY, [])).toEqual([
      [78, 4],
      [95, 23],
    ]);
  });

  it('says which sea and the outlook’s dates, in India time', () => {
    render(<RegionNote region={BAY} locale="en" />);
    expect(screen.getByText('Outlook for Bay of Bengal')).toBeTruthy();
    expect(
      screen.getByText(/IMD outlook issued Sat, 19 Dec.*11:30.*covers to Sat, 26 Dec/i),
    ).toBeTruthy();
    // An empty map is not "no storm": nothing of the kind is said here.
    expect(document.body.textContent).not.toMatch(/no storm|no cyclone/i);
  });

  it('says plainly when the outlook was not read', () => {
    render(<RegionNote region={{ ...BAY, outlook: null }} locale="ta" />);
    expect(screen.getByText(PLACE_TRANSLATIONS.ta!.regionNoOutlook)).toBeTruthy();
  });
});

const source = (over: Partial<SourceRef>): SourceRef => ({
  id: 'jtwc-warning',
  name: 'JTWC',
  url: 'https://example.org',
  status: 'live',
  retrievedAt: '2026-12-20T04:30:00Z',
  ageSeconds: 240,
  ...over,
});

describe('how fresh a source is', () => {
  it('never lets a file read four minutes ago pass for one issued then', () => {
    const old = source({
      freshness: { standing: 'not_current', publishedAt: '2018-11-20T00:00:00Z' },
    });
    const line = freshnessLine(old, 'en')!;
    expect(line).toMatch(
      /^JTWC: Newest file is out of date · Issued .*20 Nov.* 2018 · Checked .*20 Dec/,
    );
    render(<SourceChip source={old} />);
    expect(screen.getByText(/Newest file is out of date/)).toBeTruthy();
    expect(screen.queryByText(/min ago/)).toBeNull();
  });

  it('gives no dates of its own for "no storm listed" or a source not read', () => {
    expect(freshnessLine(source({ freshness: { standing: 'no_event' } }), 'en')).toMatch(
      /^JTWC: No storm listed · Checked/,
    );
    expect(
      freshnessLine(
        source({
          status: 'unavailable',
          retrievedAt: null,
          freshness: { standing: 'credentials' },
        }),
        'en',
      ),
    ).toBe('JTWC: Needs an account');
  });

  it('says a kept copy is an earlier read, with the time it is valid to', () => {
    const kept = source({
      status: 'cached',
      freshness: {
        standing: 'kept',
        publishedAt: '2026-12-20T03:00:00Z',
        validUntil: '2026-12-20T15:00:00Z',
      },
    });
    expect(freshnessLine(kept, 'en')).toMatch(
      /Kept from an earlier read · Issued .* · Valid until .*/,
    );
  });

  it('has every new label in all ten languages', () => {
    for (const { code: locale } of SUPPORTED_LOCALES) {
      if (locale === 'en') continue;
      const table = PLACE_TRANSLATIONS[locale];
      expect(table, locale).toBeDefined();
      for (const key of PLACE_KEYS) {
        expect(table![key], `${locale}.${key}`).toBeTruthy();
        expect(table![key], `${locale}.${key}`).not.toBe(PLACE_EN[key]);
        // A figure or a name is put in by the same placeholder in every language.
        for (const slot of PLACE_EN[key].match(/\{\w+\}/g) ?? []) {
          expect(table![key], `${locale}.${key}`).toContain(slot);
        }
      }
    }
  });
});
