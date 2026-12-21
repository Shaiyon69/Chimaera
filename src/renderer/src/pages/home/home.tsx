import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { orderBy } from "lodash-es";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import cn from "classnames";

import { SkeletonTheme } from "react-loading-skeleton";

import type { Steam250Game } from "@types";

import { ArrowDown, Plus, Shuffle } from "lucide-react";

import {
  useAppDispatch,
  useAppSelector,
  useEnterOnScroll,
} from "@renderer/hooks";
import { clearFilters, setFilters, setMode } from "@renderer/features";
import {
  STORE_ROW_KEYS,
  useOwnedSteamIds,
  useStoreRows,
  type StoreRowKey,
} from "@renderer/hooks/use-store-rows";
import { buildGameDetailsPath } from "@renderer/helpers";
import { ArtFallback } from "@renderer/components/art-fallback/art-fallback";
import { tintFromArt } from "@renderer/components/game-art/art-accent";
import { GameArt } from "@renderer/components/game-art/game-art";
import { OwnedTag, PriceTag } from "@renderer/components/price-tag/price-tag";
import { SidebarAddingCustomGameModal } from "@renderer/components/sidebar/sidebar-adding-custom-game-modal";
import Catalogue from "@renderer/pages/catalogue/catalogue";
import { ContinuePlaying } from "./continue-playing";
import { FriendsPlaying } from "./friends-playing";
import { RecentGames } from "./recent-games";
import { scrollToStoreBrowse } from "./store-browse";
import "./home.scss";

// Two rows of the five-column grid.
const SHELF_SIZE = 10;
const RECENT_GAMES = 4;

const TAB_LABELS: Record<StoreRowKey, string> = {
  specials: "store_prices:specials",
  topSellers: "store_prices:top_sellers",
  newReleases: "store_prices:new_releases",
  comingSoon: "store_prices:coming_soon",
  wishlistOnSale: "store_prices:wishlist_on_sale",
};

export default function Home() {
  const { t } = useTranslation(["home", "store_prices"]);
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();

  // Old /catalogue links and the header search land here with { browse: true }.
  // Going back keeps that state but must return to the old scroll position.
  useEffect(() => {
    if (navigationType === "POP") return;
    if ((location.state as { browse?: boolean } | null)?.browse)
      requestAnimationFrame(scrollToStoreBrowse);
  }, [location.key, location.state, navigationType]);

  const [selectedTab, setSelectedTab] = useState<StoreRowKey>("topSellers");
  const [showAddGame, setShowAddGame] = useState(false);

  const [randomGame, setRandomGame] = useState<Steam250Game | null>(null);

  const getRandomGame = useCallback(() => {
    window.electron.getRandomGame().then((game) => {
      if (game) setRandomGame(game);
    });
  }, []);

  const handleRandomizerClick = () => {
    if (randomGame) {
      navigate(
        buildGameDetailsPath(
          { ...randomGame, shop: "steam" },
          {
            fromRandomizer: "1",
          }
        )
      );
    }
  };

  useEffect(() => {
    getRandomGame();
  }, [getRandomGame]);

  const storeRows = useStoreRows();
  const library = useAppSelector((state) => state.library.value);
  const owned = useOwnedSteamIds(library);

  const tabs = STORE_ROW_KEYS.filter((key) => storeRows[key].length > 0);
  // An empty list has no tab, so fall back to the first that has one.
  const tab = tabs.includes(selectedTab) ? selectedTab : tabs[0];

  const games = tab ? storeRows[tab].slice(0, SHELF_SIZE) : [];

  const [lastPlayed, ...recentGames] = orderBy(
    library.filter((game) => game.lastTimePlayed && !game.isConcealed),
    (game) => new Date(game.lastTimePlayed!).getTime(),
    "desc"
  ).slice(0, RECENT_GAMES + 1);

  const dispatch = useAppDispatch();
  // Steam has no list for the user's own wishlist, so that tab opens the whole catalogue.
  const browseList = tab === "wishlistOnSale" ? undefined : tab;
  const browse = () => {
    if (browseList) {
      dispatch(setMode("modern"));
      dispatch(clearFilters());
      dispatch(setFilters({ list: browseList }));
    }
    scrollToStoreBrowse();
  };

  const cardsRef = useRef<HTMLDivElement>(null);
  useEnterOnScroll(cardsRef, ":scope > button");

  return (
    <SkeletonTheme baseColor="#1b1c1f" highlightColor="#2e3138">
      <section className="home">
        <div className="home__activity">
          {lastPlayed && (
            <div className="home__played">
              <ContinuePlaying key={lastPlayed.id} game={lastPlayed} />
              <RecentGames games={recentGames} />
            </div>
          )}
          <FriendsPlaying />
        </div>

        <div className="home__toolbar">
          {tabs.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={key === tab}
              className={cn("home__chip", { "home__chip--on": key === tab })}
              onClick={() => setSelectedTab(key)}
            >
              {t(TAB_LABELS[key])}
            </button>
          ))}

          <div className="home__tools">
            <button
              type="button"
              className="home__round"
              onClick={handleRandomizerClick}
              disabled={!randomGame}
              aria-label={t("surprise_me")}
              title={t("surprise_me")}
            >
              <Shuffle size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="home__round"
              onClick={() => setShowAddGame(true)}
              aria-label={t("add_custom_game")}
              title={t("add_custom_game")}
            >
              <Plus size={18} aria-hidden="true" />
            </button>
            <button type="button" className="home__link" onClick={browse}>
              {browseList
                ? t("store_prices:browse_list", {
                    list: t(TAB_LABELS[browseList]),
                  })
                : t("store_prices:browse_all")}
              <ArrowDown size={18} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Always mounted: useEnterOnScroll only looks for it once, before the rows load. */}
        <div
          className="home__cards"
          ref={cardsRef}
          role="group"
          aria-label={tab && t(TAB_LABELS[tab])}
        >
          {games.map((game) => (
            <button
              type="button"
              key={`${tab}:${game.objectId}`}
              className="home__card"
              data-art-tint
              onClick={() =>
                navigate(
                  buildGameDetailsPath({
                    shop: "steam",
                    objectId: game.objectId,
                    title: game.title ?? "",
                  })
                )
              }
            >
              <span className="home__card-media">
                <GameArt
                  sources={[game.headerImage]}
                  loading="lazy"
                  onLoad={tintFromArt}
                  fallback={
                    <ArtFallback title={game.title ?? ""} variant="banner" />
                  }
                />
              </span>
              <span className="owned-row">
                <span className="home__card-title">{game.title}</span>
                {owned.has(game.objectId) && <OwnedTag />}
              </span>
              <PriceTag
                entry={game}
                owned={owned.has(game.objectId)}
                showSaleEnd={tab === "specials"}
              />
            </button>
          ))}
        </div>
      </section>

      <Catalogue />

      <SidebarAddingCustomGameModal
        visible={showAddGame}
        onClose={() => setShowAddGame(false)}
      />
    </SkeletonTheme>
  );
}
