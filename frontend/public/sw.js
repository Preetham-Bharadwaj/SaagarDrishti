/*
 * Lets the app itself open without internet. Registered by the live page only, and only
 * in a production build (src/lib/offlineApp.ts).
 *
 * Kept: the page at "/" (the same for everybody: nothing about a user is in it), the
 * script and style files it needs, the icons and the simple coast outline.
 * Never kept: anything from the API, sign-in, the simulation pages, and map pictures,
 * whose owners do not allow it. A saved trip is not here either: the page keeps it.
 *
 * "/" is fetched fresh whenever there is a connection. A new version replaces the old
 * one only once every file it needs has arrived, so what is kept always works.
 */
const VERSION = 1;
const SHELL = `sd-shell-${VERSION}`;
const FILES = `sd-files-${VERSION}`;
const FIXED = [
  '/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/offline/coast.json',
  '/manifest.webmanifest',
];
/** On a weak signal the kept page is shown after this, while the new one is still coming. */
const PATIENCE_MS = 4000;
const STATIC = '/_next/static/';

/** The files a page or a style sheet names. */
function filesIn(text) {
  const named = text.match(
    /(?:\/_next\/)?static\/(?:chunks|css|media)\/[\w./~%@()[\]-]+\.(?:js|css|woff2?|png|svg)/g,
  );
  return [
    ...new Set((named ?? []).map((path) => (path.startsWith('/') ? path : `/_next/${path}`))),
  ];
}

async function keepFiles(paths) {
  const files = await caches.open(FILES);
  const seen = new Set();
  const keep = async (path) => {
    if (seen.has(path)) return;
    seen.add(path);
    let response = await files.match(path);
    if (!response) {
      response = await fetch(path);
      if (!response.ok) throw new Error('A file of the app could not be fetched');
      await files.put(path, response.clone());
    }
    // A style sheet names its own pictures, relative to where it lies.
    if (path.endsWith('.css')) {
      const css = await response.text();
      const inside = [...css.matchAll(/url\(["']?([^"')]+)["']?\)/g)]
        .map(([, url]) => new URL(url, new URL(path, self.location.origin)))
        .filter((url) => url.origin === self.location.origin && url.pathname.startsWith(STATIC));
      await Promise.all(inside.map((url) => keep(url.pathname)));
    }
  };
  await Promise.all(paths.map(keep));
  return seen;
}

/** Keeps this version of the page once all of it is here. True when it is a new one. */
async function keepShell(response) {
  if (!response.ok || response.redirected) return false;
  const html = await response.clone().text();
  const shell = await caches.open(SHELL);
  const before = await shell.match('/');
  const old = before ? await before.text() : null;
  if (old === html) return false;
  await keepFiles(filesIn(html));
  await shell.put('/', response);
  return old !== null;
}

async function refreshShell() {
  return keepShell(await fetch('/', { cache: 'no-store', credentials: 'omit' }));
}

async function tellPages(message) {
  for (const client of await self.clients.matchAll({ type: 'window' })) client.postMessage(message);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      await (await caches.open(FILES)).addAll(FIXED);
      await refreshShell();
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith('sd-') && name !== SHELL && name !== FILES)
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

/** The page itself: new when it can be had in time, else the kept one. */
async function openPage(event) {
  const kept = await (await caches.open(SHELL)).match('/');
  const fresh = fetch(event.request).then((response) => {
    const copy = response.clone();
    event.waitUntil(
      keepShell(copy)
        .then((isNew) => (isNew && shownKept ? tellPages({ type: 'NEW_VERSION' }) : undefined))
        .catch(() => undefined),
    );
    return response;
  });
  let shownKept = false;
  if (!kept) return fresh;
  event.waitUntil(fresh.catch(() => undefined));
  const late = new Promise((resolve) => setTimeout(() => resolve(null), PATIENCE_MS));
  const first = await Promise.race([fresh.catch(() => null), late]);
  // A server that answers with an error of its own is as good as one out of reach.
  if (first && first.status < 500) return first;
  shownKept = true;
  return kept;
}

/** Whether the page asking is the live one. Files of other pages are not kept. */
async function fromLivePage(event) {
  const client = event.clientId ? await self.clients.get(event.clientId) : null;
  return client !== null && client !== undefined && new URL(client.url).pathname === '/';
}

async function openFile(event) {
  const files = await caches.open(FILES);
  const kept = await files.match(new URL(event.request.url).pathname);
  if (kept) return kept;
  const response = await fetch(event.request);
  if (response.ok && (await fromLivePage(event))) {
    event.waitUntil(files.put(new URL(event.request.url).pathname, response.clone()));
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    if (url.pathname === '/') event.respondWith(openPage(event));
    else if (url.pathname === '/login' || url.pathname === '/dashboard') {
      // Neither can work without the server: back to what does.
      event.respondWith(fetch(request).catch(() => Response.redirect('/', 302)));
    }
    return;
  }
  if (url.pathname.startsWith(STATIC) || FIXED.includes(url.pathname)) {
    event.respondWith(openFile(event));
  }
});

self.addEventListener('message', (event) => {
  const { type, files = [] } = event.data ?? {};
  const reply = (message) => event.ports[0]?.postMessage(message);
  if (type === 'KEEP') {
    // What the open page has loaded, the map included. Anything else is of an older version.
    event.waitUntil(
      (async () => {
        try {
          const shell = await (await caches.open(SHELL)).match('/');
          if (!shell) await refreshShell();
          const html = await (await (await caches.open(SHELL)).match('/')).text();
          const wanted = await keepFiles([
            ...new Set([...filesIn(html), ...files.filter((path) => path.startsWith(STATIC))]),
          ]);
          const cache = await caches.open(FILES);
          for (const request of await cache.keys()) {
            const { pathname } = new URL(request.url);
            if (!wanted.has(pathname) && !FIXED.includes(pathname)) await cache.delete(request);
          }
          reply({ ready: true });
        } catch {
          reply({ ready: false });
        }
      })(),
    );
  } else if (type === 'CHECK') {
    event.waitUntil(
      refreshShell()
        .then((isNew) => (isNew ? tellPages({ type: 'NEW_VERSION' }) : undefined))
        .catch(() => undefined),
    );
  }
});
