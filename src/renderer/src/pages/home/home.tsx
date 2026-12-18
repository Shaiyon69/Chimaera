import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useTranslation } from "react-i18next";
import { levelDBService } from "@renderer/services/leveldb.service";
import { orderBy } from "lodash-es";
import { useNavigate } from "react-router-dom";
import cn from "classnames";

import Skeleton, { SkeletonTheme } from "react-loading-skeleton";

import type { DownloadSource, ShopAssets, Steam250Game } from "@types";

import {
  ArrowRight,
  CirclePlus,
  Download,
  Flame,
  Shuffle,
  TrendingUp,
  Trophy,
} from "lucide-react";

import { useEnterOnScroll } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import { buildGameDetailsPath, ensureArray } from "@renderer/helpers";
import { SidebarAddingCustomGameModal } from "@renderer/components/sidebar/sidebar-adding-custom-game-modal";
import { CatalogueCategory, cachedImage, iconImage } from "@shared";
import "./home.scss";

const categories = Object.values(CatalogueCategory);

const HERO_SLIDES = 5;
const HERO_INTERVAL_MS = 8000;
const RANKED = 4;
// Two rows of the five-column card grid.
const RECOMMENDED = 10;

// Board's card tints: [background, foreground], cycled across the card grid.
const CARD_TINTS = [
  ["#20343f", "#b9dcef"],
  ["#263d2a", "#bfe3b8"],
  ["#2d3a26", "#c9e0b5"],
  ["#3a2230", "#f2b8d4"],
  ["#2b3238", "#d3dde6"],
];

// Steam's header.jpg is 460x215 and looks soft at hero size; its 616x353 capsule is sharper.
const sharpArt = (url: string) =>
  url.replace(/\/header\.jpg(\?.*)?$/, "/capsule_616x353.jpg");

// Shows the sharper capsule, falling back to the original art when a game has none.
function GameArt({ url }: { url: string }) {
  const [src, setSrc] = useState(sharpArt(url));
  useEffect(() => setSrc(sharpArt(url)), [url]);
  return (
    <img
      src={cachedImage(src)}
      alt=""
      onError={() => src !== url && setSrc(url)}
    />
  );
}

const categoryIcons: Record<CatalogueCategory, typeof Flame> = {
  [CatalogueCategory.Hot]: Flame,
  [CatalogueCategory.Weekly]: TrendingUp,
  [CatalogueCategory.Achievements]: Trophy,
};

