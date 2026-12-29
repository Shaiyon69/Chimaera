import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  BellIcon,
  BookmarkIcon,
  GearIcon,
  GraphIcon,
  ImageIcon,
  PlayIcon,
  SearchIcon,
} from "@primer/octicons-react";
import cn from "classnames";
import type { LibraryGame } from "@types";
import { iconImage } from "@shared";
import { setFilters } from "@renderer/features";
import { useAppDispatch, useLibrary, useToast } from "@renderer/hooks";
import { buildGameDetailsPath } from "@renderer/helpers";
import { isAndroidApp, keepsViewInUrl } from "@renderer/device";
import { logger } from "@renderer/logger";
import { canPlayGame } from "../game-context-menu/use-game-actions";
import { Modal } from "../modal/modal";
import { routes } from "../sidebar/routes";
import { searchEntries, type PaletteEntry } from "./command-palette-core";
import "./command-palette.scss";

const OPEN_EVENT = "chimaera:open-command-palette";
const MAX_RESULTS = 12;
const RECENT_GAMES = 5;
// No torrents or mod manager on the phone, as in the dock.
const MOBILE_HIDDEN_PAGES = new Set(["/downloads", "/mods"]);
const SETTINGS_SECTIONS = [
  { id: "general", label: "general", onPhone: true },
  { id: "appearance", label: "appearance", onPhone: true },
  { id: "notifications", label: "notifications", onPhone: true },
  { id: "account_privacy", label: "profile_data_title", onPhone: true },
  { id: "big_picture", label: "big_picture", onPhone: false },
  { id: "downloads", label: "downloads", onPhone: false },
  { id: "download_sources", label: "download_sources", onPhone: false },
  { id: "content_gameplay", label: "content_gameplay", onPhone: true },
  { id: "integrations", label: "integrations", onPhone: true },
  { id: "compatibility", label: "compatibility", onPhone: false },
  { id: "emulation", label: "emulation", onPhone: false },
];

// The palette is opened to type in it. Kept outside the component: an inline ref would run,
// and take the focus back, on every render.
const focusInput = (input: HTMLInputElement | null) => input?.focus();

interface Command extends PaletteEntry {
  icon: ReactNode;
  hint: string;
  run: () => void;
  /** What Ctrl+Enter does, when it differs from Enter. */
  runAlt?: () => void;
}

export const openCommandPalette = () =>
  window.dispatchEvent(new Event(OPEN_EVENT));

export function CommandPalette() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const open = () => setVisible(true);
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      if (event.key.toLowerCase() !== "k") return;
      // The Friends page keeps the shortcut for its own search.
      if (window.location.hash.startsWith("#/friends")) return;
      event.preventDefault();
      if (!document.querySelector("[role=dialog]")) open();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_EVENT, open);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_EVENT, open);
    };
  }, []);

  if (!visible) return null;
  return <PaletteDialog onClose={() => setVisible(false)} />;
}

