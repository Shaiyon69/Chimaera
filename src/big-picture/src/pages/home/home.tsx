import type {
  GamePriceEntry,
  LibraryGame,
  ShopAssets,
  TrendingGame,
} from "@types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { logger } from "@renderer/logger";

import { HomePageHero } from "./hero";
import {
  getHomeStoreGameItemId,
  getHomeStoreRowRegionId,
  HOME_HERO_ACTIONS_REGION_ID,
  HOME_PAGE_REGION_ID,
} from "./navigation";
import {
  buildLibraryToastOptions,
  getBigPictureGameAchievementsPath,
  getBigPictureGameDetailsPath,
  getItemFocusTarget,
} from "../../helpers";
import {
  BIG_PICTURE_HEADER_REGION_ID,
  BIG_PICTURE_SIDEBAR_ITEM_IDS,
} from "../../layout";
import {
  ContextMenu,
  FocusCarousel,
  VerticalFocusGroup,
} from "../../components";
import { ConfirmationModal, DownloadGameModal } from "../../components/modals";
import {
  buildCatalogGameContextMenuItems,
  buildLibraryGameContextMenuItems,
  LibraryGameSettingsModal,
  useLibraryFavorite,
  useLibraryLaunchGame,
  useLibraryPendingAction,
} from "../../components/pages/library";
import { IS_DESKTOP } from "../../constants";
import {
  useBigPictureToast,
  useGameCollections,
  useLibrary,
  useNavigation,
} from "../../hooks";
import type { FocusOverrideTarget, FocusOverrides } from "../../services";

import {
  STORE_ROW_KEYS,
  useOwnedSteamIds,
  useStoreRows,
  type StoreRowKey,
} from "@renderer/hooks/use-store-rows";

import "./page.scss";

const STORE_ROW_TITLES: Record<StoreRowKey, string> = {
  specials: "price_specials",
  topSellers: "price_top_sellers",
  newReleases: "price_new_releases",
  comingSoon: "price_coming_soon",
  wishlistOnSale: "price_wishlist_on_sale",
};

type StoreItem = Pick<ShopAssets, "shop" | "objectId">;

const storeItemIdGetters = Object.fromEntries(
  STORE_ROW_KEYS.map((row) => [
    row,
    (game: StoreItem) => getHomeStoreGameItemId(row, game),
  ])
) as Record<StoreRowKey, (game: StoreItem) => string>;

const toStoreGame = (entry: GamePriceEntry, owned: boolean) => ({
  objectId: entry.objectId,
  shop: "steam" as const,
  title: entry.title ?? "",
  iconUrl: null,
  libraryHeroImageUrl: null,
  libraryImageUrl: entry.headerImage ?? null,
  logoImageUrl: null,
  logoPosition: null,
  coverImageUrl: null,
  downloadSources: [],
  priceEntry: entry,
  owned,
});

/** The hero is the best seller that has wide art. */
const toFeaturedGame = (entries: GamePriceEntry[]): TrendingGame | null => {
  const entry = entries.find(({ title, heroImage }) => title && heroImage);

  if (!entry) return null;

  return {
    ...toStoreGame(entry, false),
    libraryHeroImageUrl: entry.heroImage ?? null,
    // The price list has no logo; a game without this file shows its title.
    logoImageUrl: `https://shared.steamstatic.com/store_item_assets/steam/apps/${entry.objectId}/logo.png`,
    description: entry.description ?? null,
    uri: "",
  };
};

const HOME_SECTION_ORDER = ["hero", ...STORE_ROW_KEYS] as const;

type HomeSectionId = (typeof HOME_SECTION_ORDER)[number];
type DownloadModalGame = Pick<
  ShopAssets,
  "objectId" | "shop" | "title" | "libraryHeroImageUrl"
> & {
  downloadSources?: string[];
};

const DEFAULT_MENU_POSITION = { x: 0, y: 0 };

interface HomeCatalogMenuState {
  catalogGame: ShopAssets | null;
  visible: boolean;
  position: { x: number; y: number };
  restoreFocusId: string | null;
}

