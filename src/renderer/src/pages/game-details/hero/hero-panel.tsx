import { useContext } from "react";
import { useTranslation } from "react-i18next";

import {
  useAppSelector,
  useDate,
  useDownload,
  useGamePrice,
  useProtonDB,
  useWishlist,
} from "@renderer/hooks";
import { BookmarkFillIcon, BookmarkIcon } from "@primer/octicons-react";
import { ExternalLink, ShoppingCart } from "lucide-react";
import { PriceTag } from "@renderer/components/price-tag/price-tag";
import { logger } from "@renderer/logger";
import { Link } from "@renderer/components/link/link";
import {
  ProtonDBBadge,
  toProtonTier,
} from "@renderer/components/protondb-badge/protondb-badge";

import { HeroPanelActions } from "./hero-panel-actions";
import { HeroPanelPlaytime } from "./hero-panel-playtime";

import { gameDetailsContext } from "@renderer/context";
import "./hero-panel.scss";

export function HeroPanel() {
  const { t } = useTranslation("game_details");

  const { formatDate } = useDate();

  const { game, repacks, shop, objectId, gameTitle } =
    useContext(gameDetailsContext);
  const { t: tPrices } = useTranslation("store_prices");
  const isSteam = shop === "steam" && Boolean(objectId);
  const price = useGamePrice(isSteam ? objectId : null);
  const owned = game?.hasActiveSteamImport === true;
  const canBuy = !owned && Boolean(price?.price);
  const wishlist = useWishlist();
  const wishlisted = isSteam && wishlist.has(shop, objectId!);
  const protonTier = toProtonTier(
    useProtonDB(shop, objectId ?? undefined).data?.tier
  );

  const { lastPacket } = useDownload();

  const extraction = useAppSelector((state) => state.download.extraction);

  const isGameDownloading =
    game?.download?.status === "active" && lastPacket?.gameId === game?.id;

  const isExtracting = extraction?.visibleId === game?.id;

  const getInfo = () => {
    if (!game) {
      const [latestRepack] = repacks;

      if (latestRepack) {
        const lastUpdate = latestRepack.uploadDate
          ? formatDate(latestRepack.uploadDate!)
          : "";
        const repacksCount = repacks.length;

        return (
          <>
            <p>{t("updated_at", { updated_at: lastUpdate })}</p>
            <p>{t("download_options", { count: repacksCount })}</p>
          </>
        );
      }

      return <p>{t("no_downloads")}</p>;
    }

    return <HeroPanelPlaytime />;
  };

  const showProgressBar =
    (game?.download?.status === "active" && game?.download?.progress < 1) ||
    game?.download?.status === "paused";

  const showExtractionProgressBar = isExtracting;

  return (
    <div className="hero-panel__container">
      <div className="hero-panel">
        {/* The card's stats row covers playtime; the line stays for status and progress. */}
        {(!game ||
          showProgressBar ||
          showExtractionProgressBar ||
          !game.lastTimePlayed) && (
          <div className="hero-panel__content">{getInfo()}</div>
        )}
        <div className="hero-panel__price">
          <PriceTag entry={price} owned={owned} showSaleEnd />
          {isSteam && (
            <button
              type="button"
              className={`hero-panel__buy ${canBuy ? "" : "hero-panel__buy--open"}`}
              onClick={() =>
                window.electron.openExternal(
                  `https://store.steampowered.com/app/${objectId}/`
                )
              }
            >
              {canBuy ? (
                <ShoppingCart size={16} aria-hidden="true" />
              ) : (
                <ExternalLink size={16} aria-hidden="true" />
              )}
              {tPrices(canBuy ? "buy_on_steam" : "open_on_steam")}
            </button>
          )}
          {isSteam && !owned && (
            <button
              type="button"
              className="hero-panel__wishlist"
              aria-pressed={wishlisted}
              aria-label={
                wishlisted
                  ? tPrices("remove_from_wishlist")
                  : tPrices("add_to_wishlist")
              }
              title={
                wishlisted
                  ? tPrices("remove_from_wishlist")
                  : tPrices("add_to_wishlist")
              }
              onClick={() =>
                wishlist
                  .toggle(shop, objectId!, gameTitle || undefined)
                  .catch((error) =>
                    logger.error("Failed to update the wishlist", error)
                  )
              }
            >
              {wishlisted ? (
                <BookmarkFillIcon size={16} />
              ) : (
                <BookmarkIcon size={16} />
              )}
            </button>
          )}
        </div>
        <div className="hero-panel__actions">
          {protonTier && (
            <Link
              to={`https://www.protondb.com/app/${objectId}`}
              className="hero-panel__protondb"
              aria-label={t("view_on_protondb")}
            >
              <ProtonDBBadge badge={protonTier} />
            </Link>
          )}
          <HeroPanelActions />
        </div>

        {showProgressBar && (
          <progress
            max={1}
            value={
              isGameDownloading
                ? lastPacket?.progress
                : game?.download?.progress
            }
            className={`hero-panel__progress-bar ${
              game?.download?.status === "paused"
                ? "hero-panel__progress-bar--disabled"
                : ""
            }`}
          />
        )}

        {showExtractionProgressBar && (
          <progress
            max={1}
            value={extraction?.progress ?? 0}
            className="hero-panel__progress-bar hero-panel__progress-bar--extraction"
          />
        )}
      </div>
    </div>
  );
}
