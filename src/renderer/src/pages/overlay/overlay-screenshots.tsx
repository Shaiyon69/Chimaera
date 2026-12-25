import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeftIcon } from "@primer/octicons-react";

import { useDate } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import type { LocalScreenshot } from "@types";

import { parseGameId } from "./overlay-core";
import { OverlayWindow, type WindowFrame } from "./overlay-window";

const source = (path: string) => `local:${encodeURI(path)}`;

/** The running game's screenshots; pressing one shows it at the window's size. */
export function OverlayScreenshots({
  frame,
  gameId,
}: Readonly<{ frame: WindowFrame; gameId: string }>) {
  const { t } = useTranslation("overlay");
  const { formatDateTime } = useDate();
  const [pictures, setPictures] = useState<LocalScreenshot[] | null>(null);
  const [openPath, setOpenPath] = useState<string | null>(null);

  useEffect(() => {
    const { shop, objectId } = parseGameId(gameId);
    let cancelled = false;
    window.electron
      .getLocalScreenshotsForGame(shop, objectId)
      .then((found) => !cancelled && setPictures(found))
      .catch((err) => {
        logger.error("Failed to load the game's screenshots", err);
        if (!cancelled) setPictures([]);
      });
    return () => {
      cancelled = true;
    };
  }, [gameId]);

  const open = pictures?.find(({ path }) => path === openPath);
  if (open) {
    const taken = formatDateTime(open.capturedAt);
    return (
      <OverlayWindow frame={frame}>
        <div className="overlay__chat-header">
          <button
            type="button"
            className="overlay__icon-button"
            onClick={() => setOpenPath(null)}
            aria-label={t("all_screenshots")}
            title={t("all_screenshots")}
          >
            <ArrowLeftIcon size={16} />
          </button>
          <h2 className="overlay__title">{taken}</h2>
        </div>
        <img
          className="overlay__screenshot"
          src={source(open.path)}
          alt={taken}
        />
      </OverlayWindow>
    );
  }

  return (
    <OverlayWindow frame={frame}>
      <h2 className="overlay__title">{t("panel_screenshots")}</h2>
      {pictures?.length === 0 && (
        <p className="overlay__muted">{t("screenshots_empty")}</p>
      )}
      <ul className="overlay__screenshots">
        {pictures?.map(({ path, thumbnailPath, capturedAt }) => (
          <li key={path}>
            <button type="button" onClick={() => setOpenPath(path)}>
              <img
                src={source(thumbnailPath)}
                alt={formatDateTime(capturedAt)}
                loading="lazy"
                decoding="async"
              />
            </button>
          </li>
        ))}
      </ul>
    </OverlayWindow>
  );
}