export default function Home() {
  const navigate = useNavigate();
  const { setFocus } = useNavigation();
  const { showSuccessToast } = useBigPictureToast();
  const { t } = useTranslation("big_picture");
  const { library, updateLibrary } = useLibrary();
  const { loadCollections } = useGameCollections();

  const refreshLibraryData = useCallback(async () => {
    await Promise.all([updateLibrary(), loadCollections()]);
    globalThis.window.dispatchEvent(new Event("library-update"));
  }, [loadCollections, updateLibrary]);

  const { favoriteLoadingGameId, toggleFavorite } =
    useLibraryFavorite(updateLibrary);

  const [downloadModalGame, setDownloadModalGame] =
    useState<DownloadModalGame | null>(null);
  const [settingsModalGame, setSettingsModalGame] =
    useState<LibraryGame | null>(null);
  const [menuState, setMenuState] = useState<HomeCatalogMenuState>({
    catalogGame: null,
    visible: false,
    position: DEFAULT_MENU_POSITION,
    restoreFocusId: null,
  });
  const downloadModalRestoreFocusIdRef = useRef<string | null>(null);
  const settingsModalRestoreFocusIdRef = useRef<string | null>(null);

  const handleCloseDownloadModal = useCallback(() => {
    const restoreFocusId = downloadModalRestoreFocusIdRef.current;

    downloadModalRestoreFocusIdRef.current = null;
    setDownloadModalGame(null);

    if (!restoreFocusId) return;

    globalThis.window.requestAnimationFrame(() => {
      setFocus(restoreFocusId);
    });
  }, [setFocus]);

  const handleOpenGameSettingsFromMenu = useCallback(
    (game: LibraryGame) => {
      settingsModalRestoreFocusIdRef.current = menuState.restoreFocusId;
      setSettingsModalGame(game);
    },
    [menuState.restoreFocusId]
  );

  const handleCloseGameSettingsModal = useCallback(() => {
    const restoreFocusId = settingsModalRestoreFocusIdRef.current;

    settingsModalRestoreFocusIdRef.current = null;
    setSettingsModalGame(null);

    if (!restoreFocusId) return;

    globalThis.window.requestAnimationFrame(() => {
      setFocus(restoreFocusId);
    });
  }, [setFocus]);

  const {
    pendingAction,
    isSubmittingAction,
    requestRemoveFiles: handleRequestRemoveFilesFromMenu,
    requestRemoveFromLibrary: handleRequestRemoveFromLibraryFromMenu,
    closePendingAction,
    confirmPendingAction,
    sourceArchiveOption,
  } = useLibraryPendingAction({
    getRestoreFocusId: useCallback(
      () => menuState.restoreFocusId,
      [menuState.restoreFocusId]
    ),
    onDataRefresh: refreshLibraryData,
    setFocus,
    showSuccessToast,
    buildToastOptions: buildLibraryToastOptions,
  });

  const [addingCatalogKey, setAddingCatalogKey] = useState<string | null>(null);

  const openDownloadModalFromContextMenu = useCallback(
    (game: DownloadModalGame) => {
      const restoreFocusId = menuState.restoreFocusId;
      downloadModalRestoreFocusIdRef.current = restoreFocusId;

      globalThis.window.requestAnimationFrame(() => {
        setDownloadModalGame(game);
      });
    },
    [menuState.restoreFocusId]
  );

  const handleLaunchFromMenu = useLibraryLaunchGame(
    useCallback(
      (game: LibraryGame) => {
        openDownloadModalFromContextMenu(game);
      },
      [openDownloadModalFromContextMenu]
    )
  );

  const closeCatalogMenu = useCallback(() => {
    setMenuState((current) => ({
      ...current,
      visible: false,
    }));
  }, []);

  const openCatalogMenu = useCallback(
    (
      catalogGame: ShopAssets,
      position: { x: number; y: number },
      restoreFocusId: string
    ) => {
      setMenuState({
        catalogGame,
        visible: true,
        position,
        restoreFocusId,
      });
    },
    []
  );

  const handleAddCatalogGameToLibrary = useCallback(async () => {
    const target = menuState.catalogGame;

    if (!target || !IS_DESKTOP || target.shop === "custom") return;

    const key = `${target.shop}:${target.objectId}`;
    setAddingCatalogKey(key);

    try {
      await globalThis.window.electron.addGameToLibrary(
        target.shop,
        target.objectId,
        target.title
      );
      await refreshLibraryData();

      const { title, ...toastOptions } = await buildLibraryToastOptions(
        target,
        "added"
      );
      showSuccessToast(title, toastOptions);
    } finally {
      setAddingCatalogKey(null);
    }
  }, [menuState.catalogGame, refreshLibraryData, showSuccessToast]);

  const handleOpenCatalogDownloadOptions = useCallback(() => {
    const target = menuState.catalogGame;

    if (!target) return;

    openDownloadModalFromContextMenu(target);
  }, [menuState.catalogGame, openDownloadModalFromContextMenu]);

  const handleCatalogViewAchievementsFromMenu = useCallback(() => {
    const target = menuState.catalogGame;

    if (!target) return;

    navigate(getBigPictureGameAchievementsPath(target));
  }, [menuState.catalogGame, navigate]);

  const handleCatalogShareFromMenu = useCallback(async () => {
    const target = menuState.catalogGame;

    if (!target) return;

    const electron = globalThis.window.electron as {
      openExternal?: (src: string) => Promise<void>;
    };

    if (
      target.shop === "steam" &&
      typeof electron.openExternal === "function"
    ) {
      await electron.openExternal(
        `https://store.steampowered.com/app/${target.objectId}/`
      );

      return;
    }

    logger.log("Big Picture catalog context menu share", {
      objectId: target.objectId,
      shop: target.shop,
    });
  }, [menuState.catalogGame]);

  const libraryGameForOpenMenu = useMemo(() => {
    const target = menuState.catalogGame;

    if (!target) return undefined;

    return library.find(
      (entry) =>
        entry.shop === target.shop && entry.objectId === target.objectId
    );
  }, [library, menuState.catalogGame]);

  const menuItems = useMemo(() => {
    if (!menuState.visible || !menuState.catalogGame) return [];

    const target = menuState.catalogGame;

    if (libraryGameForOpenMenu) {
      const game = libraryGameForOpenMenu;

      return buildLibraryGameContextMenuItems(
        game,
        {
          onLaunchOrDownload: handleLaunchFromMenu,
          onToggleFavorite: toggleFavorite,
          onViewAchievements: handleCatalogViewAchievementsFromMenu,
          onOptions: handleOpenGameSettingsFromMenu,
          onUninstall: handleRequestRemoveFilesFromMenu,
          onRemoveFromLibrary: handleRequestRemoveFromLibraryFromMenu,
        },
        favoriteLoadingGameId === game.id,
        t
      );
    }

    const catalogKey = `${target.shop}:${target.objectId}`;
    const canAddToLibrary = IS_DESKTOP && target.shop !== "custom";

    return buildCatalogGameContextMenuItems(target, {
      canAddToLibrary,
      isAddingToLibrary: addingCatalogKey === catalogKey,
      onOpenDownloadOptions: handleOpenCatalogDownloadOptions,
      onAddToLibrary: handleAddCatalogGameToLibrary,
      onShare: handleCatalogShareFromMenu,
      onViewAchievements: handleCatalogViewAchievementsFromMenu,
    });
  }, [
    addingCatalogKey,
    favoriteLoadingGameId,
    t,
    handleAddCatalogGameToLibrary,
    handleOpenCatalogDownloadOptions,
    handleCatalogShareFromMenu,
    handleCatalogViewAchievementsFromMenu,
    handleLaunchFromMenu,
    handleOpenGameSettingsFromMenu,
    handleRequestRemoveFilesFromMenu,
    handleRequestRemoveFromLibraryFromMenu,
    libraryGameForOpenMenu,
    menuState.catalogGame,
    menuState.visible,
    toggleFavorite,
  ]);

  const storeRows = useStoreRows();
  const featuredGame = useMemo(
    () => toFeaturedGame(storeRows.topSellers),
    [storeRows.topSellers]
  );
  const ownedSteamIds = useOwnedSteamIds(library);
  // Stable lists: the carousel realigns whenever its games change identity.
  const storeGames = useMemo(
    () =>
      STORE_ROW_KEYS.map((row) => ({
        row,
        games: storeRows[row].map((entry) =>
          toStoreGame(entry, ownedSteamIds.has(entry.objectId))
        ),
      })),
    [ownedSteamIds, storeRows]
  );

  useEffect(() => {
    void updateLibrary();
  }, [updateLibrary]);

  const hasHero = featuredGame != null;

  const homeSectionRegionIdById: Record<
    Exclude<HomeSectionId, "hero">,
    string
  > = {
    specials: getHomeStoreRowRegionId("specials"),
    topSellers: getHomeStoreRowRegionId("topSellers"),
    newReleases: getHomeStoreRowRegionId("newReleases"),
    comingSoon: getHomeStoreRowRegionId("comingSoon"),
    wishlistOnSale: getHomeStoreRowRegionId("wishlistOnSale"),
  };

  const availableSections = HOME_SECTION_ORDER.filter((sectionId) =>
    sectionId === "hero" ? hasHero : storeRows[sectionId].length > 0
  );

  const getRegionTarget = (
    sectionId: Exclude<HomeSectionId, "hero"> | undefined,
    entryDirection: "right" | "down" = "right"
  ): FocusOverrideTarget | undefined => {
    if (!sectionId) return undefined;

    return {
      type: "region",
      regionId: homeSectionRegionIdById[sectionId],
      entryDirection,
    };
  };

  const getFirstContentRegionBelowHero = () => {
    const nextSectionId = availableSections.find((sectionId) => {
      return sectionId !== "hero";
    });

    return getRegionTarget(nextSectionId);
  };

  const getNextRegionBelow = (sectionId: Exclude<HomeSectionId, "hero">) => {
    const currentIndex = availableSections.indexOf(sectionId);

    if (currentIndex === -1) return undefined;

    const nextSectionId = availableSections[currentIndex + 1];

    if (!nextSectionId || nextSectionId === "hero") return undefined;

    return getRegionTarget(nextSectionId);
  };

  const getPreviousRegionAbove = (
    sectionId: Exclude<HomeSectionId, "hero">
  ): { type: "region"; regionId: string; entryDirection: "right" } => {
    const currentIndex = availableSections.indexOf(sectionId);
    const previousSectionId =
      currentIndex > 0 ? availableSections[currentIndex - 1] : "hero";

    if (previousSectionId === "hero") {
      return {
        type: "region",
        regionId: HOME_HERO_ACTIONS_REGION_ID,
        entryDirection: "right",
      };
    }

    return getRegionTarget(previousSectionId) as {
      type: "region";
      regionId: string;
      entryDirection: "right";
    };
  };

  const heroDownNavigationTarget = getFirstContentRegionBelowHero();
  const heroUpNavigationTarget: FocusOverrideTarget = {
    type: "region",
    regionId: BIG_PICTURE_HEADER_REGION_ID,
    entryDirection: "down",
  };

  const getStoreRowNavigationOverrides = (
    row: StoreRowKey,
    index: number,
    games: unknown[]
  ): FocusOverrides => ({
    ...(index === 0
      ? {
          left: getItemFocusTarget(BIG_PICTURE_SIDEBAR_ITEM_IDS.home),
        }
      : {}),
    ...(index === games.length - 1
      ? {
          right: {
            type: "block",
          },
        }
      : {}),
    up: {
      ...getPreviousRegionAbove(row),
    },
    ...(getNextRegionBelow(row)
      ? {
          down: getNextRegionBelow(row),
        }
      : {}),
  });

  return (
    <VerticalFocusGroup regionId={HOME_PAGE_REGION_ID} asChild>
      <section className="home-page">
        <HomePageHero
          featuredGame={featuredGame}
          downNavigationTarget={heroDownNavigationTarget}
          upNavigationTarget={heroUpNavigationTarget}
        />
        {storeGames.map(({ row, games }) => (
          <FocusCarousel
            key={row}
            title={t(STORE_ROW_TITLES[row])}
            cardVariant="horizontal"
            games={games}
            regionId={getHomeStoreRowRegionId(row)}
            getItemId={storeItemIdGetters[row]}
            getItemNavigationOverrides={(_game, index, rowGames) =>
              getStoreRowNavigationOverrides(row, index, rowGames)
            }
            onCarouselItemOpenContextMenu={openCatalogMenu}
            onItemActivate={(game) => {
              navigate(getBigPictureGameDetailsPath(game));
            }}
            showRightFade
          />
        ))}
        <ContextMenu
          ariaLabel="Game context menu"
          items={menuItems}
          position={menuState.position}
          restoreFocusId={menuState.restoreFocusId}
          visible={
            Boolean(menuState.visible && menuState.catalogGame !== null) &&
            menuItems.length > 0
          }
          onClose={closeCatalogMenu}
        />

        {downloadModalGame ? (
          <DownloadGameModal
            key={`${downloadModalGame.shop}:${downloadModalGame.objectId}`}
            visible
            onClose={handleCloseDownloadModal}
            game={downloadModalGame}
          />
        ) : null}

        {pendingAction ? (
          <ConfirmationModal
            visible
            title={
              pendingAction.type === "remove-files"
                ? "Remove downloaded files?"
                : "Remove from library?"
            }
            description={
              pendingAction.type === "remove-files"
                ? "This deletes the downloaded game files from disk."
                : `Remove ${pendingAction.game.title} from your library. Downloaded files will not be deleted.`
            }
            confirmLabel={
              pendingAction.type === "remove-files" ? "Remove files" : "Remove"
            }
            danger
            loading={isSubmittingAction}
            onClose={closePendingAction}
            onConfirm={confirmPendingAction}
            sourceArchiveOption={sourceArchiveOption}
          />
        ) : null}

        {settingsModalGame ? (
          <LibraryGameSettingsModal
            visible
            game={settingsModalGame}
            onClose={handleCloseGameSettingsModal}
          />
        ) : null}
      </section>
    </VerticalFocusGroup>
  );
}
