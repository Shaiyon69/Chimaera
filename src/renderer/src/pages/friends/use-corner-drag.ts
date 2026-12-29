import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { cornerAt, cornerFor, type Corner } from "./messapp/call-corner-core";

// Less than this is a press on a button in the box.
const SLOP_PX = 6;
// A pointer that rested this long before the release was not flicked.
const REST_MS = 80;
const SNAP_MS = 320;

/**
 * Drags a box with a mouse or finger; let go, it snaps to a corner. The box gets the handlers, and
 * its CSS places it by `corner`. Arrow keys move it too.
 */
export function useCornerDrag(initial: Corner) {
  const [corner, setCorner] = useState(initial);
  // Drops the listeners of the drag that is on.
  const endRef = useRef<AbortController | null>(null);
  // Set once a press became a drag, so the release is not also a click.
  const usedRef = useRef(false);

  const handlers = useMemo(() => {
    /** Puts the box in the corner and slides it there from where it is now. */
    const snap = (box: HTMLElement, next?: Corner) => {
      const from = box.getBoundingClientRect();
      box.style.translate = "";
      delete box.dataset.dragging;
      for (const animation of box.getAnimations()) animation.cancel();
      if (next) flushSync(() => setCorner(next));
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const to = box.getBoundingClientRect();
      box.animate(
        [
          { translate: `${from.left - to.left}px ${from.top - to.top}px` },
          { translate: "0px 0px" },
        ],
        { duration: SNAP_MS, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" }
      );
    };

    const onPointerDown = (down: React.PointerEvent<HTMLElement>) => {
      if (!down.isPrimary || down.button !== 0) return;
      const box = down.currentTarget;
      const { pointerId, clientX: startX, clientY: startY } = down;
      let last = { x: startX, y: startY, at: down.timeStamp };
      let speed = { x: 0, y: 0 };
      let moving = false;
      usedRef.current = false;

      endRef.current?.abort();
      const end = new AbortController();
      endRef.current = end;

      const onMove = (event: PointerEvent) => {
        if (event.pointerId !== pointerId) return;
        const dx = event.clientX - startX;
        const dy = event.clientY - startY;
        if (!moving) {
          if (Math.hypot(dx, dy) <= SLOP_PX) return;
          moving = true;
          usedRef.current = true;
          // Not on the press: the buttons would get no click.
          box.setPointerCapture(pointerId);
          box.dataset.dragging = "true";
        }
        const time = Math.max(event.timeStamp - last.at, 1);
        speed = {
          x: (event.clientX - last.x) / time,
          y: (event.clientY - last.y) / time,
        };
        last = { x: event.clientX, y: event.clientY, at: event.timeStamp };
        box.style.translate = `${dx}px ${dy}px`;
      };

      const onEnd = (event: PointerEvent) => {
        if (event.pointerId !== pointerId) return;
        end.abort();
        if (!moving) return;
        // The click of this release comes first.
        setTimeout(() => (usedRef.current = false));
        if (event.type === "pointercancel") {
          snap(box);
          return;
        }
        const rect = box.getBoundingClientRect();
        const rested = event.timeStamp - last.at > REST_MS;
        snap(
          box,
          cornerAt(
            { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
            rested ? { x: 0, y: 0 } : speed,
            { width: window.innerWidth, height: window.innerHeight }
          )
        );
      };

      // On the window: a fast pull is out of the box before its first move.
      const { signal } = end;
      window.addEventListener("pointermove", onMove, { signal });
      window.addEventListener("pointerup", onEnd, { signal });
      window.addEventListener("pointercancel", onEnd, { signal });
    };

    return {
      onPointerDown,
      onClickCapture: (event: React.MouseEvent) => {
        if (!usedRef.current) return;
        event.preventDefault();
        event.stopPropagation();
      },
      // The browser's own drag of a picture would take the pointer away.
      onDragStart: (event: React.DragEvent) => event.preventDefault(),
    };
  }, []);

  useEffect(() => () => endRef.current?.abort(), []);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const next = cornerFor(event.key, corner);
    if (!next) return;
    event.preventDefault();
    setCorner(next);
  };

  return { "data-corner": corner, onKeyDown, ...handlers };
}
