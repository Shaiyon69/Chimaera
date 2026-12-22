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

/** Steam's featured rows plus the user's wishlisted games on sale. */
export function useStoreRows(): Record<StoreRowKey, GamePriceEntry[]> & {
  loading: boolean;
} {
  const [featured, setFeatured] = useState<FeaturedCategories | null>(null);
  const { wishlist } = useWishlist();

  const region = usePriceRegion();

  useEffect(() => {
    if (!region) return;
    let live = true;
    window.electron
      .getFeaturedCategories()
      .then((rows) => {
        if (live) setFeatured(rows);
      })
      .catch((error) => {
        logger.error("Failed to load featured games", error);
        // Ends the loading state; rows from an earlier region stay.
        if (live) setFeatured((current) => current ?? NO_ROWS);
      });
    return () => {
      live = false;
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
