import { iconImage } from "@shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { tintFor } from "@renderer/pages/library/library-game-row";
import { useTranslation } from "react-i18next";
import {
  AlertIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  GrabberIcon,
  CheckCircleIcon,
  CircleSlashIcon,
  DownloadIcon,
  FileDirectoryIcon,
  InfoIcon,
  KebabHorizontalIcon,
  LinkExternalIcon,
  PlayIcon,
  PlusIcon,
  StopIcon,
  SearchIcon,
  SyncIcon,
  TrashIcon,
  XIcon,
} from "@primer/octicons-react";
import type {
  GameShop,
  InstalledMod,
  LibraryGame,
  ModDetails,
  ModHealthIssue,
  ModOverview,
  ModSearchResponse,
  ModSearchResult,
  ModSort,
} from "@types";
import {
  Button,
  ConfirmationModal,
  SelectField,
  TextField,
} from "@renderer/components";
import { DropdownMenu } from "@renderer/components/dropdown-menu/dropdown-menu";
import { useToast } from "@renderer/hooks";
import { useGameActions } from "@renderer/components/game-context-menu/use-game-actions";
import { logger } from "@renderer/logger";
import Skeleton from "react-loading-skeleton";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import "./mods-panel.scss";

export interface ModsPanelProps {
  shop: GameShop;
  objectId: string;
  title: string;
  /** The game's library hero art, shown behind the top bar. */
  hero: string | null;
  /** The library game, for the Play button. */
  game: LibraryGame;
}

/** A Nexus "Mod Manager Download" in progress (`on-nexus-download`). */
interface NexusTask {
  name: string;
  stage:
    | "download"
    | "extract"
    | "choose"
    | "apply"
    | "redmod"
    | "idle"
    | "done"
    | "error";
  progress: number;
  message: string | null;
}

const SEARCH_DELAY_MS = 300;
const PAGE_SIZE = 60;
const NEW_PROFILE = "__new__";
const SORTS: ModSort[] = [
  "relevance",
  "downloads",
  "rating",
  "updated",
  "created",
  "name",
];
const VISIBLE_CATEGORIES = 14;

// Last answers kept for the session, keyed `${shop}:${objectId}`: going back to a game shows its
// mods at once while they are checked again.
const overviewCache = new Map<string, ModOverview>();
const searchCache = new Map<string, ModSearchResponse>();

const isNexusUrl = (url: string) => {
  try {
    const host = new URL(url).hostname;
    return host === "nexusmods.com" || host.endsWith(".nexusmods.com");
  } catch {
    return false;
  }
};

/** Nexus pages open in Chimaera's own Nexus window (it catches Mod Manager downloads); the rest in the browser. */
const openLink = (url: string) => {
  if (isNexusUrl(url)) {
    window.electron.openNexusPage(url).catch((error) => {
      logger.error("Nexus window failed", error);
      window.electron.openExternal(url);
    });
  } else {
    window.electron.openExternal(url);
  }
};

export const compact = (count: number) =>
  new Intl.NumberFormat(undefined, { notation: "compact" }).format(count);

const shortDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString() : "";

const pretty = (name: string | null | undefined, fallback: string) =>
  (name ?? fallback).replaceAll("_", " ");

interface HeroLayer {
  url: string;
  id: number;
  shown: boolean;
}

/** Cross-fades the bar's game art: a new image fades in over the old once it has loaded. */
export function HeroBackdrop({ url }: Readonly<{ url: string | null }>) {
  const [layers, setLayers] = useState<HeroLayer[]>([]);
  const nextId = useRef(0);

  useEffect(() => {
    setLayers((list) => {
      if (!url) return list.map((l) => ({ ...l, shown: false }));
      if (list.at(-1)?.url === url) return list;
      return [...list.slice(-1), { url, id: ++nextId.current, shown: false }];
    });
  }, [url]);

  const show = (id: number) =>
    setLayers((list) =>
      list.map((l) => (l.id === id ? { ...l, shown: true } : l))
    );
  // Once the newest is fully in, the ones under it are not needed.
  const settle = (id: number) =>
    setLayers((list) =>
      list.at(-1)?.id === id ? list.filter((l) => l.id === id) : list
    );

  return (
    <div className="mods-panel__hero" aria-hidden="true">
      {layers.map((layer) => (
        <img
          key={layer.id}
          src={iconImage(layer.url, 400)}
          alt=""
          className={`mods-panel__hero-image ${layer.shown ? "mods-panel__hero-image--shown" : ""}`}
          onLoad={() => show(layer.id)}
          onTransitionEnd={() => settle(layer.id)}
        />
      ))}
    </div>
  );
}

