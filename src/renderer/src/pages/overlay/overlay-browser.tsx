import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  ShieldCheck,
  ShieldOff,
} from "lucide-react";

import { logger } from "@renderer/logger";

import { insetOf, overlaps, toAddress } from "./overlay-core";
import { OverlayWindow, type WindowFrame } from "./overlay-window";

let sent = Promise.resolve();

/** One after another, so an old place never lands after a newer one. */
const send = (command: OverlayBrowserCommand) => {
  sent = sent
    .then(() => window.electron.overlayBrowser(command))
    .catch((err) => logger.error("The overlay's browser failed", err));
};

/** Anything in front of the page: a window over this one, a call that rings, or an open photo. */
const isCovered = (page: HTMLElement) => {
  const own = page.closest<HTMLElement>(".overlay__window");
  const box = page.getBoundingClientRect();
  const others = document.querySelectorAll<HTMLElement>(
    ".overlay__window:not([hidden]), .overlay__alerts > *, .photo-viewer"
  );
  return [...others].some(
    (other) =>
      other !== own &&
      (!other.style.zIndex ||
        Number(other.style.zIndex) > Number(own?.style.zIndex)) &&
      overlaps(box, other.getBoundingClientRect())
  );
};

/**
 * The browser's frame and buttons. The page itself is a separate window laid over `body`
 * (src-tauri/src/overlay_browser.rs), so it hides while something lies over it.
 */
export function OverlayBrowser({
  frame,
  visit,
}: Readonly<{
  frame: WindowFrame;
  /** The page to open; a new object opens it again. Null opens the last one. */
  visit: { url: string } | null;
}>) {
  const { t } = useTranslation("overlay");
  const body = useRef<HTMLDivElement>(null);
  const synced = useRef("");
  const pressed = useRef(false);
  const [typed, setTyped] = useState(visit?.url ?? "");
  const [started, setStarted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [covered, setCovered] = useState(false);
  const [blocking, setBlocking] = useState(true);

  // Follows this window, and steps aside for what is in front of it.
  const sync = useCallback(() => {
    const page = body.current;
    if (!page) return;
    const inset = insetOf(page.getBoundingClientRect(), window);
    const hidden = isCovered(page);
    const state = JSON.stringify([inset, hidden]);
    if (state === synced.current) return;
    synced.current = state;
    setCovered(hidden);
    send(hidden ? { type: "hide" } : { type: "place", inset });
  }, []);

  /** For commands that may make a new page window, which waits for its place. */
  const sendAndPlace = useCallback(
    (command: OverlayBrowserCommand) => {
      send(command);
      synced.current = "";
      sync();
    },
    [sync]
  );

  const go = useCallback(
    (url: string) => {
      setTyped(url);
      setStarted(true);
      sendAndPlace({ type: "open", url });
    },
    [sendAndPlace]
  );

  useEffect(() => {
    const observer = new MutationObserver(sync);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributeFilter: ["style", "hidden"],
    });
    window.addEventListener("resize", sync);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [sync]);

  useEffect(() => {
    if (visit) go(visit.url);
    else sendAndPlace({ type: "resume" });
  }, [visit, go, sendAndPlace]);

  useEffect(
    () =>
      window.electron.onOverlayBrowser((page) => {
        setTyped(page.url);
        setLoading(page.loading);
        setBlocking(page.blocking);
        setStarted(true);
      }),
    []
  );

  useEffect(() => {
    // The page keeps the keyboard until the overlay asks for it back.
    const takeKeyboard = () => send({ type: "blur" });
    window.addEventListener("pointerdown", takeKeyboard, true);
    return () => {
      window.removeEventListener("pointerdown", takeKeyboard, true);
      send({ type: "close" });
    };
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur();
    if (typed.trim()) go(toAddress(typed));
  };

  const message = !started
    ? "browser_empty"
    : covered
      ? "browser_covered"
      : "browser_loading";

  return (
    <OverlayWindow frame={frame}>
      <form className="overlay__browser-bar" onSubmit={submit}>
        <button
          type="button"
          className="overlay__icon-button"
          onClick={() => send({ type: "back" })}
          disabled={!started}
          aria-label={t("browser_back")}
          title={t("browser_back")}
        >
          <ArrowLeft size={16} />
        </button>
        <button
          type="button"
          className="overlay__icon-button"
          onClick={() => send({ type: "forward" })}
          disabled={!started}
          aria-label={t("browser_forward")}
          title={t("browser_forward")}
        >
          <ArrowRight size={16} />
        </button>
        <button
          type="button"
          className="overlay__icon-button"
          onClick={() => send({ type: "reload" })}
          disabled={!started}
          aria-label={t("browser_reload")}
          title={t("browser_reload")}
        >
          <RotateCw
            size={16}
            className={loading ? "overlay__browser-loading" : undefined}
          />
        </button>
        <input
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onBlur={() => {
            pressed.current = false;
          }}
          // The first press selects it all, once the keyboard is back from the page.
          onClick={(event) => {
            const input = event.currentTarget;
            if (!pressed.current) setTimeout(() => input.select(), 50);
            pressed.current = true;
          }}
          placeholder={t("browser_address")}
          aria-label={t("browser_address")}
          spellCheck={false}
        />
        <button
          type="button"
          className={`overlay__icon-button ${blocking ? "" : "overlay__icon-button--on"}`}
          onClick={() => sendAndPlace({ type: "shield", on: !blocking })}
          disabled={!started}
          aria-pressed={blocking}
          aria-label={t("browser_shield")}
          title={t(blocking ? "browser_shield_on" : "browser_shield_off")}
        >
          {blocking ? <ShieldCheck size={16} /> : <ShieldOff size={16} />}
        </button>
      </form>
      <div ref={body} className="overlay__browser-page" aria-busy={loading}>
        <p className="overlay__muted">{t(message)}</p>
      </div>
    </OverlayWindow>
  );
}
