import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import {
  PlayIcon,
  DownloadIcon,
  HeartIcon,
  HeartFillIcon,
  PlusIcon,
  GearIcon,
  InfoIcon,
  ImageIcon,
  PencilIcon,
  FileDirectoryIcon,
  FileDirectoryFillIcon,
  LinkIcon,
  TrashIcon,
  XIcon,
  PinIcon,
  PinSlashIcon,
  EyeClosedIcon,
  LockIcon,
  DuplicateIcon,
  CheckIcon,
  TasklistIcon,
} from "@primer/octicons-react";
import SteamLogo from "@renderer/assets/steam-logo.svg?react";
import {
  ContextMenu,
  ContextMenuItemData,
  ContextMenuProps,
  ConfirmationModal,
  CreateCollectionModal,
  useGameActions,
} from "..";
import {
  useGameCollections,
  useLibrary,
  useToast,
  useUserDetails,
} from "@renderer/hooks";
import { logger } from "@renderer/logger";
import { useCollectionContextMenu } from "@renderer/context";
import { buildGameDetailsPath, getGameCollectionIds } from "@renderer/helpers";
import { RemoveGameFromLibraryModal } from "@renderer/pages/game-details/modals/remove-from-library-modal";
import { DeleteGameModal } from "@renderer/pages/downloads/delete-game-modal";
import {
  usePcAction,
  usePcRemote,
} from "@renderer/pages/library/use-pc-action";
import { isPcOnly } from "@renderer/pages/library/pc-library-core";
import type { BacklogStatus, GameCollection } from "@types";
import type { GameContextMenuGame } from "./game-context-menu.types";

interface GameContextMenuProps extends Omit<ContextMenuProps, "items"> {
  game: GameContextMenuGame;
  onPinToggle?: () => void;
  isPinned?: boolean;
  onCollectionContextMenu?: (
    event: React.MouseEvent<HTMLElement>,
    collection: GameCollection
  ) => void;
}

const FAVORITES_COLLECTION_ID = "__favorites__";
const BACKLOG_STATUSES: BacklogStatus[] = ["playing", "finished", "dropped"];

