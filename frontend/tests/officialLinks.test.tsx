import {
  bulletinLinkFor,
  OFFICIAL_PAGES,
  SUPPORTED_LOCALES,
  type AssistantMetadata,
  type ChatMessage,
} from '@saagardrishti/shared';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { MessageBubble } from '@/components/MessageBubble';
import { OfficialLinks } from '@/components/OfficialLinks';
import { uiText } from '@/lib/i18n';

const answer = (metadata: Partial<AssistantMetadata>): ChatMessage =>
  ({
    id: 'm1',
    sessionId: 's1',
    role: 'assistant',
    content: 'The official sea bulletin could not be read.',
    createdAt: '2026-12-20T06:00:00Z',
    metadata: {
      phase: 6,
      locale: 'en',
      trace: [],
      sources: [],
      evidence: [],
      risk: null,
      ...metadata,
    },
  }) as unknown as ChatMessage;

const bulletinLink = () =>
  screen.queryByRole('link', { name: new RegExp(uiText('en')('officialView')) });

afterEach(cleanup);

describe('the way to the official bulletin', () => {
  it('stands under an answer whose bulletin was not read, for that answer’s own coast', () => {
    render(<MessageBubble message={answer({ officialBulletin: bulletinLinkFor('Karnataka') })} />);
    expect(bulletinLink()?.getAttribute('href')).toMatch(/\?id=2$/);
    expect(bulletinLink()?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.getByText(/Karnataka/)).toBeTruthy();
  });

  it('is not offered when the bulletin was read, or on an older answer', () => {
    render(<MessageBubble message={answer({})} />);
    expect(bulletinLink()).toBeNull();
  });

  it.each(SUPPORTED_LOCALES.map(({ code }) => code))(
    'stands beside port and cyclone pages, with one reminder of the hour, in %s',
    (locale) => {
      const t = uiText(locale);
      render(
        <MessageBubble
          uiLocale={locale}
          message={answer({
            officialBulletin: bulletinLinkFor('Tamil Nadu'),
            officialPages: ['cyclones', 'portWarnings'],
          })}
        />,
      );
      const links = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
      expect(links).toEqual([
        OFFICIAL_PAGES.cyclones,
        OFFICIAL_PAGES.portWarnings,
        bulletinLinkFor('Tamil Nadu').url,
      ]);
      expect(screen.getAllByText(t('officialCheckTime'))).toHaveLength(1);
      if (locale !== 'en') {
        expect(t('officialCheckTime')).not.toBe(uiText('en')('officialCheckTime'));
      }
    },
  );

  it('carries the reminder in the Safety panel too', () => {
    render(<OfficialLinks state="Kerala" locale="en" />);
    expect(screen.getByText('Check that the bulletin covers your departure time.')).toBeTruthy();
  });

  it('names no coast when IMD’s list has none for it', () => {
    render(<OfficialLinks state="Puducherry" locale="en" />);
    expect(bulletinLink()?.getAttribute('href')).not.toContain('id=');
    expect(screen.getByText('IMD')).toBeTruthy();
    const links = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
    expect(links).toEqual(expect.arrayContaining(Object.values(OFFICIAL_PAGES)));
  });

  it.each(SUPPORTED_LOCALES.map(({ code }) => code))('is worded in %s', (locale) => {
    const { unmount } = render(<OfficialLinks state="Kerala" locale={locale} />);
    const said = uiText(locale)('officialView');
    expect(screen.getByRole('link', { name: new RegExp(said) })).toBeTruthy();
    if (locale !== 'en') expect(said).not.toBe(uiText('en')('officialView'));
    unmount();
  });
});