export default function Home() {
  const { t, i18n } = useTranslation("home");
  const navigate = useNavigate();

  const [category, setCategory] = useState(CatalogueCategory.Hot);
  const [slide, setSlide] = useState(0);
  const [showAddGame, setShowAddGame] = useState(false);

  const [loading, setLoading] = useState<Record<CatalogueCategory, boolean>>({
    [CatalogueCategory.Hot]: true,
    [CatalogueCategory.Weekly]: true,
    [CatalogueCategory.Achievements]: true,
  });
  const [randomGame, setRandomGame] = useState<Steam250Game | null>(null);
  const [genres, setGenres] = useState<Record<string, string[]>>({});
  const [heroBlurb, setHeroBlurb] = useState<string | null>(null);

  const [catalogue, setCatalogue] = useState<
    Record<CatalogueCategory, ShopAssets[]>
  >({
    [CatalogueCategory.Hot]: [],
    [CatalogueCategory.Weekly]: [],
    [CatalogueCategory.Achievements]: [],
  });

  const getCatalogue = useCallback(async (category: CatalogueCategory) => {
    try {
      const sources = (await levelDBService.values(
        "downloadSources"
      )) as DownloadSource[];
      const downloadSources = orderBy(sources, "createdAt", "desc");

      const params = {
        take: HERO_SLIDES + RECOMMENDED,
        skip: 0,
        downloadSourceIds: downloadSources.map((source) => source.id),
      };

      // The API often resets the first connection at startup, so retry. An
      // empty answer counts as a failed try: looping on `!result` alone spun
      // forever without a delay and froze the window.
      let result: ShopAssets[] | undefined;
      for (let attempt = 1; ; attempt++) {
        try {
          result = await window.electron.hydraApi.get<ShopAssets[]>(
            `/catalogue/${category}`,
            {
              params,
              needsAuth: false,
            }
          );
          if (result) break;
          if (attempt >= 3)
            throw new Error(`Empty catalogue response for ${category}`);
        } catch (error) {
          if (attempt >= 3) throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
      }

      setCatalogue((prev) => ({
        ...prev,
        [category]: ensureArray<ShopAssets>(result, `/catalogue/${category}`),
      }));
    } catch (error) {
      // One failing list must not break the others.
      logger.error(`Failed to load catalogue ${category}`, error);
    } finally {
      setLoading((prev) => ({ ...prev, [category]: false }));
    }
  }, []);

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
    categories.forEach(getCatalogue);
    getRandomGame();
  }, [getCatalogue, getRandomGame]);

  const games = catalogue[category];
  const heroGames = games.slice(0, HERO_SLIDES);
  const hero = heroGames[slide] ?? heroGames[0];
  const ranked = catalogue[CatalogueCategory.Weekly].slice(0, RANKED);
  const recommended = games.slice(HERO_SLIDES, HERO_SLIDES + RECOMMENDED);

  useEffect(() => setSlide(0), [category]);

  const allGames = Object.values(catalogue).flat();
  const genreKey = allGames.map((game) => game.objectId).join();
  useEffect(() => {
    if (!allGames.length) return;
    window.electron
      .getGameGenres(
        allGames.map(({ shop, objectId }) => ({ shop, objectId })),
        i18n.language
      )
      .then(setGenres)
      .catch((error) => logger.error("Failed to load home genres", error));
    // genreKey stands in for allGames, which is a new array every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [genreKey, i18n.language]);

  const heroId = hero?.objectId;
  const heroShop = hero?.shop;
  useEffect(() => {
    setHeroBlurb(null);
    if (!heroId || !heroShop) return;
    let cancelled = false;
    window.electron
      .getGameShopDetails(heroId, heroShop, i18n.language)
      .then((details) => {
        if (!cancelled) setHeroBlurb(details?.short_description ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [heroId, heroShop, i18n.language]);

  useEffect(() => {
    if (heroGames.length < 2) return;
    const timer = setInterval(
      () => setSlide((current) => (current + 1) % heroGames.length),
      HERO_INTERVAL_MS
    );
    return () => clearInterval(timer);
  }, [heroGames.length, slide]);

  // Warm the next slide's art so the swap animates instead of popping in late.
  const nextHero = heroGames[(slide + 1) % heroGames.length];
  useEffect(() => {
    if (!nextHero) return;
    const art = nextHero.libraryImageUrl ?? nextHero.coverImageUrl;
    [nextHero.libraryHeroImageUrl, art && sharpArt(art)].forEach((url) => {
      if (url) new Image().src = cachedImage(url);
    });
  }, [nextHero]);

  const cardsRef = useRef<HTMLDivElement>(null);
  useEnterOnScroll(cardsRef, ":scope > button");

  const openGame = (game: ShopAssets) => navigate(buildGameDetailsPath(game));
  const sourceCount = (game: ShopAssets) =>
    t("sources", { count: game.downloadSources?.length ?? 0 });
  const genreOf = (game: ShopAssets) => genres[game.objectId]?.[0];

  return (
    <SkeletonTheme baseColor="#1b1c1f" highlightColor="#2e3138">
      <section className="home">
        <div className="home__toolbar">
          <button
            type="button"
            className="home__round"
            onClick={handleRandomizerClick}
            disabled={!randomGame}
            aria-label={t("surprise_me")}
            title={t("surprise_me")}
          >
            <Shuffle size={20} aria-hidden="true" />
          </button>

          <span className="home__separator" aria-hidden="true" />

          {categories.map((item) => {
            const Icon = categoryIcons[item];
            const selected = item === category;
            return (
              <button
                key={item}
                type="button"
                aria-pressed={selected}
                className={cn("home__chip", { "home__chip--on": selected })}
                onClick={() => setCategory(item)}
              >
                {selected && <Icon size={18} aria-hidden="true" />}
                {t(`chip_${item}`)}
              </button>
            );
          })}

          <span className="home__grow" />

          <button
            type="button"
            className="home__link"
            onClick={() => setShowAddGame(true)}
          >
            <CirclePlus size={18} aria-hidden="true" />
            {t("add_custom_game")}
          </button>

          <button
            type="button"
            className="home__link"
            onClick={() => navigate("/catalogue")}
          >
            <ArrowRight size={18} aria-hidden="true" />
            {t("catalogue", { ns: "sidebar" })}
          </button>
        </div>

        <div className="home__top">
          <div className="home__hero-column">
            {loading[category] || !hero ? (
              <Skeleton className="home__hero home__hero--skeleton" />
            ) : (
              <article className="home__hero">
                {/* One key for the whole slide: siblings sharing a key never unmount and pile up. */}
                <Fragment key={hero.objectId}>
                  {hero.libraryHeroImageUrl && (
                    <img
                      src={cachedImage(hero.libraryHeroImageUrl)}
                      alt=""
                      className="home__hero-backdrop"
                    />
                  )}
                  <button
                    type="button"
                    className="home__key-art"
                    onClick={() => openGame(hero)}
                    aria-label={t("open_game", { title: hero.title })}
                  >
                    {(hero.libraryImageUrl ?? hero.coverImageUrl) && (
                      <GameArt
                        url={(hero.libraryImageUrl ?? hero.coverImageUrl)!}
                      />
                    )}
                  </button>

                  <div className="home__hero-body">
                    <div className="home__badges">
                      <span className="home__badge home__badge--gold">
                        {t(`chip_${category}`)}
                      </span>
                      {genreOf(hero) && (
                        <span className="home__badge">{genreOf(hero)}</span>
                      )}
                    </div>
                    <h1 className="home__hero-title">{hero.title}</h1>
                    {heroBlurb && (
                      <p className="home__hero-blurb">{heroBlurb}</p>
                    )}
                    <div className="home__hero-actions">
                      <button
                        type="button"
                        className="home__cta"
                        onClick={() => openGame(hero)}
                      >
                        <Download size={18} aria-hidden="true" />
                        {t("get_it")}
                      </button>
                      <button
                        type="button"
                        className="home__secondary"
                        onClick={() => openGame(hero)}
                      >
                        {t("details")}
                      </button>
                      <span className="home__meta">{sourceCount(hero)}</span>
                    </div>
                  </div>
                </Fragment>

                {heroGames.length > 1 && (
                  <div
                    className="home__dots"
                    style={
                      {
                        "--hero-interval": `${HERO_INTERVAL_MS}ms`,
                      } as CSSProperties
                    }
                  >
                    {heroGames.map((game, index) => (
                      <button
                        key={game.objectId}
                        type="button"
                        className={cn("home__dot", {
                          "home__dot--on": index === slide,
                        })}
                        aria-label={t("show_game", { title: game.title })}
                        aria-current={index === slide}
                        onClick={() => setSlide(index)}
                      />
                    ))}
                  </div>
                )}
              </article>
            )}
          </div>

          <aside className="home__ranked">
            <div className="home__section-head">
              <h2 className="home__section-title">{t("this_week")}</h2>
              <button
                type="button"
                className="home__round"
                aria-label={t("see_all", { section: t("this_week") })}
                title={t("see_all", { section: t("this_week") })}
                onClick={() => navigate("/catalogue")}
              >
                <ArrowRight size={20} aria-hidden="true" />
              </button>
            </div>

            {loading[CatalogueCategory.Weekly]
              ? Array.from({ length: RANKED }).map((_, i) => (
                  <Skeleton key={i} className="home__ranked-skeleton" />
                ))
              : ranked.map((game, index) => (
                  <div className="home__ranked-row" key={game.objectId}>
                    <span className="home__rank">{index + 1}</span>
                    <button
                      type="button"
                      className="home__ranked-game"
                      onClick={() => openGame(game)}
                    >
                      <span className="home__ranked-icon">
                        {game.iconUrl && (
                          <img src={iconImage(game.iconUrl, 48)} alt="" />
                        )}
                      </span>
                      <span className="home__ranked-text">
                        <span className="home__ranked-title">{game.title}</span>
                        <span className="home__meta">
                          {genreOf(game) ?? sourceCount(game)}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="home__round home__round--tonal"
                      aria-label={t("download_game", { title: game.title })}
                      onClick={() => openGame(game)}
                    >
                      <Download size={20} aria-hidden="true" />
                    </button>
                  </div>
                ))}
          </aside>
        </div>

        <div className="home__section-head">
          <h2 className="home__section-title">{t("recommended")}</h2>
          <button
            type="button"
            className="home__round"
            aria-label={t("see_all", { section: t("recommended") })}
            title={t("see_all", { section: t("recommended") })}
            onClick={() => navigate("/catalogue")}
          >
            <ArrowRight size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="home__cards" ref={cardsRef}>
          {loading[category]
            ? Array.from({ length: RECOMMENDED }).map((_, i) => (
                <Skeleton key={i} className="home__card home__card--skeleton" />
              ))
            : recommended.map((game, index) => {
                const [background, color] =
                  CARD_TINTS[index % CARD_TINTS.length];
                return (
                  <button
                    type="button"
                    key={game.objectId}
                    className="home__card"
                    style={{ background, color }}
                    onClick={() => openGame(game)}
                  >
                    <span className="home__card-media">
                      {(game.libraryImageUrl ?? game.coverImageUrl) && (
                        <img
                          src={cachedImage(
                            (game.libraryImageUrl ?? game.coverImageUrl)!
                          )}
                          alt=""
                          loading="lazy"
                        />
                      )}
                    </span>
                    <span className="home__card-body">
                      <span className="home__card-title">{game.title}</span>
                      <span className="home__card-meta">
                        {sourceCount(game)}
                      </span>
                    </span>
                  </button>
                );
              })}
        </div>
      </section>

      <SidebarAddingCustomGameModal
        visible={showAddGame}
        onClose={() => setShowAddGame(false)}
      />
    </SkeletonTheme>
  );
}
