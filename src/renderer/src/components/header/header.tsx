import { useTranslation } from "react-i18next";
import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeftIcon,
  BellIcon,
  BookmarkFillIcon,
  BookmarkIcon,
  PlusIcon,
  SyncIcon,
  XIcon,
  GearIcon,
} from "@primer/octicons-react";
import { Tooltip } from "react-tooltip";
import { SidebarAddingCustomGameModal } from "@renderer/components/sidebar/sidebar-adding-custom-game-modal";

import {
  useAppDispatch,
  useAppSelector,
  useSearchHistory,
  useSearchSuggestions,
  useUserDetails,
} from "@renderer/hooks";

import { openCommandPalette } from "../command-palette/command-palette";
import "./header.scss";
import { ScanGamesModal, type ScanResult } from "./scan-games-modal";
import { setFilters, setLibrarySearchQuery } from "@renderer/features";
import cn from "classnames";
import { SearchDropdown } from "@renderer/components";
import { CurrencySelect } from "@renderer/components/currency-select/currency-select";
import { buildGameDetailsPath, isMobile } from "@renderer/helpers";
import type { GameShop } from "@types";
import type { SuggestionShop } from "@renderer/hooks/use-search-suggestions";
import { debounce } from "lodash-es";
import { scrollToStoreBrowse } from "@renderer/pages/home/store-browse";
import { useMessappUserId } from "@renderer/pages/friends/messapp/use-messapp";
import { SidebarProfile } from "@renderer/components/sidebar/sidebar-profile";
import { useNotificationCount } from "@renderer/components/nav-dock/use-notification-count";

const pathTitle: Record<string, string> = {
  "/": "home",
  "/library": "library",
  "/downloads": "downloads",
  "/settings": "settings",
  "/friends": "friends",
  "/mods": "mods",
  "/stats": "stats",
  "/screenshots": "screenshots",
  "/wishlist": "wishlist",
};

