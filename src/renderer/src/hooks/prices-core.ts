import type { GamePriceEntry } from "@types";

type Fetch = (ids: string[]) => Promise<Record<string, GamePriceEntry>>;

/**
 * Shared price cache: every caller's ids from one tick go out as one request, and an id is
 * fetched once per app run (Rust keeps the 6 h cache). An id left out of the answer failed to load,
 * so it is retried on the next ask, like a failed request.
 */
export function createPriceLoader(fetch: Fetch, delayMs = 30) {
  const cache = new Map<string, GamePriceEntry>();
  const inFlight = new Set<string>();
  const listeners = new Set<() => void>();
  let pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let version = 0;
  let generation = 0;

  const notify = () => {
    version += 1;
    listeners.forEach((listener) => listener());
  };

  const flush = async () => {
    timer = null;
    const ids = [...pending];
    pending = new Set();
    ids.forEach((id) => inFlight.add(id));
    const started = generation;
    try {
      const result = await fetch(ids);
      if (started !== generation) return;
      for (const id of ids) if (result[id]) cache.set(id, result[id]);
      notify();
    } catch {
      // Left out of the cache, so the next ask tries again.
    } finally {
      if (started === generation) ids.forEach((id) => inFlight.delete(id));
    }
  };

  return {
    request(ids: string[]) {
      for (const id of ids) {
        if (!cache.has(id) && !inFlight.has(id)) pending.add(id);
      }
      if (pending.size && !timer) timer = setTimeout(flush, delayMs);
    },
    /** Asks for every known id again (the currency changed); old prices show until then. */
    refresh() {
      generation += 1;
      pending = new Set([...pending, ...inFlight, ...cache.keys()]);
      inFlight.clear();
      if (pending.size && !timer) timer = setTimeout(flush, delayMs);
    },
    get: (id: string) => cache.get(id),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => version,
  };
}

export const isOnSale = (entry?: GamePriceEntry | null) =>
  (entry?.price?.discountPercent ?? 0) > 0;
