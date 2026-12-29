import { randomUUID } from 'node:crypto';

import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { testDatabaseUrl } from './helpers/testDatabase';

/**
 * Who may open which conversation, over HTTP and on a real database. Writes,
 * so it runs only on a database whose name says it is for tests.
 */
const url = testDatabaseUrl('chatAccess');
const usable = url !== null;
if (usable) process.env.DATABASE_URL = url;

// The answer itself is not what is tested here.
vi.mock('../src/services/agentOrchestrator', () => ({
  graphOrchestrator: {
    handle: vi.fn(async () => ({ content: 'ok', metadata: { trace: [], layers: null } })),
  },
}));

const { createApp } = await import('../src/app');
const { pool, query } = await import('../src/db/pool');
const { sendMessage } = await import('../src/services/chatService');
const { setMailSenderForTests } = await import('../src/services/mailer');
const sent: Array<{ to: string; text: string }> = [];
setMailSenderForTests(async (mail) => {
  sent.push(mail);
});
const app = createApp();
const { graphOrchestrator } = await import('../src/services/agentOrchestrator');
const API = '/api/v1';
const SECRET_SPOT = { latitude: 13.34567, longitude: 74.69999 };

type Browser = ReturnType<typeof request.agent>;
const start = async (browser: Browser, token?: string): Promise<string> => {
  const reply = await browser
    .post(`${API}/chat/sessions`)
    .set(token ? { Authorization: `Bearer ${token}` } : {})
    .send({ locale: 'en' });
  expect(reply.status).toBe(201);
  return reply.body.session.id as string;
};
const say = (browser: Browser, sessionId: string, token?: string) =>
  browser
    .post(`${API}/chat/messages`)
    .set(token ? { Authorization: `Bearer ${token}` } : {})
    .send({ sessionId, content: 'Is it windy here?', location: SECRET_SPOT });
