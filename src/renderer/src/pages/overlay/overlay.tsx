import { LogoArt } from "@renderer/components/game-art/logo-art";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { XIcon } from "@primer/octicons-react";
import { Power } from "lucide-react";
import cn from "classnames";

import { usePlayTimeFormat } from "@renderer/hooks/use-game-card";
import { logger } from "@renderer/logger";
import type { LibraryGame, UserAchievement } from "@types";

import { OpenLinkContext } from "../friends/open-link";
import { Notes } from "./call-people";
import { OverlayAchievements } from "./overlay-achievements";
import { OverlayChats } from "./overlay-chats";
import { OverlayBrowser } from "./overlay-browser";
import {
  GAME_PANELS,
  PANELS,
  parseGameId,
  readPanels,
  type OverlayPanel,
} from "./overlay-core";
import { OverlayDock } from "./overlay-dock";
import { OverlayNotes } from "./overlay-notes";
import { OverlayOverview } from "./overlay-overview";
import { OverlayScreen } from "./overlay-screen";
import { OverlayScreenshots } from "./overlay-screenshots";
import { OverlayVoice, RingingCall } from "./overlay-voice";
import { OverlayWindow } from "./overlay-window";
import { useHud } from "./use-hud";
import "./overlay.scss";

const PANELS_KEY = "overlayPanels";
/** The browser's last page, so a guide is still there the next time. */
const PAGE_KEY = "overlayBrowserPage";

const lastPage = () => {
  const url = localStorage.getItem(PAGE_KEY);
  return url ? { url } : null;
};

const close = () => {
  window.electron
    .closeOverlay()
    .catch((err) => logger.error("Failed to close the overlay", err));
};

function Clock({ session }: Readonly<{ session: number | null }>) {
  const { t } = useTranslation("overlay");
  const formatPlayTime = usePlayTimeFormat();
  const { i18n } = useTranslation();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <>
      <time className="overlay__time">
        {now.toLocaleTimeString(i18n.language, {
          hour: "numeric",
          minute: "2-digit",
        })}
      </time>
      <p className="overlay__muted">
        {now.toLocaleDateString(i18n.language, {
          weekday: "long",
          day: "numeric",
          month: "long",
        })}
      </p>
      {session !== null && (
        <p className="overlay__muted">
          {t("session", { time: formatPlayTime(session) })}
        </p>
      )}
    </>
  );
}

/** The game being played and its achievements; `null` until they load. */
const useRunningGame = (id: string | undefined) => {
  const [game, setGame] = useState<LibraryGame | null>(null);
  const [achievements, setAchievements] = useState<UserAchievement[] | null>(
    null
  );

  useEffect(() => {
    setGame(null);
    setAchievements(null);
    if (!id) return;
    const { shop, objectId } = parseGameId(id);
    let cancelled = false;
    // An unlock that lands while the first list loads is newer than that list.
    let updated = false;

    window.electron
      .getGameByObjectId(shop, objectId)
      .then((found) => !cancelled && setGame(found))
      .catch((err) => logger.error("Failed to load the running game", err));
    window.electron
      .getUnlockedAchievements(objectId, shop)
      .then((list) => !cancelled && !updated && setAchievements(list))
      .catch((err) => logger.error("Failed to load achievements", err));

    const unsubscribe = window.electron.onUpdateAchievements(
      objectId,
      shop,
      (list) => {
        updated = true;
        setAchievements(list);
      }
    );
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [id]);

  return { game, achievements };
};

/** Its logo, or its name when it has none. */
function GameName({ game }: Readonly<{ game: LibraryGame }>) {
  const name = <h1 className="overlay__game">{game.title}</h1>;
  const logos = [game.customLogoImageUrl, game.logoImageUrl];
  if (!logos.some(Boolean)) return name;
  return (
    <LogoArt
      className="overlay__logo"
      sources={logos}
      alt={game.title}
      fallback={name}
    />
  );
}

const CONFIRM_MS = 4000;

/** Asks once more first: the game is ended at once, without saving. */
function ExitGame({ gameId }: Readonly<{ gameId: string }>) {
  const { t } = useTranslation("overlay");
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => setAsking(false), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [asking]);

  const exit = () => {
    if (!asking) return setAsking(true);
    const { shop, objectId } = parseGameId(gameId);
    window.electron
      .closeGame(shop, objectId)
      .then(close)
      .catch((err) => logger.error("Failed to close the game", err));
  };

  return (
    <button
      type="button"
      className={cn("overlay__choice overlay__exit", {
        "overlay__exit--asking": asking,
      })}
      onClick={exit}
    >
      <Power size={16} />
      {t(asking ? "exit_game_confirm" : "exit_game")}
    </button>
  );
}

