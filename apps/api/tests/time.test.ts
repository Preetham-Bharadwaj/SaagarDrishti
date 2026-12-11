import { describe, expect, it } from 'vitest';

import { formatIst, resolveWindow } from '../src/agents/types';

describe('resolveWindow', () => {
  // 2026-05-20T20:00:00Z is 2026-05-21 01:30 IST — past IST midnight but not UTC.
  const lateEvening = new Date('2026-05-20T20:00:00Z');

  it('treats "today" as the IST calendar day, not the UTC one', () => {
    const window = resolveWindow('today', lateEvening);
    expect(window.fromIso).toBe('2026-05-20T18:30:00.000Z'); // IST midnight on the 21st
    expect(window.toIso).toBe('2026-05-21T18:30:00.000Z');
  });

  it('moves "tomorrow" to the next IST day', () => {
    const window = resolveWindow('tomorrow', lateEvening);
    expect(window.fromIso).toBe('2026-05-21T18:30:00.000Z');
    expect(window.toIso).toBe('2026-05-22T18:30:00.000Z');
    expect(window.label).toBe('tomorrow');
  });

  it('spans three days for "coming_days"', () => {
    const window = resolveWindow('coming_days', lateEvening);
    const hours = (Date.parse(window.toIso) - Date.parse(window.fromIso)) / 3_600_000;
    expect(hours).toBe(72);
  });

  it('uses a rolling 12 hours for "now"', () => {
    const window = resolveWindow('now', lateEvening);
    expect(window.fromIso).toBe('2026-05-20T20:00:00.000Z');
    expect(window.toIso).toBe('2026-05-21T08:00:00.000Z');
  });
});

describe('formatIst', () => {
  it('renders an instant on the IST clock', () => {
    expect(formatIst('2026-05-20T00:30:00Z')).toBe('Wed 06:00 IST');
    expect(formatIst('2026-05-20T18:30:00Z')).toBe('Thu 00:00 IST');
  });

  it('passes through anything unparseable', () => {
    expect(formatIst('not-a-time')).toBe('not-a-time');
  });
});
