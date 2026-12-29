import {
  BottomPanel,
  Header,
  NavDock,
  Sidebar,
  Toast,
  TrafficLights,
  UpdateNotice,
} from "@renderer/components";
import { VideoIcon } from "@primer/octicons-react";
import {
  useAndroidBack,
  useAppDispatch,
  useAppSelector,
  useLibrary,
  useToast,
  useUserDetails,
  useScrollRestoration,
} from "@renderer/hooks";
import { useDownloadOptionsListener } from "@renderer/hooks/use-download-options-listener";
import i18n from "i18next";
import {
  memo,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  clearDownload as clearDownloadAction,
  setLastPacket as setLastPacketAction,
  clearExtraction,
  closeToast,
  failClassicsScan,
  failRetroArchScan,
  finishClassicsScan,
  finishRetroArchScan,
  hydrateClassicsScan,
  hydrateRetroArchScan,
  setExtractionProgress,
  setGameRunning,
  setLibrarySyncingRemote,
  setProfileBackground,
  setUserDetails,
  setUserPreferences,
  toggleDraggingDisabled,
  updateClassicsScanProgress,
  updateRetroArchScanProgress,
} from "@renderer/features";
import { useTranslation } from "react-i18next";
import {
  Outlet,
  UNSAFE_LocationContext as LocationContext,
  UNSAFE_RouteContext as RouteContext,
  useLocation,
  useNavigate,
  useNavigationType,
} from "react-router-dom";
import { PullToRefresh } from "./components/pull-to-refresh/pull-to-refresh";
import { FomodModal } from "./pages/mod-manager/fomod-modal";
import { CommandPalette } from "./components/command-palette/command-palette";
import { ArchiveDeletionModal } from "./pages/downloads/archive-deletion-error-modal";
import { BundledGameSetupModal } from "./components/bundled-game-setup-modal/bundled-game-setup-modal";
import { BUNDLED_GAMES } from "@shared";
import { ClassicsScanModal } from "./pages/settings/emulation/classics-scan-modal";
import { RetroArchScanModal } from "./pages/settings/emulation/retroarch-scan-modal";
import { preloadPages } from "./page-loaders";
import Home from "./pages/home/home";
import Library from "./pages/library/library";
import Downloads from "./pages/downloads/downloads";

import type { DownloadProgress, UserPreferences } from "@types";
import "./app.scss";
import {
  getAchievementSoundUrl,
  getAchievementSoundVolume,
  injectCustomCss,
  removeCustomCss,
} from "./helpers";
import { isAndroidApp, isWebsite } from "./device";
import { levelDBService } from "./services/leveldb.service";
import { CallWindow } from "./pages/friends/call-window";
import { useMessappUserId } from "./pages/friends/messapp/use-messapp";
import { useChatSetup } from "./pages/friends/messapp/e2ee-chat";
import { usePresenceBroadcast } from "./pages/friends/messapp/presence";
import { logger } from "@renderer/logger";
import {
  useLibraryMirror,
  useLibrarySync,
} from "./pages/friends/messapp/library-sync";
import { restoreProfileFromFriends } from "./pages/friends/messapp/sync-profile";
import { useRemoteHost } from "./pages/friends/messapp/device-remote";
import { useSuspensionCheck } from "./pages/friends/messapp/use-suspension-check";
import { PcRemoteProvider } from "./pages/library/pc-remote-provider";
import { useRichPresence } from "./rich-presence";

export interface AppProps {
  children: React.ReactNode;
}

// Dock pages stay mounted once visited so switching tabs doesn't refetch or
// lose filters/scroll. Other routes still render through <Outlet />.
// Memoized so App re-renders don't cascade into hidden pages.
const MemoHome = memo(Home);
const MemoLibrary = memo(Library);
const MemoDownloads = memo(Downloads);

const KEPT_ALIVE_PAGES: Record<string, () => React.ReactElement> = {
  "/": () => <MemoHome />,
  "/library": () => <MemoLibrary />,
  "/downloads": () => <MemoDownloads />,
};

// Friends has its own; the other two would lose what was typed.
const NO_PULL_REFRESH = new Set(["/friends", "/settings", "/sign-in"]);

