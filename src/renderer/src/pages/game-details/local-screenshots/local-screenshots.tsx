import { useContext, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { GameShop, LocalScreenshot } from "@types";
import { gameDetailsContext } from "@renderer/context";
import { logger } from "@renderer/logger";
import { ScreenshotGrid } from "./screenshot-grid";

const COLLAPSED_COUNT = 12;

interface LocalScreenshotsProps {
  shop: GameShop;
  objectId: string;
}

export function LocalScreenshots({
  shop,
  objectId,
}: Readonly<LocalScreenshotsProps>) {
  const { t } = useTranslation("game_details");
  const { isGameRunning } = useContext(gameDetailsContext);

  const [screenshots, setScreenshots] = useState<LocalScreenshot[]>([]);
  const [showAll, setShowAll] = useState(false);

  // Read again when the game closes, and on return to the window: a hotkey may have added some.
  useEffect(() => {
    let isCurrent = true;
    const load = () => {
      window.electron
        .getLocalScreenshotsForGame(shop, objectId)
        .then((found) => {
          if (isCurrent) setScreenshots(found);
        })
        .catch((error) => logger.error("Failed to list screenshots", error));
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      isCurrent = false;
      window.removeEventListener("focus", load);
    };
  }, [shop, objectId, isGameRunning]);

  if (screenshots.length === 0) return null;

  const handleDelete = async ({ path }: LocalScreenshot) => {
    await window.electron.deleteLocalScreenshotForGame(shop, objectId, path);
    setScreenshots((all) => all.filter((s) => s.path !== path));
  };

  return (
    <section className="game-details__section">
      <h2 className="game-details__description-title">
        {t("your_screenshots")}
      </h2>

      <ScreenshotGrid
        screenshots={screenshots}
        limit={showAll ? undefined : COLLAPSED_COUNT}
        onDelete={handleDelete}
      />

      {screenshots.length > COLLAPSED_COUNT && (
        <button
          type="button"
          className="game-details__description-toggle local-screenshots__toggle"
          aria-expanded={showAll}
          onClick={() => setShowAll(!showAll)}
        >
          {showAll
            ? t("show_less")
            : t("show_all_screenshots", { total: screenshots.length })}
        </button>
      )}
    </section>
  );
}
