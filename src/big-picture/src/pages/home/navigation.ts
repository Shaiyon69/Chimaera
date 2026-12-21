import type { ShopAssets } from "@types";
import { getGameIdentityKey } from "../../helpers";

export const HOME_HERO_ADD_TO_LIBRARY_ID = "home-hero-add-to-library";
export const HOME_HERO_OPEN_GAME_PAGE_ID = "home-hero-open-game-page";
export const HOME_HERO_DOWNLOAD_ID = "home-hero-download";
export const HOME_HERO_ACTIONS_REGION_ID = "home-hero-actions";
export const HOME_PAGE_REGION_ID = "home-page";

/** One region per store row (specials, top sellers, ...). */
export const getHomeStoreRowRegionId = (row: string) => `home-store-${row}`;

/** The row is part of the id because one game can be in several rows. */
export function getHomeStoreGameItemId(
  row: string,
  game: Pick<ShopAssets, "shop" | "objectId">
) {
  return `home-store-${row}-game-${getGameIdentityKey(game, { separator: "-" })}`;
}
