import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { orderBy } from "lodash-es";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import cn from "classnames";

import Skeleton, { SkeletonTheme } from "react-loading-skeleton";

import type { Steam250Game } from "@types";

import { ArrowDown, ChevronRight, Plus, Shuffle } from "lucide-react";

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
import { buildGameDetailsPath, isMobile } from "@renderer/helpers";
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

/** Rows that nearly always have games; wishlisted games on sale are the exception. */
const LOADING_ROWS: StoreRowKey[] = STORE_ROW_KEYS.filter(
  (key) => key !== "wishlistOnSale"
);

/** Same boxes as a store card: art, title, price. Not a button, so it skips the enter animation. */
const cardSkeletons = Array.from({ length: SHELF_SIZE }, (_, index) => (
  <div key={index} className="home__card home__card--skeleton">
    <div className="skeleton home__card-media" />
    <span className="home__card-title">
      <Skeleton width={index % 2 ? "55%" : "75%"} />
    </span>
    <span className="price-tag">
      <Skeleton width={56} />
    </span>
  </div>
));
// Desktop hides the covers past its one row (home.scss), so this is the widest row.
const RECENT_GAMES = isMobile ? 8 : 12;
// Steam's app leads its store with a featured carousel of big capsules.
const FEATURED_ROW: StoreRowKey = "topSellers";
const PHONE_ROW_ORDER: StoreRowKey[] = [
  FEATURED_ROW,
  ...STORE_ROW_KEYS.filter((key) => key !== FEATURED_ROW),
];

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
  const listOf = (key: StoreRowKey | undefined) =>
    key === "wishlistOnSale" ? undefined : key;
  const browseList = listOf(storeRows.loading ? selectedTab : tab);
  const browse = (list = browseList) => {
    if (list) {
      dispatch(setMode("modern"));
      dispatch(clearFilters());
      dispatch(setFilters({ list }));
    }
    scrollToStoreBrowse();
  };

  const renderCard = (game: (typeof games)[number], key: StoreRowKey) => (
    <button
      type="button"
      key={`${key}:${game.objectId}`}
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
          fallback={<ArtFallback title={game.title ?? ""} variant="banner" />}
        />
      </span>
      <span className="owned-row">
        <span className="home__card-title">{game.title}</span>
        {owned.has(game.objectId) && <OwnedTag />}
      </span>
      <PriceTag
        entry={game}
        owned={owned.has(game.objectId)}
        showSaleEnd={key === "specials"}
      />
    </button>
  );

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

        {isMobile ? (
          <>
            {storeRows.loading &&
              PHONE_ROW_ORDER.filter((key) => LOADING_ROWS.includes(key)).map(
                (key) => (
                  <section
                    key={key}
                    className={cn("home__row", {
                      "home__row--featured": key === FEATURED_ROW,
                    })}
                    aria-hidden="true"
                  >
                    <div className="home__row-head">
                      <h2 className="home__heading">{t(TAB_LABELS[key])}</h2>
                      <ChevronRight size={22} />
                    </div>
                    <div className="home__cards">{cardSkeletons}</div>
                  </section>
                )
              )}
            {PHONE_ROW_ORDER.filter((key) => storeRows[key].length > 0).map(
              (key) => (
                <section
                  key={key}
                  className={cn("home__row", {
                    "home__row--featured": key === FEATURED_ROW,
                  })}
                  aria-label={t(TAB_LABELS[key])}
                >
                  <button
                    type="button"
                    className="home__row-head"
                    onClick={() => browse(listOf(key))}
                  >
                    <h2 className="home__heading">{t(TAB_LABELS[key])}</h2>
                    <ChevronRight size={22} aria-hidden="true" />
                  </button>
                  <div className="home__cards">
                    {storeRows[key]
                      .slice(0, SHELF_SIZE)
                      .map((game) => renderCard(game, key))}
                  </div>
                </section>
              )
            )}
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
              <button
                type="button"
                className="home__link"
                onClick={() => browse(undefined)}
              >
                {t("store_prices:browse_all")}
                <ArrowDown size={18} aria-hidden="true" />
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="home__toolbar">
              <div className="home__chips">
                {storeRows.loading &&
                  LOADING_ROWS.map((key) => (
                    <span
                      key={key}
                      className="home__chip home__chip--skeleton skeleton"
                      aria-hidden="true"
                    >
                      {t(TAB_LABELS[key])}
                    </span>
                  ))}
                {tabs.map((key) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={key === tab}
                    className={cn("home__chip", {
                      "home__chip--on": key === tab,
                    })}
                    onClick={() => setSelectedTab(key)}
                  >
                    {t(TAB_LABELS[key])}
                  </button>
                ))}
              </div>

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
                <button
                  type="button"
                  className="home__link"
                  onClick={() => browse()}
                >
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
              aria-busy={storeRows.loading}
            >
              {storeRows.loading && cardSkeletons}
              {games.map((game) => renderCard(game, tab!))}
            </div>
          </>
        )}
      </section>

      <Catalogue />

      <SidebarAddingCustomGameModal
        visible={showAddGame}
        onClose={() => setShowAddGame(false)}
      />
    </SkeletonTheme>
  );
}
