import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { BookmarkFillIcon, BookmarkIcon } from "@primer/octicons-react";
import type { GameShop, WishlistEntry } from "@types";
import { Button } from "@renderer/components";
import { ArtFallback } from "@renderer/components/art-fallback/art-fallback";
import { GameArt } from "@renderer/components/game-art/game-art";
import { OwnedTag, PriceTag } from "@renderer/components/price-tag/price-tag";
import { buildGameDetailsPath } from "@renderer/helpers";
import {
  useAppSelector,
  useGamePrices,
  useToast,
  useWishlist,
} from "@renderer/hooks";
import { sortWishlist } from "@renderer/hooks/prices-core";
import { useOwnedSteamIds } from "@renderer/hooks/use-store-rows";
import { logger } from "@renderer/logger";
import "./wishlist.scss";

export default function Wishlist() {
  const { t } = useTranslation("store_prices");
  const navigate = useNavigate();
  const { showErrorToast } = useToast();
  const { wishlist, loaded, failed, has, toggle } = useWishlist();
  const library = useAppSelector((state) => state.library.value);
  const owned = useOwnedSteamIds(library);
  // Stay on the page until it closes, so a wrong click can be taken back.
  const [removed, setRemoved] = useState<WishlistEntry[]>([]);

  const entries = useMemo(
    () => [
      ...wishlist,
      ...removed.filter(
        (r) =>
          !wishlist.some((e) => e.shop === r.shop && e.objectId === r.objectId)
      ),
    ],
    [wishlist, removed]
  );
  const prices = useGamePrices(
    entries.filter((e) => e.shop === "steam").map((e) => e.objectId)
  );
  const priceOf = (entry: WishlistEntry) =>
    entry.shop === "steam" ? prices[entry.objectId] : undefined;

  const handleToggle = async (entry: WishlistEntry, title: string) => {
    setRemoved((current) => [
      ...current.filter(
        (e) => e.shop !== entry.shop || e.objectId !== entry.objectId
      ),
      entry,
    ]);
    try {
      await toggle(entry.shop as GameShop, entry.objectId, title);
    } catch (error) {
      logger.error("Failed to update the wishlist", error);
      showErrorToast(t("wishlist_update_failed"));
    }
  };

  if (!loaded) {
    return (
      <p className="wishlist__message" role={failed ? "alert" : "status"}>
        {t(failed ? "wishlist_load_error" : "wishlist_loading")}
      </p>
    );
  }

  if (entries.length === 0) {
    return (
      <div className="wishlist__message">
        <h2>{t("wishlist_empty_title")}</h2>
        <p>{t("wishlist_empty_description")}</p>
        <Button theme="outline" onClick={() => navigate("/catalogue")}>
          {t("browse_all")}
        </Button>
      </div>
    );
  }

  return (
    <ul className="wishlist">
      {sortWishlist(entries, priceOf).map((entry) => {
        const { shop, objectId } = entry;
        const price = priceOf(entry);
        const title =
          price?.title ?? entry.title ?? t("wishlist_untitled", { objectId });
        const wishlisted = has(shop as GameShop, objectId);
        const isOwned = shop === "steam" && owned.has(objectId);
        const Icon = wishlisted ? BookmarkFillIcon : BookmarkIcon;
        return (
          <li key={`${shop}:${objectId}`} className="wishlist__item">
            <button
              type="button"
              className="wishlist__card"
              onClick={() =>
                navigate(
                  buildGameDetailsPath({
                    shop: shop as GameShop,
                    objectId,
                    title,
                  })
                )
              }
            >
              <span className="wishlist__media">
                <GameArt
                  sources={[price?.headerImage]}
                  loading="lazy"
                  fallback={<ArtFallback title={title} variant="banner" />}
                />
              </span>
              <span className="owned-row">
                <span className="wishlist__title">{title}</span>
                {isOwned && <OwnedTag />}
              </span>
              <PriceTag entry={price} owned={isOwned} showSaleEnd />
            </button>
            <button
              type="button"
              className="wishlist__toggle"
              aria-pressed={wishlisted}
              aria-label={t("wishlist_toggle", { title })}
              title={t(wishlisted ? "remove_from_wishlist" : "add_to_wishlist")}
              onClick={() => void handleToggle(entry, title)}
            >
              <Icon size={16} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
