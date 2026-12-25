import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { XIcon } from "@primer/octicons-react";

import {
  clampPlace,
  defaultPlace,
  readPlaces,
  type OverlayPanel,
  type Place,
} from "./overlay-core";

const PLACES_KEY = "overlayPlaces";
/** How far down a window can be grabbed to move it: its title and the space around it. */
const GRIP = 56;

const screenSize = () => ({
  width: window.innerWidth,
  height: window.innerHeight,
});

/** What the overlay knows about a window: which one, how far in front, and what its presses do. */
export interface WindowFrame {
  panel: OverlayPanel;
  order: number;
  onClose: () => void;
  onFront: () => void;
}

/** One panel the dock opens. It moves by its top, resizes at its corner and stays where it was left. */
export function OverlayWindow({
  frame: { panel, order, onClose, onFront },
  hidden,
  action,
  children,
}: Readonly<{
  frame: WindowFrame;
  hidden?: boolean;
  /** A button beside the one that closes it. */
  action?: ReactNode;
  children: ReactNode;
}>) {
  const { t } = useTranslation("overlay");
  const ref = useRef<HTMLElement>(null);
  const grabbed = useRef<{ x: number; y: number } | null>(null);
  const [screen, setScreen] = useState(screenSize);
  const [place, setPlace] = useState<Place | null>(
    () => readPlaces(localStorage.getItem(PLACES_KEY))[panel] ?? null
  );
  const shown = clampPlace(place ?? defaultPlace(panel, screen), screen);
  const shownRef = useRef(shown);
  shownRef.current = shown;

  useEffect(() => {
    const onResize = () => setScreen(screenSize());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // The corner handle is the browser's own, so its result is read back.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const { offsetWidth: width, offsetHeight: height } = element;
      const now = shownRef.current;
      if (!width || (width === now.width && height === now.height)) return;
      setPlace({ ...now, width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!place) return;
    const places = readPlaces(localStorage.getItem(PLACES_KEY));
    localStorage.setItem(
      PLACES_KEY,
      JSON.stringify({ ...places, [panel]: place })
    );
  }, [panel, place]);

  const grab = (event: PointerEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (event.button !== 0 || target.closest("button, input, textarea")) return;
    if (event.clientY - shown.y > GRIP) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    grabbed.current = {
      x: event.clientX - shown.x,
      y: event.clientY - shown.y,
    };
  };

  const move = (event: PointerEvent<HTMLElement>) => {
    if (!grabbed.current) return;
    const { x, y } = grabbed.current;
    const next = { ...shown, x: event.clientX - x, y: event.clientY - y };
    setPlace(clampPlace(next, screen));
  };

  const release = () => {
    grabbed.current = null;
  };

  return (
    <section
      ref={ref}
      className="overlay__panel overlay__window"
      aria-label={t(`panel_${panel}`)}
      hidden={hidden}
      style={{
        left: shown.x,
        top: shown.y,
        width: shown.width,
        height: shown.height,
        maxWidth: screen.width - shown.x,
        maxHeight: screen.height - shown.y,
        zIndex: order,
      }}
      onPointerDownCapture={onFront}
      onPointerDown={grab}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
    >
      {children}
      <div className="overlay__window-buttons">
        {action}
        <button
          type="button"
          className="overlay__icon-button"
          onClick={onClose}
          aria-label={t("close_panel")}
          title={t("close_panel")}
        >
          <XIcon size={16} />
        </button>
      </div>
    </section>
  );
}
