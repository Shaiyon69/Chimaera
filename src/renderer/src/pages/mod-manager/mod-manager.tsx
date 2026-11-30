import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLibrary } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import { ModsPanel } from "./mods-panel";
import "./mod-manager.scss";

const LAST_GAME_KEY = "modManager.lastGame";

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
  const [moddable, setModdable] = useState<Set<string> | null>(null);
  const [selected, setSelected] = useState<string | null>(readLastGame);

  const steamGames = useMemo(
    () =>
      library
        .filter((game) => game.shop === "steam" && !game.isDeleted)
        .sort((a, b) => a.title.localeCompare(b.title)),
    [library]
  );
  const idsKey = steamGames.map((game) => game.objectId).join(",");

  useEffect(() => {
    let cancelled = false;
    window.electron
      .getModdableGames(idsKey ? idsKey.split(",") : [])
      .then((list) => {
        if (!cancelled) setModdable(new Set(list.map((g) => g.objectId)));
      })
      .catch((error) => {
        logger.error("Moddable games check failed", error);
        if (!cancelled) setModdable(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, [idsKey]);

  const games = steamGames.filter((game) => moddable?.has(game.objectId));
  const current =
    games.find((game) => game.objectId === selected) ?? games[0] ?? null;

  const pick = (objectId: string) => {
    setSelected(objectId);
    try {
      localStorage.setItem(LAST_GAME_KEY, objectId);
    } catch {
      // Remembering the last game is a convenience only.
    }
  };

  return (
    <section className="mod-manager">
      <nav className="mod-manager__strip" aria-label={t("games")}>
        {moddable === null && (
          <p className="mod-manager__hint">{t("loading")}</p>
        )}
        {moddable !== null && games.length === 0 && (
          <p className="mod-manager__hint">{t("no_games")}</p>
        )}
        {games.map((game) => {
          const cover = game.customCoverImageUrl ?? game.coverImageUrl;
          const active = current?.objectId === game.objectId;
          return (
            <button
              key={game.id}
              type="button"
              className={`mod-manager__cover ${active ? "mod-manager__cover--active" : ""}`}
              aria-current={active}
              title={game.title}
              onClick={() => pick(game.objectId)}
            >
              {cover ? (
                <img src={cover} alt={game.title} loading="lazy" />
              ) : (
                <span className="mod-manager__cover-title">{game.title}</span>
              )}
            </button>
          );
        })}
      </nav>

      {current && (
        <ModsPanel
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
