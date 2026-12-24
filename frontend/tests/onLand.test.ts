import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { phoneIsInland, plainlyInland } from '@/lib/onLand';

const file = readFileSync(join(__dirname, '../public/offline/coast.json'), 'utf8');
const { land } = JSON.parse(file) as { land: Array<Array<Array<[number, number]>>> };
const at = (latitude: number, longitude: number) => ({ latitude, longitude });

afterEach(() => vi.unstubAllGlobals());

describe('whether a phone without a connection is on land', () => {
  it.each([
    ['Bengaluru', at(12.97, 77.59)],
    ['Hyderabad', at(17.39, 78.49)],
    ['Madurai', at(9.93, 78.12)],
  ])('%s is', (_, point) => expect(plainlyInland(point, land)).toBe(true));

  // Hiding the position of a boat would be the worse mistake.
  it.each([
    ['5 km off Mangaluru', at(12.9, 74.75)],
    ['100 km off Mangaluru', at(12.9, 73.9)],
    ['the quay of New Mangalore Port', at(12.93, 74.81)],
    ['Kasimedu harbour in Chennai', at(13.125, 80.297)],
    ['off Kavaratti', at(10.57, 72.6)],
    ['off Rameswaram', at(9.25, 79.35)],
    ['the middle of the Bay of Bengal', at(15, 88)],
  ])('%s is not said to be', (_, point) => expect(plainlyInland(point, land)).toBe(false));

  it('does not say so when the outline cannot be read', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await expect(phoneIsInland(at(12.97, 77.59))).resolves.toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(file)));
    await expect(phoneIsInland(at(12.97, 77.59))).resolves.toBe(true);
  });
});