export function Header() {
  const inputRef = useRef<HTMLInputElement>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const scanButtonTooltipId = useId();
  const addCustomGameTooltipId = useId();
  const [showAddGameModal, setShowAddGameModal] = useState(false);

  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const { headerTitle, draggingDisabled } = useAppSelector(
    (state) => state.window
  );

  const catalogueSearchValue = useAppSelector(
    (state) => state.catalogueSearch.filters.title
  );

  const librarySearchValue = useAppSelector(
    (state) => state.library.searchQuery
  );

  const isOnLibraryPage = location.pathname.startsWith("/library");
  // The Mods page filters its game strip with the library query.
  const isOnModsPage = location.pathname.startsWith("/mods");
  const isOnWishlistPage = location.pathname === "/wishlist";
  const { userDetails } = useUserDetails();
  const messappUserId = useMessappUserId();
  const isOnOwnProfile =
    !!userDetails && location.pathname === `/profile/${userDetails.id}`;
  const searchesLibrary = isOnLibraryPage || isOnModsPage;

  const isLibraryScanSupported =
    window.electron.platform === "win32" ||
    window.electron.platform === "linux";

  const searchValue = searchesLibrary
    ? librarySearchValue
    : catalogueSearchValue;

  const [localSearchValue, setLocalSearchValue] = useState(searchValue);
  const deferredSearchValue = useDeferredValue(localSearchValue);

  const dispatch = useAppDispatch();

  const debouncedLibrarySearch = useMemo(
    () =>
      debounce((value: string) => {
        dispatch(setLibrarySearchQuery(value));
      }, 180),
    [dispatch]
  );

  const debouncedCatalogueSearch = useMemo(
    () =>
      debounce((value: string) => {
        dispatch(setFilters({ title: value }));
      }, 250),
    [dispatch]
  );

  const [isFocused, setIsFocused] = useState(false);
  const [isDropdownVisible, setIsDropdownVisible] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [dropdownPosition, setDropdownPosition] = useState({
    x: 0,
    y: 0,
  });
  const [showScanModal, setShowScanModal] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [scanRequestId, setScanRequestId] = useState<string | null>(null);

  const { t } = useTranslation("header");
  const { t: tSidebar } = useTranslation("sidebar");
  const notificationCount = useNotificationCount();

  const [suggestionShop, setSuggestionShop] = useState<SuggestionShop>("steam");

  const { addToHistory, removeFromHistory, clearHistory, getRecentHistory } =
    useSearchHistory();

  const { suggestions, isLoading: isLoadingSuggestions } = useSearchSuggestions(
    deferredSearchValue,
    isOnLibraryPage,
    isDropdownVisible && isFocused && !isOnModsPage,
    suggestionShop
  );

  const historyItems = getRecentHistory(
    searchesLibrary ? "library" : "catalogue",
    3
  );

  const title = useMemo(() => {
    if (location.pathname.startsWith("/game")) return headerTitle;
    if (location.pathname.startsWith("/achievements")) return headerTitle;
    if (location.pathname.startsWith("/profile")) return headerTitle;
    if (location.pathname.startsWith("/notifications")) return headerTitle;
    if (location.pathname.startsWith("/library"))
      return headerTitle || t("library");
    if (location.pathname.startsWith("/search")) return t("search_results");

    return t(pathTitle[location.pathname]);
  }, [location.pathname, headerTitle, t]);

  const totalItems = historyItems.length + suggestions.length;

  useEffect(() => {
    setLocalSearchValue(searchValue);
  }, [searchValue, searchesLibrary]);

  useEffect(() => {
    return () => {
      debouncedLibrarySearch.cancel();
      debouncedCatalogueSearch.cancel();
    };
  }, [debouncedCatalogueSearch, debouncedLibrarySearch]);

  const updateDropdownPosition = () => {
    if (searchContainerRef.current) {
      const rect = searchContainerRef.current.getBoundingClientRect();
      setDropdownPosition({
        x: rect.left,
        y: rect.bottom,
      });
    }
  };

  const handleFocus = () => {
    if (isFocused && isDropdownVisible) {
      updateDropdownPosition();
      return;
    }

    setIsFocused(true);
    setActiveIndex(-1);
    setTimeout(() => {
      updateDropdownPosition();
      setIsDropdownVisible(true);
    }, 220);
  };

  const handleBlur = () => {
    setTimeout(() => {
      setIsFocused(false);
      setIsDropdownVisible(false);
      setActiveIndex(-1);
    }, 200);
  };

  const handleBackButtonClick = () => {
    navigate(-1);
  };

  const handleSearch = (value: string) => {
    debouncedLibrarySearch.cancel();
    debouncedCatalogueSearch.cancel();

    if (searchesLibrary) {
      dispatch(setLibrarySearchQuery(value.slice(0, 255)));
    } else {
      dispatch(setFilters({ title: value.slice(0, 255) }));
    }
    setActiveIndex(-1);
  };

  const handleInputChange = (value: string) => {
    const normalizedValue = value.slice(0, 255);

    setLocalSearchValue(normalizedValue);
    setActiveIndex(-1);

    if (searchesLibrary) {
      debouncedCatalogueSearch.cancel();
      debouncedLibrarySearch(normalizedValue);
    } else {
      debouncedLibrarySearch.cancel();
      debouncedCatalogueSearch(normalizedValue);
    }
  };

  const executeSearch = (query: string) => {
    setLocalSearchValue(query.slice(0, 255));
    const context = searchesLibrary ? "library" : "catalogue";
    if (query.trim()) {
      addToHistory(query, context);
    }
    handleSearch(query);

    // The catalogue is the bottom section of Home.
    if (!searchesLibrary) {
      if (location.pathname === "/") scrollToStoreBrowse();
      else navigate("/", { state: { browse: true } });
    }

    setIsDropdownVisible(false);
    inputRef.current?.blur();
  };

  const handleSelectHistory = (query: string) => {
    executeSearch(query);
  };

  const handleSelectSuggestion = (suggestion: {
    title: string;
    objectId: string;
    shop: GameShop;
  }) => {
    setIsDropdownVisible(false);
    inputRef.current?.blur();
    navigate(buildGameDetailsPath(suggestion));
  };

  const handleClearSearch = () => {
    debouncedLibrarySearch.cancel();
    debouncedCatalogueSearch.cancel();

    setLocalSearchValue("");

    if (searchesLibrary) {
      dispatch(setLibrarySearchQuery(""));
    } else {
      dispatch(setFilters({ title: "" }));
    }
    setActiveIndex(-1);
  };

  const handleClearSearchMouseDown = (
    event: React.MouseEvent<HTMLButtonElement>
  ) => {
    event.preventDefault();
  };

  const handleRemoveHistoryItem = (query: string) => {
    removeFromHistory(query);
  };

  const handleClearHistory = () => {
    clearHistory();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (activeIndex >= 0 && activeIndex < totalItems) {
        if (activeIndex < historyItems.length) {
          handleSelectHistory(historyItems[activeIndex].query);
        } else {
          const suggestionIndex = activeIndex - historyItems.length;
          handleSelectSuggestion(suggestions[suggestionIndex]);
        }
      } else if (localSearchValue.trim()) {
        executeSearch(localSearchValue);
      }
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev < totalItems - 1 ? prev + 1 : prev));
      if (!isDropdownVisible) {
        setIsDropdownVisible(true);
        updateDropdownPosition();
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev > -1 ? prev - 1 : -1));
    } else if (event.key === "Escape") {
      event.preventDefault();
      setIsDropdownVisible(false);
      setActiveIndex(-1);
      inputRef.current?.blur();
    }
  };

  const handleCloseDropdown = () => {
    setIsDropdownVisible(false);
    setActiveIndex(-1);
  };

  const handleStartScan = async (
    additionalDirectories: string[] = [],
    includeDefaultDirectories = true,
    addGamesToLibrary = true
  ) => {
    if (isScanning) return;

    const requestId = crypto.randomUUID();

    setIsScanning(true);
    setScanRequestId(requestId);
    setScanResult(null);

    try {
      const result = await window.electron.scanInstalledGames(
        additionalDirectories,
        includeDefaultDirectories,
        addGamesToLibrary,
        requestId
      );
      setScanResult(result);
    } finally {
      setIsScanning(false);
      setScanRequestId(null);
    }
  };

  const handleCancelScan = () => {
    if (scanRequestId) window.electron.cancelScanInstalledGames(scanRequestId);
  };

  const handleClearScanResult = () => {
    setScanResult(null);
  };

  useEffect(() => {
    if (!isDropdownVisible) return;

    const handleResize = () => {
      updateDropdownPosition();
    };

    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [isDropdownVisible]);

  useEffect(() => {
    if (searchParams.get("openScanModal") === "true") {
      setShowScanModal(true);
      searchParams.delete("openScanModal");
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  return (
    <>
      <header
        className={cn("header", {
          "header--dragging-disabled": draggingDisabled,
          "header--is-windows": window.electron.platform === "win32",
        })}
      >
        {/* Phones go back with the system gesture; the pill keeps the room for search. */}
        {!isMobile && location.key !== "default" && (
          <button
            type="button"
            className="header__back-button"
            onClick={handleBackButtonClick}
            aria-label={t("back", { ns: "game_details", defaultValue: "Back" })}
          >
            <ArrowLeftIcon />
          </button>
        )}

        {/* A page can put its own search here (Friends does); the games search then hides. */}
        <div id="header-search-slot" className="header__search-slot" />

        <div
          ref={searchContainerRef}
          className={cn("header__search", {
            "header__search--focused": isFocused,
          })}
        >
          <input
            ref={inputRef}
            type="text"
            name="search"
            placeholder={searchesLibrary ? t("search_library") : t("search")}
            value={localSearchValue}
            className="header__search-input"
            onChange={(event) => handleInputChange(event.target.value)}
            onFocus={handleFocus}
            onBlur={handleBlur}
            onKeyDown={handleKeyDown}
          />

          {localSearchValue ? (
            <button
              type="button"
              onMouseDown={handleClearSearchMouseDown}
              onClick={handleClearSearch}
              className="header__action-button"
            >
              <XIcon />
            </button>
          ) : (
            <button
              type="button"
              className="header__kbd"
              onClick={openCommandPalette}
              aria-label={t("title", { ns: "command_palette" })}
            >
              {window.electron.platform === "darwin" ? "⌘ K" : "Ctrl K"}
            </button>
          )}
        </div>

        {/* The redesign shows no page title; the dock marks the page. Kept for screen readers. */}
        <h1 className="header__title">{title}</h1>

        {isOnLibraryPage && (
          <button
            type="button"
            className="header__action-button header__action-button--outlined"
            onClick={() => setShowAddGameModal(true)}
            data-tooltip-id={addCustomGameTooltipId}
            data-tooltip-content={t("add_custom_game_tooltip", {
              ns: "sidebar",
            })}
            data-tooltip-place="bottom"
          >
            <PlusIcon size={16} />
          </button>
        )}

        {isOnLibraryPage && isLibraryScanSupported && (
          <button
            type="button"
            className={cn(
              "header__action-button",
              "header__action-button--outlined",
              {
                "header__action-button--scanning": isScanning,
              }
            )}
            onClick={() => setShowScanModal(true)}
            data-tooltip-id={scanButtonTooltipId}
            data-tooltip-content={t("scan_games_tooltip")}
            data-tooltip-place="bottom"
          >
            <SyncIcon size={16} />
          </button>
        )}

        <span className="header__spacer" />

        {/* Phones pick it in Settings, General. */}
        {location.pathname === "/" && !isMobile && <CurrencySelect />}

        {(location.pathname === "/" || isOnWishlistPage) && (
          <button
            type="button"
            className={cn(
              "header__action-button header__action-button--outlined",
              { "header__action-button--active": isOnWishlistPage }
            )}
            onClick={() => {
              if (!isOnWishlistPage) navigate("/wishlist");
            }}
            aria-label={t("wishlist")}
            aria-current={isOnWishlistPage ? "page" : undefined}
            title={t("wishlist")}
          >
            {isOnWishlistPage ? (
              <BookmarkFillIcon size={18} />
            ) : (
              <BookmarkIcon size={18} />
            )}
          </button>
        )}

        <button
          type="button"
          className={cn(
            "header__action-button header__action-button--outlined",
            {
              "header__action-button--active":
                location.pathname.startsWith("/notifications"),
            }
          )}
          onClick={() => navigate("/notifications")}
          aria-label={
            notificationCount > 0
              ? `${tSidebar("notifications")}, ${notificationCount}`
              : tSidebar("notifications")
          }
        >
          <BellIcon size={18} />
          {notificationCount > 0 && (
            <span className="header__dot" aria-hidden="true" />
          )}
        </button>

        {/* Your own profile card carries the settings button itself; on phones that is
            its only place, except signed out, when there is no profile to open. */}
        {!isOnOwnProfile && !(isMobile && messappUserId) && (
          <button
            type="button"
            className={cn(
              "header__action-button header__action-button--outlined",
              {
                "header__action-button--active":
                  location.pathname.startsWith("/settings"),
              }
            )}
            onClick={() => navigate("/settings")}
            aria-label={tSidebar("settings")}
          >
            <GearIcon size={18} />
          </button>
        )}

        <SidebarProfile />
      </header>

      {isOnLibraryPage && (
        <Tooltip id={addCustomGameTooltipId} style={{ zIndex: 1 }} />
      )}

      {isOnLibraryPage && isLibraryScanSupported && (
        <Tooltip id={scanButtonTooltipId} style={{ zIndex: 1 }} />
      )}

      <SearchDropdown
        visible={
          isDropdownVisible &&
          (localSearchValue.trim().length > 0 ||
            historyItems.length > 0 ||
            suggestions.length > 0 ||
            isLoadingSuggestions)
        }
        position={dropdownPosition}
        historyItems={historyItems}
        suggestions={suggestions}
        isLoadingSuggestions={isLoadingSuggestions}
        suggestionShop={suggestionShop}
        onSuggestionShopChange={setSuggestionShop}
        showShopSwitch={!isOnLibraryPage}
        onSelectHistory={handleSelectHistory}
        onSelectSuggestion={handleSelectSuggestion}
        onRemoveHistoryItem={handleRemoveHistoryItem}
        onClearHistory={handleClearHistory}
        onClose={handleCloseDropdown}
        activeIndex={activeIndex}
        currentQuery={deferredSearchValue}
        searchContainerRef={searchContainerRef}
      />

      <ScanGamesModal
        visible={showScanModal}
        onClose={() => setShowScanModal(false)}
        isScanning={isScanning}
        scanResult={scanResult}
        onStartScan={handleStartScan}
        onCancelScan={handleCancelScan}
        onClearResult={handleClearScanResult}
      />

      <SidebarAddingCustomGameModal
        visible={showAddGameModal}
        onClose={() => setShowAddGameModal(false)}
      />
    </>
  );
}
