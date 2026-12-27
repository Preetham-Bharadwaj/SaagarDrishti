/** The phone's sheet: a new answer is in view without a hand pulling it up. */
import { cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SHEET_HEIGHT } from '@/components/AppShell';
import { QUESTION_MOST_PX, sheetHeight, useSheetFit } from '@/hooks/useSheetFit';

/** 390 × 844, as measured: what stood around the thread left Tamil 20 px of it. */
const phone = { sheet: 422, screen: 844, room: 715 };
const seen = (thread: number, answer: number): number => {
  const height = sheetHeight({ ...phone, thread, answer });
  return Math.min(answer, height - (phone.sheet - thread));
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('how high the half-open sheet stands', () => {
  it('takes less than half the screen when the answer fits there', () => {
    expect(sheetHeight({ ...phone, thread: 260, answer: 120 })).toBe(Math.round(844 * 0.4));
  });

  it('shows at least five lines where one or none was seen', () => {
    expect(seen(20, 190)).toBeGreaterThanOrEqual(5 * 26); // Tamil
    expect(seen(55, 170)).toBeGreaterThanOrEqual(5 * 26); // Kannada
  });

  it('leaves the map its room, however long the answer is', () => {
    expect(sheetHeight({ ...phone, thread: 100, answer: 4_000 })).toBe(Math.round(844 * 0.56));
  });

  it('has room for the question over its answer, unless the question is long', () => {
    expect(QUESTION_MOST_PX).toBeGreaterThanOrEqual(3 * 21 + 12);
    expect(QUESTION_MOST_PX).toBeLessThan(110);
  });

  it('puts some of the answer before the map on a small phone, and never leaves the page', () => {
    const small = { sheet: 320, screen: 640, room: 510, thread: 0, answer: 200 };
    expect(sheetHeight(small)).toBe(450);
    expect(sheetHeight({ ...small, room: 400 })).toBe(400);
  });
});

function Sheet({ open }: { open: boolean }) {
  const box = useRef<HTMLElement>(null);
  useSheetFit(box, open, 'a1');
  return (
    <main>
      <aside ref={box} className={SHEET_HEIGHT[open ? 'half' : 'collapsed']}>
        <div data-thread>
          <div data-role="assistant">
            <div data-answer>விடை</div>
          </div>
        </div>
      </aside>
    </main>
  );
}

it('sets the height for the class to use, and leaves a folded sheet alone', () => {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.tagName === 'MAIN' ? 727 : this.tagName === 'ASIDE' ? 422 : 20;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return { top: 0, bottom: this.hasAttribute('data-answer') ? 190 : 0 } as DOMRect;
  });
  vi.stubGlobal('innerHeight', 844);
  const height = () =>
    document.querySelector<HTMLElement>('aside')!.style.getPropertyValue('--sheet-half');
  const { rerender } = render(<Sheet open={false} />);
  expect(height()).toBe('');
  rerender(<Sheet open />);
  expect(height()).toBe('532px');
  expect(document.querySelector('aside')!.className).toContain('--sheet-half');
});
