import { randomUUID } from 'node:crypto';

import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { testDatabaseUrl } from './helpers/testDatabase';

/**
 * Sign-up, email confirmation, password reset and Google sign-in, over HTTP on
 * a real database. Writes, so it runs only on a database named for tests.
 * Emails go to an outbox here; Google tokens are signed with a test key.
 */
const url = testDatabaseUrl('accounts');
const usable = url !== null;
if (usable) process.env.DATABASE_URL = url;
const CLIENT_ID = 'test-client.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_ID = CLIENT_ID;
// Each test then has its own address for the rate limits (see `agent`).
process.env.TRUST_PROXY = '1';

const { createApp } = await import('../src/app');
const { pool, query } = await import('../src/db/pool');
const { setMailSenderForTests } = await import('../src/services/mailer');
const { setGoogleKeysForTests } = await import('../src/services/authService');
const app = createApp();
const API = '/api/v1';

interface Mail {
  to: string;
  subject: string;
  text: string;
}
const outbox: Mail[] = [];
const tokenIn = (mail: Mail | undefined): string => {
  const found = mail?.text.match(/#token=([A-Za-z0-9_-]{43})/);
  if (!found?.[1]) throw new Error(`no link in ${mail?.subject ?? 'nothing'}`);
  return found[1];
};
const lastMailTo = (to: string): Mail | undefined => outbox.filter((m) => m.to === to).at(-1);
const newEmail = (): string => `acct-${randomUUID()}@example.test`;
const PASSWORD = 'tide table 42';

// Each test calls from its own address, so the per-address limits do not
// spill from one test into the next.
let ip = 0;
const agent = () => {
  ip += 1;
  const forwarded = `198.51.100.${ip}`;
  return {
    post: (path: string, body: object, token?: string) =>
      request(app)
        .post(`${API}${path}`)
        .set('X-Forwarded-For', forwarded)
        .set(token ? { Authorization: `Bearer ${token}` } : {})
        .send(body),
    get: (path: string, token?: string) =>
      request(app)
        .get(`${API}${path}`)
        .set('X-Forwarded-For', forwarded)
        .set(token ? { Authorization: `Bearer ${token}` } : {}),
  };
};

let privateKey: CryptoKey;
let otherKey: CryptoKey;
const googleToken = async (
  claims: Record<string, unknown>,
  options: { audience?: string; key?: CryptoKey } = {},
): Promise<string> =>
  new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setIssuer('https://accounts.google.com')
    .setAudience(options.audience ?? CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(options.key ?? privateKey);

const signUpAndConfirm = async (email: string): Promise<string> => {
  const a = agent();
  expect(
    (await a.post('/auth/register', { email, password: PASSWORD, displayName: 'T' })).status,
  ).toBe(202);
  const reply = await a.post('/auth/verify-email', { token: tokenIn(lastMailTo(email)) });
  expect(reply.status).toBe(200);
  return reply.body.token as string;
};

describe.skipIf(!usable)('accounts', () => {
  beforeAll(async () => {
    const pair = await generateKeyPair('RS256');
    privateKey = pair.privateKey as CryptoKey;
    otherKey = (await generateKeyPair('RS256')).privateKey as CryptoKey;
    const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: 'test', alg: 'RS256' };
    setGoogleKeysForTests(createLocalJWKSet({ keys: [jwk] }));
    setMailSenderForTests(async (mail) => {
      outbox.push(mail);
    });
  });
  beforeEach(() => {
    outbox.length = 0;
  });
  afterAll(async () => {
    setMailSenderForTests(null);
    await query(`DELETE FROM users WHERE email LIKE 'acct-%@example.test'`);
    await query(`DELETE FROM pending_signups WHERE email LIKE 'acct-%@example.test'`);
    await pool.end();
  });

  it('creates no account until the emailed link is opened', async () => {
    const email = newEmail();
    const a = agent();
    const reply = await a.post('/auth/register', { email, password: PASSWORD, displayName: 'T' });
    expect(reply.status).toBe(202);
    expect(reply.body.token).toBeUndefined();
    expect((await query('SELECT 1 FROM users WHERE email = $1', [email])).rowCount).toBe(0);

    const early = await a.post('/auth/login', { email, password: PASSWORD });
    expect(early.status).toBe(403);
    expect(early.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    // Someone without the password learns nothing about the pending sign-up.
    const guess = await a.post('/auth/login', { email, password: 'not the password' });
    expect(guess.status).toBe(401);

    const token = tokenIn(lastMailTo(email));
    const confirmed = await a.post('/auth/verify-email', { token });
    expect(confirmed.status).toBe(200);
    expect((await a.get('/auth/me', confirmed.body.token)).status).toBe(200);
    expect((await a.post('/auth/login', { email, password: PASSWORD })).status).toBe(200);

    const again = await a.post('/auth/verify-email', { token });
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('LINK_INVALID');
  }, 30_000); // Several password hashes: over 10 s when the whole suite runs at once.

  it('stores only a hash of each link, and no plaintext password', async () => {
    const email = newEmail();
    await agent().post('/auth/register', { email, password: PASSWORD, displayName: 'T' });
    const token = tokenIn(lastMailTo(email));
    const { rows } = await query<{ row: string }>(
      `SELECT row_to_json(p)::text AS row FROM pending_signups p WHERE email = $1`,
      [email],
    );
    expect(rows[0]?.row).toBeDefined();
    expect(rows[0]!.row).not.toContain(token);
    expect(rows[0]!.row).not.toContain(PASSWORD);
    expect(rows[0]!.row).toMatch(/\$2[aby]\$12\$/);
  });

  it('answers the same whether or not the address has an account', async () => {
    const taken = newEmail();
    await signUpAndConfirm(taken);
    outbox.length = 0;

    const forTaken = await agent().post('/auth/register', {
      email: taken,
      password: 'another password',
      displayName: 'Someone',
    });
    const forFree = await agent().post('/auth/register', {
      email: newEmail(),
      password: 'another password',
      displayName: 'Someone',
    });
    expect(forTaken.status).toBe(forFree.status);
    expect(forTaken.body).toEqual(forFree.body);
    // The owner is told, by email, and the password they have is unchanged.
    expect(lastMailTo(taken)?.subject).toMatch(/already have/i);
    expect((await agent().post('/auth/login', { email: taken, password: PASSWORD })).status).toBe(
      200,
    );

    const resetTaken = await agent().post('/auth/forgot-password', { email: taken });
    const resetFree = await agent().post('/auth/forgot-password', { email: newEmail() });
    expect(resetTaken.body).toEqual(resetFree.body);
  });

  it('keeps neither of two sign-ups for one address', async () => {
    const email = newEmail();
    await agent().post('/auth/register', { email, password: PASSWORD, displayName: 'Owner' });
    const ownerLink = tokenIn(lastMailTo(email));
    // Past the one-minute gap, a stranger signs up with the same address.
    await query(
      `UPDATE pending_signups SET created_at = now() - interval '2 minutes' WHERE email = $1`,
      [email],
    );
    await agent().post('/auth/register', { email, password: 'stranger pass', displayName: 'X' });
    const strangerLink = tokenIn(lastMailTo(email));
    expect(strangerLink).not.toBe(ownerLink);

    const opened = await agent().post('/auth/verify-email', { token: strangerLink });
    expect(opened.status).toBe(409);
    expect(opened.body.error.code).toBe('SIGNUP_CONFLICT');
    expect((await agent().post('/auth/verify-email', { token: ownerLink })).status).toBe(400);
    expect((await query('SELECT 1 FROM users WHERE email = $1', [email])).rowCount).toBe(0);
  });

  it('resets a password once, and signs out every earlier sign-in', async () => {
    const email = newEmail();
    const oldSession = await signUpAndConfirm(email);
    const a = agent();
    await a.post('/auth/forgot-password', { email });
    const token = tokenIn(lastMailTo(email));

    const reset = await a.post('/auth/reset-password', { token, password: 'a new password' });
    expect(reset.status).toBe(200);
    expect((await a.get('/auth/me', oldSession)).status).toBe(401);
    expect((await a.get('/auth/me', reset.body.token)).status).toBe(200);
    expect((await a.post('/auth/login', { email, password: PASSWORD })).status).toBe(401);
    expect((await a.post('/auth/login', { email, password: 'a new password' })).status).toBe(200);
    expect(
      (await a.post('/auth/reset-password', { token, password: 'third password' })).body.error.code,
    ).toBe('LINK_INVALID');
  });

  it('refuses an expired link and a made-up one', async () => {
    const email = newEmail();
    await signUpAndConfirm(email);
    await agent().post('/auth/forgot-password', { email });
    const token = tokenIn(lastMailTo(email));
    await query(
      `UPDATE account_tokens SET expires_at = now() - interval '1 second'
        WHERE user_id = (SELECT id FROM users WHERE email = $1)`,
      [email],
    );
    for (const attempt of [token, 'A'.repeat(43), 'not even the right shape']) {
      const reply = await agent().post('/auth/reset-password', {
        token: attempt,
        password: 'whatever pass',
      });
      expect(reply.status).toBe(400);
    }
  });

  it('signs in with Google only when Google signed the token for this app', async () => {
    const email = newEmail();
    const claims = { sub: `g-${randomUUID()}`, email, email_verified: true, name: 'Ravi' };
    const a = agent();

    const first = await a.post('/auth/google', { credential: await googleToken(claims) });
    expect(first.status).toBe(200);
    expect(first.body.user.displayName).toBe('Ravi');
    const second = await a.post('/auth/google', { credential: await googleToken(claims) });
    expect(second.body.user.id).toBe(first.body.user.id);

    const forOtherApp = await googleToken(claims, { audience: 'someone-else' });
    const forgedKey = await googleToken(claims, { key: otherKey });
    const unconfirmed = await googleToken({ ...claims, email_verified: false });
    for (const credential of [forOtherApp, forgedKey, unconfirmed]) {
      expect((await a.post('/auth/google', { credential })).status).toBe(401);
    }
  });

  it('joins Google to a confirmed account, and drops an unconfirmed password', async () => {
    const confirmed = newEmail();
    await signUpAndConfirm(confirmed);
    const joined = await agent().post('/auth/google', {
      credential: await googleToken({
        sub: `g-${randomUUID()}`,
        email: confirmed,
        email_verified: true,
      }),
    });
    expect(joined.status).toBe(200);
    expect(
      (await agent().post('/auth/login', { email: confirmed, password: PASSWORD })).status,
    ).toBe(200);

    // An account from before confirmation existed: nobody proved who set its password.
    const legacy = newEmail();
    await query(`INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, 'Old')`, [
      legacy,
      '$2a$12$abcdefghijklmnopqrstuuJ8E0JcU5pQ1Jr4b5PuK2vJ8xZQe3v5S',
    ]);
    const taken = await agent().post('/auth/google', {
      credential: await googleToken({
        sub: `g-${randomUUID()}`,
        email: legacy,
        email_verified: true,
      }),
    });
    expect(taken.status).toBe(200);
    const { rows } = await query<{ password_hash: string | null }>(
      'SELECT password_hash FROM users WHERE email = $1',
      [legacy],
    );
    expect(rows[0]?.password_hash).toBeNull();
  });

  it('says plainly when email is not set up, and offers what still works', async () => {
    setMailSenderForTests(null);
    try {
      const reply = await agent().post('/auth/register', {
        email: newEmail(),
        password: PASSWORD,
        displayName: 'T',
      });
      expect(reply.status).toBe(503);
      expect(reply.body.error.code).toBe('NOT_CONFIGURED');
      const options = await agent().get('/auth/options');
      expect(options.body).toEqual({ googleClientId: CLIENT_ID, emailSignup: false });
    } finally {
      setMailSenderForTests(async (mail) => {
        outbox.push(mail);
      });
    }
  });
});
