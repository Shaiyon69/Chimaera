import type {
  CataloguePcCheck,
  CatalogueSearchPayload,
  CatalogueSearchResult,
  DownloadSource,
  StoreList,
} from "@types";

import {
  useAppDispatch,
  useAppSelector,
  useFormat,
  useEnterOnScroll,
  useFillScrollTarget,
} from "@renderer/hooks";
import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import "./catalogue.scss";

import { Button } from "@renderer/components/button/button";
import { setFilters, setPage } from "@renderer/features";
import { isMobileLayout } from "@renderer/device";
import { logger } from "@renderer/logger";
import { useCatalogue } from "@renderer/hooks/use-catalogue";
import { useLaunchboxFilters } from "@renderer/hooks/use-launchbox-filters";
import { useTranslation } from "react-i18next";
import { SkeletonTheme } from "react-loading-skeleton";
import cn from "classnames";
import {
  ArrowUpDown,
  Building2,
  CodeXml,
  Download,
  Gamepad,
  Joystick,
  ListOrdered,
  LoaderCircle,
  MonitorCheck,
  Shapes,
  Tag,
} from "lucide-react";
import { BUNDLED_GAMES } from "@shared";
import { appendGames, pickWideCards } from "./catalogue-core";
import { CatalogueModeToggle } from "./catalogue-mode-toggle";
import { getClassicsPlatformGroup } from "./classics-platform-group";
import { FilterItem } from "./filter-item";
import { FilterPopover } from "./filter-popover";
import { FilterSection } from "./filter-section";
import { GameItem, GameItemSkeleton } from "./game-item";
import {
  GameItemClassics,
  GameItemClassicsSkeleton,
} from "./game-item-classics";
import { STORE_BROWSE_ID } from "../home/store-browse";
import {
  ClassicsOnboardingModal,
  hasDismissedClassicsOnboarding,
} from "@renderer/components/classics-onboarding-modal/classics-onboarding-modal";

// One colour per filter, picked for red-green colourblind eyes: blues, gold, teal and greys
// that also differ in lightness. No red/green pair, no orange beside gold, no purple. The text
// label still names the category, so colour is only a marker.
const filterCategoryColors = {
  list: "#7fa7e0", // mid blue
  pcSpecs: "#e8c77d", // gold
  deckCompatibility: "#adc6ff", // light blue
  genres: "#3b82f6", // strong blue
  tags: "#4fd1b0", // teal
  downloadSourceFingerprints: "#e0e0e0", // near white
  developers: "#9fb3c8", // light slate
  publishers: "#6b7a8c", // dark slate
  platforms: "#adc6ff",
};

const classicsPlatformGroups = [
  { label: "Sony", value: "sony" },
  { label: "Nintendo", value: "nintendo" },
  { label: "Other", value: "other" },
] as const;

const PAGE_SIZE = 48;

const FILTER_ICONS: Record<string, ReactNode> = {
  list: <ListOrdered size={20} aria-hidden="true" />,
  pcSpecs: <MonitorCheck size={20} aria-hidden="true" />,
};
/** Phones have no room for the names; each menu shows its own at the top. */
const PHONE_FILTER_ICONS: Record<string, ReactNode> = isMobileLayout()
  ? {
      platforms: <Joystick size={20} aria-hidden="true" />,
      genres: <Shapes size={20} aria-hidden="true" />,
      tags: <Tag size={20} aria-hidden="true" />,
      deckCompatibility: <Gamepad size={20} aria-hidden="true" />,
      developers: <CodeXml size={20} aria-hidden="true" />,
      publishers: <Building2 size={20} aria-hidden="true" />,
      downloadSourceFingerprints: <Download size={20} aria-hidden="true" />,
      sort: <ArrowUpDown size={20} aria-hidden="true" />,
    }
  : {};

// Two full rows on the phone, about one on a wide PC window.
const SMALL_BETWEEN_WIDE = isMobileLayout() ? 4 : 6;

