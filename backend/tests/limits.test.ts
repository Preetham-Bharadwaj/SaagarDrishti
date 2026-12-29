import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { testDatabaseUrl } from './helpers/testDatabase';

/** How much one address, and one account's guesser, may ask for. */
const url = testDatabaseUrl('limits');
const usable = url !== null;
if (usable) process.env.DATABASE_URL = url;
process.env.RATE_LIMIT_MAX = '300';
process.env.RATE_LIMIT_MAX_HEAVY = '40';

// Thirty real password hashes kept a processor busy for most of a minute, and tests
// running beside this one ran out of time. What is counted here is the attempts.
vi.mock('bcryptjs', () => ({
  default: { hash: async () => 'a hash', compare: async () => false },
}));

const { createApp } = await import('../src/app');
const { pool } = await import('../src/db/pool');

const app = createApp();
// Stands in for a host's proxy, so that each request can come from an address of its own.
app.set('trust proxy', 1);
const post = (path: string, from: string, body: object) =>
  request(app).post(`/api/v1${path}`).set('X-Forwarded-For', from).send(body);

describe('questions and routes', () => {
  it('stops one address after forty a minute, and nobody else', async () => {
    // Empty questions are refused before any work, and are counted all the same.
    for (let i = 0; i < 40; i += 1) {
      expect((await post('/chat/messages', '10.0.0.1', {})).status).toBe(400);
    }
    const refused = await post('/chat/messages', '10.0.0.1', {});
    expect(refused.status).toBe(429);
    expect(refused.body.error.code).toBe('RATE_LIMITED');
    // A route counts as the same kind of work.
    expect((await post('/route/plan', '10.0.0.1', {})).status).toBe(429);
    // What a page needs to open is not held up, and neither is the next phone.
    const list = await request(app).get('/api/v1/auth/options').set('X-Forwarded-For', '10.0.0.1');
    expect(list.status).toBe(200);
    expect((await post('/chat/messages', '10.0.0.2', {})).status).toBe(400);
  });
});

/** As on the live site: the visitor, one of Vercel's addresses, the host's own front. */
const site = createApp();
site.set('trust proxy', 2);
const guessThrough = (visitor: string, sender: string, n: number) =>
  request(site)
    .post('/api/v1/auth/login')
    .set('X-Forwarded-For', `${visitor}, ${sender}, 10.9.9.9`)
    .send({ email: `through-${visitor}-${n}@example.invalid`, password: 'a guess' });

describe.skipIf(!usable)('guessing a password', () => {
  afterAll(() => pool.end());

  it('counts the visitor, not the address the website passes the request on from', async () => {
    for (let i = 0; i < 10; i += 1) {
      expect((await guessThrough('198.51.100.7', `76.76.21.${i}`, i)).status).toBe(401);
    }
    expect((await guessThrough('198.51.100.7', '76.76.21.99', 11)).status).toBe(429);
    // Somebody else, passed on from an address the guesser came through as well.
    expect((await guessThrough('198.51.100.8', '76.76.21.1', 1)).status).toBe(401);
  });

  it('is stopped for a caller who leaves the website out and makes up names', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 101; i += 1) {
      statuses.push((await guessThrough(`203.0.113.${i}`, '192.0.2.44', i)).status);
    }
    expect(statuses.slice(0, 100).every((status) => status === 401)).toBe(true);
    expect(statuses[100]).toBe(429);
  });

  it('is stopped for the account, whatever address each guess comes from', async () => {
    const guess = (email: string, n: number) =>
      post('/auth/login', `10.1.${n}.1`, { email, password: `guess number ${n}` });
    for (let i = 0; i < 30; i += 1) {
      expect((await guess('Someone@example.invalid', i)).status).toBe(401);
    }
    // The same address in other letters is the same account.
    expect((await guess(' someone@EXAMPLE.invalid', 31)).status).toBe(429);
    expect((await guess('another@example.invalid', 32)).status).toBe(401);
  });
});
