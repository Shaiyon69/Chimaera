import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { orderBy } from "lodash-es";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import cn from "classnames";

import Skeleton, { SkeletonTheme } from "react-loading-skeleton";

import type { GamePriceEntry, Steam250Game, StoreList } from "@types";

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
import { buildGameDetailsPath } from "@renderer/helpers";
import { isMobileLayout, useMobileLayout } from "@renderer/device";
import { ArtFallback } from "@renderer/components/art-fallback/art-fallback";
import { tintFromArt } from "@renderer/components/game-art/art-accent";
import { GameArt } from "@renderer/components/game-art/game-art";
import { OwnedTag, PriceTag } from "@renderer/components/price-tag/price-tag";
import { SidebarAddingCustomGameModal } from "@renderer/components/sidebar/sidebar-adding-custom-game-modal";
import Catalogue from "@renderer/pages/catalogue/catalogue";
import { ContinuePlaying } from "./continue-playing";
import { HomeFriends } from "./home-friends";
import { RecentGames } from "./recent-games";
import { scrollToStoreBrowse } from "./store-browse";
import "./home.scss";

// Cards per row. Each count fills that row's own grid (home.scss); phones swipe sideways.
const ROW_SIZES: Record<StoreRowKey, number> = {
  topSellers: 5,
  specials: 7,
  newReleases: 5,
  comingSoon: 5,
  wishlistOnSale: 5,
};
const PHONE_ROW_SIZE = 10;
const rowSize = (key: StoreRowKey) =>
  isMobileLayout() ? PHONE_ROW_SIZE : ROW_SIZES[key];

/** Rows led by one big card. */
const LEAD_ROWS = new Set<StoreRowKey>(["topSellers", "newReleases"]);
const isLead = (key: StoreRowKey, index: number) =>
  !isMobileLayout() && index === 0 && LEAD_ROWS.has(key);
/** Phones swipe through these rows, so every card in them is big. */
const isBig = (key: StoreRowKey, index: number) =>
  isMobileLayout() ? LEAD_ROWS.has(key) : isLead(key, index);

/** Same boxes as a store card: art, title, price. Not a button, so it skips the enter animation. */
const cardSkeletons = (key: StoreRowKey) =>
  Array.from({ length: rowSize(key) }, (_, index) => (
    <div
      key={index}
      className={cn("home__card home__card--skeleton", {
        "home__card--lead": isLead(key, index),
        "home__card--big": isBig(key, index),
      })}
      aria-hidden="true"
    >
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
const RECENT_GAMES = isMobileLayout() ? 8 : 12;
const LIBRARY_WAIT_MS = 1000;
// Steam leads its store with the big featured capsules.
const ROW_ORDER: StoreRowKey[] = [
  "topSellers",
  ...STORE_ROW_KEYS.filter((key) => key !== "topSellers"),
];

const ROW_LABELS: Record<StoreRowKey, string> = {
  specials: "store_prices:specials",
  topSellers: "store_prices:top_sellers",
  newReleases: "store_prices:new_releases",
  comingSoon: "store_prices:coming_soon",
  wishlistOnSale: "store_prices:wishlist_on_sale",
};

export default function Home() {
  const mobileLayout = useMobileLayout();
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
  // The store would paint first and then be pushed down by "Continue playing".
  const libraryLoaded = useAppSelector((state) => state.library.hasLoaded);
  const [waitedEnough, setWaitedEnough] = useState(false);
  useEffect(() => {
    // A library that fails to load must not keep the page hidden.
    const timer = setTimeout(() => setWaitedEnough(true), LIBRARY_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const ready = libraryLoaded || waitedEnough;
  const owned = useOwnedSteamIds(library);

  // Wishlisted games on sale are often none, so that row gets no placeholder.
  const rows = ROW_ORDER.filter((key) =>
    storeRows.loading ? key !== "wishlistOnSale" : storeRows[key].length > 0
  );

  const [lastPlayed, ...recentGames] = orderBy(
    library.filter((game) => game.lastTimePlayed && !game.isConcealed),
    (game) => new Date(game.lastTimePlayed!).getTime(),
    "desc"
  ).slice(0, RECENT_GAMES + 1);

  const dispatch = useAppDispatch();
  const browse = (list?: StoreList) => {
    dispatch(clearFilters());
    if (list) {
      dispatch(setMode("modern"));
      dispatch(setFilters({ list }));
    }
    scrollToStoreBrowse();
  };

  const renderCard = (
    game: GamePriceEntry,
    key: StoreRowKey,
    index: number
  ) => (
    <button
      type="button"
      key={`${key}:${game.objectId}`}
      className={cn("home__card", {
        "home__card--lead": isLead(key, index),
        "home__card--big": isBig(key, index),
      })}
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
          sources={[
            // The header picture is too small for the big card.
            ...(isBig(key, index) ? [game.capsuleImage] : []),
            game.headerImage,
          ]}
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

  const tools = (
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
      <button type="button" className="home__link" onClick={() => browse()}>
        {t("store_prices:browse_all")}
        <ArrowDown size={18} aria-hidden="true" />
      </button>
    </div>
  );
  // The PC shows them beside the first heading; phones, or a store with no rows, on their own.
  const toolsInRow = !mobileLayout && rows.length > 0;

  const homeRef = useRef<HTMLElement>(null);
  useEnterOnScroll(homeRef, ".home__cards > button");

  return (
    <SkeletonTheme baseColor="#1b1c1f" highlightColor="#2e3138">
      <section
        className="home"
        ref={homeRef}
        style={ready ? undefined : { visibility: "hidden" }}
      >
        <HomeFriends />
        {lastPlayed && (
          <div className="home__played">
            <ContinuePlaying key={lastPlayed.id} game={lastPlayed} />
            <RecentGames games={recentGames} />
          </div>
        )}

        {rows.map((key, rowIndex) => (
          <section
            key={key}
            className={cn("home__row", `home__row--${key}`)}
            aria-label={t(ROW_LABELS[key])}
            aria-busy={storeRows.loading}
          >
            <div className="home__row-top">
              <button
                type="button"
                className="home__row-head"
                onClick={() =>
                  key === "wishlistOnSale" ? navigate("/wishlist") : browse(key)
                }
              >
                <h2 className="home__heading">{t(ROW_LABELS[key])}</h2>
                <ChevronRight size={22} aria-hidden="true" />
              </button>
              {toolsInRow && rowIndex === 0 && tools}
            </div>
            <div className="home__cards">
              {storeRows.loading
                ? cardSkeletons(key)
                : storeRows[key]
                    .slice(0, rowSize(key))
                    .map((game, index) => renderCard(game, key, index))}
            </div>
          </section>
        ))}
        {!toolsInRow && tools}
      </section>

      <Catalogue />

      <SidebarAddingCustomGameModal
        visible={showAddGame}
        onClose={() => setShowAddGame(false)}
      />
    </SkeletonTheme>
  );
}
