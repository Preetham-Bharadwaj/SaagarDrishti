/** What a fisherman reads: one decision, and no word meant for a developer. */
import {
  SUPPORTED_LOCALES,
  type AssistantMetadata,
  type SourceRef,
  type ZoneStanding,
} from '@saagardrishti/shared';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AnswerSourcesView } from '@/components/AnswerDetailsView';
import { SeaStatus } from '@/components/SeaStatus';
import { SpotLabels } from '@/components/SpotLabels';
import { uiText } from '@/lib/i18n';
import type { RankedPfz } from '@/lib/pfzRanking';

afterEach(cleanup);
const LOCALES = SUPPORTED_LOCALES.map(({ code }) => code);

/** As stored by an older version, so it must be kept off the screen here too. */
const OLD_NOTE = 'IMD requires an API key. Set IMD_API_KEY, see https://api.imd.gov.in';
const source = (id: string, status: SourceRef['status'], note?: string): SourceRef => ({
  id,
  name: id,
  url: 'https://example.test',
  status,
  retrievedAt: null,
  ageSeconds: status === 'live' ? 60 : null,
  ...(note ? { note } : {}),
});

describe('the sources of an answer', () => {
  const metadata = {
    sources: [
      source('imd-cyclone', 'unavailable', OLD_NOTE),
      source('imd-port-warning', 'unavailable', OLD_NOTE),
      source('imd-marine-bulletin', 'unavailable', OLD_NOTE),
      source('incois-pfz', 'live'),
    ],
  } as unknown as AssistantMetadata;

  it.each(LOCALES)('say one unread warning service once, in %s', (locale) => {
    const { container } = render(<AnswerSourcesView metadata={metadata} uiLocale={locale} />);
    const text = container.textContent ?? '';
    expect(text.split(uiText(locale)('sourcesOfficialUnread'))).toHaveLength(2);
    expect(container.innerHTML).not.toMatch(/API|_KEY|credential/);
    // Each source is still there, with whether it was read.
    expect(container.querySelectorAll('a')).toHaveLength(4);
    expect(text.split(uiText(locale)('layerUnread'))).toHaveLength(4);
  });
});

describe('one decision', () => {
  const zone = (over: object = {}) =>
    ({
      rank: 1,
      usable: true,
      nearest: true,
      lowerWaves: true,
      recommended: true,
      check: 'full',
      advisory: { id: 'z', geofenceWarning: null },
      ...over,
    }) as unknown as RankedPfz;

  it.each<[ZoneStanding, number]>([
    ['recommended', 1],
    ['warnings_not_verified', 1],
    ['route_not_verified', 1],
    ['not_suggested', 1],
    [null, 0],
  ])('%s is at most one badge, and "nearest" never is', (standing, badges) => {
    const { container } = render(<SpotLabels zone={zone()} standing={standing} t={uiText('en')} />);
    const shown = [...container.querySelectorAll('[data-decision]')];
    expect(shown).toHaveLength(badges);
    expect(shown.map((badge) => badge.textContent).join()).not.toMatch(/nearest/i);
    expect(container.textContent).toMatch(/nearest/i);
  });

  it('is said above the chat instead of "take care", but never instead of a danger', () => {
    const chip = (state: 'care' | 'danger') =>
      render(
        <SeaStatus
          state={state}
          trip={{ verdict: 'not_verified' } as never}
          locale="en"
          watch="stopped"
          onOpenSafety={vi.fn()}
        />,
      ).container.textContent;
    expect(chip('care')).toContain('Not recommended yet');
    expect(chip('danger')).not.toContain('Not recommended yet');
  });

  it.each(LOCALES)(
    'sends a calm day to the harbour, unless something is known against it (%s)',
    (locale) => {
      const trip = { verdict: 'not_verified', gaps: ['bulletin'], calmAskHarbour: true };
      const chip = (state: 'partial' | 'care' | 'danger', gaps = trip.gaps) =>
        render(
          <SeaStatus
            state={state}
            trip={{ ...trip, gaps } as never}
            locale={locale}
            watch="stopped"
            onOpenSafety={vi.fn()}
          />,
        ).container.textContent;
      const harbour = uiText(locale)('tagAskHarbour');
      expect(chip('partial')).toContain(harbour);
      expect(chip('partial', ['warnings', 'bulletin'])).toContain(uiText(locale)('tagNotYet'));
      expect(chip('care')).toContain(uiText(locale)('tagNotYet'));
      expect(chip('danger')).not.toContain(harbour);
    },
  );
});
