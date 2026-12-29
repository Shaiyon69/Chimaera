import {
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useCallback,
  useRef,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  useLibrary,
  useAppDispatch,
  useAppSelector,
  useGameCollections,
  useUserDetails,
  useScrollRestoration,
  useGameGenres,
  useGameLengths,
  gameGenreKey,
  useEnterOnScroll,
} from "@renderer/hooks";
import { selectIsLibraryLoading, setHeaderTitle } from "@renderer/features";
import {
  HeartIcon,
  TelescopeIcon,
  DeviceDesktopIcon,
  FileDirectoryIcon,
  SearchIcon,
  SyncIcon,
  ZapIcon,
} from "@primer/octicons-react";
import {
  CirclePlus,
  Download,
  HardDrive,
  Heart,
  LibraryBig,
  Monitor,
  MonitorOff,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { removeDiacritics } from "@shared";
import { GameCollection, LibraryGame } from "@types";
import { CreateCollectionModal, GameContextMenu } from "@renderer/components";
import { useCollectionContextMenu } from "@renderer/context";
import {
  getGameCollectionIds,
  isGameInstalled,
  sortLibraryGames,
} from "@renderer/helpers";
import { useMobileLayout } from "@renderer/device";
import { useLocation, useSearchParams } from "react-router-dom";
import { GraphicsBulkModal } from "./graphics-bulk-modal";
import { ImportLauncherGamesModal } from "./import-launcher-games-modal";
import { LibraryGameCard } from "./library-game-card";
import { LibraryGameCardLarge } from "./library-game-card-large";
import { ViewOptions, ViewMode, VIEW_MODES } from "./view-options";
import { LibraryGameRow } from "./library-game-row";
import { LibraryContinueCard } from "./library-continue-card";
import { LibraryRecentGames } from "./library-recent-games";
import { SidebarAddingCustomGameModal } from "@renderer/components/sidebar/sidebar-adding-custom-game-modal";
import { FilterOptions, SortOption } from "./filter-options";
import { ReorderableGame } from "./reorderable-game";
import {
  applyLibraryOrder,
  moveInOrder,
  readLibraryOrders,
  saveLibraryOrders,
} from "./library-order";
import { ClassicsIcon, type LibraryCategory } from "./category-filter";
import { LibraryChip } from "./library-chip";
import { PlatformFilter } from "./platform-filter";
import { GenreFilter } from "./genre-filter";
import { SourceFilter } from "./source-filter";
import { CollectionsFilter } from "./collections-filter";
import {
  inSmartCollection,
  isSmartCollectionId,
  SHORT_GAME_HOURS,
  SMART_COLLECTION_IDS,
  type SmartCollectionId,
} from "./smart-collections-core";
import { PlayingFriendsProvider } from "./friends-playing-badge";
import { asOnPc, pcOnlyGames } from "./pc-library-core";
import { usePcRemote } from "./use-pc-action";
import { LibraryGamesSkeleton } from "./library-games-skeleton";
import { LibrarySideSkeleton } from "./library-side-skeleton";
import {
  categoryShowsPlatforms,
  categoryShowsSources,
  filterLibraryGames,
  getLibraryFilterOptions,
  readStoredLibraryFilters,
  type LibrarySource,
} from "./library-category";
import {
  LIBRARY_INSTALLED_ONLY_STORAGE_KEY,
  LIBRARY_PLATFORMS_STORAGE_KEY,
  LIBRARY_SOURCES_STORAGE_KEY,
} from "@renderer/session-state";
import {
  ClassicsOnboardingModal,
  hasDismissedClassicsOnboarding,
} from "@renderer/components/classics-onboarding-modal/classics-onboarding-modal";
import "./library.scss";

const FAVORITES_COLLECTION_ID = "__favorites__";
const HIDDEN_COLLECTION_ID = "__hidden__";
const SMART_COLLECTION_NAMES: Record<SmartCollectionId, string> = {
  __playing__: "smart_playing",
  __finished__: "smart_finished",
  __dropped__: "smart_dropped",
  __unplayed__: "smart_unplayed",
  __short__: "smart_short",
};
const EMPTY_HIDDEN_GAMES: LibraryGame[] = [];
const GAP = 16;
const LARGE_CARD_ESTIMATED_HEIGHT = 300;
const FALLBACK_ITEM_WIDTH = 150;
const LIST_ROW_HEIGHT = 81;
const VIEW_MODE_STORAGE_KEY = "library-view";

const COLUMN_BREAKPOINTS = [3000, 2600, 2000, 1300, 900] as const;
const COLUMNS: Record<"mini" | "grid" | "compact", readonly number[]> = {
  mini: [20, 16, 12, 10, 8, 5],
  grid: [12, 8, 6, 5, 4, 2],
  compact: [14, 12, 9, 7, 5, 3],
};

const getColumnsCount = (width: number, mode: ViewMode): number => {
  if (mode === "list") return 1;
  if (mode === "large") return width >= 900 ? 2 : 1;
  const idx = COLUMN_BREAKPOINTS.findIndex((bp) => width >= bp);
  return COLUMNS[mode][idx === -1 ? COLUMN_BREAKPOINTS.length : idx];
};

const readStoredPlatforms = (): string[] => {
  try {
    const saved = localStorage.getItem(LIBRARY_PLATFORMS_STORAGE_KEY);
    if (!saved) return [];

    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) return [];

    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
};

const SORT_OPTIONS: SortOption[] = [
  "title_asc",
  "recently_played",
  "most_played",
  "achievements",
  "installed_first",
  "title_desc",
  "custom",
];

export default function Library() {
  const mobileLayout = useMobileLayout();
  const { library: ownLibrary, updateLibrary } = useLibrary();
  const remote = usePcRemote();
  const { userDetails } = useUserDetails();
  const accountId = userDetails?.id ?? null;
  const activeAccountIdRef = useRef(accountId);
  activeAccountIdRef.current = accountId;
  const [hiddenGamesState, setHiddenGamesState] = useState<{
    ownerId: string | null;
    games: LibraryGame[];
  }>({ ownerId: null, games: [] });
  const ownHiddenGames =
    accountId && hiddenGamesState.ownerId === accountId
      ? hiddenGamesState.games
      : EMPTY_HIDDEN_GAMES;
  const isPhone = remote !== null;
  const pcInstalled = remote?.installed ?? null;
  const pcRows = remote?.rows;
  // The phone shows the PC's library: what is installed there, plus games only the PC has.
  const library = useMemo(
    () =>
      isPhone
        ? [
            ...ownLibrary,
            ...pcOnlyGames(pcRows ?? [], [...ownLibrary, ...ownHiddenGames]),
          ].map((game) => asOnPc(game, pcInstalled))
        : ownLibrary,
    [isPhone, ownLibrary, ownHiddenGames, pcRows, pcInstalled]
  );
  const hiddenGames = useMemo(
    () =>
      isPhone
        ? ownHiddenGames.map((game) => asOnPc(game, pcInstalled))
        : ownHiddenGames,
    [isPhone, ownHiddenGames, pcInstalled]
  );
  const [hiddenGamesLoadFailed, setHiddenGamesLoadFailed] = useState(false);
  const [hiddenGamesLoading, setHiddenGamesLoading] = useState(true);
  const updateHiddenGames = useCallback(async () => {
    if (!accountId) {
      setHiddenGamesState({ ownerId: null, games: [] });
      setHiddenGamesLoading(false);
      return;
    }
    try {
      const games = await window.electron.getHiddenLibrary();
      if (activeAccountIdRef.current === accountId) {
        setHiddenGamesState({ ownerId: accountId, games });
        setHiddenGamesLoadFailed(false);
      }
    } catch {
      if (activeAccountIdRef.current === accountId) {
        setHiddenGamesLoadFailed(true);
      }
    } finally {
      if (activeAccountIdRef.current === accountId) {
        setHiddenGamesLoading(false);
      }
    }
  }, [accountId]);

  const retryHiddenGames = useCallback(async () => {
    setHiddenGamesLoading(true);
    await window.electron.refreshLibraryAssets().catch(() => {});
    if (activeAccountIdRef.current === accountId) {
      await Promise.allSettled([updateLibrary(), updateHiddenGames()]);
    }
  }, [accountId, updateLibrary, updateHiddenGames]);
  useEffect(() => {
    if (accountId) {
      void updateHiddenGames();
    } else {
      setHiddenGamesState({ ownerId: null, games: [] });
      setHiddenGamesLoadFailed(false);
    }
  }, [accountId, updateHiddenGames]);
  const {
    collections,
    loadCollections,
    hasLoaded: hasLoadedCollections,
    hasFailed: hasFailedToLoadCollections,
  } = useGameCollections();
  const [searchParams, setSearchParams] = useSearchParams();
  const { openCollectionContextMenu } = useCollectionContextMenu();

  // New key: everyone lands on the Orion list once, then their pick sticks.
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const saved = localStorage.getItem(VIEW_MODE_STORAGE_KEY) as ViewMode;
    return VIEW_MODES.includes(saved) ? saved : "list";
  });
  const isListView = viewMode === "list";
  const isListViewRef = useRef(isListView);
  isListViewRef.current = isListView;
  const [sortBy, setSortBy] = useState<SortOption>(() => {
    const savedSortBy = localStorage.getItem("library-sort-by");
    if (savedSortBy && SORT_OPTIONS.includes(savedSortBy as SortOption)) {
      return savedSortBy as SortOption;
    }

    return "title_asc";
  });
  const [customOrders, setCustomOrders] = useState(readLibraryOrders);
  const [draggedGameId, setDraggedGameId] = useState<string | null>(null);

  // A dragged card scrolled out of the virtual list never gets its own dragend.
  useEffect(() => {
    if (!draggedGameId) return;
    const clear = () => setDraggedGameId(null);
    window.addEventListener("dragend", clear);
    window.addEventListener("drop", clear);
    return () => {
      window.removeEventListener("dragend", clear);
      window.removeEventListener("drop", clear);
    };
  }, [draggedGameId]);
  const [gameContextMenu, setGameContextMenu] = useState<{
    game: LibraryGame | null;
    visible: boolean;
    position: { x: number; y: number };
  }>({ game: null, visible: false, position: { x: 0, y: 0 } });
  const [showImportLauncherGames, setShowImportLauncherGames] = useState(false);
  const [showGraphicsBulk, setShowGraphicsBulk] = useState(false);
  const [showCreateCollectionModal, setShowCreateCollectionModal] =
    useState(false);
  const [showAddGame, setShowAddGame] = useState(false);

  const [storedFilters] = useState(() =>
    readStoredLibraryFilters(
      localStorage,
      "library-category",
      LIBRARY_SOURCES_STORAGE_KEY
    )
  );
  const [category, setCategory] = useState<LibraryCategory>(
    storedFilters.category
  );
  const [selectedSources, setSelectedSources] = useState<LibrarySource[]>(
    storedFilters.sources
  );
  const [selectedPlatforms, setSelectedPlatforms] =
    useState<string[]>(readStoredPlatforms);
  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [showInstalledOnly, setShowInstalledOnly] = useState<boolean>(
    () => localStorage.getItem(LIBRARY_INSTALLED_ONLY_STORAGE_KEY) === "true"
  );
  const [isImportingClassics, setIsImportingClassics] = useState(false);

  const effectiveCategory: LibraryCategory = category;

  const [showClassicsOnboarding, setShowClassicsOnboarding] = useState(false);
  const classicsOnboardingTriggeredRef = useRef(false);

  const gamesScrollRef = useRef<HTMLDivElement>(null);
  useEnterOnScroll(gamesScrollRef, ".library__row");
  const [containerWidth, setContainerWidth] = useState(0);
  const [isGamesScrolled, setIsGamesScrolled] = useState(false);
  const [isHeaderHidden, setIsHeaderHidden] = useState(false);
  const isHeaderHiddenRef = useRef(false);

  const setHeaderHidden = useCallback((next: boolean) => {
    isHeaderHiddenRef.current = next;
    setIsHeaderHidden(next);
  }, []);

  const handleGamesScroll = useCallback(
    (event: React.UIEvent<HTMLDivElement>) => {
      setIsGamesScrolled(event.currentTarget.scrollTop > 0);
    },
    []
  );

  useEffect(() => {
    const el = gamesScrollRef.current;
    if (!el) return;

    const handleWheel = (event: WheelEvent) => {
      // The list sits in its own panel; the toolbar stays put.
      if (isListViewRef.current) return;
      if (event.deltaY > 0) {
        if (!isHeaderHiddenRef.current) {
          setHeaderHidden(true);
        }
      } else if (event.deltaY < 0 && isHeaderHiddenRef.current) {
        setHeaderHidden(false);
      }
    };

    // Passive, so scrolling never waits for this handler.
    el.addEventListener("wheel", handleWheel, { passive: true });
    return () => el.removeEventListener("wheel", handleWheel);
  }, [setHeaderHidden]);

  useLayoutEffect(() => {
    const el = gamesScrollRef.current;
    if (!el) return;

    setContainerWidth(el.getBoundingClientRect().width);

    const ro = new ResizeObserver(([entry]) =>
      setContainerWidth(entry.contentRect.width)
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (
      effectiveCategory === "classics" &&
      !classicsOnboardingTriggeredRef.current &&
      !hasDismissedClassicsOnboarding()
    ) {
      classicsOnboardingTriggeredRef.current = true;
      setShowClassicsOnboarding(true);
    }
  }, [effectiveCategory]);

  const handlePlatformsChange = useCallback((next: string[]) => {
    setSelectedPlatforms(next);
    localStorage.setItem(LIBRARY_PLATFORMS_STORAGE_KEY, JSON.stringify(next));
  }, []);

  const handleSourcesChange = useCallback((next: LibrarySource[]) => {
    setSelectedSources(next);
    localStorage.setItem(LIBRARY_SOURCES_STORAGE_KEY, JSON.stringify(next));
  }, []);

  const handleShowInstalledOnlyChange = useCallback((next: boolean) => {
    setShowInstalledOnly(next);
    localStorage.setItem(LIBRARY_INSTALLED_ONLY_STORAGE_KEY, String(next));
  }, []);

  const handleCategoryChange = useCallback(
    (next: LibraryCategory) => {
      setCategory(next);
      localStorage.setItem("library-category", next);
      if (!categoryShowsPlatforms(next)) {
        handlePlatformsChange([]);
      }
      if (!categoryShowsSources(next)) {
        handleSourcesChange([]);
      }
    },
    [handlePlatformsChange, handleSourcesChange]
  );

  const searchQuery = useAppSelector((state) => state.library.searchQuery);
  const isLibraryLoading = useAppSelector(selectIsLibraryLoading);
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const dispatch = useAppDispatch();
  const { t } = useTranslation(["library", "sidebar", "my_pc"]);

  const selectedCollectionId = searchParams.get("collection");

  const handleCollectionSelect = useCallback(
    (collectionId: string | null) => {
      const params = new URLSearchParams(searchParams);

      if (collectionId) {
        params.set("collection", collectionId);
        localStorage.setItem("library-collection", collectionId);
      } else {
        params.delete("collection");
        localStorage.removeItem("library-collection");
      }

      setSearchParams(params, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const location = useLocation();
  // Kept alive while hidden; the offset comes back on return from game details.
  useScrollRestoration(
    gamesScrollRef,
    location.pathname === "/library" ? "/library" : null
  );

  // Library stays mounted while hidden, so re-apply the saved collection each
  // time the dock navigates back to "/library" (which drops the query string).
  useLayoutEffect(() => {
    if (location.pathname !== "/library") return;
    if (searchParams.get("collection")) return;

    const savedCollectionId = localStorage.getItem("library-collection");
    if (!savedCollectionId) return;

    const params = new URLSearchParams(searchParams);
    params.set("collection", savedCollectionId);
    setSearchParams(params, { replace: true });
  }, [searchParams, setSearchParams]);

  const handleViewModeChange = useCallback(
    (mode: ViewMode) => {
      setViewMode(mode);
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
      setHeaderHidden(false);
    },
    [setHeaderHidden]
  );

  const handleSortChange = useCallback((nextSortBy: SortOption) => {
    setSortBy(nextSortBy);
    localStorage.setItem("library-sort-by", nextSortBy);
  }, []);

  useEffect(() => {
    dispatch(setHeaderTitle(t("library")));

    const unsubscribe = window.electron.onLibraryBatchComplete(() => {
      updateLibrary();
      void updateHiddenGames();
      void loadCollections();
    });

    const unsubscribeClassicsImport = window.electron.onClassicsImportStatus(
      (importing) => setIsImportingClassics(importing)
    );

    void window.electron
      .getClassicsImportStatus()
      .then((importing) => setIsImportingClassics(importing));

    window.electron
      .refreshLibraryAssets()
      .catch(() => {})
      .finally(() => {
        const collectionsPromise = hasLoadedCollections
          ? Promise.resolve([])
          : loadCollections();

        void Promise.all([
          updateLibrary(),
          updateHiddenGames(),
          collectionsPromise,
        ]);
      });

    return () => {
      unsubscribe();
      unsubscribeClassicsImport();
    };
  }, [
    dispatch,
    t,
    updateLibrary,
    updateHiddenGames,
    loadCollections,
    hasLoadedCollections,
  ]);

  useEffect(() => {
    const refresh = () => {
      void Promise.all([
        updateLibrary(),
        updateHiddenGames(),
        loadCollections(),
      ]);
    };
    window.addEventListener("hydra:game-visibility-updated", refresh);
    return () =>
      window.removeEventListener("hydra:game-visibility-updated", refresh);
  }, [updateLibrary, updateHiddenGames, loadCollections]);

  const handleOpenContextMenu = useCallback(
    (game: LibraryGame, position: { x: number; y: number }) => {
      setGameContextMenu({ game, visible: true, position });
    },
    []
  );

  const handleCloseContextMenu = useCallback(() => {
    setGameContextMenu((prev) => ({ ...prev, visible: false }));
  }, []);

  useEffect(() => {
    const handlePinToggled = () => {
      void updateLibrary();
    };

    window.addEventListener("hydra:game-pin-toggled", handlePinToggled);
    return () => {
      window.removeEventListener("hydra:game-pin-toggled", handlePinToggled);
    };
  }, [updateLibrary]);

  const handleCreateCollectionButtonClick = useCallback(() => {
    if (!userDetails) {
      return;
    }

    setShowCreateCollectionModal(true);
  }, [userDetails]);

  useEffect(() => {
    if (!selectedCollectionId) return;
    if (selectedCollectionId === FAVORITES_COLLECTION_ID) return;
    if (isSmartCollectionId(selectedCollectionId)) return;
    if (selectedCollectionId === HIDDEN_COLLECTION_ID) {
      if (!userDetails) handleCollectionSelect(null);
      return;
    }

    if (hasLoadedCollections) {
      const hasCollection = collections.some(
        (collection) => collection.id === selectedCollectionId
      );

      if (!hasCollection) {
        handleCollectionSelect(null);
      }
      return;
    }

    if (!hasFailedToLoadCollections || library.length === 0) return;

    const isCollectionInLibrary = library.some((game) =>
      getGameCollectionIds(game).includes(selectedCollectionId)
    );

    if (!isCollectionInLibrary) {
      handleCollectionSelect(null);
    }
  }, [
    collections,
    library,
    selectedCollectionId,
    handleCollectionSelect,
    hasLoadedCollections,
    hasFailedToLoadCollections,
    userDetails,
  ]);

  // Each collection keeps its own order.
  const orderScope = selectedCollectionId ?? "all";
  const isCustomOrder = sortBy === "custom";
  const sortGames = useCallback(
    (games: LibraryGame[]) => {
      const sorted = sortLibraryGames(games, sortBy);
      return isCustomOrder
        ? applyLibraryOrder(sorted, customOrders[orderScope])
        : sorted;
    },
    [sortBy, isCustomOrder, customOrders, orderScope]
  );

  const sortedLibrary = useMemo(() => sortGames(library), [library, sortGames]);

  const { platforms: uniquePlatforms, hasSteamGames } = useMemo(
    () =>
      getLibraryFilterOptions(
        selectedCollectionId === HIDDEN_COLLECTION_ID ? hiddenGames : library
      ),
    [library, hiddenGames, selectedCollectionId]
  );
  const hasPlatforms = uniquePlatforms.length > 0;
  const { genresByGame, genres: uniqueGenres } = useGameGenres(
    selectedCollectionId === HIDDEN_COLLECTION_ID ? hiddenGames : library
  );
  const showSourceFilter =
    categoryShowsSources(effectiveCategory) && hasSteamGames;
  const showPlatformFilter =
    categoryShowsPlatforms(effectiveCategory) && hasPlatforms;

  const gameLengths = useGameLengths(library, !isLibraryLoading);
  const isInSmartCollection = useCallback(
    (game: LibraryGame, id: SmartCollectionId) =>
      inSmartCollection(
        game,
        id,
        isGameInstalled,
        gameLengths[gameGenreKey(game)]?.hours
      ),
    [gameLengths]
  );

  const filteredLibrary = useMemo(() => {
    let filtered =
      selectedCollectionId === HIDDEN_COLLECTION_ID
        ? userDetails
          ? sortGames(hiddenGames)
          : []
        : sortedLibrary;

    if (selectedCollectionId) {
      if (selectedCollectionId === FAVORITES_COLLECTION_ID) {
        filtered = filtered.filter((game) => game.favorite);
      } else if (selectedCollectionId === HIDDEN_COLLECTION_ID) {
        // Hidden games are populated by the authenticated owner's private list.
      } else if (isSmartCollectionId(selectedCollectionId)) {
        filtered = filtered.filter((game) =>
          isInSmartCollection(game, selectedCollectionId)
        );
      } else {
        filtered = filtered.filter((game) =>
          getGameCollectionIds(game).includes(selectedCollectionId)
        );
      }
    }

    filtered = filterLibraryGames(filtered, {
      category: effectiveCategory,
      sources: hasSteamGames ? selectedSources : [],
      platforms: hasPlatforms ? selectedPlatforms : [],
    });

    if (showInstalledOnly) {
      filtered = filtered.filter(isGameInstalled);
    }

    if (selectedGenres.length > 0) {
      filtered = filtered.filter((game) =>
        (genresByGame[gameGenreKey(game)] ?? []).some((genre) =>
          selectedGenres.includes(genre)
        )
      );
    }

    const queryLower = removeDiacritics(deferredSearchQuery).toLowerCase();

    if (!queryLower.trim()) return filtered;

    return filtered.filter((game) => {
      const titleLower = removeDiacritics(game.title ?? "").toLowerCase();
      let queryIndex = 0;

      for (
        let i = 0;
        i < titleLower.length && queryIndex < queryLower.length;
        i++
      ) {
        if (titleLower[i] === queryLower[queryIndex]) {
          queryIndex++;
        }
      }

      return queryIndex === queryLower.length;
    });
  }, [
    sortedLibrary,
    hiddenGames,
    userDetails,
    sortGames,
    deferredSearchQuery,
    selectedCollectionId,
    effectiveCategory,
    hasSteamGames,
    selectedSources,
    hasPlatforms,
    selectedPlatforms,
    showInstalledOnly,
    selectedGenres,
    genresByGame,
    isInSmartCollection,
  ]);

  const handleMoveGame = useCallback(
    (id: string, targetId: string) => {
      const all =
        selectedCollectionId === HIDDEN_COLLECTION_ID
          ? sortGames(hiddenGames)
          : sortedLibrary;
      const next = {
        ...customOrders,
        [orderScope]: moveInOrder(
          all.map((game) => game.id),
          id,
          targetId
        ),
      };
      setCustomOrders(next);
      saveLibraryOrders(next);
    },
    [
      selectedCollectionId,
      hiddenGames,
      sortedLibrary,
      sortGames,
      customOrders,
      orderScope,
    ]
  );

  useEffect(() => {
    if (uniquePlatforms.length === 0 || selectedPlatforms.length === 0) return;

    const availablePlatforms = new Set(uniquePlatforms);
    const nextPlatforms = selectedPlatforms.filter((platform) =>
      availablePlatforms.has(platform)
    );

    if (nextPlatforms.length !== selectedPlatforms.length) {
      handlePlatformsChange(nextPlatforms);
    }
  }, [uniquePlatforms, selectedPlatforms, handlePlatformsChange]);

  const favoritesCount = useMemo(() => {
    return library.filter((game) => game.favorite).length;
  }, [library]);

  const installedCount = useMemo(
    () => library.filter(isGameInstalled).length,
    [library]
  );

  const continueGame = useMemo(() => {
    // Prefer a game that can launch now; fall back to any played game.
    const pick = (games: LibraryGame[]) => {
      let latest: LibraryGame | null = null;
      for (const game of games) {
        if (!game.lastTimePlayed) continue;
        if (
          !latest ||
          new Date(game.lastTimePlayed) > new Date(latest.lastTimePlayed!)
        ) {
          latest = game;
        }
      }
      return latest;
    };
    return (
      pick(library.filter(isGameInstalled)) ??
      pick(library) ??
      library[0] ??
      null
    );
  }, [library]);

  const recentGames = useMemo(
    () =>
      library
        .filter((game) => game.lastTimePlayed && game.id !== continueGame?.id)
        .sort(
          (a, b) =>
            new Date(b.lastTimePlayed!).getTime() -
            new Date(a.lastTimePlayed!).getTime()
        )
        .slice(0, 8),
    [library, continueGame]
  );

  const customGamesCountByCollectionId = useMemo(() => {
    const counts = new Map<string, number>();

    for (const game of library) {
      if (game.shop !== "custom") continue;

      for (const collectionId of getGameCollectionIds(game)) {
        counts.set(collectionId, (counts.get(collectionId) ?? 0) + 1);
      }
    }

    return counts;
  }, [library]);

  const libraryCollections = useMemo<GameCollection[]>(() => {
    return [
      {
        id: FAVORITES_COLLECTION_ID,
        name: t("favorites"),
        gamesCount: favoritesCount,
      },
      ...(userDetails
        ? [
            {
              id: HIDDEN_COLLECTION_ID,
              name: t("hidden_games"),
              gamesCount: hiddenGames.length,
            },
          ]
        : []),
      ...SMART_COLLECTION_IDS.map((id) => ({
        id,
        name: t(SMART_COLLECTION_NAMES[id], { hours: SHORT_GAME_HOURS }),
        gamesCount: library.filter((game) => isInSmartCollection(game, id))
          .length,
      })).filter(
        ({ id, gamesCount }) => gamesCount > 0 || id === selectedCollectionId
      ),
      ...collections.map((collection) => ({
        ...collection,
        gamesCount:
          collection.gamesCount +
          (customGamesCountByCollectionId.get(collection.id) ?? 0),
      })),
    ];
  }, [
    collections,
    customGamesCountByCollectionId,
    favoritesCount,
    hiddenGames.length,
    isInSmartCollection,
    library,
    selectedCollectionId,
    t,
    userDetails,
  ]);

  const columnsCount = useMemo(
    () => getColumnsCount(containerWidth, viewMode),
    [containerWidth, viewMode]
  );

  const rows = useMemo(() => {
    const result: LibraryGame[][] = [];
    for (let i = 0; i < filteredLibrary.length; i += columnsCount) {
      result.push(filteredLibrary.slice(i, i + columnsCount));
    }
    return result;
  }, [filteredLibrary, columnsCount]);

  const estimatedRowHeight = useMemo(() => {
    if (viewMode === "list") return LIST_ROW_HEIGHT;
    if (viewMode === "large") return LARGE_CARD_ESTIMATED_HEIGHT + GAP;
    const itemWidth =
      containerWidth > 0
        ? (containerWidth - GAP * (columnsCount - 1)) / columnsCount
        : FALLBACK_ITEM_WIDTH;
    return Math.round((itemWidth * 3) / 2) + GAP;
  }, [viewMode, containerWidth, columnsCount]);

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => gamesScrollRef.current,
    estimateSize: () => estimatedRowHeight,
    overscan: 3,
  });

  useEffect(() => {
    rowVirtualizer.measure();
  }, [rowVirtualizer, estimatedRowHeight]);

  useEffect(() => {
    gamesScrollRef.current?.scrollTo({ top: 0 });
    setHeaderHidden(false);
  }, [
    effectiveCategory,
    selectedSources,
    selectedPlatforms,
    selectedGenres,
    showInstalledOnly,
    sortBy,
    selectedCollectionId,
    setHeaderHidden,
  ]);

  const hasGames =
    library.length > 0 ||
    (Boolean(userDetails) && hiddenGames.length > 0) ||
    (selectedCollectionId === HIDDEN_COLLECTION_ID && Boolean(userDetails));
  const showControls = hasGames || Boolean(userDetails);
  const hasNoFilteredGames = filteredLibrary.length === 0;
  const isHiddenCollectionSelected =
    selectedCollectionId === HIDDEN_COLLECTION_ID;
  const isFavoritesCollectionSelected =
    selectedCollectionId === FAVORITES_COLLECTION_ID;
  const shouldShowFavoritesEmptyState =
    hasGames && isFavoritesCollectionSelected && hasNoFilteredGames;
  const shouldShowCollectionEmptyState =
    hasGames &&
    !shouldShowFavoritesEmptyState &&
    !(
      isHiddenCollectionSelected &&
      (hiddenGamesLoadFailed || hiddenGamesLoading)
    ) &&
    Boolean(selectedCollectionId) &&
    !isFavoritesCollectionSelected &&
    hasNoFilteredGames;
  const shouldShowClassicsImporting =
    effectiveCategory === "classics" &&
    isImportingClassics &&
    hasNoFilteredGames;
  const shouldShowNoResultsEmptyState =
    hasGames &&
    hasNoFilteredGames &&
    !shouldShowFavoritesEmptyState &&
    !shouldShowCollectionEmptyState &&
    !(
      isHiddenCollectionSelected &&
      (hiddenGamesLoadFailed || hiddenGamesLoading)
    ) &&
    !shouldShowClassicsImporting;

  const isAllSelected =
    effectiveCategory === "all" && !showInstalledOnly && !selectedCollectionId;
  const handleSelectAll = () => {
    handleCategoryChange("all");
    handleShowInstalledOnlyChange(false);
    handleCollectionSelect(null);
  };

  const isLoadingHiddenGames =
    hasGames && isHiddenCollectionSelected && hiddenGamesLoading;

  const showList =
    containerWidth > 0 &&
    hasGames &&
    !shouldShowFavoritesEmptyState &&
    !shouldShowCollectionEmptyState &&
    !shouldShowClassicsImporting &&
    !shouldShowNoResultsEmptyState;

  return (
    <section
      className={`library__content${hasGames && isHeaderHidden ? " library__content--header-hidden" : ""}`}
    >
      {showControls && (
        <div
          className={`library__page-header${isHeaderHidden ? " library__page-header--hidden" : ""}`}
        >
          <div className="library__controls">
            <div className="library__controls-row">
              {remote &&
                (remote.pcs.length > 0 ? (
                  <span
                    className="library__pc library__pc--on"
                    role="img"
                    aria-label={t("online", { ns: "my_pc" })}
                  >
                    <Monitor size={20} aria-hidden="true" />
                  </span>
                ) : (
                  <button
                    type="button"
                    className="library__pc"
                    aria-label={t("offline", { ns: "my_pc" })}
                    onClick={remote.explainOffline}
                  >
                    <MonitorOff size={20} aria-hidden="true" />
                  </button>
                ))}
              <FilterOptions sortBy={sortBy} onSortChange={handleSortChange} />
              <ViewOptions
                viewMode={viewMode}
                onViewModeChange={handleViewModeChange}
              />
              <span className="library__divider" aria-hidden="true" />
              <LibraryChip
                label={t("category_all")}
                icon={<LibraryBig size={20} aria-hidden="true" />}
                count={library.length}
                on={isAllSelected}
                onClick={handleSelectAll}
              />
              <LibraryChip
                label={t("installed_filter")}
                icon={<HardDrive size={20} aria-hidden="true" />}
                count={installedCount}
                on={showInstalledOnly}
                onClick={() =>
                  handleShowInstalledOnlyChange(!showInstalledOnly)
                }
              />
              <LibraryChip
                label={t("favorites")}
                icon={<Heart size={20} aria-hidden="true" />}
                count={favoritesCount}
                on={isFavoritesCollectionSelected}
                onClick={() =>
                  handleCollectionSelect(
                    isFavoritesCollectionSelected
                      ? null
                      : FAVORITES_COLLECTION_ID
                  )
                }
              />
              <CollectionsFilter
                collections={libraryCollections}
                selectedCollectionId={selectedCollectionId}
                favoritesCollectionId={FAVORITES_COLLECTION_ID}
                hiddenCollectionId={HIDDEN_COLLECTION_ID}
                onSelect={handleCollectionSelect}
                onCreate={handleCreateCollectionButtonClick}
                onCollectionContextMenu={openCollectionContextMenu}
              />
              {showSourceFilter && (
                <SourceFilter
                  selectedSources={selectedSources}
                  onSourcesChange={handleSourcesChange}
                />
              )}
              {showPlatformFilter && (
                <PlatformFilter
                  selectedPlatforms={selectedPlatforms}
                  platforms={uniquePlatforms}
                  onPlatformsChange={handlePlatformsChange}
                />
              )}
              {uniqueGenres.length > 0 && (
                <GenreFilter
                  selectedGenres={selectedGenres}
                  genres={uniqueGenres}
                  onGenresChange={setSelectedGenres}
                />
              )}
              <span className="library__grow" />
              <button
                type="button"
                className={mobileLayout ? "library__round" : "library__link"}
                aria-label={t("add_game")}
                onClick={() => setShowAddGame(true)}
              >
                <CirclePlus size={mobileLayout ? 20 : 18} aria-hidden="true" />
                {!mobileLayout && t("add_game")}
              </button>
            </div>
            <div className="library__types">
              {(["pc", "classics"] as const).map((value) => (
                <LibraryChip
                  key={value}
                  wide
                  label={t(`category_${value}`)}
                  icon={
                    value === "pc" ? (
                      <DeviceDesktopIcon size={20} />
                    ) : (
                      <ClassicsIcon size={20} />
                    )
                  }
                  on={effectiveCategory === value}
                  onClick={() =>
                    handleCategoryChange(
                      effectiveCategory === value ? "all" : value
                    )
                  }
                />
              ))}
            </div>
          </div>

          {window.electron.platform === "win32" && (
            <div className="library__subline">
              <span className="library__subline-actions">
                <button
                  type="button"
                  className="library__link"
                  onClick={() => setShowGraphicsBulk(true)}
                >
                  <ZapIcon size={16} />
                  {t("graphics_bulk_open")}
                </button>
                <button
                  type="button"
                  className="library__link"
                  onClick={() => setShowImportLauncherGames(true)}
                >
                  <Download size={18} aria-hidden="true" />
                  {t("import_launcher_games")}
                </button>
              </span>
            </div>
          )}
        </div>
      )}

      {!hasGames && !shouldShowClassicsImporting && !isLibraryLoading && (
        <div className="library__no-games">
          <div className="library__telescope-icon">
            <TelescopeIcon size={24} />
          </div>
          <h2>{t("no_games_title")}</h2>
          <p>{t("no_games_description")}</p>
        </div>
      )}

      {shouldShowClassicsImporting && (
        <div className="library__empty">
          <div className="library__icon-container library__icon-container--spinning">
            <SyncIcon size={24} />
          </div>
          <h2>{t("importing_classics_title")}</h2>
          <p>{t("importing_classics_description")}</p>
        </div>
      )}

      {shouldShowFavoritesEmptyState && (
        <div className="library__empty">
          <div className="library__icon-container">
            <HeartIcon size={24} />
          </div>
          <h2>{t("empty_favorites_title")}</h2>
          <p>{t("empty_favorites_description")}</p>
        </div>
      )}

      {shouldShowCollectionEmptyState && (
        <div className="library__empty">
          <div className="library__icon-container">
            <FileDirectoryIcon size={24} />
          </div>
          <h2>
            {t(
              selectedCollectionId === HIDDEN_COLLECTION_ID
                ? "empty_hidden_title"
                : "empty_collection_title"
            )}
          </h2>
          <p>
            {t(
              selectedCollectionId === HIDDEN_COLLECTION_ID
                ? "empty_hidden_description"
                : "empty_collection_description"
            )}
          </p>
        </div>
      )}

      {hasGames &&
        isHiddenCollectionSelected &&
        hiddenGamesLoadFailed &&
        !hiddenGamesLoading && (
          <div className="library__empty">
            <h2>{t("hidden_games_load_failed")}</h2>
            <button type="button" onClick={() => void retryHiddenGames()}>
              {t("retry_hidden_games")}
            </button>
          </div>
        )}

      {shouldShowNoResultsEmptyState && (
        <div className="library__empty">
          <div className="library__icon-container">
            <SearchIcon size={24} />
          </div>
          <h2>{t("no_results")}</h2>
          <p>{t("no_results_description")}</p>
        </div>
      )}

      <div
        className={`library__body${isListView ? " library__body--split" : ""}`}
      >
        {/* A phone has no room beside the rows, which already list every game. */}
        {!mobileLayout && isListView && showList && continueGame && (
          <div className="library__side">
            <LibraryContinueCard
              game={continueGame}
              onContextMenu={handleOpenContextMenu}
            />
            <LibraryRecentGames games={recentGames} />
          </div>
        )}
        {!mobileLayout && isListView && isLibraryLoading && !showList && (
          <LibrarySideSkeleton />
        )}
        <div
          className={`library__games-scroll${isListView ? " library__games-scroll--panel" : ""}`}
          ref={gamesScrollRef}
          onScroll={handleGamesScroll}
        >
          <div
            className={`library__scroll-shadow${isGamesScrolled && isHeaderHidden ? " library__scroll-shadow--visible" : ""}`}
          />
          {containerWidth > 0 && (isLibraryLoading || isLoadingHiddenGames) && (
            <LibraryGamesSkeleton
              viewMode={viewMode}
              columns={columnsCount}
              rows={Math.max(
                2,
                Math.ceil(window.innerHeight / estimatedRowHeight)
              )}
              gap={GAP}
            />
          )}
          {showList && (
            <PlayingFriendsProvider>
              <div
                style={{
                  height: `${rowVirtualizer.getTotalSize()}px`,
                  position: "relative",
                }}
              >
                {rowVirtualizer.getVirtualItems().map((virtualRow) => (
                  <div
                    key={virtualRow.key}
                    className="library__row"
                    data-enter-key={`${viewMode}-${virtualRow.key}`}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      right: 0,
                      transform: `translateY(${virtualRow.start}px)`,
                      display: "grid",
                      gridTemplateColumns: `repeat(${columnsCount}, 1fr)`,
                      gap: isListView ? 0 : `${GAP}px`,
                    }}
                  >
                    {rows[virtualRow.index].map((game, column) => {
                      const key = `${game.shop}-${game.objectId}`;
                      const view = isListView ? (
                        <LibraryGameRow
                          key={key}
                          game={game}
                          onContextMenu={handleOpenContextMenu}
                        />
                      ) : viewMode === "large" ? (
                        <LibraryGameCardLarge
                          key={key}
                          game={game}
                          onContextMenu={handleOpenContextMenu}
                        />
                      ) : (
                        <LibraryGameCard
                          key={key}
                          game={game}
                          mini={viewMode === "mini"}
                          onContextMenu={handleOpenContextMenu}
                        />
                      );
                      if (!isCustomOrder) return view;
                      return (
                        <ReorderableGame
                          key={key}
                          id={game.id}
                          index={virtualRow.index * columnsCount + column}
                          columns={columnsCount}
                          games={filteredLibrary}
                          draggedId={draggedGameId}
                          onDrag={setDraggedGameId}
                          onMove={handleMoveGame}
                        >
                          {view}
                        </ReorderableGame>
                      );
                    })}
                  </div>
                ))}
              </div>
            </PlayingFriendsProvider>
          )}
        </div>
      </div>

      {gameContextMenu.game && (
        <GameContextMenu
          game={gameContextMenu.game}
          visible={gameContextMenu.visible}
          position={gameContextMenu.position}
          onClose={handleCloseContextMenu}
          onCollectionContextMenu={openCollectionContextMenu}
        />
      )}

      {window.electron.platform === "win32" && (
        <GraphicsBulkModal
          visible={showGraphicsBulk}
          games={library}
          onClose={() => setShowGraphicsBulk(false)}
        />
      )}
      <SidebarAddingCustomGameModal
        visible={showAddGame}
        onClose={() => setShowAddGame(false)}
      />

      <ImportLauncherGamesModal
        visible={showImportLauncherGames}
        onClose={() => setShowImportLauncherGames(false)}
        onImported={() => void updateLibrary()}
      />

      <CreateCollectionModal
        visible={showCreateCollectionModal}
        onClose={() => setShowCreateCollectionModal(false)}
      />

      <ClassicsOnboardingModal
        visible={showClassicsOnboarding}
        onClose={() => setShowClassicsOnboarding(false)}
      />
    </section>
  );
}
