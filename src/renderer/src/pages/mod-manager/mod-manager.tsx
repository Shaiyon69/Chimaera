import { iconImage } from "@shared";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppSelector, useLibrary } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import { tintFor } from "@renderer/pages/library/library-game-row";
import { ModsPanel } from "./mods-panel";
import "./mod-manager.scss";

const LAST_GAME_KEY = "modManager.lastGame";

// Last answer kept for the session, so reopening the page shows the list at once while it re-checks.
let moddableCache: Map<string, Moddable> | null = null;

interface Moddable {
  source: "thunderstore" | "nexus";
}

const readLastGame = () => {
  try {
    return localStorage.getItem(LAST_GAME_KEY);
  } catch {
    return null;
  }
};

export default function ModManager() {
  const { t } = useTranslation("mods");
  const { library } = useLibrary();
  // Keyed by `${shop}:${objectId}`, so games from every store fit in one map.
  const [moddable, setModdable] = useState<Map<string, Moddable> | null>(
    moddableCache
  );
  const [selected, setSelected] = useState<string | null>(readLastGame);

  const libraryGames = useMemo(
    () =>
      library
        .filter((game) => !game.isDeleted)
        .sort((a, b) => a.title.localeCompare(b.title)),
    [library]
  );
  const gamesKey = JSON.stringify(
    libraryGames.map(({ shop, objectId, title }) => ({ shop, objectId, title }))
  );

  useEffect(() => {
    let cancelled = false;
    window.electron
      .getModdableGames(JSON.parse(gamesKey))
      .then((list) => {
        moddableCache = new Map(
          list.map((g) => [`${g.shop}:${g.objectId}`, g])
        );
        if (!cancelled) setModdable(moddableCache);
      })
      .catch((error) => {
        logger.error("Moddable games check failed", error);
        if (!cancelled) setModdable((known) => known ?? new Map());
      });
    return () => {
      cancelled = true;
    };
  }, [gamesKey]);

  const keyOf = (game: { shop: string; objectId: string }) =>
    `${game.shop}:${game.objectId}`;
  // The header search box sets this on the Mods page too.
  const query = useAppSelector((state) => state.library.searchQuery)
    .trim()
    .toLowerCase();
  const moddableGames = libraryGames.filter((game) =>
    moddable?.has(keyOf(game))
  );
  const games = query
    ? moddableGames.filter((game) => game.title.toLowerCase().includes(query))
    : moddableGames;
  // The search filters only the strip: the open game stays open even when it does not match.
  const current =
    moddableGames.find(
      (game) => keyOf(game) === selected || game.objectId === selected
    ) ??
    moddableGames[0] ??
    null;
  const currentSource = current ? moddable?.get(keyOf(current)) : undefined;

  const pick = (key: string) => {
    setSelected(key);
    try {
      localStorage.setItem(LAST_GAME_KEY, key);
    } catch {
      // Remembering the last game is a convenience only.
    }
  };

  return (
    <section className="mod-manager">
      <nav className="mod-manager__strip" aria-label={t("games")}>
        <h2 className="mod-manager__strip-title">{t("games_with_mods")}</h2>
        {moddable === null && (
          <SkeletonRows
            label={t("loading")}
            iconSize={44}
            iconRadius="30%"
            className="mod-manager__strip-skeleton"
          />
        )}
        {moddable !== null && moddableGames.length === 0 && (
          <p className="mod-manager__hint">{t("no_games")}</p>
        )}
        {moddableGames.length > 0 && games.length === 0 && (
          <p className="mod-manager__hint">{t("no_games_match")}</p>
        )}
        {games.map((game) => {
          const active = current?.id === game.id;
          const source = moddable?.get(keyOf(game))?.source;
          const art = game.customHeroImageUrl ?? game.libraryHeroImageUrl;
          return (
            <button
              key={game.id}
              type="button"
              className={`mod-manager__cover ${active ? "mod-manager__cover--active" : ""} ${art ? "mod-manager__cover--art" : ""}`}
              aria-current={active}
              ref={
                active
                  ? (el) => el?.scrollIntoView({ block: "nearest" })
                  : undefined
              }
              onClick={() => pick(keyOf(game))}
            >
              {art && (
                <img
                  className="mod-manager__cover-art"
                  src={iconImage(art, 160)}
                  alt=""
                  loading="lazy"
                  decoding="async"
                />
              )}
              <span
                className="mod-manager__badge"
                style={{
                  background: tintFor(game.title)[0],
                  color: tintFor(game.title)[1],
                }}
                aria-hidden="true"
              >
                {game.customIconUrl || game.iconUrl ? (
                  <img
                    src={iconImage(game.customIconUrl || game.iconUrl!, 44)}
                    alt=""
                  />
                ) : (
                  game.title.trim().charAt(0).toUpperCase()
                )}
              </span>
              <span className="mod-manager__game">
                <span className="mod-manager__game-title">{game.title}</span>
                <span className="mod-manager__game-source">
                  {t(
                    source === "nexus" ? "source_nexus" : "source_thunderstore"
                  )}
                </span>
              </span>
            </button>
          );
        })}
      </nav>

      {current && currentSource && (
        <ModsPanel
          key={keyOf(current)}
          game={current}
          shop={current.shop}
          objectId={current.objectId}
          title={current.title}
          hero={
            current.customHeroImageUrl ?? current.libraryHeroImageUrl ?? null
          }
        />
      )}
    </section>
  );
}
