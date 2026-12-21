import { useTranslation } from "react-i18next";

import {
  useAppSelector,
  useDownloadActions,
  useDownloadLayout,
  useLibrary,
  useToast,
} from "@renderer/hooks";

import { useEffect, useMemo, useRef, useState } from "react";
import { BinaryNotFoundModal } from "../shared-modals/binary-not-found-modal";
import "./downloads.scss";
import { DeleteGameModal } from "./delete-game-modal";
import { DownloadGroup } from "./download-group";
import {
  getDownloadId,
  getRendererDownloadBucket,
  type GameShop,
  type LibraryGame,
  type SeedingStatus,
} from "../../../../types";
import { orderBy } from "lodash-es";
import { ArrowDownIcon } from "@primer/octicons-react";
import cn from "classnames";

type DownloadsFilter = "all" | "active" | "queued" | "done";

export default function Downloads() {
  const { downloadLibrary: library, updateLibrary } = useLibrary();
  const [filter, setFilter] = useState<DownloadsFilter>("all");
  const { layoutState } = useDownloadLayout();
  const extraction = useAppSelector((state) => state.download.extraction);

  const { t } = useTranslation("downloads");

  const gameToBeDeleted = useRef<[GameShop, string] | null>(null);

  const { showErrorToast } = useToast();
  const [showBinaryNotFoundModal, setShowBinaryNotFoundModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  const { removeGameInstaller, pauseSeeding } = useDownloadActions();

  const handleDeleteGame = async (deleteSourceArchive: boolean) => {
    if (gameToBeDeleted.current) {
      const [shop, objectId] = gameToBeDeleted.current;

      await pauseSeeding(shop, objectId);
      await removeGameInstaller(shop, objectId, { deleteSourceArchive });
    }
  };

  const { activeGameId } = useDownloadActions();

  const [seedingStatus, setSeedingStatus] = useState<SeedingStatus[]>([]);
  const [runningGameIds, setRunningGameIds] =
    useState<ReadonlySet<string> | null>(null);

  useEffect(() => {
    let cancelled = false;

    const updateRunningGameIds = (gamesRunning: { id: string }[]) => {
      if (cancelled) return;

      setRunningGameIds((previous) => {
        const next = new Set(gamesRunning.map((game) => game.id));
        const unchanged =
          previous !== null &&
          next.size === previous.size &&
          [...next].every((id) => previous.has(id));

        return unchanged ? previous : next;
      });
    };

    window.electron
      .getGamesRunning()
      .then(updateRunningGameIds)
      .catch(() => updateRunningGameIds([]));

    const unsubscribe = window.electron.onGamesRunning(updateRunningGameIds);

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const unsubscribeSeeding = window.electron.onSeedingStatus((value) =>
      setSeedingStatus(value)
    );

    const unsubscribeExtraction = window.electron.onExtractionComplete(() => {
      updateLibrary();
    });

    return () => {
      unsubscribeSeeding();
      unsubscribeExtraction();
    };
  }, [updateLibrary]);

  const handleOpenGameInstaller = (shop: GameShop, objectId: string) =>
    window.electron.openGameInstaller(shop, objectId).then((wasOpened) => {
      if (!wasOpened && window.electron.platform === "linux") {
        setShowBinaryNotFoundModal(true);
      } else if (!wasOpened) {
        showErrorToast(t("installer_launch_failed"));
      }

      updateLibrary();
    });

  const handleOpenDeleteGameModal = (shop: GameShop, objectId: string) => {
    gameToBeDeleted.current = [shop, objectId];
    setShowDeleteModal(true);
  };

  const libraryGroup: Record<string, LibraryGame[]> = useMemo(() => {
    const initialValue: Record<string, LibraryGame[]> = {
      downloading: [],
      queued: [],
      complete: [],
    };

    const queueOrder = layoutState.queueOrder;
    const pausedOrder = layoutState.pausedOrder;
    const queueOrderIndex = new Map(queueOrder.map((id, index) => [id, index]));
    const pausedOrderIndex = new Map(
      pausedOrder.map((id, index) => [id, index])
    );

    const result = library.reduce((prev, next) => {
      if (!next.download) return prev;

      const bucket = getRendererDownloadBucket(next.download, {
        hasLiveProgress:
          activeGameId === next.id && next.download.status === "active",
        isExtracting: extraction?.visibleId === next.id,
      });

      if (bucket === "hidden") return prev;
      if (bucket === "inProgress") {
        return { ...prev, downloading: [...prev.downloading, next] };
      }

      if (bucket === "queued") {
        return { ...prev, queued: [...prev.queued, next] };
      }

      return { ...prev, complete: [...prev.complete, next] };
    }, initialValue);

    const queued = [...result.queued].sort((left, right) => {
      const leftDownload = left.download!;
      const rightDownload = right.download!;
      const leftId = getDownloadId(leftDownload);
      const rightId = getDownloadId(rightDownload);
      const leftInQueue = queueOrderIndex.get(leftId);
      const rightInQueue = queueOrderIndex.get(rightId);
      const leftInPaused = pausedOrderIndex.get(leftId);
      const rightInPaused = pausedOrderIndex.get(rightId);

      if (leftInQueue != null && rightInQueue != null) {
        return leftInQueue - rightInQueue;
      }

      if (leftInQueue != null) return -1;
      if (rightInQueue != null) return 1;

      if (leftInPaused != null && rightInPaused != null) {
        return leftInPaused - rightInPaused;
      }

      return (leftDownload.timestamp ?? 0) - (rightDownload.timestamp ?? 0);
    });

    const complete = orderBy(result.complete, (game) =>
      game.download?.progress === 1 ? 0 : 1
    );

    return {
      ...result,
      queued,
      complete,
    };
  }, [extraction?.visibleId, activeGameId, layoutState, library]);

  const queuedGameIds = useMemo(
    () => libraryGroup.queued.map((game) => game.id),
    [libraryGroup.queued]
  );

  const show = (group: DownloadsFilter) => filter === "all" || filter === group;

  const filterChips: { key: DownloadsFilter; label: string; count: number }[] =
    [
      {
        key: "all",
        label: t("filter_all"),
        count:
          libraryGroup.downloading.length +
          libraryGroup.queued.length +
          libraryGroup.complete.length,
      },
      {
        key: "active",
        label: t("filter_active"),
        count: libraryGroup.downloading.length,
      },
      {
        key: "queued",
        label: t("queued"),
        count: libraryGroup.queued.length,
      },
      {
        key: "done",
        label: t("filter_done"),
        count: libraryGroup.complete.length,
      },
    ];

  const groupProps = {
    openDeleteGameModal: handleOpenDeleteGameModal,
    openGameInstaller: handleOpenGameInstaller,
    seedingStatus,
    runningGameIds,
  };

  const hasItemsInLibrary = useMemo(() => {
    return Object.values(libraryGroup).some((group) => group.length > 0);
  }, [libraryGroup]);

  return (
    <>
      <BinaryNotFoundModal
        visible={showBinaryNotFoundModal}
        onClose={() => setShowBinaryNotFoundModal(false)}
      />

      <DeleteGameModal
        visible={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
        target={
          showDeleteModal && gameToBeDeleted.current
            ? {
                shop: gameToBeDeleted.current[0],
                objectId: gameToBeDeleted.current[1],
              }
            : null
        }
        deleteGame={handleDeleteGame}
      />

      {hasItemsInLibrary ? (
        <section className="downloads__container">
          <div
            className="downloads__toolbar"
            role="toolbar"
            aria-label={t("filter_label")}
          >
            {filterChips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                aria-pressed={filter === chip.key}
                className={cn("downloads__chip", {
                  "downloads__chip--on": filter === chip.key,
                })}
                onClick={() => setFilter(chip.key)}
              >
                {chip.label}
                <span className="downloads__chip-count">{chip.count}</span>
              </button>
            ))}
          </div>

          <div
            className={cn("downloads__groups", {
              "downloads__groups--split":
                show("done") && (show("active") || show("queued")),
            })}
          >
            {(show("active") || show("queued")) && (
              <div className="downloads__main">
                {show("active") && (
                  <DownloadGroup
                    title={t("download_in_progress")}
                    kind="downloading"
                    library={libraryGroup.downloading}
                    {...groupProps}
                  />
                )}
                {show("queued") && (
                  <DownloadGroup
                    title={t("up_next")}
                    kind="queued"
                    library={libraryGroup.queued}
                    queuedGameIds={queuedGameIds}
                    {...groupProps}
                  />
                )}
              </div>
            )}
            {show("done") && (
              <div className="downloads__side">
                <DownloadGroup
                  title={t("done_and_seeding")}
                  kind="completed"
                  library={libraryGroup.complete}
                  {...groupProps}
                />
              </div>
            )}
          </div>
        </section>
      ) : (
        <div className="downloads__no-downloads">
          <div className="downloads__arrow-icon">
            <ArrowDownIcon size={24} />
          </div>
          <h2>{t("no_downloads_title")}</h2>
          <p>{t("no_downloads_description")}</p>
        </div>
      )}
    </>
  );
}
