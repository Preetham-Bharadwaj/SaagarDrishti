import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as api from '@/lib/api';

const calls = vi.fn();
const answer = (status: number, body: unknown) =>
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls(url, init);
    return new Response(JSON.stringify(body), { status });
  });

beforeEach(() => calls.mockReset());
afterEach(() => api.setAuthToken(null));

describe('talking to the API', () => {
  it('lets the browser send the cookie a signed-out chat belongs to, and no id of its own', async () => {
    answer(201, { session: { id: 's1' } });
    await api.createSession();
    const [url, init] = calls.mock.calls[0] as [string, RequestInit];
    expect(init.credentials).toBe('include');
    expect(url).not.toMatch(/[?&](user|visitor|token)/i);
    expect(String(init.body)).not.toMatch(/user|visitor|owner/i);
  });

  it('keeps a sign-in token in a header, never in the address', async () => {
    api.setAuthToken('secret-token');
    answer(200, { messages: [] });
    await api.getHealth();
    const [url, init] = calls.mock.calls[0] as [string, RequestInit];
    expect(url).not.toContain('secret-token');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret-token');
  });

  it('reports a refused chat as refused, not as an empty one', async () => {
    answer(404, { error: { code: 'NOT_FOUND', message: 'Session not found' } });
    await expect(api.getHealth()).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('turns a lost connection into one clear error', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(api.getHealth()).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });
});
