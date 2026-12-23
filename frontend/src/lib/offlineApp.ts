/**
 * The part of the app that opens without internet: `public/sw.js`, looked after from the
 * page. Production only. In development a worker left over from a production build on the
 * same address is removed, or it would stand between the editor and hot reload.
 */
const usable = (): boolean => typeof navigator !== 'undefined' && 'serviceWorker' in navigator;

/** By then the page has fetched what it fetches late. */
const KEEP_AFTER_MS = 8_000;

/** Names of the caches of `public/sw.js`. */
const OURS = 'sd-';

/** The script and style files this page has loaded, the map's among them. */
function loadedFiles(): string[] {
  const tags = [
    ...[...document.querySelectorAll<HTMLScriptElement>('script[src]')].map(({ src }) => src),
    ...[...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map(
      ({ href }) => href,
    ),
  ];
  const fetched = performance.getEntriesByType('resource').map(({ name }) => name);
  return [
    ...new Set(
      [...tags, ...fetched]
        .map((address) => new URL(address, window.location.href))
        .filter(({ origin }) => origin === window.location.origin)
        .map(({ pathname }) => pathname)
        .filter((path) => path.startsWith('/_next/static/')),
    ),
  ];
}

/**
 * Keeps everything this page is made of. False when it could not all be kept: then the
 * app must not say that it will open without internet.
 */
export async function keepAppReady(waitMs = 15_000): Promise<boolean> {
  if (!usable() || process.env.NODE_ENV !== 'production') return false;
  const registration = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), waitMs)),
  ]);
  const worker = registration?.active;
  if (!worker) return false;
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const giveUp = setTimeout(() => resolve(false), waitMs);
    channel.port1.onmessage = ({ data }: MessageEvent<{ ready?: boolean }>) => {
      clearTimeout(giveUp);
      resolve(data.ready === true);
    };
    worker.postMessage({ type: 'KEEP', files: loadedFiles() }, [channel.port2]);
  });
}

/** Asks whether a newer version of the app is out. The worker answers with `NEW_VERSION`. */
export function lookForNewVersion(): void {
  if (usable()) navigator.serviceWorker.controller?.postMessage({ type: 'CHECK' });
}

/** Starts looking after the offline app. Returns what stops it. */
export function startOfflineApp(onNewVersion: () => void): () => void {
  if (!usable()) return () => undefined;
  if (process.env.NODE_ENV !== 'production') {
    void navigator.serviceWorker.getRegistrations?.().then(async (registrations) => {
      const own = registrations.filter(({ active }) => active?.scriptURL.endsWith('/sw.js'));
      if (own.length === 0) return;
      await Promise.all(own.map((registration) => registration.unregister()));
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name.startsWith(OURS)).map((n) => caches.delete(n)));
    });
    return () => undefined;
  }
  const heard = ({ data }: MessageEvent<{ type?: string }>): void => {
    if (data?.type === 'NEW_VERSION') onNewVersion();
  };
  navigator.serviceWorker.addEventListener('message', heard);
  void navigator.serviceWorker
    .register('/sw.js', { updateViaCache: 'none' })
    .catch(() => undefined);
  // The parts fetched late (the map, the offline questions) are kept too, saved trip or not.
  const timer = setTimeout(() => void keepAppReady().catch(() => undefined), KEEP_AFTER_MS);
  return () => {
    clearTimeout(timer);
    navigator.serviceWorker.removeEventListener('message', heard);
  };
}