interface RouterSnapshot {
  active: boolean;
  location: React.ContextType<typeof LocationContext>;
  route: React.ContextType<typeof RouteContext>;
}

/**
 * Router hooks re-render their component on every navigation, memo or not. A hidden page
 * gets the navigation that hides it (scroll restoration needs that one), then no more
 * until it shows again.
 */
function KeptPage({
  active,
  children,
}: Readonly<{ active: boolean; children: React.ReactNode }>) {
  const location = useContext(LocationContext);
  const route = useContext(RouteContext);
  const [seen, setSeen] = useState<RouterSnapshot>({ active, location, route });

  let current = seen;
  if (
    (active || seen.active) &&
    (seen.active !== active ||
      seen.location !== location ||
      seen.route !== route)
  ) {
    current = { active, location, route };
    setSeen(current);
  }

  return (
    <LocationContext.Provider value={current.location}>
      <RouteContext.Provider value={current.route}>
        {children}
      </RouteContext.Provider>
    </LocationContext.Provider>
  );
}

export function App() {
  const contentRef = useRef<HTMLDivElement>(null);
  const [visitedPages, setVisitedPages] = useState<string[]>([]);
  const { updateLibrary, library, downloadLibrary } = useLibrary();

  // Listen for new download options updates
  useDownloadOptionsListener();
  useAndroidBack();

  const { t } = useTranslation("app");

  // Selecting only the id keeps App from re-rendering on every progress packet.
  const activeDownloadGameId = useAppSelector(
    (state) => state.download.lastPacket?.gameId
  );

  const { fetchUserDetails, updateUserDetails } = useUserDetails();
  // How often each page was pulled down to refresh. A new number mounts it, and so loads it, again.
  const [refreshes, setRefreshes] = useState<Record<string, number>>({});

  const dispatch = useAppDispatch();
  const messappUserId = useMessappUserId();
  const presenceLines = useRichPresence();
  usePresenceBroadcast(messappUserId, presenceLines);
  // Only the PC owns the synced library: a phone's own list would delete the PC's rows.
  useLibrarySync(isAndroidApp || isWebsite ? null : messappUserId);
  useLibraryMirror(isAndroidApp ? messappUserId : null);
  useRemoteHost(isAndroidApp || isWebsite ? null : messappUserId);
  useChatSetup(messappUserId);
  useSuspensionCheck(messappUserId);

  useEffect(() => {
    if (!messappUserId) return;
    const restore = () =>
      restoreProfileFromFriends(messappUserId)
        .then(async (changed) => {
          const me = changed ? await fetchUserDetails() : null;
          if (me) await updateUserDetails(me);
        })
        .catch((err) => logger.error("Profile restore failed", err));

    void restore();
    // Picks up an edit made on another device before one here can overwrite it.
    window.addEventListener("focus", restore);
    return () => window.removeEventListener("focus", restore);
  }, [messappUserId, fetchUserDetails, updateUserDetails]);

  const clearDownload = useCallback(
    () => dispatch(clearDownloadAction()),
    [dispatch]
  );
  const setLastPacket = useCallback(
    (packet: DownloadProgress | null) => dispatch(setLastPacketAction(packet)),
    [dispatch]
  );

  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  // Back/forward (POP) returns to where the page was left; new pages start at the top.
  useEffect(() => {
    // After the first page has had time to load its own data and art.
    const timer = setTimeout(preloadPages, 1500);
    return () => clearTimeout(timer);
  }, []);

  useScrollRestoration(contentRef, location.key, navigationType === "POP");

  const activeKeptPage =
    location.pathname in KEPT_ALIVE_PAGES ? location.pathname : null;

  // Orion page entrance: a tab rises and fades in, a game page grows from 92%. WAAPI leaves
  // no transform behind, so position: fixed children are only offset while it runs.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const easing = getComputedStyle(document.documentElement)
      .getPropertyValue("--spring-soft")
      .trim();
    contentRef.current?.animate(
      [
        {
          opacity: 0,
          transform: location.pathname.startsWith("/game/")
            ? "scale(0.92)"
            : "translateY(12px)",
        },
        { opacity: 1, transform: "none" },
      ],
      { duration: 400, easing: easing || "ease-out" }
    );
  }, [location.pathname]);

  if (activeKeptPage && !visitedPages.includes(activeKeptPage)) {
    setVisitedPages([...visitedPages, activeKeptPage]);
  }

  const toast = useAppSelector((state) => state.toast);

  const { showSuccessToast, showErrorToast, showWarningToast } = useToast();

  const [showArchiveDeletionModal, setShowArchiveDeletionModal] =
    useState(false);
  const [archivePaths, setArchivePaths] = useState<string[]>([]);

  // Preferences changes arrive through onUserPreferencesUpdated, so read once.
  useEffect(() => {
    levelDBService.get("userPreferences", null, "json").then((preferences) => {
      dispatch(setUserPreferences(preferences as UserPreferences | null));
    });
  }, [dispatch]);

  useEffect(() => {
    updateLibrary();
  }, [location.pathname, updateLibrary]);

  useEffect(() => {
    const unsubscribe = window.electron.onUserPreferencesUpdated(
      (preferences) => {
        if (!preferences) {
          dispatch(setUserPreferences(null));
          return;
        }

        if (preferences.language && preferences.language !== i18n.language) {
          void i18n.changeLanguage(preferences.language);
        }

        dispatch(setUserPreferences(preferences));
      }
    );

    return () => {
      unsubscribe();
    };
  }, [dispatch]);

  useEffect(() => {
    const unsubscribe = window.electron.onDownloadProgress(
      (downloadProgress) => {
        if (
          downloadProgress?.progress === 1 &&
          !downloadProgress.isCheckingFiles &&
          !downloadProgress.isDownloadingMetadata
        ) {
          clearDownload();
          updateLibrary();
          return;
        }

        setLastPacket(downloadProgress);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [clearDownload, setLastPacket, updateLibrary]);

  useEffect(() => {
    const unsubscribe = window.electron.onHardDelete(() => {
      updateLibrary();
    });

    return () => unsubscribe();
  }, [updateLibrary]);

  useEffect(() => {
    if (!activeDownloadGameId) return;

    const activeGame = downloadLibrary.find(
      (game) => game.id === activeDownloadGameId
    );

    if (!activeGame || activeGame.download?.status !== "active") {
      clearDownload();
    }
  }, [clearDownload, activeDownloadGameId, downloadLibrary]);

  const setupExternalResources = useCallback(async () => {
    const cachedUserDetails = window.localStorage.getItem("userDetails");

    if (cachedUserDetails) {
      const { profileBackground, ...userDetails } =
        JSON.parse(cachedUserDetails);

      dispatch(setUserDetails(userDetails));
      dispatch(setProfileBackground(profileBackground));
    }

    const userDetails = await fetchUserDetails().catch(() => null);

    if (userDetails) {
      updateUserDetails(userDetails);
    }

    // Hydra's remote bundle; unset in Chimaera's builds, where it fetched "undefined/bundle.js".
    const externalResourcesUrl = import.meta.env
      .RENDERER_VITE_EXTERNAL_RESOURCES_URL;
    if (
      externalResourcesUrl &&
      !document.getElementById("external-resources")
    ) {
      const $script = document.createElement("script");
      $script.id = "external-resources";
      $script.src = `${externalResourcesUrl}/bundle.js?t=${Date.now()}`;
      document.head.appendChild($script);
    }
  }, [fetchUserDetails, updateUserDetails, dispatch]);

  useEffect(() => {
    setupExternalResources();
  }, [setupExternalResources]);

  // Read through a ref, so a library change does not subscribe again: "nothing is running" is
  // sent once, and missing it would leave friends seeing a game that ended.
  const gamesRef = useRef({ library, downloadLibrary });
  useEffect(() => {
    gamesRef.current = { library, downloadLibrary };
  }, [library, downloadLibrary]);

  useEffect(() => {
    const unsubscribe = window.electron.onGamesRunning((gamesRunning) => {
      const { library, downloadLibrary } = gamesRef.current;
      if (gamesRunning.length) {
        const runningIds = new Set(gamesRunning.map((game) => game.id));
        const concealedExecutables = new Set(
          downloadLibrary
            .filter(
              (game) =>
                game.isConcealed &&
                game.executablePath &&
                runningIds.has(game.id)
            )
            .map((game) => game.executablePath!.toLowerCase())
        );
        const lastGame = gamesRunning[gamesRunning.length - 1];
        const libraryGame = library.find(
          (library) => library.id === lastGame.id
        );

        if (
          libraryGame &&
          !concealedExecutables.has(
            libraryGame.executablePath?.toLowerCase() ?? ""
          )
        ) {
          dispatch(
            setGameRunning({
              ...libraryGame,
              coverImageUrl: libraryGame.coverImageUrl ?? null,
              sessionDurationInMillis: lastGame.sessionDurationInMillis,
            })
          );
          return;
        }
      }
      dispatch(setGameRunning(null));
    });

    return () => {
      unsubscribe();
    };
  }, [dispatch]);

  useEffect(() => {
    window.electron.getActiveClassicsImport().then((snapshot) => {
      if (snapshot) dispatch(hydrateClassicsScan(snapshot));
    });

    const unsubscribe = window.electron.onClassicsImportProgress((payload) => {
      if (payload.type === "error") {
        dispatch(failClassicsScan(payload.message));
        return;
      }

      if (payload.type === "progress") {
        dispatch(updateClassicsScanProgress(payload));
        return;
      }

      dispatch(
        finishClassicsScan({
          cancelled: payload.type === "cancelled",
          system: payload.system,
          result: {
            fileCount: payload.fileCount,
            sizeBytes: payload.sizeBytes,
            matched: payload.matched,
            unmatched: payload.unmatched,
            unmatchedFiles: payload.unmatchedFiles,
          },
        })
      );
      updateLibrary();
    });

    return () => unsubscribe();
  }, [dispatch, updateLibrary]);

  useEffect(() => {
    window.electron.getActiveRetroArchImport().then((snapshot) => {
      if (snapshot) dispatch(hydrateRetroArchScan(snapshot));
    });

    const unsubscribe = window.electron.onRetroArchImportProgress((payload) => {
      if (payload.type === "error") {
        dispatch(failRetroArchScan(payload.message));
        return;
      }

      if (payload.type === "progress") {
        dispatch(updateRetroArchScanProgress(payload));
        return;
      }

      dispatch(
        finishRetroArchScan({
          cancelled: payload.type === "cancelled",
          result: {
            fileCount: payload.fileCount,
            sizeBytes: payload.sizeBytes,
            matched: payload.matched,
            unmatched: payload.unmatched,
            unmatchedFiles: payload.unmatchedFiles,
          },
        })
      );
      updateLibrary();
    });

    return () => unsubscribe();
  }, [dispatch, updateLibrary]);

  useEffect(() => {
    let hasReceivedSyncState = false;

    void window.electron.getRemoteLibrarySyncState().then((syncing) => {
      if (!hasReceivedSyncState) dispatch(setLibrarySyncingRemote(syncing));
    });

    return window.electron.onRemoteLibrarySyncStateChange((syncing) => {
      hasReceivedSyncState = true;

      if (syncing) {
        dispatch(setLibrarySyncingRemote(true));
        return;
      }

      void updateLibrary().finally(() =>
        dispatch(setLibrarySyncingRemote(false))
      );
    });
  }, [dispatch, updateLibrary]);

  useEffect(() => {
    const listeners = [
      window.electron.onLibraryBatchComplete(() => {
        updateLibrary();
      }),
      window.electron.onDownloadsUpdated(() => {
        updateLibrary();
      }),
      window.electron.onExtractionProgress((shop, objectId, progress) => {
        dispatch(setExtractionProgress({ shop, objectId, progress }));
      }),
      window.electron.onNexusDownload((task) => {
        if (task.stage === "done" && task.message)
          showWarningToast(
            t("nexus_installed_redmod_failed", { ns: "mods", name: task.name }),
            task.message
          );
        else if (task.stage === "done")
          showSuccessToast(
            t("nexus_installed", { ns: "mods", name: task.name })
          );
        if (task.stage === "error")
          showErrorToast(
            t("nexus_install_failed", { ns: "mods" }),
            task.message ?? undefined
          );
      }),
      window.electron.onExtractionComplete(() => {
        dispatch(clearExtraction());
        updateLibrary();
      }),
      window.electron.onExtractionFailed((_shop, _objectId, failure) => {
        dispatch(clearExtraction());
        updateLibrary();

        if (failure?.reason === "unsupported-format") {
          showErrorToast(
            t("extraction_unsupported_format_title", { ns: "downloads" }),
            t("extraction_unsupported_format_description", {
              ns: "downloads",
              format: failure.format,
            })
          );
          return;
        }

        if (failure?.reason === "file-not-found") {
          showErrorToast(
            t("extraction_file_not_found_title", { ns: "downloads" }),
            t("extraction_file_not_found_description", { ns: "downloads" })
          );
          return;
        }

        showErrorToast(
          t("extraction_failed_title", { ns: "downloads" }),
          t("extraction_failed_description", { ns: "downloads" })
        );
      }),
      window.electron.onGameExecutableNotFound(() => {
        showErrorToast(
          t("executable_not_found_title", { ns: "game_details" }),
          t("executable_not_found_description", { ns: "game_details" })
        );
      }),
      window.electron.onBundledGameLaunchError((objectId, problems) => {
        showErrorToast(
          t("bundled_game_launch_failed_title", {
            ns: "game_details",
            title:
              BUNDLED_GAMES.find((g) => g.objectId === objectId)?.title ??
              objectId,
          }),
          t("bundled_game_launch_failed_description", {
            ns: "game_details",
            problems: problems.join("; "),
          })
        );
      }),
      window.electron.onDownloadHalted((gameTitle) => {
        updateLibrary();
        showErrorToast(
          t("download_halted_title", { ns: "downloads" }),
          t("download_halted_description", {
            ns: "downloads",
            title: gameTitle,
          })
        );
      }),
      window.electron.onArchiveDeletionPrompt((paths) => {
        setArchivePaths(paths);
        setShowArchiveDeletionModal(true);
      }),
      window.electron.onGameInstallerClosed(
        (_shop, _objectId, executableFound) => {
          updateLibrary();

          if (executableFound) {
            showSuccessToast(
              t("game_installed_title", { ns: "downloads" }),
              t("game_installed_description", { ns: "downloads" })
            );
            return;
          }

          showWarningToast(
            t("installed_game_not_found_title", { ns: "downloads" }),
            t("installed_game_not_found_description", { ns: "downloads" })
          );
        }
      ),
    ];

    return () => {
      listeners.forEach((unsubscribe) => unsubscribe());
    };
  }, [
    updateLibrary,
    dispatch,
    showErrorToast,
    showSuccessToast,
    showWarningToast,
    t,
  ]);

  useEffect(() => {
    const observer = new MutationObserver(() => {
      const modal = document.body.querySelector("[data-hydra-dialog]");

      dispatch(toggleDraggingDisabled(Boolean(modal)));
    });
    observer.observe(document.body, {
      attributes: false,
      childList: true,
    });

    return () => observer.disconnect();
  }, [dispatch]);

  const loadAndApplyTheme = useCallback(async () => {
    const allThemes = (await levelDBService.values("themes")) as {
      isActive?: boolean;
      code?: string;
    }[];
    const activeTheme = allThemes.find((theme) => theme.isActive);
    if (activeTheme?.code) {
      injectCustomCss(activeTheme.code);
    } else {
      removeCustomCss();
    }
  }, []);

  useEffect(() => {
    loadAndApplyTheme();
  }, [loadAndApplyTheme]);

  useEffect(() => {
    const unsubscribe = window.electron.onCustomThemeUpdated(() => {
      loadAndApplyTheme();
    });

    return () => unsubscribe();
  }, [loadAndApplyTheme]);

  useEffect(() => {
    const unsubscribe = globalThis.electron.onNavigate((path) => {
      navigate(path);
    });

    return () => unsubscribe();
  }, [navigate]);

  const playAudio = useCallback(async () => {
    const soundUrl = await getAchievementSoundUrl();
    const volume = await getAchievementSoundVolume();
    const audio = new Audio(soundUrl);
    audio.volume = volume;
    audio.play();
  }, []);

  useEffect(() => {
    const unsubscribe = window.electron.onAchievementUnlocked(() => {
      playAudio();
    });

    return () => {
      unsubscribe();
    };
  }, [playAudio]);

  const refreshPage = async () => {
    const { pathname } = location;
    // What catches up when the app comes back does so now: profile, library, chats.
    window.dispatchEvent(new Event("focus"));
    await updateLibrary();
    setRefreshes((all) => ({ ...all, [pathname]: (all[pathname] ?? 0) + 1 }));
  };

  const handleToastClose = useCallback(() => {
    dispatch(closeToast());
  }, [dispatch]);

  const [isWindowMaximized, setIsWindowMaximized] = useState(false);

  useEffect(() => {
    const { platform, isWayland } = window.electron;
    if (platform !== "linux" && platform !== "win32") return;

    if (platform === "linux" && isWayland) {
      document.body.classList.add("window-rounded");
    }

    let cancelled = false;

    const applyMaximizeState = (isMaximized: boolean) => {
      if (cancelled) return;
      setIsWindowMaximized(isMaximized);
      document.body.classList.toggle("window-maximized", isMaximized);
    };

    window.electron.isMainWindowMaximized().then(applyMaximizeState);
    const unsubscribe =
      window.electron.onWindowMaximizeChange(applyMaximizeState);

    return () => {
      cancelled = true;
      unsubscribe();
      document.body.classList.remove("window-rounded");
      document.body.classList.remove("window-maximized");
    };
  }, []);

  return (
    <>
      {(window.electron.platform === "win32" ||
        window.electron.platform === "linux") && (
        <div className="title-bar">
          <h4>Chimaera</h4>
          <UpdateNotice />

          <button
            type="button"
            className="title-bar__big-picture"
            onClick={() => globalThis.window.electron.openBigPictureWindow()}
          >
            <VideoIcon size={14} />
            {t("big_picture", { ns: "sidebar" })}
          </button>

          <TrafficLights isMaximized={isWindowMaximized} />
        </div>
      )}

      <Toast
        visible={toast.visible}
        title={toast.title}
        message={toast.message}
        type={toast.type}
        onClose={handleToastClose}
        duration={toast.duration}
      />

      <CommandPalette />

      <FomodModal />

      <BundledGameSetupModal />

      <ArchiveDeletionModal
        visible={showArchiveDeletionModal}
        archivePaths={archivePaths}
        onClose={() => setShowArchiveDeletionModal(false)}
      />

      <ClassicsScanModal />
      <RetroArchScanModal />

      <CallWindow userId={messappUserId} />

      <PcRemoteProvider userId={messappUserId}>
        <main>
          <NavDock />

          {/* Hidden, not unmounted: it keeps the library in sync on download/pin events. */}
          <div hidden>
            <Sidebar />
          </div>

          <article className="container">
            <Header />

            <section
              ref={contentRef}
              id="scrollableDiv"
              className="container__content"
              data-page={activeKeptPage ?? undefined}
            >
              {!NO_PULL_REFRESH.has(location.pathname) && (
                <PullToRefresh onRefresh={refreshPage} />
              )}
              {visitedPages.map((path) => (
                <div
                  key={path}
                  style={{
                    display: path === activeKeptPage ? "contents" : "none",
                  }}
                >
                  <KeptPage
                    key={refreshes[path]}
                    active={path === activeKeptPage}
                  >
                    {KEPT_ALIVE_PAGES[path]()}
                  </KeptPage>
                </div>
              ))}
              {!activeKeptPage && (
                <Suspense key={refreshes[location.pathname]} fallback={null}>
                  <Outlet />
                </Suspense>
              )}
            </section>
          </article>
        </main>
      </PcRemoteProvider>

      <BottomPanel />
    </>
  );
}
