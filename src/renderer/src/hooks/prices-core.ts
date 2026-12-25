import type { GamePriceEntry, WishlistEntry } from "@types";

const MAX_RETRIES = 4;

type Fetch = (ids: string[]) => Promise<Record<string, GamePriceEntry>>;

/**
 * Shared price cache: every caller's ids from one tick go out as one request, and an id is
 * fetched once per app run (Rust keeps the 6 h cache). An id left out of the answer failed to load,
 * so it is retried on the next ask, and on its own a few times with growing waits: cards that stay
 * mounted never ask again.
 */
export function createPriceLoader(fetch: Fetch, delayMs = 30, retryMs = 5000) {
  const cache = new Map<string, GamePriceEntry>();
  const inFlight = new Set<string>();
  /** Failed ids, each with the retries it used up. */
  const failed = new Map<string, number>();
  const listeners = new Set<() => void>();
  let pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let version = 0;
  let generation = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const notify = () => {
    version += 1;
    listeners.forEach((listener) => listener());
  };

  /** Entries kept from before a refresh are in the old currency, so a failed reload drops them. */
  const store = (ids: string[], result: Record<string, GamePriceEntry>) => {
    for (const id of ids) {
      if (result[id]) {
        cache.set(id, result[id]);
        failed.delete(id);
      } else {
        cache.delete(id);
        failed.set(id, failed.get(id) ?? 0);
      }
    }
    const fewest = Math.min(...failed.values());
    if (!retryTimer && fewest < MAX_RETRIES) {
      retryTimer = setTimeout(
        () => {
          retryTimer = null;
          const due = [...failed].filter(([, used]) => used < MAX_RETRIES);
          for (const [id, used] of due) failed.set(id, used + 1);
          request(due.map(([id]) => id));
        },
        retryMs * 2 ** fewest
      );
    }
    notify();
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
      store(ids, result);
    } catch {
      // Left out of the cache, so the next ask tries again.
      if (started === generation) store(ids, {});
    } finally {
      if (started === generation) ids.forEach((id) => inFlight.delete(id));
    }
  };

  const request = (ids: string[]) => {
    for (const id of ids) {
      if (!cache.has(id) && !inFlight.has(id)) pending.add(id);
    }
    if (pending.size && !timer) timer = setTimeout(flush, delayMs);
  };

  const resetRetries = () => {
    for (const id of failed.keys()) failed.set(id, 0);
  };

  return {
    request,
    /** Asks again for everything that failed (the network is back). */
    retryFailed() {
      resetRetries();
      request([...failed.keys()]);
    },
    /** Asks for every known id again (the currency changed); old prices show until then. */
    refresh() {
      generation += 1;
      resetRetries();
      pending = new Set([
        ...pending,
        ...inFlight,
        ...cache.keys(),
        ...failed.keys(),
      ]);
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

/** Games on sale first, then the newest added. */
export const sortWishlist = (
  entries: WishlistEntry[],
  priceOf: (entry: WishlistEntry) => GamePriceEntry | undefined
) =>
  [...entries].sort(
    (a, b) =>
      Number(isOnSale(priceOf(b))) - Number(isOnSale(priceOf(a))) ||
      b.addedAt - a.addedAt
  );