// The PC specs filter can empty whole pages. After this many in a row the page asks before going on.
const MAX_EMPTY_PAGES = 5;

// Typing waits for a pause; a filter click only waits for state to settle.
const TYPING_DELAY_MS = 250;
const FILTER_DELAY_MS = 30;

const STORE_LISTS: [value: StoreList, label: string][] = [
  ["specials", "store_prices:specials"],
  ["topSellers", "store_prices:top_sellers"],
  ["newReleases", "store_prices:new_releases"],
  ["comingSoon", "store_prices:coming_soon"],
];

const PC_SPECS = ["minimum", "recommended"] as const;

const clearAllCategoryFilters = {
  list: undefined,
  pcSpecs: undefined,
  genres: [],
  tags: [],
  downloadSourceFingerprints: [],
  developers: [],
  publishers: [],
  deckCompatibility: [],
  platforms: [],
};

// Steam Deck "compatible" means Verified or Playable.
const DECK_COMPATIBLE: CatalogueSearchPayload["deckCompatibility"] = [
  "playable",
  "verified",
];

const STEAM_SORTS: [value: string, label: string][] = [
  ["popularity:desc", "sort_popularity"],
  ["releaseDate:desc", "sort_newest"],
  ["alphabetical:asc", "sort_title_asc"],
  ["reviewScore:desc", "sort_highest_rating"],
];

const CLASSICS_SORTS: [value: string, label: string][] = [
  ["popularity:desc", "sort_popularity"],
  ["releaseDate:desc", "sort_newest"],
  ["releaseDate:asc", "sort_oldest"],
  ["alphabetical:asc", "sort_title_asc"],
  ["alphabetical:desc", "sort_title_desc"],
  ["hydraScore:desc", "sort_highest_rating"],
  ["hydraScore:asc", "sort_lowest_rating"],
];

const byName = (a: string, b: string) => a.localeCompare(b);

const mergeNames = (known: string[], results: (string[] | undefined)[]) => [
  ...new Set([...known, ...results.flatMap((names) => names ?? [])]),
];