const emails: string[] = [];
const signUp = async (browser: Browser): Promise<string> => {
  const email = `t-${randomUUID()}@example.test`;
  emails.push(email);
  const asked = await browser
    .post(`${API}/auth/register`)
    .send({ email, password: 'correct horse', displayName: 'Test' });
  expect(asked.status).toBe(202);
  // An account exists only once the emailed link is opened.
  const link = sent
    .filter((mail) => mail.to === email)
    .at(-1)
    ?.text.match(/#token=([\w-]{43})/);
  const reply = await browser.post(`${API}/auth/verify-email`).send({ token: link?.[1] });
  expect(reply.status).toBe(200);
  return reply.body.token as string;
};

describe.skipIf(!usable)('conversation ownership', () => {
  const a = request.agent(app);
  const b = request.agent(app);
  let mine = '';

  beforeAll(async () => {
    mine = await start(a);
    expect((await say(a, mine)).status).toBe(201);
    await start(b);
  });
  afterAll(async () => {
    await query('DELETE FROM users WHERE email = ANY($1)', [emails]);
    await query('DELETE FROM anonymous_visitors');
    await query('DELETE FROM chat_sessions');
    await pool.end();
  });

  it('lets a signed-out browser use its own conversation', async () => {
    const thread = await a.get(`${API}/chat/sessions/${mine}/messages`);
    expect(thread.body.messages).toHaveLength(2);
    expect(thread.body.messages[0].location.latitude).toBeCloseTo(SECRET_SPOT.latitude, 4);
    expect(thread.headers['cache-control']).toBe('no-store');
    expect((await a.get(`${API}/chat/sessions`)).body.sessions).toHaveLength(1);
    expect((await a.get(`${API}/dashboard/history`)).body.sessions).toHaveLength(1);
  });

  it.each(['another browser', 'a caller with no cookie', 'a made-up cookie'])(
    'shows %s nothing, even with the id',
    async (who) => {
      const other = who === 'another browser' ? b : request.agent(app);
      const cookie: Record<string, string> =
        who === 'a made-up cookie' ? { Cookie: `sd_visitor=${'A'.repeat(43)}` } : {};
      const list = await other.get(`${API}/chat/sessions`).set(cookie);
      expect(list.body.sessions.map((s: { id: string }) => s.id)).not.toContain(mine);
      const history = await other.get(`${API}/dashboard/history`).set(cookie);
      expect(history.body.sessions.map((s: { id: string }) => s.id)).not.toContain(mine);
      for (const path of [`${mine}`, `${mine}/messages`]) {
        const reply = await other.get(`${API}/chat/sessions/${path}`).set(cookie);
        expect(reply.status).toBe(404);
        expect(reply.text).not.toContain('13.34');
      }
      expect((await say(other, mine).set(cookie)).status).toBe(404);
      for (const method of ['delete', 'put', 'patch'] as const) {
        expect((await other[method](`${API}/chat/sessions/${mine}`).set(cookie)).status).toBe(404);
      }
      const { rows } = await query<{ n: number }>(
        'SELECT count(*)::int AS n FROM chat_messages WHERE session_id = $1',
        [mine],
      );
      expect(rows[0]?.n).toBe(2);
    },
  );

  it.each(['a signed-out browser', 'an account'])(
    'changes the language of the same conversation for %s',
    async (who) => {
      const browser = request.agent(app);
      const token = who === 'an account' ? await signUp(browser) : undefined;
      const auth: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      const id = await start(browser, token);
      const before = (await browser.get(`${API}/chat/sessions`).set(auth)).body.sessions.length;
      const ask = (caller: Browser, locale: unknown, headers = auth) =>
        caller
          .post(`${API}/chat/messages`)
          .set(headers)
          .send({ sessionId: id, content: 'Is it windy here?', locale });
      for (const locale of ['en', 'kn', 'en', 'kn']) {
        expect((await ask(browser, locale)).status).toBe(201);
        const [asked] = vi.mocked(graphOrchestrator.handle).mock.calls.at(-1)!;
        expect(asked.locale).toBe(locale);
      }
      // Earlier questions are still there for the next answer to build on.
      expect(vi.mocked(graphOrchestrator.handle).mock.calls.at(-1)![0].history).toHaveLength(6);
      const { body } = await browser.get(`${API}/chat/sessions/${id}`).set(auth);
      expect(body.session).toMatchObject({ id, locale: 'kn' });
      const thread = await browser.get(`${API}/chat/sessions/${id}/messages`).set(auth);
      expect(thread.body.messages).toHaveLength(8);
      expect((await browser.get(`${API}/chat/sessions`).set(auth)).body.sessions).toHaveLength(
        before,
      );
      // Naming a language opens nothing, and only a language is taken.
      expect((await ask(b, 'ta', {})).status).toBe(404);
      expect((await ask(browser, "kn'; --")).status).toBe(400);
      const after = await browser.get(`${API}/chat/sessions/${id}`).set(auth);
      expect(after.body.session.locale).toBe('kn');
    },
  );

  it('ignores an owner named in the request', async () => {
    const reply = await b
      .post(`${API}/chat/sessions`)
      .send({ userId: randomUUID(), visitorHash: 'x', owner: { userId: 'x' } });
    const { rows } = await query<{ user_id: string | null }>(
      'SELECT user_id FROM chat_sessions WHERE id = $1',
      [reply.body.session.id],
    );
    expect(rows[0]?.user_id).toBeNull();
  });

  it('keeps accounts apart from each other and from signed-out browsers', async () => {
    const [p, q] = [request.agent(app), request.agent(app)];
    const [pt, qt] = [await signUp(p), await signUp(q)];
    const theirs = await start(p, pt);
    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    expect((await p.get(`${API}/chat/sessions/${theirs}`).set(as(pt))).status).toBe(200);
    expect((await q.get(`${API}/chat/sessions/${theirs}`).set(as(qt))).status).toBe(404);
    expect((await a.get(`${API}/chat/sessions/${theirs}`)).status).toBe(404);
    expect((await p.get(`${API}/chat/sessions/${mine}`).set(as(pt))).status).toBe(404);
    expect((await say(q, theirs, qt)).status).toBe(404);
  });

  it('does not carry a signed-out chat into the next account on the phone', async () => {
    const phone = request.agent(app);
    const before = await start(phone);
    const token = await signUp(phone);
    const as = { Authorization: `Bearer ${token}` };
    expect((await phone.get(`${API}/chat/sessions`).set(as)).body.sessions).toEqual([]);
    expect((await phone.get(`${API}/chat/sessions/${before}`)).status).toBe(404);
  });

  it('makes a copied token useless after signing out', async () => {
    const phone = request.agent(app);
    const as = { Authorization: `Bearer ${await signUp(phone)}` };
    expect((await phone.get(`${API}/auth/me`).set(as)).status).toBe(200);
    await phone.post(`${API}/auth/logout`).set(as);
    expect((await phone.get(`${API}/auth/me`).set(as)).status).toBe(401);
  });

  it('leaves conversations from before ownership existed closed, and kept', async () => {
    const { rows } = await query<{ id: string }>(
      `INSERT INTO chat_sessions (title) VALUES ('old') RETURNING id`,
    );
    const old = rows[0]!.id;
    for (const browser of [a, request.agent(app)]) {
      expect((await browser.get(`${API}/chat/sessions/${old}`)).status).toBe(404);
      const list = await browser.get(`${API}/chat/sessions`);
      expect(list.body.sessions.map((s: { id: string }) => s.id)).not.toContain(old);
    }
    expect((await query('SELECT 1 FROM chat_sessions WHERE id = $1', [old])).rows).toHaveLength(1);
  });

  it('deletes only chats without an owner and without a message for a month', async () => {
    const { clearOldChats } = await import('../src/services/visitorService');
    const c = request.agent(app);
    const chats = {
      gone: await start(c),
      recentMessage: await start(c),
      justSignedOut: await start(c),
      visitor: await start(c),
      account: await start(c),
    };
    for (const id of [chats.gone, chats.recentMessage, chats.visitor]) await say(c, id);
    const old = `now() - interval '31 days'`;
    const { gone, recentMessage, justSignedOut, visitor, account } = chats;
    const email = `t-${randomUUID()}@example.test`;
    emails.push(email);
    await query(
      `WITH owner AS (INSERT INTO users (email, display_name, password_hash)
                      VALUES ($1, 'Test', 'not used') RETURNING id)
       UPDATE chat_sessions SET visitor_hash = NULL, user_id = owner.id FROM owner
        WHERE chat_sessions.id = $2`,
      [email, account],
    );
    await query(`UPDATE chat_messages SET created_at = ${old} WHERE session_id = ANY($1::uuid[])`, [
      [gone, visitor],
    ]);
    await query(
      `UPDATE chat_messages SET created_at = now() - interval '29 days' WHERE session_id = $1`,
      [recentMessage],
    );
    await query(`UPDATE chat_sessions SET created_at = ${old} WHERE id = ANY($1::uuid[])`, [
      [gone, recentMessage, visitor, account],
    ]);
    // As the database does it when the credential ends: `updated_at` becomes today.
    await query('UPDATE chat_sessions SET visitor_hash = NULL WHERE id = ANY($1::uuid[])', [
      [gone, recentMessage, justSignedOut],
    ]);
    const left = async (): Promise<string[]> => {
      const { rows } = await query<{ id: string }>(
        'SELECT id FROM chat_sessions WHERE id = ANY($1::uuid[])',
        [Object.values(chats)],
      );
      return rows.map(({ id }) => id).sort();
    };

    // Counted first: nothing goes until it is switched on.
    expect(await clearOldChats()).toMatchObject({ counted: 1, deleted: 0 });
    expect(await left()).toEqual(Object.values(chats).sort());

    expect((await clearOldChats(true)).deleted).toBe(1);
    expect(await left()).toEqual([recentMessage, justSignedOut, visitor, account].sort());
    expect(
      (await query('SELECT 1 FROM chat_messages WHERE session_id = $1', [gone])).rows,
    ).toHaveLength(0);
  });

  it('ends with the credential', async () => {
    const c = request.agent(app);
    const id = await start(c);
    await query(`UPDATE anonymous_visitors v SET expires_at = now() - interval '1 second'
                  FROM chat_sessions s WHERE s.id = '${id}' AND s.visitor_hash = v.credential_hash`);
    expect((await c.get(`${API}/chat/sessions/${id}`)).status).toBe(404);
  });

  it('sends the credential only as a protected cookie', async () => {
    const reply = await request(app).post(`${API}/chat/sessions`).send({});
    const cookie = String(reply.headers['set-cookie']);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    const secret = /sd_visitor=([^;]+)/.exec(cookie)?.[1] ?? '';
    expect(secret).toHaveLength(43);
    expect(reply.text).not.toContain(secret);
    const { rows } = await query<{ hash: string }>(
      `SELECT encode(credential_hash, 'escape') AS hash FROM anonymous_visitors`,
    );
    expect(rows.map((row) => row.hash)).not.toContain(secret);
  });

  it('refuses changes asked for by another site', async () => {
    const reply = await a
      .post(`${API}/chat/sessions`)
      .set('Origin', 'https://evil.example')
      .send({});
    expect(reply.status).toBe(403);
  });

  it('holds no database connection while an answer is being worked out', async () => {
    const { rows } = await query<{ visitor_hash: Buffer }>(
      'SELECT visitor_hash FROM chat_sessions WHERE id = $1',
      [mine],
    );
    let busy = -1;
    await sendMessage(
      {
        sessionId: mine,
        content: 'hello',
        requester: { userId: null, visitorHash: rows[0]!.visitor_hash },
      },
      {
        handle: async () => {
          busy = pool.totalCount - pool.idleCount;
          return { content: 'ok', metadata: { trace: [], layers: null } as never };
        },
      },
    );
    expect(busy).toBe(0);
  });

  it('answers bad input as bad input', async () => {
    const nul = await say(a, mine).send({ sessionId: mine, content: 'a\0b' });
    expect(nul.status).toBe(400);
    const huge = await a
      .post(`${API}/chat/messages`)
      .send({ sessionId: mine, content: 'x'.repeat(150_000) });
    expect(huge.status).toBe(413);
  });
});
