import { useEffect, useMemo, useState } from "react";
import type { FeaturedCategories, GamePriceEntry, LibraryGame } from "@types";
import { logger } from "@renderer/logger";
import { isOnSale } from "./prices-core";
import { useGamePrices } from "./use-game-prices";
import { usePriceRegion } from "./use-price-region";
import { useWishlist } from "./use-wishlist";

/** Display order of the store rows. */
export const STORE_ROW_KEYS = [
  "specials",
  "topSellers",
  "newReleases",
  "comingSoon",
  "wishlistOnSale",
] as const;

export type StoreRowKey = (typeof STORE_ROW_KEYS)[number];

/** Steam app ids the user owns on Steam. */
export function useOwnedSteamIds(library: LibraryGame[]) {
  return useMemo(
    () =>
      new Set(
        library
          .filter((game) => game.shop === "steam" && game.hasActiveSteamImport)
          .map((game) => game.objectId)
      ),
    [library]
  );
}

const NO_ROWS: FeaturedCategories = {
  specials: [],
  topSellers: [],
  newReleases: [],
  comingSoon: [],
};

const TRIES = 3;
const RETRY_MS = 5000;
// Home stays mounted, so nothing else would bring the rows back after a longer outage.
const SLOW_RETRY_MS = 60_000;

/** Steam's featured rows plus the user's wishlisted games on sale. */
export function useStoreRows(): Record<StoreRowKey, GamePriceEntry[]> & {
  loading: boolean;
} {
  const [loaded, setLoaded] = useState<{
    region: string;
    rows: FeaturedCategories;
  } | null>(null);
  const { wishlist } = useWishlist();

  const region = usePriceRegion();
  // Rows from another region would show its currency.
  const featured = loaded?.region === region ? loaded.rows : null;

  useEffect(() => {
    if (!region) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = (triesLeft: number) => {
      window.electron
        .getFeaturedCategories()
        .then((rows) => {
          if (live) setLoaded({ region, rows });
        })
        .catch((error) => {
          logger.error("Failed to load featured games", error);
          if (!live) return;
          // Ends the loading state.
          if (triesLeft === 1) setLoaded({ region, rows: NO_ROWS });
          timer = setTimeout(
            () => load(triesLeft - 1),
            triesLeft > 1 ? RETRY_MS : SLOW_RETRY_MS
          );
        });
    };
    load(TRIES);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [region]);

  const wishlistIds = useMemo(
    () =>
      wishlist
        .filter((entry) => entry.shop === "steam")
        .map((entry) => entry.objectId),
    [wishlist]
  );
  const wishlistPrices = useGamePrices(wishlistIds);

  return useMemo(
    () => ({
      loading: featured === null,
      specials: featured?.specials ?? [],
      topSellers: featured?.topSellers ?? [],
      newReleases: featured?.newReleases ?? [],
      comingSoon: featured?.comingSoon ?? [],
      wishlistOnSale: wishlistIds
        .map((id) => wishlistPrices[id])
        .filter((entry): entry is GamePriceEntry => isOnSale(entry)),
    }),
    [featured, wishlistIds, wishlistPrices]
  );
}
