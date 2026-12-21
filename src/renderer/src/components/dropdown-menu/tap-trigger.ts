import { useRef } from "react";
import { isMobile } from "@renderer/helpers";

/**
 * Radix opens a menu on pointerdown, so on a phone a swipe that starts on a trigger opens it.
 * Spread on the Trigger: touch opens on the tap (click) instead, which a swipe never fires.
 */
export function useTapTrigger(open: boolean, setOpen: (open: boolean) => void) {
  const touched = useRef(false);
  // Read at pointerdown: a tap on an open menu's trigger first dismisses it as an outside press.
  const wasOpen = useRef(false);
  if (!isMobile) return {};
  return {
    onPointerDown: (event: React.PointerEvent) => {
      touched.current = event.pointerType === "touch";
      wasOpen.current = open;
      // Prevented, Radix skips its own pointerdown handler.
      if (touched.current) event.preventDefault();
    },
    onClick: () => {
      // Reset, so a later keyboard click is left to Radix's own key handling.
      if (!touched.current) return;
      touched.current = false;
      setOpen(!wasOpen.current);
    },
  };
}
