import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import type { GameShop, LocalScreenshot } from "@types";
import { logger } from "@renderer/logger";
import type { FocusOverrides } from "../../../../services";
import { useDate, useNavigationScreenActions } from "../../../../hooks";
import {
  FocusItem,
  Modal,
  Typography,
  VerticalFocusGroup,
} from "../../../common";

const PREVIEW_COUNT = 4;
const VIEWER_REGION_ID = "game-local-screenshot-viewer-region";
const VIEWER_IMAGE_ID = "game-local-screenshot-viewer";

interface LocalScreenshotsBoxProps {
  shop: GameShop;
  objectId: string;
  isGameRunning: boolean;
  focusId?: string;
  focusNavigationOverrides?: FocusOverrides;
  focusNavigationOrder?: number;
}

export function LocalScreenshotsBox({
  shop,
  objectId,
  isGameRunning,
  focusId,
  focusNavigationOverrides,
  focusNavigationOrder,
}: Readonly<LocalScreenshotsBoxProps>) {
  const { t } = useTranslation("game_details");
  const [screenshots, setScreenshots] = useState<LocalScreenshot[]>([]);
  const [isOpen, setIsOpen] = useState(false);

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

  return (
    <>
      <FocusItem
        id={focusId}
        navigationOverrides={focusNavigationOverrides}
        navigationOrder={focusNavigationOrder}
        asChild
      >
        <button
          type="button"
          className="game-page__sidebar-section game-page__local-screenshots"
          onClick={() => setIsOpen(true)}
        >
          <span className="game-page__achievements-title">
            <Typography>{t("your_screenshots")}</Typography>
            <Typography className="game-page__achievements-progress">
              {screenshots.length}
            </Typography>
          </span>
          <span className="game-page__local-screenshots-grid">
            {screenshots.slice(0, PREVIEW_COUNT).map((screenshot) => (
              <img
                key={screenshot.path}
                src={`local:${encodeURI(screenshot.thumbnailPath)}`}
                alt=""
                loading="lazy"
              />
            ))}
          </span>
        </button>
      </FocusItem>

      <Modal
        visible={isOpen}
        onClose={() => setIsOpen(false)}
        title={t("your_screenshots")}
        className="local-screenshot-viewer"
        initialFocusId={VIEWER_IMAGE_ID}
      >
        <ScreenshotViewer screenshots={screenshots} />
      </Modal>
    </>
  );
}

function ScreenshotViewer({
  screenshots,
}: Readonly<{ screenshots: LocalScreenshot[] }>) {
  const { t } = useTranslation("game_details");
  const { formatDateTime } = useDate();
  // The path, not the position: the list can change while the viewer is open.
  const [path, setPath] = useState(screenshots[0].path);

  const index = Math.max(
    screenshots.findIndex((screenshot) => screenshot.path === path),
    0
  );
  const shown = screenshots[index];

  const step = (by: number) => {
    const next = screenshots[index + by];
    if (next) setPath(next.path);
  };
  useNavigationScreenActions({
    direction: { left: () => step(-1), right: () => step(1) },
  });

  return (
    <VerticalFocusGroup regionId={VIEWER_REGION_ID}>
      <FocusItem id={VIEWER_IMAGE_ID} asChild>
        <img
          className="local-screenshot-viewer__image"
          src={`local:${encodeURI(shown.path)}`}
          alt={t("your_screenshot_taken", {
            date: formatDateTime(shown.capturedAt),
          })}
        />
      </FocusItem>
      <div className="local-screenshot-viewer__footer">
        <button
          type="button"
          onClick={() => step(-1)}
          disabled={index === 0}
          aria-label={t("previous_screenshot")}
        >
          <CaretLeftIcon size={24} />
        </button>
        <Typography>{formatDateTime(shown.capturedAt)}</Typography>
        <Typography>
          {index + 1} / {screenshots.length}
        </Typography>
        <button
          type="button"
          onClick={() => step(1)}
          disabled={index === screenshots.length - 1}
          aria-label={t("next_screenshot")}
        >
          <CaretRightIcon size={24} />
        </button>
      </div>
    </VerticalFocusGroup>
  );
}
