import { SUPPORTED_LOCALES } from '@saagardrishti/shared';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { BoundaryCard } from '@/components/map/Boundaries';
import type { ZoneGeometry } from '@/lib/api';
import { uiText } from '@/lib/i18n';
import { BOUNDARY_EN, BOUNDARY_KEYS, BOUNDARY_TRANSLATIONS } from '@/lib/i18nBoundary';

afterEach(cleanup);

const THOOTHUKUDI = { latitude: 8.75, longitude: 78.2 };

/** A derived band as the API sends it: an outline whose landward side follows the shore. */
const band = (kind: string, name: string): ZoneGeometry => ({
  id: kind,
  name,
  kind,
  official: false,
  rings: [
    [
      [78.2, 8.6],
      [78.45, 8.6],
      [78.45, 8.9],
      [78.2, 8.9],
      [78.2, 8.6],
    ],
  ],
  paths: [],
  dataClass: 'derived_approximation',
  neighbour: null,
  fishing: null,
  transit: null,
  authority: null,
  source: null,
  sourceUrl: null,
  validFrom: null,
  validTo: null,
});

const card = (zone: ZoneGeometry, locale = 'en') =>
  render(
    <BoundaryCard
      zone={zone}
      from={{ point: THOOTHUKUDI, name: 'V.O. Chidambaranar Port' }}
      locale={locale}
      t={uiText(locale)}
    />,
  ).container.textContent ?? '';

describe('the card of a band measured out from the coast', () => {
  // Found in Phase 8C.1: the 12 nm band's card said "Limit of Indian waters,
  // about 3.8 km from V.O. Chidambaranar Port", measured to the shore side of it.
  it('names the band, and gives no distance to an outline that follows the shore', () => {
    const text = card(band('territorial_waters', 'Indian territorial waters (approx. 12 nm)'));
    expect(text).toContain('About 12 nautical miles out (territorial sea)');
    expect(text).not.toContain('Limit of Indian waters');
    expect(text).not.toMatch(/\bkm\b/);
    expect(text).toContain('Worked out by this app. Not an official line.');
    expect(card(band('contiguous_zone', 'Indian contiguous zone (approx. 24 nm)'))).toContain(
      'About 24 nautical miles out (contiguous zone)',
    );
  });

  it('still gives the distance to a line', () => {
    const line: ZoneGeometry = {
      ...band('international_boundary', 'India and Sri Lanka, Gulf of Mannar'),
      rings: [],
      paths: [
        [
          [79.0, 8.5],
          [79.2, 8.9],
        ],
      ],
      dataClass: 'official_documentary',
      neighbour: 'LK',
    };
    expect(card(line)).toMatch(/About \d+ km from V\.O\. Chidambaranar Port/);
  });

  it('has every boundary word in all ten languages, with the same figures', () => {
    const marks = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();
    for (const { code: locale } of SUPPORTED_LOCALES) {
      if (locale === 'en') continue;
      for (const key of BOUNDARY_KEYS) {
        const text = BOUNDARY_TRANSLATIONS[locale]?.[key];
        expect(text, `${locale}.${key}`).toBeTruthy();
        expect(marks(text ?? ''), `${locale}.${key}`).toBe(marks(BOUNDARY_EN[key]));
      }
      expect(card(band('territorial_waters', 'x'), locale)).not.toMatch(/\bkm\b/);
    }
  });
});
