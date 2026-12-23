import { useMemo, useRef } from "react";

import { isMobile } from "@renderer/helpers";

import {
  HOLD_MS,
  HOLD_SLOP_PX,
  SWIPE_REPLY_PX,
  isSwipe,
  swipeOffset,
} from "./messapp/chat-feel-core";

interface Gesture {
  el: HTMLElement;
  id: string;
  x: number;
  y: number;
  swiping: boolean;
  offset: number;
  timer: ReturnType<typeof setTimeout>;
}

interface TouchGestures {
  /** Held with a finger, or right-clicked. */
  onMenu: (id: string, x: number, y: number) => void;
  /** Left out where rows can't be swiped. */
  onSwipe?: (id: string) => void;
}

const settle = ({ el }: Gesture) => {
  el.style.translate = "";
  el.style.removeProperty("--swipe");
  delete el.dataset.swiping;
};

/**
 * Hold and swipe for the elements marked `data-gesture-id` inside one container, which gets the
 * returned handlers. A mouse gets the same menu with a right-click.
 */
export function useTouchGestures(callbacks: TouchGestures) {
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;
  const gestureRef = useRef<Gesture | null>(null);
  // Set once a touch became a hold or a swipe, so lifting the finger is not also a tap.
  const usedRef = useRef(false);

  return useMemo(() => {
    const end = () => {
      const gesture = gestureRef.current;
      if (!gesture) return null;
      clearTimeout(gesture.timer);
      settle(gesture);
      gestureRef.current = null;
      return gesture;
    };

    return {
      onPointerDown: (event: React.PointerEvent) => {
        end();
        if (event.pointerType !== "touch" || !event.isPrimary) return;
        usedRef.current = false;
        const target = event.target as HTMLElement;
        const el = target.closest<HTMLElement>("[data-gesture-id]");
        const id = el?.dataset.gestureId;
        // Code scrolls sideways by itself; a voice message and a video seek.
        if (!el || !id || target.closest(".friends__code-block, input, video"))
          return;
        const { clientX: x, clientY: y } = event;
        gestureRef.current = {
          el,
          id,
          x,
          y,
          swiping: false,
          offset: 0,
          timer: setTimeout(() => {
            end();
            usedRef.current = true;
            navigator.vibrate?.(20);
            callbacksRef.current.onMenu(id, x, y);
          }, HOLD_MS),
        };
      },
      onPointerMove: (event: React.PointerEvent) => {
        const gesture = gestureRef.current;
        if (!gesture) return;
        const dx = event.clientX - gesture.x;
        const dy = event.clientY - gesture.y;
        if (!gesture.swiping) {
          if (Math.hypot(dx, dy) <= HOLD_SLOP_PX) return;
          clearTimeout(gesture.timer);
          if (!callbacksRef.current.onSwipe || !isSwipe(dx, dy)) {
            end();
            return;
          }
          gesture.swiping = true;
          usedRef.current = true;
          gesture.el.dataset.swiping = "true";
        }
        const before = Math.abs(gesture.offset);
        gesture.offset = swipeOffset(dx, gesture.el.dataset.mine === "true");
        const now = Math.abs(gesture.offset);
        gesture.el.style.translate = `${gesture.offset}px`;
        gesture.el.style.setProperty(
          "--swipe",
          String(Math.min(now / SWIPE_REPLY_PX, 1))
        );
        if (before < SWIPE_REPLY_PX && now >= SWIPE_REPLY_PX) {
          navigator.vibrate?.(20);
        }
      },
      onPointerUp: () => {
        const gesture = end();
        if (gesture && Math.abs(gesture.offset) >= SWIPE_REPLY_PX) {
          callbacksRef.current.onSwipe?.(gesture.id);
        }
      },
      onPointerCancel: () => {
        end();
      },
      onContextMenu: (event: React.MouseEvent) => {
        const target = event.target as HTMLElement;
        const id =
          target.closest<HTMLElement>("[data-gesture-id]")?.dataset.gestureId;
        if (!id) return;
        // Links and pictures in a chat keep the browser's own menu on a computer.
        if (
          !isMobile &&
          target.closest(".friends__messages :is(a, img:not([alt='']))")
        ) {
          return;
        }
        event.preventDefault();
        // A finger's hold opened the menu already.
        if (isMobile || usedRef.current || gestureRef.current) return;
        callbacksRef.current.onMenu(id, event.clientX, event.clientY);
      },
      // Without this the browser follows up with a mouse press, which closes the opened sheet.
      onTouchEnd: (event: React.TouchEvent) => {
        if (!usedRef.current) return;
        usedRef.current = false;
        if (event.cancelable) event.preventDefault();
      },
    };
  }, []);
}
