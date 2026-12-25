/** A Steam price in cents of the region's currency, from IStoreBrowseService/GetItems. */
export interface GamePrice {
  initial: number;
  final: number;
  discountPercent: number;
  formattedInitial: string | null;
  formattedFinal: string | null;
  /** Unix ms; null when the sale has no end date or there is no sale. */
  saleEndsAt: number | null;
}

export interface GamePriceEntry {
  objectId: string;
  title?: string;
  /** Steam's item type: 0 is a game. */
  kind?: number;
  isFree?: boolean;
  isComingSoon?: boolean;
  headerImage?: string | null;
  /** Wide library art; entries cached by an older version lack it and the fields below. */
  heroImage?: string | null;
  /** The store's main picture: large, with the game's name on it. */
  capsuleImage?: string | null;
  description?: string | null;
  developers?: string[];
  publishers?: string[];
  /** Null when the game is free, unsold, or unknown to Steam. */
  price: GamePrice | null;
  unavailable?: boolean;
  fetchedAt?: number;
  region?: string;
}

export interface FeaturedCategories {
  specials: GamePriceEntry[];
  topSellers: GamePriceEntry[];
  newReleases: GamePriceEntry[];
  comingSoon: GamePriceEntry[];
}

export interface WishlistEntry {
  shop: string;
  objectId: string;
  title: string | null;
  source: "steam" | "chimaera";
  addedAt: number;
}
