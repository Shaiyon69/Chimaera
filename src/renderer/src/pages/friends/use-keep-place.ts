import { type MutableRefObject, type RefObject, useEffect } from "react";

import { isWebsite } from "@renderer/device";

const AT_BOTTOM_PX = 80;

/**
 * The website's window can change size, and with it the view, while a chat is open. Keeps the
 * newest message, or the one in the middle of the screen, where it was. `ready`: the list exists.
 */
export function useKeepPlace(
  listRef: RefObject<HTMLElement>,
  pinnedRef: MutableRefObject<boolean>,
  ready = true
) {
  useEffect(() => {
    const list = listRef.current;
    if (!isWebsite || !ready || !list) return;

    const size = () => `${list.clientWidth}x${list.clientHeight}`;
    let settled = size();
    let place: { atBottom: boolean; message?: Element; top: number };

    const topOf = (message: Element) =>
      message.getBoundingClientRect().top - list.getBoundingClientRect().top;

    const note = () => {
      // Mid-resize: this scroll came from the new layout, not from the reader.
      if (size() !== settled) return;
      const middle = list.clientHeight / 2;
      const message = [...list.querySelectorAll('[id^="message-"]')].find(
        (el) => topOf(el) + el.clientHeight > middle
      );
      place = {
        atBottom:
          list.scrollHeight - list.scrollTop - list.clientHeight < AT_BOTTOM_PX,
        message,
        top: message ? topOf(message) : 0,
      };
    };
    note();

    const observer = new ResizeObserver(() => {
      if (!list.clientHeight) return;
      if (pinnedRef.current || place.atBottom) {
        list.scrollTop = list.scrollHeight;
        pinnedRef.current = true;
      } else if (place.message?.isConnected) {
        list.scrollTop += topOf(place.message) - place.top;
      }
      settled = size();
    });
    observer.observe(list);
    list.addEventListener("scroll", note, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", note);
    };
  }, [listRef, pinnedRef, ready]);
}
