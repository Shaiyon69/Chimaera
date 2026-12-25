import { findBundledGame } from "@shared";
import { createContext, useCallback, useEffect, useRef, useState } from "react";

import { setHeaderTitle } from "@renderer/features";
import { levelDBService } from "@renderer/services/leveldb.service";
import { ensureArray } from "@renderer/helpers";
import { orderBy } from "lodash-es";
import { logger } from "@renderer/logger";
import {
  useAppDispatch,
  useAppSelector,
  useDownloadActions,
  useFeature,
  useUserDetails,
} from "@renderer/hooks";

import type {
  DownloadSource,
  GameRepack,
  GameShop,
  GameStats,
  LibraryGame,
  ShopAssets,
  ShopDetailsWithAssets,
  UserAchievement,
} from "@types";

import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import {
  GameDetailsContext,
  GameOptionsCategoryId,
} from "./game-details.context.types";
import {
  applyHosterAvailability,
  fetchHosterAvailability,
  filterDownloadableRepacks,
  getGameExecutableFilters,
  SteamContentDescriptor,
} from "@shared";

export const gameDetailsContext = createContext<GameDetailsContext>({
  game: null,
  shopDetails: null,
  assets: null,
  canShowPage: false,
  repacks: [],
  repacksStatus: "loading",
  reloadRepacks: () => {},
  shop: "steam",
  gameTitle: "",
  isGameRunning: false,
  isLoading: false,
  objectId: undefined,
  showRepacksModal: false,
  showGameOptionsModal: false,
  gameOptionsInitialCategory: "general",
  stats: null,
  achievements: null,
  hasNSFWContentBlocked: false,
  lastDownloadedOption: null,
  isTransferring: false,
  transferProgress: 0,
  selectGameExecutable: async () => null,
  updateGame: async () => {},
  refreshGameDetails: async () => {},
  setShowGameOptionsModal: () => {},
  setGameOptionsInitialCategory: () => {},
  setShowRepacksModal: () => {},
  setHasNSFWContentBlocked: () => {},
  cancelTransfer: () => {},
});

const { Provider } = gameDetailsContext;
export const { Consumer: GameDetailsContextConsumer } = gameDetailsContext;

export interface GameDetailsContextProps {
  children: React.ReactNode;
  objectId: string;
  gameTitle: string;
  shop: GameShop;
  syncHeaderTitle?: boolean;
}

