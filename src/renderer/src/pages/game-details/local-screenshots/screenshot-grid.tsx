import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { FileDirectoryIcon, TrashIcon } from "@primer/octicons-react";
import type { LocalScreenshot } from "@types";
import { Button, ConfirmationModal } from "@renderer/components";
import { useDate, useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import { GalleryLightbox } from "../gallery-slider/gallery-lightbox";
import type { GalleryMediaItem } from "../gallery-slider/gallery-slider";
import "./local-screenshots.scss";

interface ScreenshotGridProps<T> {
  screenshots: T[];
  /** Shows only the first ones; the viewer still goes through all of them. */
  limit?: number;
  onDelete: (screenshot: T) => Promise<void>;
}

/** `title` is the game's name, for lists that hold more than one game. */
export function ScreenshotGrid<T extends LocalScreenshot & { title?: string }>({
  screenshots,
  limit,
  onDelete,
}: Readonly<ScreenshotGridProps<T>>) {
  const { t } = useTranslation("game_details");
  const { formatDateTime } = useDate();
  const { showErrorToast } = useToast();

  // The path, not the position: the list can change while a picture is open.
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<T | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const items = useMemo<GalleryMediaItem[]>(
    () =>
      screenshots.map(({ path, capturedAt, title }) => {
        const taken = t("your_screenshot_taken", {
          date: formatDateTime(capturedAt),
        });
        return {
          id: path,
          type: "image",
          src: `local:${encodeURI(path)}`,
          alt: title ? `${title}: ${taken}` : taken,
        };
      }),
    // formatDateTime is a new function each render; t changes with the language it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [screenshots, t]
  );

  const closeLightbox = useCallback(() => setOpenPath(null), []);
  const openIndex = screenshots.findIndex(({ path }) => path === openPath);
  const open = screenshots.at(
    openIndex === -1 ? screenshots.length : openIndex
  );

  const handleOpenFolder = (path: string) => {
    window.electron.showItemInFolder(path).catch((error) => {
      logger.error("Failed to show the screenshot in its folder", error);
      showErrorToast(t("open_screenshot_folder_error"));
    });
  };

  const handleDelete = async () => {
    if (!toDelete) return;
    setIsDeleting(true);
    try {
      await onDelete(toDelete);
    } catch (error) {
      logger.error("Failed to delete a screenshot", error);
      showErrorToast(t("delete_screenshot_error"));
    } finally {
      setIsDeleting(false);
      setToDelete(null);
    }
  };

  return (
    <>
      <ul className="local-screenshots__grid">
        {screenshots.slice(0, limit).map((screenshot, index) => (
          <li key={screenshot.path}>
            <button
              type="button"
              className="local-screenshots__item"
              onClick={() => setOpenPath(screenshot.path)}
              title={items[index].alt}
            >
              <img
                src={`local:${encodeURI(screenshot.thumbnailPath)}`}
                alt={items[index].alt}
                loading="lazy"
                decoding="async"
              />
            </button>
          </li>
        ))}
      </ul>

      <GalleryLightbox
        visible={open !== undefined}
        items={items}
        index={Math.max(openIndex, 0)}
        onClose={closeLightbox}
        onNavigate={(index) => setOpenPath(screenshots[index].path)}
        footer={
          open && (
            <>
              <span className="local-screenshots__caption">
                {open.title && <strong>{open.title}</strong>}
                <span>{formatDateTime(open.capturedAt)}</span>
                {open.source === "steam" && (
                  <span className="local-screenshots__source">
                    {t("your_screenshot_from_steam")}
                  </span>
                )}
              </span>
              <Button
                theme="outline"
                onClick={() => handleOpenFolder(open.path)}
              >
                <FileDirectoryIcon size={16} />
                {t("open_folder")}
              </Button>
              {open.source === "chimaera" && (
                <Button
                  theme="danger"
                  onClick={() => {
                    setToDelete(open);
                    closeLightbox();
                  }}
                >
                  <TrashIcon size={16} />
                  {t("delete_screenshot")}
                </Button>
              )}
            </>
          )
        }
      />

      <ConfirmationModal
        visible={toDelete !== null}
        title={t("delete_screenshot_title")}
        descriptionText={t("delete_screenshot_description")}
        confirmButtonLabel={t("delete_screenshot")}
        cancelButtonLabel={t("cancel")}
        confirmButtonTheme="danger"
        buttonsIsDisabled={isDeleting}
        onClose={() => setToDelete(null)}
        onConfirm={handleDelete}
      />
    </>
  );
}