/** The whole page of the in-game overlay's window, see src-tauri/src/overlay.rs. */
export default function Overlay() {
  const { t } = useTranslation("overlay");
  const [running, setRunning] = useState<
    { id: string; sessionDurationInMillis: number }[]
  >([]);
  const { call, notes, pin, canPin } = useHud();
  const screens = call?.active?.screens ?? [];
  const [open, setOpen] = useState(() =>
    readPanels(localStorage.getItem(PANELS_KEY))
  );
  const [visit, setVisit] = useState(lastPage);

  useEffect(() => {
    // app.scss paints the page with the app backdrop; the game must show through.
    document.body.style.background = "transparent";

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) close();
    };
    window.addEventListener("keydown", onKeyDown);
    // The window takes the keyboard once shown, so it stays hidden until Escape works.
    window.electron
      .overlayReady()
      .catch((err) => logger.error("Failed to show the overlay", err));
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    window.electron
      .getGamesRunning()
      .then(setRunning)
      .catch((err) => logger.error("Failed to load running games", err));
    const unsubscribe = window.electron.onGamesRunning(setRunning);
    return () => {
      unsubscribe();
    };
  }, []);

  const played = running.at(-1);
  const { game, achievements } = useRunningGame(played?.id);

  const steamId =
    played && parseGameId(played.id).shop === "steam"
      ? parseGameId(played.id).objectId
      : null;

  const show = (next: OverlayPanel[]) => {
    localStorage.setItem(PANELS_KEY, next.join());
    setOpen(next);
  };

  const without = (panel: OverlayPanel) =>
    open.filter((other) => other !== panel);

  // The last one is drawn in front.
  const bringToFront = (panel: OverlayPanel) => {
    if (open.at(-1) !== panel) show([...without(panel), panel]);
  };

  const toggle = (panel: OverlayPanel) =>
    show(open.includes(panel) ? without(panel) : [...open, panel]);

  const openPage = (url: string) => {
    setVisit({ url });
    bringToFront("browser");
  };

  const rememberPage = useCallback((url: string) => {
    localStorage.setItem(PAGE_KEY, url);
  }, []);

  const openApp = (path: string) => {
    window.electron
      .openMainWindow(path)
      .then(close)
      .catch((err) => logger.error("Failed to open Chimaera", err));
  };

  const toggleFromDock = (panel: OverlayPanel) => {
    if (panel === "browser") setVisit(lastPage());
    toggle(panel);
  };

  const frame = (panel: OverlayPanel) => ({
    panel,
    order: open.indexOf(panel),
    onClose: () => show(without(panel)),
    onFront: () => bringToFront(panel),
  });

  return (
    <main className="overlay">
      <header className="overlay__header">
        <div className="overlay__status">
          <Clock session={played?.sessionDurationInMillis ?? null} />
          {played && <ExitGame key={played.id} gameId={played.id} />}
        </div>
        {game && <GameName key={game.id} game={game} />}
        <button type="button" className="overlay__back" onClick={close}>
          <span className="overlay__chat-text">
            <strong>{t(played ? "back_to_game" : "close")}</strong>
            <span className="overlay__muted">Esc</span>
          </span>
          <span className="overlay__icon-button">
            <XIcon size={20} />
          </span>
        </button>
      </header>
      <div className="overlay__windows">
        {played && game && open.includes("overview") && (
          <OverlayOverview
            frame={frame("overview")}
            game={game}
            session={played.sessionDurationInMillis}
            achievements={achievements}
            onVisit={openPage}
            onOpenApp={openApp}
          />
        )}
        {played && open.includes("achievements") && (
          <OverlayWindow frame={frame("achievements")}>
            <h2 className="overlay__title">{t("achievements")}</h2>
            {achievements?.length === 0 && (
              <p className="overlay__muted">{t("achievements_empty")}</p>
            )}
            {achievements && achievements.length > 0 && (
              <OverlayAchievements achievements={achievements} />
            )}
          </OverlayWindow>
        )}
        {open.includes("notes") && (
          <OverlayNotes
            key={played?.id}
            frame={frame("notes")}
            gameId={played?.id}
            title={game?.title}
          />
        )}
        {played && open.includes("screenshots") && (
          <OverlayScreenshots
            key={played.id}
            frame={frame("screenshots")}
            gameId={played.id}
          />
        )}
        {open.includes("browser") && (
          <OverlayBrowser
            frame={frame("browser")}
            visit={visit}
            onVisited={rememberPage}
          />
        )}
        {open.includes("voice") && (
          <OverlayVoice frame={frame("voice")} call={call} />
        )}
        {screens.length > 0 && open.includes("screen") && (
          <OverlayScreen
            frame={frame("screen")}
            screens={screens}
            pin={pin}
            canPin={canPin}
          />
        )}
        {/* Hidden, not removed: closing the panel must not lose a half-typed message. */}
        <OpenLinkContext.Provider value={openPage}>
          <OverlayChats
            frame={frame("chats")}
            hidden={!open.includes("chats")}
          />
        </OpenLinkContext.Provider>
      </div>
      <div className="overlay__alerts">
        {call?.ring && <RingingCall ring={call.ring} />}
        <Notes notes={notes} />
      </div>
      <OverlayDock
        panels={PANELS.filter(
          (panel) =>
            (played || !GAME_PANELS.includes(panel)) &&
            (panel !== "screen" || screens.length > 0)
        )}
        open={open}
        steamId={steamId}
        onToggle={toggleFromDock}
        onVisit={openPage}
        onSettings={() => openApp("/settings")}
        call={call}
      />
    </main>
  );
}