export function GameDetailsContextProvider({
  children,
  objectId,
  gameTitle,
  shop,
  syncHeaderTitle = true,
}: Readonly<GameDetailsContextProps>) {
  const [shopDetails, setShopDetails] = useState<ShopDetailsWithAssets | null>(
    null
  );
  const [earlyAssets, setEarlyAssets] = useState<ShopAssets | null>(null);
  const [isGameLoaded, setIsGameLoaded] = useState(false);
  const [achievements, setAchievements] = useState<UserAchievement[] | null>(
    null
  );
  const [game, setGame] = useState<LibraryGame | null>(null);
  const [hasNSFWContentBlocked, setHasNSFWContentBlocked] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const achievementUpdateCountRef = useRef(0);
  const [isTransferring, setIsTransferring] = useState(false);
  const [transferProgress, setTransferProgress] = useState(0);

  const [stats, setStats] = useState<GameStats | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [isGameRunning, setIsGameRunning] = useState(false);
  const [showRepacksModal, setShowRepacksModal] = useState(false);
  const [showGameOptionsModal, setShowGameOptionsModal] = useState(false);
  const [gameOptionsInitialCategory, setGameOptionsInitialCategory] =
    useState<GameOptionsCategoryId>("general");
  const [repacks, setRepacks] = useState<GameRepack[]>([]);
  const [repacksStatus, setRepacksStatus] = useState<
    "loading" | "ready" | "error"
  >("loading");
  const [repacksReloadKey, setRepacksReloadKey] = useState(0);
  const reloadRepacks = useCallback(
    () => setRepacksReloadKey((key) => key + 1),
    []
  );

  const { t, i18n } = useTranslation("game_details");
  const location = useLocation();

  const dispatch = useAppDispatch();

  const { activeGameId } = useDownloadActions();
  const { userDetails } = useUserDetails();
  const { isFeatureEnabled, Feature } = useFeature();
  const multipartHosterDownloads = isFeatureEnabled(
    Feature.MultipartHosterDownloads
  );

  const userPreferences = useAppSelector(
    (state) => state.userPreferences.value
  );

  const updateGame = useCallback(async () => {
    return window.electron
      .getGameByObjectId(shop, objectId)
      .then((result) => setGame(result))
      .finally(() => setIsGameLoaded(true));
  }, [shop, objectId]);

  const fetchGameDetails = useCallback(async () => {
    if (abortControllerRef.current) abortControllerRef.current.abort();
    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    // A bundled game's local trophy list and a PS3 game's from RPCS3 need no
    // Hydra account. Custom games can have achievements too (a chosen Steam
    // appid, or a GOG/Epic sync).
    const canLoadAchievements = Boolean(
      userDetails ||
        shop === "launchbox" ||
        findBundledGame({ shop, objectId })?.achievements
    );
    const useRetroAchievements =
      shop === "launchbox" &&
      Boolean(userPreferences?.retroAchievementsWebApiKey);
    const achievementUpdateCount = achievementUpdateCountRef.current;
    const isStaleAchievementResult = () =>
      abortController.signal.aborted ||
      achievementUpdateCount !== achievementUpdateCountRef.current;

    // Only RetroAchievements needs an id from the store details.
    if (canLoadAchievements && !useRetroAchievements) {
      globalThis.window.electron
        .getUnlockedAchievements(objectId, shop)
        .then((achievements) => {
          if (isStaleAchievementResult()) return;
          if (achievements) setAchievements(achievements);
        })
        .catch(() => void 0);
    }

    const shopDetailsPromise = window.electron
      .getGameShopDetails(objectId, shop, i18n.language)
      .then((result) => {
        if (abortController.signal.aborted) return;

        setShopDetails(result);

        if (
          result?.content_descriptors.ids.includes(
            SteamContentDescriptor.AdultOnlySexualContent
          ) &&
          !userPreferences?.disableNsfwAlert
        ) {
          setHasNSFWContentBlocked(true);
        }

        if (result?.assets) {
          setIsLoading(false);
        }

        if (canLoadAchievements && useRetroAchievements) {
          globalThis.window.electron
            .getRetroAchievementsAchievements(
              objectId,
              shop,
              result?.retroAchievementsGameId ?? undefined
            )
            .then((achievements) => {
              if (isStaleAchievementResult()) return;
              setAchievements(achievements ?? []);
            })
            .catch(() => {
              if (!isStaleAchievementResult()) setAchievements([]);
            });
        }
      });

    if (shop !== "custom") {
      window.electron
        .getGameStats(objectId, shop)
        // An empty answer ends the wait: null means still loading.
        .catch(() => null)
        .then((result) => {
          if (abortController.signal.aborted) return;
          setStats(result ?? ({} as GameStats));
        });
    }

    const assetsPromise = window.electron.getGameAssets(objectId, shop);

    // The store text can take seconds; the art is stored here, so the page opens with it.
    assetsPromise
      .then((assets) => {
        if (!abortController.signal.aborted) setEarlyAssets(assets);
      })
      .catch(() => {});

    Promise.all([shopDetailsPromise, assetsPromise])
      .then(([_, assets]) => {
        if (assets) {
          if (abortController.signal.aborted) return;
          setShopDetails((prev) => {
            if (!prev) return null;
            return {
              ...prev,
              assets,
            };
          });
        }
      })
      .finally(() => {
        if (abortController.signal.aborted) return;
        setIsLoading(false);
      });
  }, [
    i18n.language,
    objectId,
    shop,
    userDetails,
    userPreferences?.disableNsfwAlert,
    userPreferences?.retroAchievementsWebApiKey,
  ]);

  const refreshGameDetails = useCallback(async () => {
    await Promise.all([updateGame(), fetchGameDetails()]);
  }, [fetchGameDetails, updateGame]);

  const isGameDownloading =
    activeGameId === game?.id && game?.download?.status === "active";

  useEffect(() => {
    updateGame();
  }, [updateGame, isGameDownloading, activeGameId]);

  // Listen for transfer events
  useEffect(() => {
    const onTransferProgress = (
      _: unknown,
      shop: string,
      objectId: string,
      progress: number
    ) => {
      if (shop === game?.shop && objectId === game?.objectId) {
        setIsTransferring(progress >= 0 && progress < 1);
        setTransferProgress(progress);
      }
    };

    const onTransferComplete = (_: unknown, shop: string, objectId: string) => {
      if (shop === game?.shop && objectId === game?.objectId) {
        setIsTransferring(false);
        setTransferProgress(0);
        updateGame();
      }
    };

    const onTransferCancelled = (
      _: unknown,
      shop: string,
      objectId: string
    ) => {
      if (shop === game?.shop && objectId === game?.objectId) {
        setIsTransferring(false);
        setTransferProgress(0);
      }
    };

    const onTransferError = (_: unknown, shop: string, objectId: string) => {
      if (shop === game?.shop && objectId === game?.objectId) {
        setIsTransferring(false);
        setTransferProgress(0);
      }
    };

    window.electron.on("on-game-transfer-progress", onTransferProgress);
    window.electron.on("on-game-transfer-complete", onTransferComplete);
    window.electron.on("on-game-transfer-cancelled", onTransferCancelled);
    window.electron.on("on-game-transfer-error", onTransferError);

    return () => {
      window.electron.off("on-game-transfer-progress", onTransferProgress);
      window.electron.off("on-game-transfer-complete", onTransferComplete);
      window.electron.off("on-game-transfer-cancelled", onTransferCancelled);
      window.electron.off("on-game-transfer-error", onTransferError);
    };
  }, [game]);

  useEffect(() => {
    fetchGameDetails().catch(() => {});
  }, [fetchGameDetails]);

  useEffect(() => {
    setShopDetails(null);
    setEarlyAssets(null);
    setStats(null);
    setGame(null);
    setIsGameLoaded(false);
    setIsLoading(true);
    setIsGameRunning(false);
    setAchievements(null);
    setGameOptionsInitialCategory("general");
    if (syncHeaderTitle) dispatch(setHeaderTitle(gameTitle));
  }, [objectId, gameTitle, syncHeaderTitle, dispatch]);

  useEffect(() => {
    const state =
      (location && (location.state as Record<string, unknown>)) || {};
    if (state.openRepacks) {
      setShowRepacksModal(true);
      try {
        window.history.replaceState({}, document.title, location.pathname);
      } catch (e) {
        console.error(e);
      }
    }
  }, [location]);

  useEffect(() => {
    if (syncHeaderTitle && game?.title) {
      dispatch(setHeaderTitle(game.title));
    }
  }, [game?.title, syncHeaderTitle, dispatch]);

  useEffect(() => {
    const unsubscribe = window.electron.onGamesRunning((gamesIds) => {
      const updatedIsGameRunning =
        !!game?.id &&
        !!gamesIds.find((gameRunning) => gameRunning.id == game.id);

      if (isGameRunning != updatedIsGameRunning) {
        updateGame();
      }

      setIsGameRunning(updatedIsGameRunning);
    });

    return () => {
      unsubscribe();
    };
  }, [game?.id, isGameRunning, updateGame]);

  useEffect(() => {
    const unsubscribe = window.electron.onLibraryBatchComplete(() => {
      refreshGameDetails().catch(() => {});
    });

    return () => {
      unsubscribe();
    };
  }, [refreshGameDetails]);

  useEffect(() => {
    const handler = (ev: Event) => {
      try {
        const detail = (ev as CustomEvent).detail || {};
        if (detail.objectId && detail.objectId === objectId) {
          setShowRepacksModal(true);
        }
      } catch (e) {
        void e;
      }
    };

    window.addEventListener("hydra:openRepacks", handler as EventListener);

    return () => {
      window.removeEventListener("hydra:openRepacks", handler as EventListener);
    };
  }, [objectId]);

  useEffect(() => {
    const handler = (ev: Event) => {
      try {
        const detail = (ev as CustomEvent).detail || {};
        if (detail.objectId && detail.objectId === objectId) {
          setGameOptionsInitialCategory("general");
          setShowGameOptionsModal(true);
        }
      } catch (e) {
        void e;
      }
    };

    window.addEventListener("hydra:openGameOptions", handler as EventListener);

    return () => {
      window.removeEventListener(
        "hydra:openGameOptions",
        handler as EventListener
      );
    };
  }, [objectId]);

  useEffect(() => {
    const state =
      (location && (location.state as Record<string, unknown>)) || {};
    if (state.openGameOptions) {
      setGameOptionsInitialCategory("general");
      setShowGameOptionsModal(true);

      try {
        window.history.replaceState({}, document.title, location.pathname);
      } catch (_e) {
        void _e;
      }
    }
  }, [location]);

  useEffect(() => {
    const unsubscribe = window.electron.onUpdateAchievements(
      objectId,
      shop,
      (achievements) => {
        achievementUpdateCountRef.current += 1;
        setAchievements(achievements);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [objectId, shop]);

  useEffect(() => {
    if (shop === "custom") return;

    let cancelled = false;

    const fetchDownloadSources = async () => {
      setRepacksStatus("loading");
      let loaded = false;
      try {
        const sourcesRaw = (await levelDBService.values(
          "downloadSources"
        )) as DownloadSource[];
        const sources = orderBy(sourcesRaw, "createdAt", "desc");

        const params = {
          take: 100,
          skip: 0,
          downloadSourceIds: sources.map((source) => source.id),
        };

        const downloads = await window.electron.hydraApi.get<GameRepack[]>(
          `/games/${shop}/${objectId}/download-sources`,
          {
            params,
            needsAuth: false,
          }
        );

        if (cancelled) return;

        const downloadOptions = filterDownloadableRepacks(
          ensureArray<GameRepack>(
            downloads,
            `/games/${shop}/${objectId}/download-sources`
          ),
          multipartHosterDownloads
        );

        setRepacks(downloadOptions);
        setRepacksStatus("ready");
        loaded = true;

        const results = await fetchHosterAvailability(
          downloadOptions,
          (url, data) =>
            window.electron.hydraApi.post(url, { data, needsAuth: false })
        );

        if (cancelled || results.length === 0) return;

        setRepacks(applyHosterAvailability(downloadOptions, results));
      } catch (error) {
        logger.error("Failed to fetch download sources:", error);
        // A failed hoster check after the list loaded keeps the list.
        if (!cancelled && !loaded) setRepacksStatus("error");
      }
    };

    fetchDownloadSources();

    return () => {
      cancelled = true;
    };
  }, [shop, objectId, repacksReloadKey, multipartHosterDownloads]);

  const getDownloadsPath = async () => {
    if (userPreferences?.downloadsPath) return userPreferences.downloadsPath;
    return window.electron.getDefaultDownloadsPath();
  };

  const selectGameExecutable = async () => {
    const downloadsPath = await getDownloadsPath();

    const filters = getGameExecutableFilters(
      globalThis.window.electron.platform,
      {
        executable: t("game_executable"),
        allFiles: t("all_files"),
      }
    );

    return window.electron
      .showOpenDialog({
        properties: ["openFile"],
        defaultPath: downloadsPath,
        filters,
      })
      .then(({ filePaths }) => {
        if (filePaths && filePaths.length > 0) {
          return filePaths[0];
        }

        return null;
      });
  };

  // Handlers for cancel
  const cancelTransfer = () => {
    window.electron.cancelGameTransfer?.(shop, objectId);
    setIsTransferring(false);
    setTransferProgress(0);
  };

  const assets = shopDetails?.assets ?? earlyAssets;

  return (
    <Provider
      value={{
        game,
        shopDetails,
        assets,
        canShowPage: !isLoading || (isGameLoaded && assets !== null),
        shop,
        repacks,
        repacksStatus,
        reloadRepacks,
        gameTitle,
        isGameRunning,
        isLoading,
        objectId,
        showGameOptionsModal,
        gameOptionsInitialCategory,
        showRepacksModal,
        stats,
        achievements,
        hasNSFWContentBlocked,
        lastDownloadedOption: null,
        isTransferring,
        transferProgress,
        setHasNSFWContentBlocked,
        selectGameExecutable,
        updateGame,
        refreshGameDetails,
        setShowRepacksModal,
        setShowGameOptionsModal,
        setGameOptionsInitialCategory,
        cancelTransfer,
      }}
    >
      {children}
    </Provider>
  );
}