function PaletteDialog({ onClose }: Readonly<{ onClose: () => void }>) {
  const { t } = useTranslation([
    "command_palette",
    "sidebar",
    "settings",
    "stats",
    "screenshots",
    "store_prices",
  ]);
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const { library } = useLibrary();
  const { showErrorToast } = useToast();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  // Focus goes back to where it was once the palette closes, except to the header's search,
  // which would open its own suggestions over the page.
  // Read while rendering, because the input already has the focus when effects run.
  const [previous] = useState(() => document.activeElement);
  useEffect(
    () => () => {
      if (previous instanceof HTMLElement && !previous.closest(".header")) {
        previous.focus();
      }
    },
    [previous]
  );

  const { games, places } = useMemo(() => {
    const gameCommand = (game: LibraryGame): Command => {
      const openPage = () => navigate(buildGameDetailsPath(game));
      // Classics may ask for a disc, which their page handles.
      const plays =
        !isAndroidApp && game.shop !== "launchbox" && canPlayGame(game);
      const play = () => {
        window.electron
          .openGame(
            game.shop,
            game.objectId,
            game.executablePath ?? "",
            game.launchOptions
          )
          .catch((error) => {
            logger.error("Failed to start game", error);
            showErrorToast(t("launch_failed", { title: game.title }));
          });
      };
      const iconUrl = game.customIconUrl ?? game.iconUrl;
      return {
        id: `game-${game.id}`,
        label: game.title,
        icon: iconUrl ? (
          <img src={iconImage(iconUrl, 32)} alt="" />
        ) : (
          <PlayIcon size={16} />
        ),
        hint: t(plays ? "play" : "open_game"),
        run: plays ? play : openPage,
        runAlt: plays ? openPage : undefined,
      };
    };
    const page = (path: string, label: string, icon: ReactNode): Command => ({
      id: `page-${path}`,
      label,
      icon,
      hint: t("page"),
      run: () => navigate(path),
    });

    return {
      games: [...library]
        .sort(
          (a, b) =>
            new Date(b.lastTimePlayed ?? 0).getTime() -
            new Date(a.lastTimePlayed ?? 0).getTime()
        )
        .map(gameCommand),
      places: [
        ...routes
          .filter(({ path }) => !isAndroidApp || !MOBILE_HIDDEN_PAGES.has(path))
          .map(({ path, nameKey, render }) =>
            page(path, t(nameKey, { ns: "sidebar" }), render())
          ),
        page(
          "/wishlist",
          t("wishlist", { ns: "store_prices" }),
          <BookmarkIcon />
        ),
        page("/stats", t("title", { ns: "stats" }), <GraphIcon />),
        ...(isAndroidApp
          ? []
          : [
              page(
                "/screenshots",
                t("title", { ns: "screenshots" }),
                <ImageIcon />
              ),
            ]),
        page(
          "/notifications",
          t("notifications", { ns: "sidebar" }),
          <BellIcon />
        ),
        page("/settings", t("settings", { ns: "sidebar" }), <GearIcon />),
        ...SETTINGS_SECTIONS.filter(
          ({ onPhone }) => !isAndroidApp || onPhone
        ).map(
          ({ id, label }): Command => ({
            id: `setting-${id}`,
            label: t(label, { ns: "settings" }),
            icon: <GearIcon />,
            hint: t("setting"),
            run: () =>
              navigate(`/settings?${keepsViewInUrl ? "section" : "tab"}=${id}`),
          })
        ),
      ],
    };
  }, [library, navigate, showErrorToast, t]);

  const trimmed = query.trim();
  const commands = trimmed
    ? [
        ...searchEntries([...games, ...places], trimmed, MAX_RESULTS),
        {
          id: "store-search",
          label: t("search_store", { query: trimmed }),
          icon: <SearchIcon />,
          hint: t("store"),
          run: () => {
            dispatch(setFilters({ title: trimmed }));
            navigate("/", { state: { browse: true } });
          },
        } satisfies Command,
      ]
    : [...games.slice(0, RECENT_GAMES), ...places].slice(0, MAX_RESULTS);
  const active: Command | undefined = commands[activeIndex];

  // The browser also reports a resting mouse when the list opens or scrolls under it.
  const pointer = useRef<string | null>(null);
  const onPointAt = (event: ReactMouseEvent, index: number) => {
    const position = `${event.clientX},${event.clientY}`;
    const moved = pointer.current !== null && pointer.current !== position;
    pointer.current = position;
    if (moved) setActiveIndex(index);
  };

  const choose = (command: Command, alt: boolean) => {
    onClose();
    (alt ? (command.runAlt ?? command.run) : command.run)();
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    // An input method composing text uses Enter and the arrows itself.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = (activeIndex + step + commands.length) % commands.length;
      setActiveIndex(next);
      // Only for the keys: scrolling to a row the mouse is on moves it away from the mouse.
      document
        .getElementById(`${listId}-${commands[next].id}`)
        ?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && active) {
      event.preventDefault();
      choose(active, event.ctrlKey || event.metaKey);
    }
  };

  return (
    <Modal
      visible
      title={t("title")}
      onClose={onClose}
      className="command-palette"
      noContentPadding
    >
      <input
        type="text"
        role="combobox"
        className="command-palette__input"
        placeholder={t("placeholder")}
        aria-label={t("placeholder")}
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={active && `${listId}-${active.id}`}
        autoComplete="off"
        spellCheck={false}
        ref={focusInput}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(0);
          document.getElementById(listId)?.scrollTo(0, 0);
        }}
        onKeyDown={onKeyDown}
      />
      <div
        role="listbox"
        id={listId}
        aria-label={t("title")}
        className="command-palette__list"
      >
        {commands.map((command, index) => (
          <button
            key={command.id}
            id={`${listId}-${command.id}`}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={index === activeIndex}
            className={cn("command-palette__item", {
              "command-palette__item--active": index === activeIndex,
            })}
            onMouseMove={(event) => onPointAt(event, index)}
            onClick={(event) => choose(command, event.ctrlKey || event.metaKey)}
          >
            <span className="command-palette__icon" aria-hidden="true">
              {command.icon}
            </span>
            <span className="command-palette__label">{command.label}</span>
            <span className="command-palette__hint">{command.hint}</span>
          </button>
        ))}
      </div>
      {/* Always there: the centred dialog would jump if this came and went. */}
      {!isAndroidApp && (
        <p className="command-palette__footer">{t("alt_hint")}</p>
      )}
    </Modal>
  );
}
