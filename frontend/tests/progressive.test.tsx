/** What is on screen while an answer is being made, and where the thread stands after. */
import { SUPPORTED_LOCALES, type ChatMessage, type TurnFinding } from '@saagardrishti/shared';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChatPanel } from '@/components/ChatPanel';
import { SeaStatus } from '@/components/SeaStatus';
import { uiText } from '@/lib/i18n';
import { sameTrip } from '@/lib/tripPlace';

afterEach(cleanup);
const LOCALES = SUPPORTED_LOCALES.map(({ code }) => code);
const t = uiText('en');
const MANGALURU = { latitude: 12.93, longitude: 74.8 };

const said = (id: string, role: 'user' | 'assistant'): ChatMessage => ({
  id,
  sessionId: 's',
  role,
  content: id,
  location: null,
  metadata: {},
  createdAt: '2026-12-20T06:00:00Z',
});
const place: Extract<TurnFinding, { kind: 'place' }> = {
  kind: 'place',
  label: 'New Mangalore Port, Karnataka',
  point: MANGALURU,
  from: '2026-12-20T06:00:00Z',
  trip: 'outbound',
};

const panel = (props: Partial<Parameters<typeof ChatPanel>[0]> = {}) => (
  <ChatPanel
    messages={[said('q1', 'user')]}
    isSending
    isReady
    error={null}
    onSend={vi.fn()}
    onReturnToShore={vi.fn()}
    location={null}
    mode={null}
    latestTrip={null}
    {...props}
  />
);

describe('what has been read so far', () => {
  it('is shown as it arrives, and marked as not the answer', () => {
    const { container } = render(
      panel({
        reading: { maxWaveM: 1.2, maxWindKmh: 17 },
        found: [
          place,
          { kind: 'zones', count: 3, nearestKm: 101.6 },
          { kind: 'warnings', count: 0, complete: false },
        ],
      }),
    );
    const text = container.querySelector('[data-found]')?.textContent ?? '';
    expect(text).toContain('New Mangalore Port');
    expect(text).toContain('102 km');
    expect(text).toContain(t('stWarningsPart'));
    expect(text).toContain(t('stNotYet'));
    expect(text).not.toMatch(/recommend|you can|safe|favourable/i);
  });

  it('does not say that no warnings were found: that would read as an all-clear', () => {
    const { container } = render(
      panel({ found: [place, { kind: 'warnings', count: 0, complete: true }] }),
    );
    expect(container.querySelector('[data-found]')?.textContent).not.toMatch(/warning/i);
  });

  it.each(LOCALES)('keeps zones not read apart from none, in %s', (locale) => {
    const of = (count: number | null) =>
      render(panel({ locale, found: [{ kind: 'zones', count, nearestKm: null }] })).container
        .textContent;
    expect(of(null)).toContain(uiText(locale)('stZonesUnread'));
    cleanup();
    expect(of(0)).toContain(uiText(locale)('stZonesNone'));
  });

  it('stays when the answer does not come, marked as unfinished', () => {
    const { container } = render(
      panel({ isSending: false, error: 'x', reading: { maxWaveM: 1.2, maxWindKmh: null } }),
    );
    const text = container.querySelector('[data-found]')?.textContent ?? '';
    expect(text).toContain('1.2');
    expect(text).toContain(t('stStopped'));
  });
});

describe('the trip on screen while it is asked about again', () => {
  const shown = { origin: MANGALURU, at: '2026-12-20T05:30:00Z', mode: 'outbound' as const };

  it('may stay only for the same coast, day and way', () => {
    expect(sameTrip(shown, place)).toBe(true);
    expect(sameTrip(shown, { ...place, from: '2026-12-20T18:30:00Z' })).toBe(false);
    expect(sameTrip(shown, { ...place, point: { latitude: 13.1, longitude: 80.3 } })).toBe(false);
    expect(sameTrip(shown, { ...place, point: null })).toBe(false);
    expect(sameTrip(shown, { ...place, trip: 'return' })).toBe(false);
  });

  it.each(LOCALES)('says so instead of the old decision, in %s', (locale) => {
    const chip = (state: 'good' | 'danger') =>
      render(
        <SeaStatus state={state} locale={locale} updating watch="stopped" onOpenSafety={vi.fn()} />,
      ).container.textContent;
    expect(chip('good')).toContain(uiText(locale)('tripUpdating'));
    expect(chip('good')).not.toContain(uiText(locale)('seaGood'));
    cleanup();
    // A warning in force is never put away for it.
    expect(chip('danger')).toContain(uiText(locale)('seaDanger'));
  });
});

describe('where the thread stands', () => {
  const tops: Record<string, number> = { q1: 100, a1: 160, q2: 700, a2: 780 };
  let container: HTMLElement;
  let resized: () => void;
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const show = (height: number) => {
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(height);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const role = this.getAttribute('data-role');
      const id = Object.keys(tops).find((key) => this.textContent?.includes(key));
      const scroller = document.querySelector('.overflow-y-auto') as HTMLElement | null;
      return { top: role && id ? (tops[id] ?? 0) - (scroller?.scrollTop ?? 0) : 0 } as DOMRect;
    });
    const thread = [said('q1', 'user'), said('a1', 'assistant'), said('q2', 'user')];
    const view = render(panel({ messages: thread }));
    container = view.container.querySelector('.overflow-y-auto') as HTMLElement;
    return () =>
      view.rerender(panel({ messages: [...thread, said('a2', 'assistant')], isSending: false }));
  };

  it('keeps the question over its new answer on half a phone screen', () => {
    const answer = show(220);
    expect(container.scrollTop).toBe(tops.q2! - 8);
    answer();
    expect(container.scrollTop).toBe(tops.q2! - 8);
    // Cards arriving below, or the sheet changing size, do not carry it off.
    container.scrollTop = 1400;
    resized();
    expect(container.scrollTop).toBe(tops.q2! - 8);
  });

  it('gives the top to the answer where the sheet is too low for both', () => {
    show(150)();
    expect(container.scrollTop).toBe(tops.a2! - 8);
  });

  it('gives the top to the answer after a long question', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
    show(260)();
    expect(container.scrollTop).toBe(tops.a2! - 8);
  });

  it('shows the question with its answer where there is room for both', () => {
    show(700)();
    expect(container.scrollTop).toBe(tops.q2! - 8);
  });

  it('never moves a thread that was scrolled by hand', () => {
    const answer = show(220);
    container.scrollTop = 40;
    fireEvent.touchMove(container);
    answer();
    resized();
    expect(container.scrollTop).toBe(40);
  });
});