export default function Catalogue() {
  const requestSequenceRef = useRef(0);
  const searchedTitleRef = useRef("");
  const hasResultsRef = useRef(false);
  const cataloguePageRef = useRef<HTMLDivElement>(null);
  const gamesGridRef = useRef<HTMLDivElement>(null);
  useEnterOnScroll(gamesGridRef, ":scope > article");

  const { downloadSources } = useCatalogue();
  // Steam has no list of every developer or publisher, so the filters offer the
  // ones seen in the results so far.
  const [steamDevelopers, setSteamDevelopers] = useState<string[]>([]);
  const [steamPublishers, setSteamPublishers] = useState<string[]>([]);

  const { steamGenres, steamUserTags, filters, page, mode } = useAppSelector(
    (state) => state.catalogueSearch
  );
  const launchboxFilters = useLaunchboxFilters(mode === "classics");
  const deferredTitleFilter = useDeferredValue(filters.title);

  const effectiveFilters = useMemo(() => {
    return {
      ...filters,
      title: deferredTitleFilter,
    };
  }, [filters, deferredTitleFilter]);

  const [isLoading, setIsLoading] = useState(true);
  const [bundledCards, setBundledCards] = useState<CatalogueSearchResult[]>([]);

  // Bundled games are not on Steam, so they are injected locally.
  useEffect(() => {
    Promise.all(
      BUNDLED_GAMES.map(async (game) => {
        const assets = await window.electron.getGameAssets(
          game.objectId,
          "custom"
        );
        if (!assets) return [];
        return [
          {
            id: `custom:${game.objectId}`,
            objectId: game.objectId,
            title: game.title,
            shop: "custom" as const,
            ...game.card,
            libraryImageUrl: assets.libraryImageUrl ?? assets.coverImageUrl,
            downloadSources: [],
          },
        ];
      })
    ).then((cards) => setBundledCards(cards.flat()));
  }, []);
  const [isFetching, setIsFetching] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadedPages, setLoadedPages] = useState(0);
  const [emptyPages, setEmptyPages] = useState(0);
  const lastLoadedRef = useRef<{
    filters: object;
    mode: string;
    page: number;
  }>();

  const [results, setResults] = useState<CatalogueSearchResult[]>([]);
  const [resultsMode, setResultsMode] = useState(mode);

  const visibleResults = useMemo(() => {
    const unfiltered =
      !filters.genres.length &&
      !filters.tags.length &&
      !filters.developers.length &&
      !filters.publishers.length &&
      !filters.list &&
      !filters.pcSpecs;
    const title = filters.title.trim().toLowerCase();
    // They are launchers, not popular games: found by name, never while browsing.
    if (mode !== "modern" || !unfiltered || !title) return results;

    const cards = bundledCards.filter((card) =>
      card.title.toLowerCase().includes(title)
    );
    const ids = new Set(cards.map((card) => card.id));
    return [...cards, ...results.filter((r) => !ids.has(r.id))];
  }, [bundledCards, results, filters, mode]);

  const wideCards = useMemo(
    () => pickWideCards(visibleResults, SMALL_BETWEEN_WIDE),
    [visibleResults]
  );

  const [itemsCount, setItemsCount] = useState(0);
  const [pcCheck, setPcCheck] = useState<CataloguePcCheck | null>(null);

  const [showClassicsOnboarding, setShowClassicsOnboarding] = useState(false);
  const classicsOnboardingTriggeredRef = useRef(false);

  useEffect(() => {
    if (
      mode === "classics" &&
      !classicsOnboardingTriggeredRef.current &&
      !hasDismissedClassicsOnboarding()
    ) {
      classicsOnboardingTriggeredRef.current = true;
      setShowClassicsOnboarding(true);
    }
  }, [mode]);

  const { formatNumber } = useFormat();

  const dispatch = useAppDispatch();

  const { t, i18n } = useTranslation(["catalogue", "store_prices"]);

  const runSearch = useRef(
    async (
      filters: CatalogueSearchPayload,
      downloadSources: DownloadSource[],
      pageSize: number,
      offset: number,
      requestId: number,
      mode: "modern" | "classics"
    ) => {
      const pageRequest = { ...filters, take: pageSize, skip: offset };
      // There are no page numbers: a later page goes under the ones already shown.
      const append = offset > 0;

      try {
        // Steam has no retro games, so classics come from the Hydra API.
        const response =
          mode === "classics"
            ? await window.electron.hydraApi.post<{
                edges: CatalogueSearchResult[];
                count: number;
                pc?: null;
              }>("/catalogue/search", {
                data: {
                  ...pageRequest,
                  downloadSourceIds: downloadSources.map(
                    (downloadSource) => downloadSource.id
                  ),
                  shops: ["launchbox"],
                  platforms: filters.platforms ?? [],
                },
                needsAuth: false,
              })
            : await window.electron.searchSteamCatalogue(pageRequest);

        if (requestId !== requestSequenceRef.current) return;

        // A malformed answer must not reach `results.filter` and crash the page.
        const edges = Array.isArray(response?.edges) ? response.edges : [];
        // Steam sometimes answers a later page with nothing, not even a total: a failed load, not the end.
        if (append && !edges.length && !response?.count) {
          throw new Error("Empty answer for a later page");
        }
        lastLoadedRef.current = { filters, mode, page: offset / pageSize + 1 };
        setLoadedPages((count) => count + 1);
        setEmptyPages((count) => {
          if (edges.length) return 0;
          return append ? count + 1 : 1;
        });
        setResults((shown) => (append ? appendGames(shown, edges) : edges));
        if (mode === "modern") {
          setSteamDevelopers((known) =>
            mergeNames(
              known,
              edges.map((game) => game.developers)
            )
          );
          setSteamPublishers((known) =>
            mergeNames(
              known,
              edges.map((game) => game.publishers)
            )
          );
        }
        setResultsMode(mode);
        setItemsCount(response?.count ?? 0);
        const pc = response?.pc ?? null;
        setPcCheck((shown) =>
          append && pc && shown
            ? { ...pc, unchecked: shown.unchecked + pc.unchecked }
            : pc
        );
      } catch (error) {
        if (requestId !== requestSequenceRef.current) return;

        logger.error("Catalogue search failed", error);
        setLoadFailed(true);
        // Keep the previous results; otherwise the skeleton would never clear.
        setResultsMode(mode);
      } finally {
        if (requestId === requestSequenceRef.current) {
          setIsLoading(false);
          setIsFetching(false);
        }
      }
    }
  ).current;

  const decodeHTML = (s: string) =>
    s.replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">");

  useEffect(() => {
    hasResultsRef.current = results.length > 0;
  }, [results.length]);

  const isModeTransitioning = resultsMode !== mode;
  const showSkeleton = isLoading || isModeTransitioning;

  useEffect(() => {
    const requestId = ++requestSequenceRef.current;

    if (!hasResultsRef.current) {
      setIsLoading(true);
    }
    setIsFetching(true);
    setLoadFailed(false);

    const isTyping = searchedTitleRef.current !== effectiveFilters.title;
    const timer = setTimeout(
      () => {
        searchedTitleRef.current = effectiveFilters.title;
        runSearch(
          effectiveFilters,
          downloadSources,
          PAGE_SIZE,
          (page - 1) * PAGE_SIZE,
          requestId,
          mode
        );
      },
      isTyping ? TYPING_DELAY_MS : FILTER_DELAY_MS
    );

    return () => clearTimeout(timer);
  }, [effectiveFilters, downloadSources, page, runSearch, mode, attempt]);

  const hasMore = page * PAGE_SIZE < itemsCount;
  const pausedOnEmpty = hasMore && emptyPages >= MAX_EMPTY_PAGES;
  // Two triggers can come before the first one's load starts; the second must not skip a page.
  const loadNextPage = () => {
    const last = lastLoadedRef.current;
    if (
      last?.page === page &&
      last.filters === effectiveFilters &&
      last.mode === mode
    ) {
      dispatch(setPage(page + 1));
    }
  };
  useFillScrollTarget(
    "scrollableDiv",
    // Not the card count: a page that added no cards must still lead to the next one.
    loadedPages,
    hasMore && !pausedOnEmpty,
    () => {
      // Other pages scroll the same element while Home is kept hidden.
      if (cataloguePageRef.current?.offsetParent) loadNextPage();
    },
    isFetching || loadFailed
  );

  const language = i18n.language.split("-")[0];

  const steamGenresMapping = useMemo<Record<string, string>>(() => {
    if (!steamGenres[language]) return {};

    return steamGenres[language].reduce((prev, genre, index) => {
      prev[genre] = steamGenres["en"][index];
      return prev;
    }, {});
  }, [steamGenres, language]);

  const steamGenresFilterItems = useMemo(() => {
    return Object.entries(steamGenresMapping)
      .sort(([keyA], [keyB]) => keyA.localeCompare(keyB))
      .map(([key, value]) => ({
        label: key,
        value: value,
        checked: filters.genres.includes(value),
      }));
  }, [steamGenresMapping, filters.genres]);

  const steamUserTagsFilterItems = useMemo(() => {
    if (!steamUserTags[language]) return [];

    return Object.entries(steamUserTags[language])
      .sort(([keyA], [keyB]) => keyA.localeCompare(keyB))
      .map(([key, value]) => ({
        label: key,
        value: value,
        checked: filters.tags.includes(value),
      }));
  }, [steamUserTags, filters.tags, language]);

  const classicsPlatforms = useMemo(
    () => filters.platforms ?? [],
    [filters.platforms]
  );

  const classicsFilterSections = useMemo(() => {
    return [
      {
        title: t("platforms"),
        key: "platforms" as const,
        items: launchboxFilters.platforms.map((platform) => ({
          label: platform.name,
          value: platform.key,
          checked: classicsPlatforms.includes(platform.key),
          group: getClassicsPlatformGroup(platform.name),
        })),
      },
      {
        title: t("genres"),
        key: "genres" as const,
        items: launchboxFilters.genres.map((genre) => ({
          label: genre,
          value: genre,
          checked: filters.genres.includes(genre),
        })),
      },
      {
        title: t("developers"),
        key: "developers" as const,
        items: launchboxFilters.developers.map((developer) => ({
          label: developer,
          value: developer,
          checked: filters.developers.includes(developer),
        })),
      },
      {
        title: t("publishers"),
        key: "publishers" as const,
        items: launchboxFilters.publishers.map((publisher) => ({
          label: decodeHTML(publisher),
          value: publisher,
          checked: filters.publishers.includes(publisher),
        })),
      },
      {
        title: t("download_sources"),
        key: "downloadSourceFingerprints" as const,
        items: downloadSources
          .filter((source) => source.fingerprint)
          .map((source) => ({
            label: source.name,
            value: source.fingerprint!,
            checked: filters.downloadSourceFingerprints.includes(
              source.fingerprint!
            ),
          })),
      },
    ];
  }, [
    launchboxFilters,
    filters.genres,
    filters.developers,
    filters.publishers,
    filters.downloadSourceFingerprints,
    downloadSources,
    classicsPlatforms,
    t,
  ]);

  const classicsGroupedFilters = useMemo(() => {
    return [
      ...classicsPlatforms.map((platform) => ({
        label:
          launchboxFilters.platforms.find((p) => p.key === platform)?.name ??
          platform,
        filterType: t("platforms"),
        orbColor: filterCategoryColors.platforms,
        key: "platforms",
        value: platform,
      })),
      ...filters.genres.map((genre) => ({
        label: genre,
        filterType: t("genres"),
        orbColor: filterCategoryColors.genres,
        key: "genres",
        value: genre,
      })),
      ...filters.developers.map((developer) => ({
        label: developer,
        filterType: t("developers"),
        orbColor: filterCategoryColors.developers,
        key: "developers",
        value: developer,
      })),
      ...filters.publishers.map((publisher) => ({
        label: decodeHTML(publisher),
        filterType: t("publishers"),
        orbColor: filterCategoryColors.publishers,
        key: "publishers",
        value: publisher,
      })),
      ...filters.downloadSourceFingerprints.map((fingerprint) => ({
        label:
          downloadSources.find((source) => source.fingerprint === fingerprint)
            ?.name ?? fingerprint,
        filterType: t("download_sources"),
        orbColor: filterCategoryColors.downloadSourceFingerprints,
        key: "downloadSourceFingerprints",
        value: fingerprint,
      })),
    ];
  }, [
    classicsPlatforms,
    filters.genres,
    filters.developers,
    filters.publishers,
    filters.downloadSourceFingerprints,
    downloadSources,
    launchboxFilters.platforms,
    t,
  ]);

  const groupedFilters = useMemo(() => {
    return [
      ...STORE_LISTS.filter(([value]) => value === filters.list).map(
        ([value, label]) => ({
          label: t(label),
          filterType: t("store_list"),
          orbColor: filterCategoryColors.list,
          key: "list",
          value,
        })
      ),
      ...PC_SPECS.filter((level) => level === filters.pcSpecs).map((level) => ({
        label: t(`pc_specs_${level}`),
        filterType: t("pc_specs"),
        orbColor: filterCategoryColors.pcSpecs,
        key: "pcSpecs",
        value: level,
      })),
      ...filters.genres.map((genre) => ({
        label:
          Object.keys(steamGenresMapping).find(
            (key) => steamGenresMapping[key] === genre
          ) ?? genre,
        filterType: t("genres"),
        orbColor: filterCategoryColors.genres,
        key: "genres",
        value: genre,
      })),

      ...filters.tags.map((tag) => {
        const tagsForLanguage = steamUserTags[language] ?? {};
        return {
          label:
            Object.keys(tagsForLanguage).find(
              (key) => tagsForLanguage[key] === tag
            ) ?? String(tag),
          filterType: t("tags"),
          orbColor: filterCategoryColors.tags,
          key: "tags",
          value: tag,
        };
      }),

      ...filters.developers.map((developer) => ({
        label: developer,
        filterType: t("developers"),
        orbColor: filterCategoryColors.developers,
        key: "developers",
        value: developer,
      })),

      ...filters.publishers.map((publisher) => ({
        label: decodeHTML(publisher),
        filterType: t("publishers"),
        orbColor: filterCategoryColors.publishers,
        key: "publishers",
        value: publisher,
      })),

      ...(filters.deckCompatibility.length
        ? [
            {
              label: t("steam_deck_compatible"),
              filterType: t("steam_deck_minimum"),
              orbColor: filterCategoryColors.deckCompatibility,
              key: "deckCompatibility",
              value: "threshold",
            },
          ]
        : []),
    ];
  }, [filters, steamUserTags, steamGenresMapping, language, t]);

  const filterSections = useMemo(() => {
    return [
      {
        title: t("store_list"),
        items: STORE_LISTS.map(([value, label]) => ({
          label: t(label),
          value,
          checked: filters.list === value,
        })),
        key: "list" as const,
      },
      {
        title: t("pc_specs"),
        items: PC_SPECS.map((level) => ({
          label: t(`pc_specs_${level}`),
          value: level,
          checked: filters.pcSpecs === level,
        })),
        key: "pcSpecs" as const,
      },
      {
        title: t("genres"),
        items: steamGenresFilterItems,
        key: "genres" as const,
      },
      {
        title: t("tags"),
        items: steamUserTagsFilterItems,
        key: "tags" as const,
      },
      {
        title: t("steam_deck_minimum"),
        items: [
          {
            label: t("steam_deck_compatible"),
            value: "compatible",
            checked: filters.deckCompatibility.length > 0,
          },
        ],
        key: "deckCompatibility" as const,
      },
      {
        title: t("developers"),
        items: [...steamDevelopers].sort(byName).map((developer) => ({
          label: developer,
          value: developer,
          checked: filters.developers.includes(developer),
        })),
        key: "developers" as const,
      },
      {
        title: t("publishers"),
        items: [...steamPublishers].sort(byName).map((publisher) => ({
          label: decodeHTML(publisher),
          value: publisher,
          checked: filters.publishers.includes(publisher),
        })),
        key: "publishers" as const,
      },
    ];
  }, [
    filters.deckCompatibility,
    filters.developers,
    filters.list,
    filters.pcSpecs,
    filters.publishers,
    steamDevelopers,
    steamGenresFilterItems,
    steamPublishers,
    steamUserTagsFilterItems,
    t,
  ]);

  const activeGroupedFilters =
    mode === "classics" ? classicsGroupedFilters : groupedFilters;
  const selectedFiltersCount = activeGroupedFilters.length;

  const sortOptions = useMemo(
    () =>
      // Steam sorts each of these one way only.
      (mode === "classics" ? CLASSICS_SORTS : STEAM_SORTS).map(
        ([value, label]) => ({ key: value, value, label: t(label) })
      ),
    [mode, t]
  );

  const selectedSortValue = `${filters.sortBy}:${filters.sortOrder}`;

  const selectSteamFilter = (
    key: (typeof filterSections)[number]["key"],
    value: string | number
  ) => {
    if (key === "deckCompatibility") {
      dispatch(
        setFilters({
          deckCompatibility: filters.deckCompatibility.length
            ? []
            : DECK_COMPATIBLE,
        })
      );
      return;
    }

    // One at a time; picking the active one turns it off.
    if (key === "list" || key === "pcSpecs") {
      dispatch(
        setFilters({ [key]: filters[key] === value ? undefined : value })
      );
      return;
    }

    const current = filters[key] as (string | number)[];
    let next = [...current, value];
    if (current.includes(value)) {
      next = current.filter((item) => item !== value);
    } else if (key === "developers" || key === "publishers") {
      // Steam searches one developer and one publisher at a time.
      next = [value];
    }
    dispatch(setFilters({ [key]: next }));
  };

  // Lives at the bottom of Home's store front; the page container scrolls, not this.
  return (
    <section id={STORE_BROWSE_ID} className="catalogue" ref={cataloguePageRef}>
      <ClassicsOnboardingModal
        visible={showClassicsOnboarding}
        onClose={() => setShowClassicsOnboarding(false)}
      />
      <div className="catalogue__header">
        <div
          className="catalogue__filter-bar"
          role="toolbar"
          aria-label={t("active_filters")}
        >
          <CatalogueModeToggle />

          <div className="catalogue__filters">
            {mode === "modern" &&
              filterSections.map((section) => (
                <FilterSection
                  key={section.key}
                  title={section.title}
                  icon={
                    FILTER_ICONS[section.key] ?? PHONE_FILTER_ICONS[section.key]
                  }
                  onClear={() =>
                    dispatch(
                      setFilters({
                        [section.key]: clearAllCategoryFilters[section.key],
                      })
                    )
                  }
                  color={filterCategoryColors[section.key]}
                  onSelect={(value) => selectSteamFilter(section.key, value)}
                  items={section.items}
                />
              ))}

            {mode === "classics" &&
              classicsFilterSections.map((section) => {
                const currentValues =
                  section.key === "platforms"
                    ? classicsPlatforms
                    : (filters[section.key] as string[]);

                return (
                  <FilterSection
                    key={section.key}
                    title={section.title}
                    icon={PHONE_FILTER_ICONS[section.key]}
                    onClear={() => dispatch(setFilters({ [section.key]: [] }))}
                    color={filterCategoryColors[section.key]}
                    onSelect={(value) => {
                      const stringValue = String(value);
                      const next = currentValues.includes(stringValue)
                        ? currentValues.filter((item) => item !== stringValue)
                        : [...currentValues, stringValue];

                      dispatch(setFilters({ [section.key]: next }));
                    }}
                    items={section.items}
                    groups={
                      section.key === "platforms"
                        ? classicsPlatformGroups
                        : undefined
                    }
                  />
                );
              })}

            <FilterPopover
              title={
                sortOptions.find((option) => option.value === selectedSortValue)
                  ?.label ?? t("sort_by")
              }
              icon={PHONE_FILTER_ICONS.sort}
              className="catalogue__sort"
              popClassName="catalogue__sort-pop"
            >
              <div className="catalogue__sort-list">
                {sortOptions.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    aria-pressed={option.value === selectedSortValue}
                    onClick={(event) => {
                      const [sortBy, sortOrder] = option.value.split(":") as [
                        CatalogueSearchPayload["sortBy"],
                        CatalogueSearchPayload["sortOrder"],
                      ];

                      dispatch(setFilters({ sortBy, sortOrder }));
                      event.currentTarget
                        .closest<HTMLElement>("[popover]")
                        ?.hidePopover();
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </FilterPopover>
          </div>

          <span className="catalogue__result-count">
            {pcCheck
              ? // Steam only counts the whole list, not the games this PC runs.
                t("pc_specs_count", {
                  resultCount: formatNumber(results.length),
                })
              : t("result_count", {
                  // Bundled games sit in front of the search results on page 1; count them too.
                  resultCount: formatNumber(
                    itemsCount + visibleResults.length - results.length
                  ),
                })}
          </span>
        </div>

        {pcCheck && (
          <p className="catalogue__pc-check">
            {t("pc_specs_checked", {
              parts: [
                pcCheck.gpu,
                pcCheck.cpu,
                t("pc_specs_ram", { size: pcCheck.ramGb }),
              ]
                .filter(Boolean)
                .join(", "),
            })}
            {pcCheck.unchecked > 0 && (
              <span>
                {" "}
                {t("pc_specs_unchecked", { count: pcCheck.unchecked })}
              </span>
            )}
          </p>
        )}

        {selectedFiltersCount > 0 && (
          <div className="catalogue__pills-row">
            <span className="catalogue__active-filters-label">
              {t("filtering_by")}
            </span>

            <div className="catalogue__filters-wrapper">
              <ul className="catalogue__filters-list">
                {activeGroupedFilters.map((filter) => (
                  <li key={`${filter.key}-${filter.value}`}>
                    <FilterItem
                      filter={filter.label ?? ""}
                      filterType={filter.filterType}
                      orbColor={filter.orbColor}
                      onRemove={() => {
                        if (
                          filter.value === "threshold" ||
                          filter.key === "list" ||
                          filter.key === "pcSpecs"
                        ) {
                          dispatch(
                            setFilters({
                              [filter.key]: clearAllCategoryFilters[filter.key],
                            })
                          );
                          return;
                        }

                        const currentValues =
                          (filters[filter.key] as
                            | (string | number)[]
                            | undefined) ?? [];

                        dispatch(
                          setFilters({
                            [filter.key]: currentValues.filter(
                              (item) => item !== filter.value
                            ),
                          })
                        );
                      }}
                    />
                  </li>
                ))}
              </ul>
            </div>

            <Button
              type="button"
              theme="outline"
              className="catalogue__clear-all-button"
              onClick={() => dispatch(setFilters(clearAllCategoryFilters))}
            >
              {t("clear_all")}
            </Button>
          </div>
        )}
      </div>

      <div className="catalogue__content">
        <div
          ref={gamesGridRef}
          className={cn("catalogue__games-container", {
            "catalogue__games-container--classics": mode === "classics",
            "catalogue__games-container--fetching":
              isFetching && !showSkeleton && page === 1,
          })}
        >
          {showSkeleton ? (
            <SkeletonTheme baseColor="#0c0c0c" highlightColor="#444">
              {Array.from({ length: PAGE_SIZE }).map((_, i) =>
                mode === "classics" ? (
                  <GameItemClassicsSkeleton key={i} />
                ) : (
                  <GameItemSkeleton key={i} />
                )
              )}
            </SkeletonTheme>
          ) : mode === "classics" ? (
            results.map((game) => (
              <GameItemClassics key={game.id} game={game} />
            ))
          ) : (
            visibleResults.map((game) => (
              <GameItem
                key={game.id}
                game={game}
                wide={wideCards.has(game.id)}
              />
            ))
          )}

          <div className="catalogue__more" role="status">
            {loadFailed && (
              <>
                <span>{t("load_failed")}</span>
                <Button
                  theme="outline"
                  onClick={() => setAttempt((count) => count + 1)}
                >
                  {t("retry")}
                </Button>
              </>
            )}
            {isFetching && page > 1 && (
              <>
                <LoaderCircle
                  className="catalogue__more-spinner"
                  size={20}
                  aria-hidden
                />
                <span>{t("loading_more")}</span>
              </>
            )}
            {!isFetching && !loadFailed && pausedOnEmpty && (
              <Button
                theme="outline"
                onClick={() => {
                  setEmptyPages(0);
                  loadNextPage();
                }}
              >
                {t("keep_looking")}
              </Button>
            )}
            {!isFetching && !loadFailed && !hasMore && (
              <span>
                {t(visibleResults.length > 0 ? "all_shown" : "none_found")}
              </span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
