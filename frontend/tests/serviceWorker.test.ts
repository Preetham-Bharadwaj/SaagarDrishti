/** `public/sw.js` run as it is, with a stand-in for the browser around it. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { beforeEach, describe, expect, it } from 'vitest';

const ORIGIN = 'https://app.test';
const CODE = readFileSync(join(__dirname, '../public/sw.js'), 'utf8');

class FakeCache {
  readonly held = new Map<string, Response>();
  private key = (what: string | { url: string }) =>
    new URL(typeof what === 'string' ? what : what.url, ORIGIN).pathname;
  match = async (what: string | { url: string }) => this.held.get(this.key(what))?.clone();
  put = async (what: string | { url: string }, response: Response) =>
    void this.held.set(this.key(what), response);
  keys = async () => [...this.held.keys()].map((path) => ({ url: ORIGIN + path }));
  delete = async (what: string | { url: string }) => this.held.delete(this.key(what));
  addAll = async (paths: string[]) => {
    for (const path of paths) await this.put(path, new Response('fixed'));
  };
}

type Page = { url: string; got: Array<{ type: string }> };

function start() {
  const stores = new Map<string, FakeCache>();
  const handlers = new Map<string, (event: unknown) => void>();
  const site = new Map<string, () => Response>();
  const asked: string[] = [];
  const net = { up: true };
  const pages = new Map<string, Page>();
  const caches = {
    open: async (name: string) => {
      const store = stores.get(name) ?? new FakeCache();
      stores.set(name, store);
      return store;
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const client = (page: Page) => ({
    url: page.url,
    postMessage: (message: { type: string }) => page.got.push(message),
  });
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (name: string, handler: (event: unknown) => void) =>
      handlers.set(name, handler),
    skipWaiting: async () => undefined,
    clients: {
      claim: async () => undefined,
      matchAll: async () => [...pages.values()].map(client),
      get: async (id: string) => {
        const page = pages.get(id);
        return page && client(page);
      },
    },
  };
  const fetch = async (what: string | { url: string }) => {
    const { pathname } = new URL(typeof what === 'string' ? what : what.url, ORIGIN);
    asked.push(pathname);
    if (!net.up) throw new TypeError('offline');
    return site.get(pathname)?.() ?? new Response('missing', { status: 404 });
  };
  // `redirect` in Node wants a whole address; a browser does not.
  class PageResponse extends Response {
    static override redirect(to: string, status?: number) {
      return Response.redirect(new URL(to, ORIGIN), status);
    }
  }
  runInNewContext(CODE, {
    self,
    caches,
    fetch,
    URL,
    Response: PageResponse,
    setTimeout,
    Set,
    Promise,
  });

  const fire = async (name: string, event: Record<string, unknown>) => {
    const waits: Promise<unknown>[] = [];
    let answer: Promise<Response> | null = null;
    handlers.get(name)?.({
      ...event,
      waitUntil: (work: Promise<unknown>) => waits.push(work),
      respondWith: (reply: Promise<Response>) => {
        answer = Promise.resolve(reply);
      },
    });
    const given = answer as Promise<Response> | null;
    const response = given ? await given : null;
    await Promise.all(waits);
    return response;
  };
  return {
    stores,
    site,
    asked,
    net,
    pages,
    install: () => fire('install', {}),
    open: (path: string) =>
      fire('fetch', { request: { url: ORIGIN + path, method: 'GET', mode: 'navigate' } }),
    get: (path: string, clientId = 'live', origin = ORIGIN) =>
      fire('fetch', { clientId, request: { url: origin + path, method: 'GET', mode: 'cors' } }),
    tell: async (data: object) => {
      const replies: unknown[] = [];
      await fire('message', { data, ports: [{ postMessage: (m: unknown) => replies.push(m) }] });
      return replies;
    },
  };
}

const page = (build: string) => () =>
  new Response(
    `<script src="/_next/static/chunks/${build}.js"></script><link href="/_next/static/css/${build}.css">`,
  );
function publish(worker: ReturnType<typeof start>, build: string) {
  worker.site.set('/', page(build));
  worker.site.set(`/_next/static/chunks/${build}.js`, () => new Response(`code ${build}`));
  worker.site.set(
    `/_next/static/css/${build}.css`,
    () => new Response(`@font-face{src:url(../media/${build}.woff2)}`),
  );
  worker.site.set(`/_next/static/media/${build}.woff2`, () => new Response('font'));
}

const files = (worker: ReturnType<typeof start>) => [
  ...(worker.stores.get('sd-files-1')?.held.keys() ?? []),
];

let worker: ReturnType<typeof start>;
beforeEach(async () => {
  worker = start();
  worker.pages.set('live', { url: `${ORIGIN}/`, got: [] });
  worker.pages.set('demo', { url: `${ORIGIN}/simulation`, got: [] });
  publish(worker, 'one');
  await worker.install();
});

describe('the offline app', () => {
  it('opens with no network, with every file it needs', async () => {
    worker.net.up = false;
    expect(await (await worker.open('/'))?.text()).toContain('one.js');
    for (const path of ['chunks/one.js', 'css/one.css', 'media/one.woff2']) {
      expect((await worker.get(`/_next/static/${path}`))?.status).toBe(200);
    }
    expect((await worker.get('/offline/coast.json'))?.status).toBe(200);
  });

  it('never touches the API, health, sign-in answers, or the pictures of a map', async () => {
    for (const path of ['/api/v1/alerts', '/health', '/api/v1/auth/me']) {
      expect(await worker.get(path)).toBeNull();
    }
    expect(await worker.get('/6/40/30.png', 'live', 'https://tile.openstreetmap.org')).toBeNull();
    expect(await worker.open('/simulation')).toBeNull();
    expect(await worker.open('/verify-email')).toBeNull();
    expect([...worker.stores.values()].flatMap(({ held }) => [...held.keys()])).not.toContain(
      '/api/v1/alerts',
    );
  });

  it('keeps no file of the simulation pages', async () => {
    worker.site.set('/_next/static/chunks/demo.js', () => new Response('demo'));
    expect((await worker.get('/_next/static/chunks/demo.js', 'demo'))?.status).toBe(200);
    expect(files(worker)).not.toContain('/_next/static/chunks/demo.js');
  });

  it('goes back to the app from a page that cannot work without the server', async () => {
    worker.net.up = false;
    expect((await worker.open('/login'))?.headers.get('location')).toBe(`${ORIGIN}/`);
  });

  it('takes a new version over whole, or not at all', async () => {
    publish(worker, 'two');
    worker.site.delete('/_next/static/chunks/two.js');
    await worker.open('/');
    worker.net.up = false;
    expect(await (await worker.open('/'))?.text()).toContain('one.js');

    worker.net.up = true;
    publish(worker, 'two');
    await worker.open('/');
    worker.net.up = false;
    expect(await (await worker.open('/'))?.text()).toContain('two.js');
    expect((await worker.get('/_next/static/chunks/two.js'))?.status).toBe(200);
  });

  it('serves the kept app when the site answers with an error', async () => {
    worker.site.set('/', () => new Response('down', { status: 503 }));
    expect(await (await worker.open('/'))?.text()).toContain('one.js');
  });

  it('tells an open page of a newer version, and drops the files of the old one', async () => {
    publish(worker, 'two');
    await worker.tell({ type: 'CHECK' });
    expect(worker.pages.get('live')?.got).toEqual([{ type: 'NEW_VERSION' }]);
    expect(await worker.tell({ type: 'KEEP', files: ['/_next/static/chunks/two.js'] })).toEqual([
      { ready: true },
    ]);
    expect(files(worker).some((path) => path.includes('one'))).toBe(false);
  });

  it('does not call itself ready when a file is missing', async () => {
    expect(await worker.tell({ type: 'KEEP', files: ['/_next/static/chunks/gone.js'] })).toEqual([
      { ready: false },
    ]);
  });
});
