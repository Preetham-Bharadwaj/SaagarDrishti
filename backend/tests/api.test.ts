import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// No test here may touch a real database, whatever the developer has running.
vi.mock('../src/db/pool', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/db/pool')>();
  return {
    ...original,
    checkDatabaseHealth: vi.fn(async () => ({
      database: 'down' as const,
      postgis: 'down' as const,
      postgisVersion: null,
    })),
  };
});

// Fake providers so the fallback order can be tested without network or keys.
const invokeGemini = vi.fn();
const invokeGroq = vi.fn();
vi.mock('../src/llm/providers', () => ({
  providerChain: () => [
    { name: 'gemini', model: 'gemini-test', timeoutMs: 1_000, client: { invoke: invokeGemini } },
    { name: 'groq', model: 'groq-test', timeoutMs: 1_000, client: { invoke: invokeGroq } },
  ],
  resetProviders: () => undefined,
}));

const { createApp } = await import('../src/app');
const { generateText } = await import('../src/llm/client');
const { buildGraph } = await import('../src/orchestrator/graph');

const app = createApp();

describe('HTTP API (Supertest)', () => {
  it('GET / identifies the service', async () => {
    const response = await request(app).get('/');
    expect(response.status).toBe(200);
    expect(response.body.service).toBe('saagardrishti-api');
  });

  it('GET /health answers 200 and reports the database honestly as down', async () => {
    const response = await request(app).get('/health');
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('degraded');
    expect(response.body.dependencies.database).toBe('down');
    expect(response.body.language.chain).toEqual([
      { provider: 'gemini', model: 'gemini-test' },
      { provider: 'groq', model: 'groq-test' },
    ]);
  });

  it('GET /health/ready is 503 while the database is down', async () => {
    const response = await request(app).get('/health/ready');
    expect(response.status).toBe(503);
    expect(response.body.ready).toBe(false);
  });

  it('unknown routes return a structured 404', async () => {
    const response = await request(app).get('/api/v1/does-not-exist');
    expect(response.status).toBe(404);
  });

  it('rejects an invalid route-plan body before doing any work', async () => {
    const response = await request(app)
      .post('/api/v1/route/plan')
      .send({ origin: { latitude: 200, longitude: 74 } });
    expect(response.status).toBe(400);
  });

  it('rejects malformed JSON with 400, not 500', async () => {
    const response = await request(app)
      .post('/api/v1/route/plan')
      .set('Content-Type', 'application/json')
      .send('{"origin":');
    expect(response.status).toBe(400);
  });

  it('allows the configured frontend origin and refuses others', async () => {
    const allowed = await request(app).get('/').set('Origin', 'http://localhost:3000');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');

    const refused = await request(app).get('/').set('Origin', 'https://evil.example');
    expect(refused.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('compressed replies', () => {
  it('shrinks what is large, and never a sign-in reply', async () => {
    const big = await request(app).get('/api/v1/alerts?limit=abc').set('Accept-Encoding', 'gzip');
    // Too small to be worth it.
    expect(big.headers['content-encoding']).toBeUndefined();
    const { createApp } = await import('../src/app');
    const { apiRouter } = await import('../src/routes');
    const { authRouter } = await import('../src/routes/auth');
    const long = { text: 'sea '.repeat(2000) };
    apiRouter.get('/large-for-test', (_req, res) => void res.json(long));
    authRouter.get('/large-for-test', (_req, res) => void res.json(long));
    const again = createApp();
    const ask = (path: string) =>
      request(again).get(`/api/v1${path}`).set('Accept-Encoding', 'gzip');
    expect((await ask('/large-for-test')).headers['content-encoding']).toBe('gzip');
    expect((await ask('/auth/large-for-test')).headers['content-encoding']).toBeUndefined();
  });
});

describe('LLM provider fallback', () => {
  beforeEach(() => {
    invokeGemini.mockReset();
    invokeGroq.mockReset();
  });

  it('uses the primary provider when it answers', async () => {
    invokeGemini.mockResolvedValue({ content: 'from gemini', response_metadata: {} });
    const result = await generateText('system', 'user');
    expect(result).toMatchObject({ ok: true, value: { text: 'from gemini', provider: 'gemini' } });
    expect(invokeGroq).not.toHaveBeenCalled();
  });

  it('falls back to Groq and says so when Gemini fails', async () => {
    invokeGemini.mockRejectedValue(new Error('503 high demand'));
    invokeGroq.mockResolvedValue({ content: 'from groq', response_metadata: {} });
    const result = await generateText('system', 'user');
    expect(result).toMatchObject({ ok: true, value: { text: 'from groq', provider: 'groq' } });
  });

  it('reports failure, never success, when every provider fails', async () => {
    invokeGemini.mockRejectedValue(new Error('quota'));
    invokeGroq.mockRejectedValue(new Error('rate limited'));
    const result = await generateText('system', 'user');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain('gemini: quota');
      expect(result.reason).toContain('groq: rate limited');
    }
  });

  it('flags Groq output cut off at its token cap as truncated', async () => {
    invokeGemini.mockRejectedValue(new Error('down'));
    invokeGroq.mockResolvedValue({
      content: 'partial',
      response_metadata: { finish_reason: 'length' },
    });
    const result = await generateText('system', 'user');
    expect(result.ok && result.value.truncated).toBe(true);
  });
});

describe('LangGraph.js workflow', () => {
  it('compiles with every agent node wired in', () => {
    const nodes = Object.keys(buildGraph().nodes);
    for (const name of [
      'detect_language',
      'plan_query',
      'resolve_location',
      'weather_agent',
      'pfz_agent',
      'ocean_data_agent',
      'gis_risk_agent',
      'route_agent',
      'respond',
    ]) {
      expect(nodes).toContain(name);
    }
  });
});
