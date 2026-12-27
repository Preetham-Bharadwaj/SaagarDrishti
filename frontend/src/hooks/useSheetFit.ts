import { useLayoutEffect, type RefObject } from 'react';

/** Under half the screen, as the sheet is without an answer to make room for. */
const SHORTEST = 0.4;
/** The most it takes for an answer by itself: the map stays in view, and usable. */
const TALLEST = 0.56;
/** On a small phone this much of the answer matters more than the map. */
const LEAST_SEEN_PX = 130;
/** A question up to three lines long is shown with its answer. A longer one scrolls away. */
export const QUESTION_MOST_PX = 92;
/** A little of what comes after the answer, so that it is seen to go on. */
const PEEK_PX = 24;

/**
 * How high the half-open sheet stands for an answer. One height was the same
 * for every language, and what stands around the thread is not: in Tamil the place,
 * the buttons and the safety note took all of it and the answer was not seen at all.
 * Nothing is made smaller or left out; the sheet takes the room, and the rest scrolls.
 */
export function sheetHeight(px: {
  /** The sheet as it stands, and the part of it the thread has. */
  sheet: number;
  thread: number;
  answer: number;
  screen: number;
  /** The most there is between the header and the bottom bar. */
  room: number;
}): number {
  const around = px.sheet - px.thread;
  const answer = px.answer + PEEK_PX;
  const wanted = Math.max(
    px.screen * SHORTEST,
    Math.min(around + answer, px.screen * TALLEST),
    around + Math.min(answer, LEAST_SEEN_PX),
  );
  return Math.round(Math.min(wanted, px.room));
}

/**
 * Sets `--sheet-half` for the newest answer while the sheet is half open, and again
 * when something around it changes size. It only sets how high "half" is: folding
 * the sheet, or pulling it up, stays with the hand that does it.
 */
export function useSheetFit(
  sheet: RefObject<HTMLElement | null>,
  open: boolean,
  answerId: string | null,
): void {
  useLayoutEffect(() => {
    const box = sheet.current;
    if (!box || !open || answerId === null) return;
    const fit = (): void => {
      const thread = box.querySelector<HTMLElement>('[data-thread]');
      const answer = [...box.querySelectorAll<HTMLElement>('[data-role="assistant"]')].at(-1);
      const words = answer?.querySelector<HTMLElement>('[data-answer]');
      const room = (box.parentElement?.clientHeight ?? 0) - 12;
      if (!thread || !answer || !words || box.clientHeight === 0 || room <= 0) return;
      // The places or buttons an answer asks to choose from belong to it.
      const choices = answer.parentElement?.querySelector<HTMLElement>('[data-choices]');
      const end = choices?.childElementCount ? choices : words;
      // What was asked stands above its answer, so there is room for both.
      const asked = [...box.querySelectorAll<HTMLElement>('[data-role="user"]')].at(-1);
      const top = asked && asked.offsetHeight <= QUESTION_MOST_PX ? asked : answer;
      const height = sheetHeight({
        sheet: box.clientHeight,
        thread: thread.clientHeight,
        answer: end.getBoundingClientRect().bottom - top.getBoundingClientRect().top,
        screen: window.innerHeight,
        room,
      });
      box.style.setProperty('--sheet-half', `${height}px`);
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const watcher = new ResizeObserver(fit);
    const thread = box.querySelector('[data-thread]');
    for (const part of [box.parentElement, thread, ...(thread?.children ?? [])]) {
      if (part) watcher.observe(part);
    }
    return () => watcher.disconnect();
  }, [answerId, open, sheet]);
}