export function ModsPanel({
  shop,
  objectId,
  title,
  hero,
  game,
}: Readonly<ModsPanelProps>) {
  const { t } = useTranslation("mods");
  const { showErrorToast, showSuccessToast } = useToast();
  const { canPlay, isGameRunning, handlePlayGame, handleCloseGame } =
    useGameActions(game);
  const cacheKey = `${shop}:${objectId}`;
  const [overview, setOverview] = useState<ModOverview | null>(
    () => overviewCache.get(cacheKey) ?? null
  );
  const [nexusTask, setNexusTask] = useState<NexusTask | null>(null);

  // A download caught in the Nexus window installs in the background; follow it and refresh.
  useEffect(() => {
    const offChanged = window.electron.onModsChanged((changed) => {
      if (changed.shop !== shop || changed.objectId !== objectId) return;
      window.electron
        .getModOverview(shop, objectId)
        .then(setOverview)
        .catch((error) => logger.warn("Mod overview refresh failed", error));
    });
    const offDownload = window.electron.onNexusDownload((task) => {
      // Done and error toasts are app-wide (app.tsx): links can arrive from the browser.
      setNexusTask(
        ["done", "error", "idle"].includes(task.stage) ? null : task
      );
    });
    return () => {
      offChanged();
      offDownload();
    };
  }, [shop, objectId]);
  const [busy, setBusy] = useState<string | null>(null);
  // Installs run side by side, so they are tracked apart from `busy` and do not lock the panel.
  const [installing, setInstalling] = useState<string[]>([]);
  const [newProfile, setNewProfile] = useState<string | null>(null);
  const [view, setView] = useState<"installed" | "browse" | "health">(
    "installed"
  );
  const [health, setHealth] = useState<ModHealthIssue[] | null>(null);

  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ModSort>("relevance");
  const [categories, setCategories] = useState<string[]>([]);
  const [allCategories, setAllCategories] = useState(false);
  const [search, setSearch] = useState<ModSearchResponse | null>(
    () => searchCache.get(cacheKey) ?? null
  );
  const [searching, setSearching] = useState(false);

  const [selected, setSelected] = useState<string | null>(null);
  // The mod waiting for the remove confirmation.
  const [removing, setRemoving] = useState<string | null>(null);
  // Drag to reorder: the row being dragged and the full-list index it would drop at.
  const [dragged, setDragged] = useState<{ id: string; from: number } | null>(
    null
  );
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [details, setDetails] = useState<ModDetails | null>(null);
  const readmeRef = useRef<HTMLDivElement>(null);

  // Re-checked after every change to the mod list (overview is replaced on each action).
  useEffect(() => {
    if (!overview) return;
    let current = true;
    window.electron
      .getModHealth(shop, objectId)
      .then((issues) => current && setHealth(issues))
      .catch((error) => logger.error("Mod health check failed", error));
    return () => {
      current = false;
    };
  }, [overview, shop, objectId]);

  const importNexusApp = async () => {
    setBusy("nexus_app");
    try {
      const result = await window.electron.importNexusAppMods(shop, objectId);
      setOverview(result);
      showSuccessToast(
        t("nexus_app_imported", { count: result.mods.length }),
        result.importSkipped?.length
          ? t("nexus_app_skipped", { names: result.importSkipped.join(", ") })
          : undefined
      );
    } catch (error) {
      logger.error("Nexus app import failed", error);
      showErrorToast(t("action_failed"), String(error));
    } finally {
      setBusy(null);
    }
  };

  const pendingRef = useRef(false);
  pendingRef.current = overview?.indexPending ?? false;

  const run = useCallback(
    async (action: string, call: () => Promise<ModOverview>) => {
      setBusy(action);
      try {
        setOverview(await call());
      } catch (error) {
        logger.error("Mod action failed", action, error);
        showErrorToast(t("action_failed"), String(error));
      } finally {
        setBusy(null);
      }
    },
    [showErrorToast, t]
  );

  useEffect(() => {
    if (overview) overviewCache.set(cacheKey, overview);
  }, [overview, cacheKey]);

  useEffect(() => {
    let cancelled = false;
    const shown = overviewCache.get(cacheKey) ?? null;
    window.electron
      .getModOverview(shop, objectId)
      .then((loaded) => {
        if (cancelled) return;
        // An action taken on the cached list meanwhile has the newer answer.
        setOverview((current) => (current === shown ? loaded : current));
      })
      .catch((error) => {
        logger.error("Mod overview failed", error);
        if (!cancelled) showErrorToast(t("action_failed"), String(error));
      });
    return () => {
      cancelled = true;
    };
  }, [shop, objectId, cacheKey, showErrorToast, t]);

  // Bumped per new search, so a late "next page" from an older search is dropped.
  const searchId = useRef(0);
  const loadingMore = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const id = ++searchId.current;
    setSearching(true);
    const timer = setTimeout(
      () => {
        window.electron
          .searchMods(shop, objectId, {
            query,
            sort,
            categories,
            deprecated: false,
            offset: 0,
            limit: PAGE_SIZE,
          })
          .then((response) => {
            if (cancelled || id !== searchId.current) return;
            setSearch(response);
            if (!query && sort === "relevance" && categories.length === 0) {
              searchCache.set(cacheKey, response);
            }
            // The search downloaded the list the overview was missing; refresh update info quietly.
            if (pendingRef.current) {
              pendingRef.current = false;
              window.electron
                .getModOverview(shop, objectId)
                .then(setOverview)
                .catch((error) =>
                  logger.warn("Mod overview refresh failed", error)
                );
            }
          })
          .catch((error) => logger.warn("Mod search failed", error))
          .finally(() => {
            if (!cancelled) setSearching(false);
          });
        // Only typing needs the debounce; opening a game or changing a filter searches at once.
      },
      query ? SEARCH_DELAY_MS : 0
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [shop, objectId, cacheKey, query, sort, categories]);

  // Next page, appended when the end of the results scrolls into view.
  const loadMore = useCallback(() => {
    if (!search || loadingMore.current) return;
    if (search.results.length >= search.total) return;
    loadingMore.current = true;
    const id = searchId.current;
    window.electron
      .searchMods(shop, objectId, {
        query,
        sort,
        categories,
        deprecated: false,
        offset: search.results.length,
        limit: PAGE_SIZE,
      })
      .then((page) => {
        if (id !== searchId.current) return;
        setSearch((current) =>
          current
            ? { ...page, results: [...current.results, ...page.results] }
            : page
        );
      })
      .catch((error) => logger.warn("Mod search page failed", error))
      .finally(() => {
        loadingMore.current = false;
      });
  }, [search, shop, objectId, query, sort, categories]);

  const sentinelRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    // Starts loading a little before the bottom, so scrolling rarely waits.
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) loadMore();
      },
      // The list scrolls, not the window, so it is the root the margin applies to.
      { root: node.parentElement, rootMargin: "0px 0px 400px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
    // The sentinel only exists in the Browse view.
  }, [loadMore, view]);

  useEffect(() => {
    // Kept when only the mod list changed, so the open description does not blink.
    setDetails((shown) => (shown?.fullName === selected ? shown : null));
    if (!selected) return;
    let cancelled = false;
    window.electron
      .getModDetails(shop, objectId, selected)
      .then((d) => {
        if (!cancelled) setDetails(d);
      })
      .catch((error) => {
        logger.warn("Mod details failed", error);
        if (!cancelled) setSelected(null);
      });
    return () => {
      cancelled = true;
    };
  }, [shop, objectId, selected, overview?.mods]);

  // README links open in the browser, never inside the app window.
  useEffect(() => {
    const node = readmeRef.current;
    if (!node) return;
    const onClick = (event: MouseEvent) => {
      const link = (event.target as HTMLElement).closest("a");
      if (!link) return;
      event.preventDefault();
      if (link.href.startsWith("http")) openLink(link.href);
    };
    node.addEventListener("click", onClick);
    return () => node.removeEventListener("click", onClick);
  }, [details]);

  if (!overview) {
    return (
      <div className="mods-panel">
        <div className="mods-panel__card mods-panel__bar" aria-hidden="true">
          <span className="skeleton mods-panel__badge" />
          <h2 className="mods-panel__game-title">{title}</h2>
          <div className="mods-panel__bar-actions">
            <Skeleton width={150} height={36} borderRadius={12} />
            <Skeleton width={110} height={36} borderRadius={12} />
          </div>
        </div>
        <div className="mods-panel__body">
          <div className="mods-panel__card mods-panel__main">
            <div className="mods-panel__tabs" aria-hidden="true">
              <Skeleton width={260} height={36} borderRadius={999} />
            </div>
            <SkeletonRows label={t("loading")} />
          </div>
          <div className="mods-panel__card mods-panel__details">
            <h3 className="mods-panel__title">{t("details_title")}</h3>
            <p className="mods-panel__hint">{t("details_empty")}</p>
          </div>
        </div>
      </div>
    );
  }

  const mods = overview.mods;
  const updates = mods.filter((m) => m.hasUpdate);
  const disabled = busy !== null;
  const installedIds = new Set(mods.map((m) => m.id.toLowerCase()));

  const statusText = {
    chimaera: t("status_chimaera"),
    disabled: t("status_disabled"),
    other: t("status_other"),
    none: t("status_none"),
  }[overview.status];
  const statusHint = {
    chimaera: t("status_chimaera_hint"),
    disabled: t("status_disabled_hint"),
    other: t("status_other_hint"),
    none: t("status_none_hint"),
  }[overview.status];

  const nameOf = (id: string) =>
    pretty(
      mods.find((m) => m.id === id)?.name,
      id.split("-").slice(1).join("-")
    );

  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matchesQuery = (mod: InstalledMod) => {
    const text =
      `${mod.name ?? mod.id} ${mod.owner ?? ""} ${mod.description ?? ""}`
        .toLowerCase()
        .replaceAll("_", " ");
    return terms.every((term) => text.includes(term));
  };

  const toggleCategory = (name: string) =>
    setCategories((list) =>
      list.includes(name) ? list.filter((c) => c !== name) : [...list, name]
    );

  const submitProfile = () => {
    const name = newProfile?.trim();
    if (!name) return;
    setNewProfile(null);
    run("profile", () =>
      window.electron.switchModProfile(shop, objectId, name)
    );
  };

  const install = async (id: string) => {
    setInstalling((ids) => [...ids, id]);
    try {
      setOverview(await window.electron.installMod(shop, objectId, id));
    } catch (error) {
      logger.error("Mod action failed", "install", error);
      showErrorToast(t("action_failed"), String(error));
    } finally {
      setInstalling((ids) => ids.filter((other) => other !== id));
    }
  };
  const remove = (id: string) =>
    run("remove", () => window.electron.removeMod(shop, objectId, id));

  const rowClass = (id: string, extra = "") =>
    `mods-panel__row ${selected === id ? "mods-panel__row--selected" : ""} ${extra}`;

  const endDrag = () => {
    setDragged(null);
    setDropAt(null);
  };

  const dropClass = (index: number) => {
    if (!dragged || dropAt !== index || dragged.from === index) return "";
    // Moving down lands below the target row, moving up lands above it.
    return dragged.from < index
      ? "mods-panel__row--drop-below"
      : "mods-panel__row--drop-above";
  };

  const renderMod = (mod: InstalledMod, index: number) => (
    <li
      key={mod.id}
      className={rowClass(
        mod.id,
        `${mod.enabled ? "" : "mods-panel__row--off"} ${dragged?.id === mod.id ? "mods-panel__row--dragging" : ""} ${dropClass(index)}`
      )}
      draggable={!disabled}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", mod.id);
        setDragged({ id: mod.id, from: index });
      }}
      onDragOver={(event) => {
        if (!dragged) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        if (dropAt !== index) setDropAt(index);
      }}
      onDrop={(event) => {
        event.preventDefault();
        const moving = dragged;
        endDrag();
        if (!moving || moving.from === index) return;
        run("move", () =>
          window.electron.moveMod(shop, objectId, moving.id, index)
        );
      }}
      onDragEnd={endDrag}
    >
      <span className="mods-panel__grip" aria-hidden="true">
        <GrabberIcon />
      </span>
      <button
        type="button"
        className="mods-panel__select"
        aria-pressed={selected === mod.id}
        onClick={() => setSelected(selected === mod.id ? null : mod.id)}
      >
        {mod.icon ? (
          <img
            className="mods-panel__icon"
            src={iconImage(mod.icon, 40)}
            alt=""
            loading="lazy"
            decoding="async"
          />
        ) : (
          <span className="mods-panel__icon" aria-hidden="true" />
        )}
        <span className="mods-panel__text">
          <span className="mods-panel__name">
            {pretty(mod.name, mod.id)}
            {mod.isLoader && (
              <span className="mods-panel__chip">{t("loader")}</span>
            )}
          </span>
          <span className="mods-panel__meta">
            {mod.owner && <span>{t("by", { owner: mod.owner })}</span>}
            {/* Mods found in the game folder have no known version. */}
            {!mod.id.startsWith("local-") && <span>v{mod.version}</span>}
            {mod.hasUpdate && (
              <span className="mods-panel__update">
                {" "}
                <SyncIcon size={12} />{" "}
                {t("update_to", { version: mod.latestVersion })}
              </span>
            )}
          </span>
          {mod.conflicts.length > 0 && (
            <span className="mods-panel__conflict">
              <AlertIcon size={12} />
              {t("conflicts_with", {
                mods: mod.conflicts.map(nameOf).join(", "),
              })}
            </span>
          )}
        </span>
      </button>
      <div className="mods-panel__row-actions">
        {mod.hasUpdate && (
          <Button
            theme="outline"
            disabled={disabled}
            onClick={() =>
              run("update", () =>
                window.electron.updateMods(shop, objectId, [mod.id])
              )
            }
          >
            {t("update")}
          </Button>
        )}
        <button
          type="button"
          className="mods-panel__icon-button"
          aria-label={t("move_up")}
          title={t("move_up")}
          disabled={disabled || index === 0}
          onClick={() =>
            run("move", () =>
              window.electron.moveMod(shop, objectId, mod.id, index - 1)
            )
          }
        >
          <ArrowUpIcon />
        </button>
        <button
          type="button"
          className="mods-panel__icon-button"
          aria-label={t("move_down")}
          title={t("move_down")}
          disabled={disabled || index === mods.length - 1}
          onClick={() =>
            run("move", () =>
              window.electron.moveMod(shop, objectId, mod.id, index + 1)
            )
          }
        >
          <ArrowDownIcon />
        </button>
        <button
          type="button"
          role="switch"
          className="mods-panel__switch"
          aria-checked={mod.enabled}
          aria-label={`${t("enabled")}: ${pretty(mod.name, mod.id)}`}
          disabled={disabled}
          onClick={() =>
            run("toggle", () =>
              window.electron.setModEnabled(
                shop,
                objectId,
                mod.id,
                !mod.enabled
              )
            )
          }
        >
          <span className="mods-panel__switch-knob" />
        </button>
        <button
          type="button"
          className="mods-panel__icon-button"
          aria-label={t("remove")}
          title={t("remove")}
          disabled={disabled}
          onClick={() => setRemoving(mod.id)}
        >
          <TrashIcon />
        </button>
      </div>
    </li>
  );

  const shownCategories = allCategories
    ? (search?.categories ?? [])
    : (search?.categories ?? []).slice(0, VISIBLE_CATEGORIES);

  const renderDetails = () => {
    const own = mods.find((m) => m.id === selected);
    // What the list already knows shows at once; the description follows from the network.
    const head: (Partial<ModSearchResult> & { fullName: string }) | null =
      details ??
      search?.results.find((r) => r.fullName === selected) ??
      (own
        ? {
            fullName: own.id,
            name: own.name ?? undefined,
            owner: own.owner ?? undefined,
            description: own.description ?? undefined,
            icon: own.icon ?? undefined,
            url: own.url ?? undefined,
            version: own.version,
          }
        : null);
    if (!head) {
      return (
        <SkeletonRows
          label={t("details_loading")}
          count={1}
          iconSize={64}
          iconRadius={12}
        />
      );
    }
    const { url } = head;
    const isInstalled = installedIds.has(head.fullName.toLowerCase());
    return (
      <>
        <div className="mods-panel__details-head">
          {head.icon && (
            <img
              className="mods-panel__details-icon"
              src={iconImage(head.icon, 64)}
              alt=""
            />
          )}
          <div className="mods-panel__text">
            <h3 className="mods-panel__details-name">
              {pretty(head.name, head.fullName)}
            </h3>
            <span className="mods-panel__meta">
              {head.owner && <span>{t("by", { owner: head.owner })}</span>}
              {!head.fullName.startsWith("local-") && (
                <span>
                  v{details?.installedVersion ?? own?.version ?? head.version}
                </span>
              )}
            </span>
          </div>
          <button
            type="button"
            className="mods-panel__icon-button"
            aria-label={t("close_details")}
            title={t("close_details")}
            onClick={() => setSelected(null)}
          >
            <XIcon />
          </button>
        </div>

        <p className="mods-panel__details-summary">{head.description}</p>

        {head.downloads !== undefined && (
          <div className="mods-panel__stats">
            <span>
              <DownloadIcon size={12} />{" "}
              {t("downloads", { amount: compact(head.downloads) })}
            </span>
            <span>{t("rating", { count: head.rating ?? 0 })}</span>
            {head.updated && (
              <span>{t("updated_on", { date: shortDate(head.updated) })}</span>
            )}
            {head.deprecated && (
              <span className="mods-panel__conflict">
                <AlertIcon size={12} /> {t("deprecated")}
              </span>
            )}
          </div>
        )}

        {!!head.categories?.length && (
          <div className="mods-panel__chips">
            {head.categories.map((c) => (
              <span key={c} className="mods-panel__chip">
                {c}
              </span>
            ))}
          </div>
        )}

        <div className="mods-panel__details-actions">
          {isInstalled ? (
            <Button
              theme="outline"
              disabled={disabled}
              onClick={() => setRemoving(head.fullName)}
            >
              <TrashIcon /> {t("remove")}
            </Button>
          ) : (
            <Button
              disabled={disabled || installing.includes(head.fullName)}
              onClick={() => install(head.fullName)}
            >
              <DownloadIcon />{" "}
              {installing.includes(head.fullName)
                ? t("installing")
                : t("install")}
            </Button>
          )}
          {url && (
            <Button theme="dark" onClick={() => openLink(url)}>
              <LinkExternalIcon />{" "}
              {isNexusUrl(url) ? t("open_nexus") : t("open_thunderstore")}
            </Button>
          )}
        </div>

        {head.dependencies && (
          <details className="mods-panel__deps">
            <summary>
              {t("dependencies")} ({head.dependencies?.length ?? 0})
            </summary>
            {head.dependencies?.length ? (
              <ul>
                {head.dependencies.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            ) : (
              <p className="mods-panel__hint">{t("no_dependencies")}</p>
            )}
          </details>
        )}

        {!details ? (
          <div
            className="mods-panel__readme"
            role="status"
            aria-label={t("details_loading")}
          >
            <Skeleton count={5} />
            <Skeleton width="60%" />
          </div>
        ) : details.readme ? (
          <div
            ref={readmeRef}
            className="mods-panel__readme"
            // Rendered and sanitised in Rust (thunderstore::markdown_to_safe_html).
            dangerouslySetInnerHTML={{ __html: details.readme }}
          />
        ) : (
          <p className="mods-panel__hint">{t("readme_unavailable")}</p>
        )}
      </>
    );
  };

  return (
    <div className="mods-panel">
      <section className="mods-panel__card mods-panel__bar">
        <HeroBackdrop url={hero} />
        <span
          className="mods-panel__badge"
          style={{ background: tintFor(title)[0], color: tintFor(title)[1] }}
          aria-hidden="true"
        >
          {game.customIconUrl || game.iconUrl ? (
            <img
              src={iconImage(game.customIconUrl || game.iconUrl!, 64)}
              alt=""
            />
          ) : (
            title.trim().charAt(0).toUpperCase()
          )}
        </span>
        <h2 className="mods-panel__game-title">{title}</h2>
        <div
          className={`mods-panel__status mods-panel__status--${overview.status}`}
          role="status"
          title={statusHint}
        >
          {overview.status === "chimaera" ? (
            <CheckCircleIcon />
          ) : (
            <CircleSlashIcon />
          )}
          <span>{statusText}</span>
        </div>
        {installing.length > 0 && !nexusTask && !busy && (
          <p className="mods-panel__loading-label" aria-live="polite">
            {t("installing_count", { count: installing.length })}
          </p>
        )}
        {(nexusTask ||
          installing.length > 0 ||
          (busy &&
            ["install", "update", "gale", "nexus_app"].includes(busy))) && (
          // Downloads show a bar centred in the title card; the text is for screen readers only.
          <div
            className="mods-panel__loading"
            role="progressbar"
            aria-label={
              nexusTask
                ? t(`nexus_stage_${nexusTask.stage}`, {
                    name: nexusTask.name,
                    percent: Math.round(nexusTask.progress * 100),
                  })
                : busy
                  ? t(`busy_${busy}`)
                  : t("installing_count", { count: installing.length })
            }
            {...(nexusTask?.stage === "download" && {
              "aria-valuemin": 0,
              "aria-valuemax": 100,
              "aria-valuenow": Math.round(nexusTask.progress * 100),
            })}
          >
            <div
              className={`mods-panel__loading-fill ${nexusTask?.stage === "download" ? "" : "mods-panel__loading-fill--busy"}`}
              style={
                nexusTask?.stage === "download"
                  ? { width: `${nexusTask.progress * 100}%` }
                  : undefined
              }
            />
          </div>
        )}

        <div className="mods-panel__bar-actions">
          <div className="mods-panel__profile">
            {newProfile === null ? (
              <SelectField
                label={t("profile")}
                value={overview.profile}
                disabled={disabled}
                options={[
                  ...overview.profiles.map((name) => ({
                    key: name,
                    value: name,
                    label: name,
                  })),
                  {
                    key: NEW_PROFILE,
                    value: NEW_PROFILE,
                    label: t("new_profile"),
                  },
                ]}
                onChange={(event) => {
                  const name = event.target.value;
                  if (name === NEW_PROFILE) return setNewProfile("");
                  run("profile", () =>
                    window.electron.switchModProfile(shop, objectId, name)
                  );
                }}
              />
            ) : (
              <form
                className="mods-panel__new-profile"
                onSubmit={(event) => {
                  event.preventDefault();
                  submitProfile();
                }}
              >
                <TextField
                  label={t("new_profile")}
                  value={newProfile}
                  maxLength={40}
                  onChange={(event) => setNewProfile(event.target.value)}
                />
                <Button
                  type="submit"
                  theme="outline"
                  disabled={!newProfile.trim()}
                >
                  <PlusIcon /> {t("create")}
                </Button>
                <Button theme="dark" onClick={() => setNewProfile(null)}>
                  {t("cancel")}
                </Button>
              </form>
            )}
          </div>
          {isGameRunning ? (
            <Button theme="outline" onClick={handleCloseGame}>
              <StopIcon /> {t("close_game")}
            </Button>
          ) : (
            <Button
              className="mods-panel__play"
              disabled={!canPlay || disabled}
              title={canPlay ? undefined : t("no_game_folder")}
              onClick={handlePlayGame}
            >
              <PlayIcon /> {t("play")}
            </Button>
          )}
          {overview.smapi && !overview.smapi.installed && (
            <Button
              disabled={disabled || !overview.gameFolder}
              title={overview.gameFolder ? undefined : t("no_game_folder")}
              onClick={() =>
                run("smapi", () => window.electron.installSmapi(shop, objectId))
              }
            >
              <DownloadIcon /> {t("install_smapi")}
            </Button>
          )}
          {overview.status === "chimaera" ? (
            <Button
              theme="outline"
              disabled={disabled}
              onClick={() =>
                run("disable", () =>
                  window.electron.disableMods(shop, objectId)
                )
              }
            >
              <CircleSlashIcon /> {t("disable_all")}
            </Button>
          ) : (
            <Button
              disabled={disabled || mods.length === 0 || !overview.gameFolder}
              title={overview.gameFolder ? undefined : t("no_game_folder")}
              onClick={() =>
                run("activate", () =>
                  window.electron.activateMods(shop, objectId)
                )
              }
            >
              <CheckCircleIcon /> {t("activate")}
            </Button>
          )}
          {updates.length > 0 && (
            <Button
              theme="outline"
              disabled={disabled}
              onClick={() =>
                run("update", () =>
                  window.electron.updateMods(shop, objectId, [])
                )
              }
            >
              <SyncIcon /> {t("update_all", { count: updates.length })}
            </Button>
          )}
          <DropdownMenu
            align="end"
            items={[
              {
                icon: <DownloadIcon />,
                label: t("import_nexus_app"),
                show: overview.nexusApp,
                disabled,
                onClick: importNexusApp,
              },
              {
                icon: <DownloadIcon />,
                label: t("import_gale"),
                show: overview.galeProfiles.length > 0,
                disabled,
                onClick: () =>
                  run("gale", () =>
                    window.electron.importGaleMods(shop, objectId)
                  ),
              },
              {
                icon: <FileDirectoryIcon />,
                label: t("open_folder"),
                onClick: () => window.electron.openFolder(overview.profilePath),
              },
            ]}
          >
            <Button theme="dark" aria-label={t("more_actions")}>
              <KebabHorizontalIcon />
            </Button>
          </DropdownMenu>
        </div>
      </section>

      <div
        className={`mods-panel__body ${selected ? "mods-panel__body--details" : ""}`}
      >
        <section className="mods-panel__card mods-panel__main">
          <div className="mods-panel__tabs">
            <div className="mods-panel__toggle" role="tablist">
              {(["installed", "browse", "health"] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={view === id}
                  className={`mods-panel__tab ${view === id ? "mods-panel__tab--active" : ""}`}
                  onClick={() => setView(id)}
                >
                  {id === "installed"
                    ? t("installed_count", { count: mods.length })
                    : id === "browse"
                      ? t("browse")
                      : health?.length
                        ? t("health_count", { count: health.length })
                        : t("health")}
                </button>
              ))}
            </div>
            {view === "browse" && (
              <SelectField
                className="mods-panel__sort"
                value={sort}
                options={SORTS.map((s) => ({
                  key: s,
                  value: s,
                  label: t(`sort_${s}`),
                }))}
                onChange={(event) => setSort(event.target.value as ModSort)}
              />
            )}
            <label className="mods-panel__search">
              <SearchIcon size={14} />
              <input
                type="search"
                placeholder={t("search")}
                aria-label={t("search")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          </div>

          {view === "installed" &&
            (mods.length === 0 ? (
              <p className="mods-panel__hint">{t("empty")}</p>
            ) : (
              <ol className="mods-panel__list mods-panel__fade">
                {mods
                  .map((mod, index) => [mod, index] as const)
                  .filter(([mod]) => matchesQuery(mod))
                  .map(([mod, index]) => renderMod(mod, index))}
              </ol>
            ))}

          {view === "health" &&
            (health === null ? (
              <SkeletonRows label={t("health_loading")} count={3} />
            ) : health.length === 0 ? (
              <p className="mods-panel__hint">
                <CheckCircleIcon size={14} /> {t("health_ok")}
              </p>
            ) : (
              <ul className="mods-panel__health mods-panel__fade">
                {health.map((issue) => (
                  <li
                    key={`${issue.severity}:${issue.title}`}
                    className={`mods-panel__issue mods-panel__issue--${issue.severity}`}
                  >
                    {issue.severity === "info" ? (
                      <InfoIcon size={16} />
                    ) : (
                      <AlertIcon size={16} />
                    )}
                    <div className="mods-panel__text">
                      <strong>
                        <span className="mods-panel__severity">
                          {t(`severity_${issue.severity}`)}
                        </span>{" "}
                        {issue.title}
                      </strong>
                      <span className="mods-panel__meta">{issue.detail}</span>
                    </div>
                    {issue.url && (
                      <Button
                        theme="outline"
                        onClick={() => openLink(issue.url as string)}
                      >
                        <LinkExternalIcon /> {t("open_nexus")}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ))}

          {view === "browse" && (
            <>
              {shownCategories.length > 0 && (
                <div
                  className="mods-panel__chips"
                  role="group"
                  aria-label={t("categories")}
                >
                  {shownCategories.map((c) => (
                    <button
                      key={c.name}
                      type="button"
                      aria-pressed={categories.includes(c.name)}
                      className={`mods-panel__filter ${categories.includes(c.name) ? "mods-panel__filter--on" : ""}`}
                      onClick={() => toggleCategory(c.name)}
                    >
                      {categories.includes(c.name) && (
                        <CheckCircleIcon size={12} />
                      )}
                      {c.name}{" "}
                      <span className="mods-panel__faint">{c.count}</span>
                    </button>
                  ))}
                  {(search?.categories.length ?? 0) > VISIBLE_CATEGORIES && (
                    <button
                      type="button"
                      className="mods-panel__filter"
                      onClick={() => setAllCategories(!allCategories)}
                    >
                      {allCategories ? "−" : "+"}
                      {allCategories
                        ? ""
                        : ` ${(search?.categories.length ?? 0) - VISIBLE_CATEGORIES}`}
                    </button>
                  )}
                  {categories.length > 0 && (
                    <button
                      type="button"
                      className="mods-panel__filter"
                      onClick={() => setCategories([])}
                    >
                      <XIcon size={12} /> {t("clear_filters")}
                    </button>
                  )}
                </div>
              )}
              {search && (
                <p className="mods-panel__hint">
                  {t("results_count", { total: search.total })}
                </p>
              )}
              {searching && !search && <SkeletonRows label={t("loading")} />}
              {!searching && search?.results.length === 0 && (
                <p className="mods-panel__hint">{t("no_results")}</p>
              )}
              <ul className="mods-panel__list mods-panel__fade">
                {search?.results.map((result) => (
                  <li
                    key={result.fullName}
                    className={rowClass(result.fullName)}
                  >
                    <button
                      type="button"
                      className="mods-panel__select"
                      aria-pressed={selected === result.fullName}
                      onClick={() =>
                        setSelected(
                          selected === result.fullName ? null : result.fullName
                        )
                      }
                    >
                      <img
                        className="mods-panel__icon"
                        src={iconImage(result.icon, 40)}
                        alt=""
                        loading="lazy"
                        decoding="async"
                      />
                      <span className="mods-panel__text">
                        <span className="mods-panel__name">
                          {pretty(result.name, result.fullName)}
                        </span>
                        <span className="mods-panel__meta">
                          {result.owner && (
                            <span>{t("by", { owner: result.owner })}</span>
                          )}
                          <span>v{result.version}</span>
                          <span>
                            {t("downloads", {
                              amount: compact(result.downloads),
                            })}
                          </span>
                        </span>
                        <span className="mods-panel__description">
                          {result.description}
                        </span>
                      </span>
                    </button>
                    <div className="mods-panel__row-actions">
                      {installedIds.has(result.fullName.toLowerCase()) ? (
                        <span className="mods-panel__chip">
                          <CheckCircleIcon size={12} /> {t("is_installed")}
                        </span>
                      ) : (
                        <Button
                          theme="outline"
                          disabled={
                            disabled || installing.includes(result.fullName)
                          }
                          onClick={() => install(result.fullName)}
                        >
                          <DownloadIcon />{" "}
                          {installing.includes(result.fullName)
                            ? t("installing")
                            : t("install")}
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
                {search && search.results.length < search.total && (
                  <li
                    ref={sentinelRef}
                    className="mods-panel__hint mods-panel__more"
                    aria-hidden="true"
                  >
                    {t("loading_more")}
                  </li>
                )}
              </ul>
            </>
          )}
        </section>

        <aside
          className="mods-panel__card mods-panel__details"
          aria-label={t("details_title")}
        >
          <h3 className="mods-panel__title">{t("details_title")}</h3>
          {selected ? (
            <div key={selected} className="mods-panel__fade">
              {renderDetails()}
            </div>
          ) : (
            <p className="mods-panel__hint">{t("details_empty")}</p>
          )}
        </aside>
      </div>

      <ConfirmationModal
        visible={removing !== null}
        title={t("remove_title")}
        descriptionText={t("remove_confirm", {
          name: removing ? nameOf(removing) : "",
        })}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) remove(removing);
          setRemoving(null);
        }}
        cancelButtonLabel={t("cancel")}
        confirmButtonLabel={t("remove")}
        confirmButtonTheme="danger"
      />
    </div>
  );
}
