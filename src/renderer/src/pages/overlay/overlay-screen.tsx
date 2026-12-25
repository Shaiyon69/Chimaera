import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pin, PinOff } from "lucide-react";
import cn from "classnames";

import { logger } from "@renderer/logger";

import type { CallScreen, ScreenPin } from "../friends/messapp/call-view-core";
import { FriendScreen } from "./friend-screen";
import { insetOf } from "./overlay-core";
import { OverlayWindow, type WindowFrame } from "./overlay-window";

const savePin = (pin: ScreenPin | null) => {
  window.electron
    .pinScreen(pin)
    .catch((err) => logger.error("Failed to pin the screen", err));
};

/** A friend's shared screen. Pinned, it stays over the game where it is here. */
export function OverlayScreen({
  frame,
  screens,
  pin,
  canPin,
}: Readonly<{
  frame: WindowFrame;
  /** Never empty. */
  screens: CallScreen[];
  pin: ScreenPin | null;
  canPin: boolean;
}>) {
  const { t } = useTranslation("overlay");
  const { t: tc } = useTranslation("messapp");
  const stage = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState(pin?.key);
  const screen = screens.find(({ key }) => key === picked) ?? screens[0];
  const pinned = pin !== null;

  const { key } = screen;
  const savePlace = useCallback(() => {
    const box = stage.current?.getBoundingClientRect();
    if (box) savePin({ key, inset: insetOf(box, window) });
  }, [key]);

  // The pin follows this window as it moves, and the friend I switch to.
  useEffect(() => {
    const own = stage.current?.closest(".overlay__window");
    if (!pinned || !own) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(savePlace, 100);
    };
    later();
    const observer = new MutationObserver(later);
    observer.observe(own, { attributeFilter: ["style"] });
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [pinned, savePlace]);

  const label = t(pinned ? "screen_unpin" : "screen_pin");
  const close = () => {
    if (pinned) savePin(null);
    frame.onClose();
  };

  return (
    <OverlayWindow
      frame={{ ...frame, onClose: close }}
      action={
        canPin && (
          <button
            type="button"
            className={cn("overlay__icon-button", {
              "overlay__icon-button--on": pinned,
            })}
            onClick={() => (pinned ? savePin(null) : savePlace())}
            aria-label={label}
            title={label}
          >
            {pinned ? <PinOff size={16} /> : <Pin size={16} />}
          </button>
        )
      }
    >
      <h2 className="overlay__title overlay__title--short">
        {tc("call_screen_of", { name: screen.name })}
      </h2>
      {screens.length > 1 && (
        <div className="overlay__controls">
          {screens.map((other) => (
            <button
              key={other.key}
              type="button"
              className={cn("overlay__choice overlay__choice--wide", {
                "overlay__choice--answer": other.key === key,
              })}
              aria-pressed={other.key === key}
              onClick={() => setPicked(other.key)}
            >
              {other.name}
            </button>
          ))}
        </div>
      )}
      <div ref={stage} className="overlay__stage">
        <FriendScreen screen={screen} target="overlay" />
      </div>
    </OverlayWindow>
  );
}
