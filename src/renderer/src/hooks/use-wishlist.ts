import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { GameShop, WishlistEntry } from "@types";
import { logger } from "@renderer/logger";

let entries: WishlistEntry[] = [];
let loaded = false;
let failed = false;
const listeners = new Set<() => void>();

const reload = async () => {
  try {
    entries = await window.electron.getWishlist();
    loaded = true;
    failed = false;
  } catch (error) {
    logger.error("Failed to load the wishlist", error);
    // A new list, so the readers render again and see the failure.
    entries = [...entries];
    failed = true;
  }
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The wishlist (Steam-imported and Chimaera rows), shared by every caller. */
export function useWishlist() {
  const list = useSyncExternalStore(subscribe, () => entries);
  useEffect(() => {
    if (!loaded) void reload();
    // A Steam sync may import new rows.
    return window.electron.onLibraryBatchComplete(() => void reload());
  }, []);

  const has = useCallback(
    (shop: GameShop, objectId: string) =>
      list.some((e) => e.shop === shop && e.objectId === objectId),
    [list]
  );

  const toggle = useCallback(
    async (shop: GameShop, objectId: string, title?: string) => {
      if (has(shop, objectId))
        await window.electron.removeFromWishlist(shop, objectId);
      else await window.electron.addToWishlist(shop, objectId, title);
      await reload();
    },
    [has]
  );

  // Not subscribed to: both flags only change together with a new list.
  return { wishlist: list, loaded, failed, has, toggle };
}
