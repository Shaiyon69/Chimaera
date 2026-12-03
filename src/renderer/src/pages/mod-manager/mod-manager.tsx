import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppSelector, useLibrary } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import { GameCover } from "@renderer/pages/library/game-cover";
import { ModsPanel } from "./mods-panel";
import "./mod-manager.scss";

const LAST_GAME_KEY = "modManager.lastGame";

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
  const [moddable, setModdable] = useState<Map<string, Moddable> | null>(null);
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
        if (!cancelled)
          setModdable(new Map(list.map((g) => [`${g.shop}:${g.objectId}`, g])));
      })
      .catch((error) => {
        logger.error("Moddable games check failed", error);
        if (!cancelled) setModdable(new Map());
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

  // A vertical wheel scrolls the strip sideways. Native listener: React's onWheel is passive.
  const stripRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      if (strip.scrollWidth <= strip.clientWidth) return;
      event.preventDefault();
      strip.scrollLeft += event.deltaY;
    };
    strip.addEventListener("wheel", onWheel, { passive: false });
    return () => strip.removeEventListener("wheel", onWheel);
  }, []);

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
      <nav
        ref={stripRef}
        className="mod-manager__strip"
        aria-label={t("games")}
      >
        {moddable === null && (
          <p className="mod-manager__hint">{t("loading")}</p>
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
          return (
            <button
              key={game.id}
              type="button"
              className={`mod-manager__cover ${active ? "mod-manager__cover--active" : ""}`}
              aria-current={active}
              title={`${game.title} (${t(source === "nexus" ? "source_nexus" : "source_thunderstore")})`}
              onClick={() => pick(keyOf(game))}
            >
              <GameCover
                game={game}
                fallbackClassName="mod-manager__cover-title"
              />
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
