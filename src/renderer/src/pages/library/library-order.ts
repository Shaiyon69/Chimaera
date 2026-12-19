import type { LibraryGame } from "@types";

const STORAGE_KEY = "library-custom-order";

/** Game ids in the user's order, one list per view: "all" or a collection id. */
export type LibraryOrders = Record<string, string[]>;

export const readLibraryOrders = (): LibraryOrders => {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "{}"
    );
    if (!saved || typeof saved !== "object") return {};
    return Object.fromEntries(
      Object.entries(saved).filter(([, ids]) => Array.isArray(ids))
    );
  } catch {
    return {};
  }
};

export const saveLibraryOrders = (orders: LibraryOrders) =>
  localStorage.setItem(STORAGE_KEY, JSON.stringify(orders));

/** Placed games first, in their order; games never placed follow as they came. */
export const applyLibraryOrder = (
  games: LibraryGame[],
  order: string[] = []
): LibraryGame[] => {
  const place = new Map(order.map((id, index) => [id, index]));
  const last = order.length;
  return [...games].sort(
    (a, b) => (place.get(a.id) ?? last) - (place.get(b.id) ?? last)
  );
};

/**
 * Moves `id` next to `targetId`: below it when moving down, above it when moving up.
 * `ids` holds every game of the view, so games hidden by a filter keep their place.
 */
export const moveInOrder = (
  ids: string[],
  id: string,
  targetId: string
): string[] => {
  const from = ids.indexOf(id);
  const to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) return ids;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
};
