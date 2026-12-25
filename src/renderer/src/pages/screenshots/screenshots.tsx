import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { FileDirectoryIcon, TrashIcon } from "@primer/octicons-react";
import type { LibraryScreenshot } from "@types";
import { Button, ConfirmationModal, SelectField } from "@renderer/components";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import { ScreenshotGrid } from "../game-details/local-screenshots/screenshot-grid";
import "./screenshots.scss";

const ALL_GAMES = "";

const gameKey = ({ shop, objectId }: LibraryScreenshot) =>
  `${shop}:${objectId}`;

const deleteFile = ({ shop, objectId, path }: LibraryScreenshot) =>
  window.electron.deleteLocalScreenshotForGame(shop, objectId, path);

export default function Screenshots() {
  const { t } = useTranslation("screenshots");
  const { showErrorToast, showSuccessToast } = useToast();
  const [all, setAll] = useState<LibraryScreenshot[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [game, setGame] = useState(ALL_GAMES);
  // The pictures the user was asked about: one taken meanwhile is not deleted with them.
  const [toDelete, setToDelete] = useState<LibraryScreenshot[] | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    const load = () => {
      window.electron
        .getLocalScreenshots()
        .then((found) => {
          if (!isCurrent) return;
          setAll(found);
          setFailed(false);
        })
        .catch((error) => {
          logger.error("Failed to list screenshots", error);
          if (isCurrent) setFailed(true);
        });
    };
    load();
    // Back from a game: the hotkey may have added some.
    window.addEventListener("focus", load);
    return () => {
      isCurrent = false;
      window.removeEventListener("focus", load);
    };
  }, []);

  const games = useMemo(
    () =>
      [...new Map((all ?? []).map((s) => [gameKey(s), s.title]))].sort(
        ([, a], [, b]) => a.localeCompare(b)
      ),
    [all]
  );

  // The chosen game leaves the list with its last picture.
  const chosen = games.some(([key]) => key === game) ? game : ALL_GAMES;
  const shown = useMemo(
    () =>
      (all ?? []).filter((s) => chosen === ALL_GAMES || gameKey(s) === chosen),
    [all, chosen]
  );
  const deletable = shown.filter(({ source }) => source === "chimaera");

  const forget = (paths: Set<string>) =>
    setAll((current) => current?.filter((s) => !paths.has(s.path)) ?? null);

  const handleDelete = async (screenshot: LibraryScreenshot) => {
    await deleteFile(screenshot);
    forget(new Set([screenshot.path]));
  };

  const handleDeleteAll = async () => {
    if (!toDelete) return;
    setIsDeleting(true);
    const deleted = new Set<string>();
    for (const screenshot of toDelete) {
      try {
        await deleteFile(screenshot);
        deleted.add(screenshot.path);
      } catch (error) {
        logger.error("Failed to delete a screenshot", error);
      }
    }
    forget(deleted);
    setIsDeleting(false);
    setToDelete(null);

    const left = toDelete.length - deleted.size;
    if (left > 0) showErrorToast(t("delete_all_failed", { count: left }));
    else showSuccessToast(t("delete_all_done", { count: deleted.size }));
  };

  const handleOpenFolder = async () => {
    try {
      await window.electron.openFolder(
        await window.electron.getScreenshotsPath()
      );
    } catch (error) {
      logger.error("Failed to open the screenshots folder", error);
      showErrorToast(t("open_folder_error"));
    }
  };

  const content = () => {
    if (!all) {
      return (
        <p className="screenshots__message" role="status">
          {failed ? t("load_error") : t("loading")}
        </p>
      );
    }
    if (all.length === 0) {
      return (
        <div className="screenshots__message">
          <h2>{t("empty_title")}</h2>
          <p>{t("empty_description")}</p>
        </div>
      );
    }
    return <ScreenshotGrid screenshots={shown} onDelete={handleDelete} />;
  };

  return (
    <div className="screenshots">
      <div className="screenshots__toolbar">
        {games.length > 0 && (
          <SelectField
            label={t("game")}
            value={chosen}
            onChange={(event) => setGame(event.target.value)}
            options={[
              { key: "all", value: ALL_GAMES, label: t("all_games") },
              ...games.map(([key, title]) => ({
                key,
                value: key,
                label: title,
              })),
            ]}
          />
        )}
        <div className="screenshots__actions">
          <Button theme="outline" onClick={handleOpenFolder}>
            <FileDirectoryIcon size={16} />
            {t("open_folder")}
          </Button>
          {deletable.length > 0 && (
            <Button theme="danger" onClick={() => setToDelete(deletable)}>
              <TrashIcon size={16} />
              {t("delete_all")}
            </Button>
          )}
        </div>
      </div>

      {content()}

      <ConfirmationModal
        visible={toDelete !== null}
        title={t("delete_all_title", { count: toDelete?.length ?? 0 })}
        descriptionText={t("delete_all_description")}
        confirmButtonLabel={t("delete_all")}
        cancelButtonLabel={t("cancel")}
        confirmButtonTheme="danger"
        buttonsIsDisabled={isDeleting}
        onClose={() => setToDelete(null)}
        onConfirm={handleDeleteAll}
      />
    </div>
  );
}