export function GameContextMenu({
  game,
  onPinToggle,
  isPinned,
  onCollectionContextMenu,
  visible,
  position,
  onClose,
}: GameContextMenuProps) {
  const { t } = useTranslation("game_details");
  const { showSuccessToast, showErrorToast } = useToast();
  const navigate = useNavigate();
  const pcRemote = usePcRemote();
  const pcAction = usePcAction(game);
  const { userDetails } = useUserDetails();
  const { updateLibrary } = useLibrary();
  const [searchParams] = useSearchParams();
  const [showConfirmRemoveLibrary, setShowConfirmRemoveLibrary] =
    useState(false);
  const [showConfirmRemoveFiles, setShowConfirmRemoveFiles] = useState(false);
  const [showCreateCollectionModal, setShowCreateCollectionModal] =
    useState(false);
  const [localCollectionIds, setLocalCollectionIds] = useState<string[]>(() =>
    getGameCollectionIds(game)
  );
  const [isFavoriteSelected, setIsFavoriteSelected] = useState(
    Boolean(game.favorite)
  );
  const [pendingCollectionId, setPendingCollectionId] = useState<string | null>(
    null
  );
  const [isFavoritePending, setIsFavoritePending] = useState(false);
  const [isVisibilityPending, setIsVisibilityPending] = useState(false);
  const [visibility, setVisibility] = useState({
    isHiddenFromOthers: Boolean(game.isHiddenFromOthers),
    isConcealed: Boolean(game.isConcealed),
  });
  const {
    collections,
    isLoading: isCollectionsLoading,
    loadCollections,
    assignGameToCollection,
  } = useGameCollections();
  const {
    canPlay,
    isDeleting,
    isGameDownloading,
    isGameRunning,
    hasRepacks,
    creatingShortcut,
    creatingSteamShortcut,
    handlePlayGame,
    handleCloseGame,
    handleToggleFavorite,
    handleCreateShortcut,
    handleCreateSteamShortcut,
    handleOpenFolder,
    handleOpenDownloadOptions,
    handleOpenDownloadLocation,
    handleTogglePin,
    handleRemoveFromLibrary,
    handleRemoveFiles,
    handleOpenGameOptions,
    rpcs3ConfirmPending,
    handleConfirmRpcs3Launch,
    handleCancelRpcs3Launch,
  } = useGameActions(game);
  const { isCollectionContextMenuOrModalOpen } = useCollectionContextMenu();
  const selectedCollectionId = searchParams.get("collection");

  useEffect(() => {
    if (!visible || !userDetails) return;
    void loadCollections();
  }, [visible, loadCollections, userDetails]);

  useEffect(() => {
    if (!visible) return;

    setLocalCollectionIds(getGameCollectionIds(game));
    setIsFavoriteSelected(Boolean(game.favorite));
    setPendingCollectionId(null);
    setIsFavoritePending(false);
    setIsVisibilityPending(false);
    setVisibility({
      isHiddenFromOthers: Boolean(game.isHiddenFromOthers),
      isConcealed: Boolean(game.isConcealed),
    });
  }, [visible, game]);

  const handleVisibilityChange = async (
    field: "isHiddenFromOthers" | "isConcealed",
    value: boolean
  ) => {
    if (isVisibilityPending) return;
    setIsVisibilityPending(true);
    try {
      const saved = await window.electron.setGameVisibility(
        game.shop,
        game.objectId,
        field,
        value
      );
      setVisibility(saved);
      window.dispatchEvent(new Event("hydra:game-visibility-updated"));
      showSuccessToast(t("game_visibility_updated"));
      onClose();
    } catch {
      showErrorToast(t("failed_update_game_visibility"));
    } finally {
      setIsVisibilityPending(false);
    }
  };

  // A grouped entry splits its copies apart; a split-off copy rejoins its group.
  const handleToggleGrouping = async () => {
    try {
      if (game.linkedGames?.length) {
        await Promise.all(
          game.linkedGames.map((copy) =>
            window.electron.setGameDedupeExcluded(
              copy.shop,
              copy.objectId,
              true
            )
          )
        );
      } else {
        await window.electron.setGameDedupeExcluded(
          game.shop,
          game.objectId,
          false
        );
      }
      await updateLibrary();
      onClose();
    } catch (error) {
      logger.error("Failed to update library grouping", error);
      showErrorToast(t("failed_update_game_grouping"));
    }
  };

  // Choosing the current status again clears it.
  const handleBacklogStatus = async (status: BacklogStatus) => {
    try {
      await window.electron.setGameBacklogStatus(
        game.shop,
        game.objectId,
        game.backlogStatus === status ? null : status
      );
      await updateLibrary();
      onClose();
    } catch (error) {
      logger.error("Failed to update backlog status", error);
      showErrorToast(t("failed_update_backlog_status"));
    }
  };

  const handleAssignGameCollection = async (collectionId: string) => {
    if (pendingCollectionId || isFavoritePending) return;

    const isCurrentlyAssigned = localCollectionIds.includes(collectionId);
    const nextCollectionIds = isCurrentlyAssigned
      ? localCollectionIds.filter((id) => id !== collectionId)
      : [...localCollectionIds, collectionId];

    setPendingCollectionId(collectionId);

    try {
      await assignGameToCollection(game, nextCollectionIds);

      setLocalCollectionIds(nextCollectionIds);

      showSuccessToast(t("game_collection_updated"));

      if (isCurrentlyAssigned && selectedCollectionId === collectionId) {
        onClose();
      }
    } catch (error) {
      void error;
      showErrorToast(t("failed_update_game_collection"));
    } finally {
      setPendingCollectionId(null);
    }
  };

  const handleToggleFavoriteStatus = async () => {
    if (isFavoritePending || pendingCollectionId) return;

    const isAddingToFavorites = !isFavoriteSelected;

    setIsFavoritePending(true);

    try {
      await handleToggleFavorite(isFavoriteSelected);

      setIsFavoriteSelected((currentValue) => !currentValue);

      if (
        !isAddingToFavorites &&
        selectedCollectionId === FAVORITES_COLLECTION_ID
      ) {
        onClose();
      }
    } catch (error) {
      void error;
    } finally {
      setIsFavoritePending(false);
    }
  };

  const collectionSubmenu: ContextMenuItemData[] = [
    {
      id: "favorite",
      label: t("favorites", { ns: "sidebar" }),
      icon: isFavoriteSelected ? (
        <HeartFillIcon size={16} />
      ) : (
        <HeartIcon size={16} />
      ),
      onClick: () => {
        void handleToggleFavoriteStatus();
      },
      closeOnClick: false,
      disabled: isDeleting,
    },
    ...collections.map((collection) => ({
      id: `collection-${collection.id}`,
      label: collection.name,
      icon: localCollectionIds.includes(collection.id) ? (
        <FileDirectoryFillIcon size={16} />
      ) : (
        <FileDirectoryIcon size={16} />
      ),
      onClick: () => {
        void handleAssignGameCollection(collection.id);
      },
      onContextMenu: onCollectionContextMenu
        ? (event: React.MouseEvent<HTMLElement>) => {
            event.preventDefault();
            event.stopPropagation();
            onCollectionContextMenu(event, collection);
          }
        : undefined,
      closeOnClick: false,
      disabled: isDeleting,
    })),
    {
      id: "collection-create",
      label: t("create_collection"),
      icon: <PlusIcon size={16} />,
      separator: collections.length > 0,
      onClick: () => {
        if (!userDetails) {
          return;
        }

        setShowCreateCollectionModal(true);
      },
      closeOnClick: false,
      disabled: isDeleting || Boolean(pendingCollectionId),
    },
  ];

  const playItem: ContextMenuItemData = {
    id: "play",
    label: isGameRunning ? t("close") : canPlay ? t("play") : t("download"),
    icon: isGameRunning ? (
      <XIcon size={16} />
    ) : canPlay ? (
      <PlayIcon size={16} />
    ) : (
      <DownloadIcon size={16} />
    ),
    onClick: () => {
      if (isGameRunning) {
        void handleCloseGame();
      } else if (canPlay) {
        void handlePlayGame();
      } else {
        handleOpenDownloadOptions();
      }
    },
    disabled: isDeleting,
  };

  // On the phone, games start on the PC, and files and shortcuts are out of reach.
  const localExecutable = pcRemote ? null : game.executablePath;
  const pcItem = pcAction && {
    id: "play",
    label: pcAction.label,
    icon: <pcAction.Icon size={16} />,
    onClick: pcAction.onClick,
    disabled: pcAction.disabled,
  };

  const items: ContextMenuItemData[] = [
    ...(pcRemote ? (pcItem ? [pcItem] : []) : [playItem]),
    {
      id: "collection",
      label: t("collection"),
      icon: <FileDirectoryIcon size={16} />,
      onClick: () => {
        void loadCollections();
      },
      disabled: isDeleting || isFavoritePending || Boolean(pendingCollectionId),
      submenu: isCollectionsLoading
        ? [
            {
              id: "collection-loading",
              label: t("loading"),
              disabled: true,
            },
          ]
        : collectionSubmenu,
    },
    {
      id: "backlog-status",
      label: t("backlog_status"),
      icon: <TasklistIcon size={16} />,
      disabled: isDeleting,
      submenu: BACKLOG_STATUSES.map((status) => ({
        id: `backlog-${status}`,
        label: t(`backlog_${status}`),
        icon:
          game.backlogStatus === status ? <CheckIcon size={16} /> : undefined,
        onClick: () => void handleBacklogStatus(status),
        closeOnClick: false,
        disabled: isDeleting,
      })),
    },
    ...(localExecutable
      ? [
          {
            id: "shortcuts",
            label: t("create_shortcut_simple"),
            icon: <LinkIcon size={16} />,
            disabled: isDeleting,
            submenu: [
              {
                id: "desktop-shortcut",
                label: t("create_shortcut_simple"),
                icon: <LinkIcon size={16} />,
                onClick: handleCreateShortcut,
                disabled: isDeleting || creatingShortcut,
              },
              {
                id: "steam-shortcut",
                label: t("create_steam_shortcut"),
                icon: <SteamLogo style={{ width: 16, height: 16 }} />,
                onClick: handleCreateSteamShortcut,
                disabled: isDeleting || creatingSteamShortcut,
              },
            ],
          },
        ]
      : []),

    {
      id: "manage",
      label: t("options"),
      icon: <GearIcon size={16} />,
      disabled: isDeleting,
      submenu: [
        ...(game.shop === "custom"
          ? []
          : [
              {
                id: "hide-game",
                label: visibility.isHiddenFromOthers
                  ? t("unhide_game")
                  : t("hide_game"),
                icon: <EyeClosedIcon size={16} />,
                onClick: () =>
                  void handleVisibilityChange(
                    "isHiddenFromOthers",
                    !visibility.isHiddenFromOthers
                  ),
                closeOnClick: false,
                disabled: isDeleting || isVisibilityPending || !userDetails,
              },
            ]),
        {
          id: "conceal-game",
          label: visibility.isConcealed ? t("reveal_game") : t("conceal_game"),
          icon: <LockIcon size={16} />,
          onClick: () =>
            void handleVisibilityChange("isConcealed", !visibility.isConcealed),
          closeOnClick: false,
          disabled: isDeleting || isVisibilityPending || !userDetails,
        },
        {
          id: "pin-game",
          label:
            (isPinned ?? game.isPinned ?? false)
              ? t("unpin_game")
              : t("pin_game"),
          icon:
            (isPinned ?? game.isPinned ?? false) ? (
              <PinSlashIcon size={16} />
            ) : (
              <PinIcon size={16} />
            ),
          onClick: onPinToggle ?? handleTogglePin,
          disabled: isDeleting,
        },
        ...(game.linkedGames?.length || game.dedupeExcluded
          ? [
              {
                id: "library-grouping",
                label: game.linkedGames?.length
                  ? t("show_copies_separately")
                  : t("group_with_copies"),
                icon: <DuplicateIcon size={16} />,
                onClick: () => void handleToggleGrouping(),
                disabled: isDeleting,
              },
            ]
          : []),
        {
          id: "customize",
          label: t("customize_game"),
          icon: <ImageIcon size={16} />,
          onClick: () => handleOpenGameOptions("assets"),
          disabled: isDeleting,
        },
        ...(localExecutable
          ? [
              {
                id: "open-folder",
                label: t("open_folder"),
                icon: <FileDirectoryIcon size={16} />,
                onClick: handleOpenFolder,
                disabled: isDeleting,
              },
            ]
          : []),
        ...(localExecutable
          ? [
              {
                id: "download-options",
                label: t("open_download_options"),
                icon: <DownloadIcon size={16} />,
                onClick: handleOpenDownloadOptions,
                disabled: isDeleting || isGameDownloading || !hasRepacks,
              },
            ]
          : []),
        ...(game.download?.downloadPath
          ? [
              {
                id: "download-location",
                label: t("open_download_location"),
                icon: <FileDirectoryIcon size={16} />,
                onClick: handleOpenDownloadLocation,
                disabled: isDeleting,
              },
            ]
          : []),

        {
          id: "remove-library",
          label: t("remove_from_library"),
          icon: <XIcon size={16} />,
          onClick: () => setShowConfirmRemoveLibrary(true),
          disabled: isDeleting,
          danger: true,
          closeOnClick: false,
        },
        ...(game.download?.downloadPath
          ? [
              {
                id: "remove-files",
                label: t("remove_files"),
                icon: <TrashIcon size={16} />,
                onClick: () => setShowConfirmRemoveFiles(true),
                disabled: isDeleting || isGameDownloading,
                danger: true,
                closeOnClick: false,
              },
            ]
          : []),
      ],
    },
    {
      id: "properties",
      label: t("properties"),
      separator: true,
      icon: <PencilIcon size={16} />,
      onClick: () => handleOpenGameOptions(),
      disabled: isDeleting,
    },
  ];

  // The other actions change the phone's own record, which a PC-only game lacks.
  const pcOnlyItems: ContextMenuItemData[] = [
    ...(pcItem ? [pcItem] : []),
    {
      id: "details",
      label: t("details"),
      icon: <InfoIcon size={16} />,
      onClick: () => navigate(buildGameDetailsPath(game)),
    },
  ];

  let forceOpenSubmenuId: string | undefined;
  if (showConfirmRemoveLibrary || showConfirmRemoveFiles) {
    forceOpenSubmenuId = "manage";
  } else if (isCollectionContextMenuOrModalOpen || showCreateCollectionModal) {
    forceOpenSubmenuId = "collection";
  }

  return (
    <>
      <ContextMenu
        items={isPcOnly(game) ? pcOnlyItems : items}
        visible={visible}
        position={position}
        onClose={onClose}
        forceOpenSubmenuId={forceOpenSubmenuId}
        className={
          !game.executablePath ? "context-menu--game-not-installed" : undefined
        }
      />

      <CreateCollectionModal
        visible={showCreateCollectionModal}
        onClose={() => setShowCreateCollectionModal(false)}
        onCreated={(collection) => {
          void (async () => {
            const nextCollectionIds = Array.from(
              new Set([...localCollectionIds, collection.id])
            );

            setPendingCollectionId(collection.id);

            try {
              await assignGameToCollection(game, nextCollectionIds);
              setLocalCollectionIds(nextCollectionIds);
              showSuccessToast(t("game_collection_updated"));
            } catch (error) {
              void error;
              showErrorToast(t("failed_update_game_collection"));
            } finally {
              setPendingCollectionId(null);
            }
          })();
        }}
      />

      <RemoveGameFromLibraryModal
        visible={showConfirmRemoveLibrary}
        game={game}
        onClose={() => setShowConfirmRemoveLibrary(false)}
        removeGameFromLibrary={async () => {
          setShowConfirmRemoveLibrary(false);
          onClose();
          await handleRemoveFromLibrary();
        }}
      />

      <DeleteGameModal
        visible={showConfirmRemoveFiles}
        onClose={() => setShowConfirmRemoveFiles(false)}
        target={game}
        deleteGame={(deleteSourceArchive) => {
          setShowConfirmRemoveFiles(false);
          onClose();
          void handleRemoveFiles(deleteSourceArchive);
        }}
      />

      <ConfirmationModal
        visible={rpcs3ConfirmPending !== null}
        title={t("rpcs3_already_running_title")}
        descriptionText={t("rpcs3_already_running_description")}
        confirmButtonLabel={t("rpcs3_already_running_confirm")}
        cancelButtonLabel={t("cancel")}
        onClose={handleCancelRpcs3Launch}
        onConfirm={handleConfirmRpcs3Launch}
      />
    </>
  );
}
