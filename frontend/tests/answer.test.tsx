import {
  SAFETY_DISCLAIMER_TEXT,
  SUPPORTED_LOCALES,
  type AssistantMetadata,
  type ChatMessage,
} from '@saagardrishti/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MessageBubble } from '@/components/MessageBubble';
import { uiText } from '@/lib/i18n';

vi.mock('@/components/ForecastChart', () => ({ ForecastChart: () => null }));
afterEach(cleanup);

const t = uiText('en');

/** Invented figures. */
const answer = (over: Partial<AssistantMetadata> = {}, text?: string): ChatMessage => ({
  id: 'm1',
  sessionId: 's1',
  role: 'assistant',
  content: text ?? `Yes, you can plan to go.\n\n⚠ ${SAFETY_DISCLAIMER_TEXT.en}`,
  location: null,
  // A fixed 09:30 on any computer's clock: the bubble prints this time, and at 10:17 the
  // real one was taken for the hidden score of 17.
  createdAt: new Date(2026, 0, 5, 9, 30).toISOString(),
  metadata: {
    phase: 4,
    locale: 'en',
    detectedLanguage: null,
    trace: [],
    evidence: [{ id: 'e1', label: 'Peak wave', value: '0.6 m', sourceId: 'open-meteo-marine' }],
    sources: [
      {
        id: 'open-meteo-marine',
        name: 'Open-Meteo Marine',
        url: 'https://example.test',
        status: 'live',
        retrievedAt: null,
        ageSeconds: null,
        note: null,
      },
    ],
    risk: {
      level: 'low',
      score: 17,
      factors: [],
      advice: '',
      incomplete: false,
    },
    assumedLocation: 'Mangalore, Karnataka',
    partial: true,
    llm: { provider: 'rule-based' },
    details: {
      sections: [{ heading: 'Sea state', lines: ['Waves peak near 0.6 m.'] }],
      limits: ['The IMD bulletin could not be read.'],
    },
    ...over,
  } as unknown as Record<string, unknown>,
});

describe('an answer in the chat', () => {
  it('shows the answer, with the figures and scores folded away', () => {
    render(<MessageBubble message={answer()} />);
    expect(screen.getByText('Yes, you can plan to go.')).toBeTruthy();
    expect(screen.getByText('Mangalore')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/17|hazard|Open-Meteo|partial|assuming|0\.6 m/i);
  });

  it('opens everything behind it on request', () => {
    render(<MessageBubble message={answer()} />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('showDetails')) }));
    for (const text of [/Waves peak near 0\.6 m/, /17 of 100/, /bulletin could not be read/]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('tabSources')) }));
    expect(screen.getAllByText(/Open-Meteo Marine/).length).toBeGreaterThan(0);
  });

  it.each(SUPPORTED_LOCALES.map(({ code }) => code))(
    'leaves the standing safety note to the message box in %s',
    (locale) => {
      const note = SAFETY_DISCLAIMER_TEXT[locale]!;
      render(<MessageBubble message={answer({ locale }, `OK.\n\n⚠ ${note}`)} uiLocale={locale} />);
      expect(document.body.textContent).not.toContain(note);
    },
  );

  it('keeps any other caution in view', () => {
    render(<MessageBubble message={answer({}, 'OK.\n\n⚠ This way crosses a firing range.')} />);
    expect(screen.getByText('This way crosses a firing range.')).toBeTruthy();
  });

  it('marks poor conditions, and never a calm day', () => {
    const risk = (level: string) =>
      ({ level, score: 80, factors: [], advice: '', incomplete: false }) as never;
    const { rerender } = render(<MessageBubble message={answer({ risk: risk('high') })} />);
    expect(screen.getByText(t('badgeHigh'))).toBeTruthy();
    rerender(<MessageBubble message={answer({ risk: risk('low') })} />);
    expect(screen.queryByText(t('badgeHigh'))).toBeNull();
  });

  it('names both languages only when part of it is in English', () => {
    const { rerender } = render(<MessageBubble message={answer({ locale: 'hi' })} />);
    expect(screen.queryByText(/\+ English/)).toBeNull();
    rerender(<MessageBubble message={answer({ locale: 'hi', partlyEnglish: true })} />);
    expect(screen.getByText(/\+ English/)).toBeTruthy();
  });
});
