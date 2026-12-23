/** What stands under an answer, and what an emergency shows. */
import {
  emergencyText,
  SUPPORTED_LOCALES,
  type AssistantMetadata,
  type Capability,
  type ChatMessage,
} from '@saagardrishti/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatPanel } from '@/components/ChatPanel';
import { EmergencyBanner } from '@/components/EmergencyBanner';
import { nextActions } from '@/lib/followUps';
import { uiText } from '@/lib/i18n';
import { FOLLOW_UP_EN, FOLLOW_UP_KEYS, FOLLOW_UP_TRANSLATIONS } from '@/lib/i18nFollowUps';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
afterEach(cleanup);

const t = uiText('en');
const answered = (primary: Capability, over: object = {}): Partial<AssistantMetadata> =>
  ({
    understanding: { primary, secondary: [], inherited: [] },
    map: { highlightPfzIds: [], selectedPfzId: null, layers: [] },
    ...over,
  }) as unknown as Partial<AssistantMetadata>;
const SOME_ORDER = ['findZones', 'goToday', 'warnings'] as const;

function chat(metadata: object, props: Partial<Parameters<typeof ChatPanel>[0]> = {}) {
  Element.prototype.scrollIntoView = vi.fn();
  const message = (role: string, content: string, more: object): ChatMessage =>
    ({
      id: role,
      sessionId: 's',
      role,
      content,
      location: null,
      metadata: more,
      createdAt: new Date().toISOString(),
    }) as unknown as ChatMessage;
  return render(
    <ChatPanel
      messages={[
        message('user', 'question', {}),
        message('assistant', 'answer', {
          phase: 6,
          locale: 'en',
          trace: [],
          evidence: [],
          sources: [],
          risk: null,
          llm: { provider: 'rule-based', model: null },
          ...metadata,
        }),
      ]}
      isSending={false}
      progress={null}
      isReady
      error={null}
      onSend={vi.fn()}
      onReturnToShore={vi.fn()}
      location={null}
      mode="shore"
      latestTrip={null}
      collapsed={false}
      locale="en"
      restoreDraft={null}
      onDraftRestored={vi.fn()}
      onComposerFocus={vi.fn()}
      {...props}
    />,
  );
}

describe('what to ask next', () => {
  it('follows from what was asked', () => {
    expect(nextActions(answered('CHECK_WAVES'), false, SOME_ORDER)[0]).toBe('wind');
    expect(nextActions(answered('COMPARE_TIMES'), false, SOME_ORDER).slice(0, 2)).toEqual([
      'why',
      'whenBack',
    ]);
    expect(nextActions(answered('CHECK_FISHING_CONDITIONS'), false, SOME_ORDER)[0]).toBe('why');
  });

  it('offers nothing about zones that are not there', () => {
    const none = nextActions(answered('FIND_PFZ'), false, SOME_ORDER);
    expect(none).not.toContain('compare');
    expect(none).not.toContain('howLong');
    const zones = (advisoryDate: string) => ({
      layers: { pfz: [{ id: 'z1', advisoryDate, validFrom: null, validTo: null }] },
    });
    const today = new Date().toISOString().slice(0, 10);
    const current = answered('FIND_PFZ', zones(today));
    expect(nextActions(current, false, SOME_ORDER)[0]).toBe('compare');
    // Nor beside an old advisory: it is shown, and is nothing to sail to.
    const old = answered('FIND_PFZ', zones('2020-01-01'));
    expect(nextActions(old, false, SOME_ORDER)).not.toContain('compare');
  });

  it('puts the way back first at sea, and nothing at all beside an emergency', () => {
    expect(nextActions(answered('CHECK_WAVES'), true, SOME_ORDER)[0]).toBe('returnShore');
    expect(nextActions({ emergency: true } as never, true, SOME_ORDER)).toEqual([]);
    chat({ emergency: true });
    for (const label of ['qaFindZones', 'qaGoToday', 'nxWhy'] as const) {
      expect(screen.queryByRole('button', { name: new RegExp(t(label)) })).toBeNull();
    }
  });

  it('is written in all ten languages', () => {
    for (const { code } of SUPPORTED_LOCALES) {
      const texts = code === 'en' ? FOLLOW_UP_EN : FOLLOW_UP_TRANSLATIONS[code];
      for (const key of FOLLOW_UP_KEYS) expect(texts?.[key], `${code} ${key}`).toBeTruthy();
    }
  });
});

describe('an answer that needs to know where the boat is', () => {
  it('offers the two ways, and starts neither by itself', () => {
    const onRequestLocation = vi.fn();
    const onChoosePlace = vi.fn();
    chat(
      {
        clarification: {
          missing: 'position',
          question: 'Are you at sea now?',
          actions: ['locate', 'choosePlace'],
        },
      },
      { onRequestLocation, onChoosePlace },
    );
    expect(onRequestLocation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('askUpdateLocation')) }));
    expect(onRequestLocation).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('askChoosePlace')) }));
    expect(onChoosePlace).toHaveBeenCalledTimes(1);
  });
});

describe('the emergency banner', () => {
  const banner = (place: Parameters<typeof EmergencyBanner>[0]['place']): string =>
    render(<EmergencyBanner place={place} locale="en" onClose={vi.fn()} />).container.textContent ??
    '';

  it('calls the reading the phone’s, and keeps the numbers to tap', () => {
    const text = banner({ kind: 'phone', latitude: 13.2, longitude: 74.3, accuracyM: 40 });
    expect(text).toContain('Your phone shows 13.2000, 74.3000');
    expect(text).toContain('only if the phone is on the boat');
    const calls = [...document.querySelectorAll('a[href^="tel:"]')].map((a) =>
      a.getAttribute('href'),
    );
    expect(calls).toEqual(expect.arrayContaining(['tel:1554', 'tel:112']));
  });

  it('gives no figures when the boat’s place is not known, or it is another boat', () => {
    for (const kind of ['unknown', 'other_vessel'] as const) {
      expect(banner({ kind })).not.toMatch(/\d+\.\d{3}/);
      cleanup();
    }
  });

  it('says the numbers in every language', () => {
    for (const { code } of SUPPORTED_LOCALES) {
      for (const kind of ['unknown', 'other_vessel'] as const) {
        expect(emergencyText(code, { kind })).toMatch(/1554[^]*112/);
      }
    }
  });
});
