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
    let restored = -1;
    let place: { atBottom: boolean; message?: Element; top: number };

    const topOf = (message: Element) =>
      message.getBoundingClientRect().top - list.getBoundingClientRect().top;

    const note = () => {
      // Mid-resize: this scroll came from the new layout, not from the reader.
      if (size() !== settled) return;
      // Our own scroll: keep the first place, so turning a phone back and forth does not drift.
      if (list.scrollTop === restored) return;
      restored = -1;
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
      // Not pinnedRef: the new layout's own scroll may have touched the end and set it.
      if (place.atBottom) {
        list.scrollTop = list.scrollHeight;
        pinnedRef.current = true;
      } else if (place.message?.isConnected) {
        // A lower screen would push the message out of view, and the next one would be kept instead.
        const top = Math.min(place.top, list.clientHeight / 2);
        list.scrollTop += topOf(place.message) - top;
      }
      settled = size();
      restored = list.scrollTop;
    });
    observer.observe(list);
    list.addEventListener("scroll", note, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", note);
    };
  }, [listRef, pinnedRef, ready]);
}
