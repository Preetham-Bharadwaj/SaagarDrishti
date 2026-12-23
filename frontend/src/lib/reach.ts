/**
 * Whether requests get through. `api.ts` reports each one here, and the connection
 * watch listens: the browser's own "online" only says that a network is joined, not
 * that anything can be reached over it.
 */
type Listener = (reached: boolean) => void;

const listeners = new Set<Listener>();
let lastReachedAt: string | null = null;

export function reportReach(reached: boolean): void {
  if (reached) lastReachedAt = new Date().toISOString();
  for (const listener of listeners) listener(reached);
}

export function onReach(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** When the server last answered anything, since this page was opened. */
export const lastReached = (): string | null => lastReachedAt;
