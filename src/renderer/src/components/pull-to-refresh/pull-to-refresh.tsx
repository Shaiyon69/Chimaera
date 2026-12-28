import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SyncIcon } from "@primer/octicons-react";
import cn from "classnames";

import { isMobile } from "@renderer/helpers";

import { PULL_REFRESH_PX, isPull, pullOffset } from "./pull-core";
import "./pull-to-refresh.scss";

/** Long enough to see that something happened. */
const MIN_SPIN_MS = 600;

interface PullToRefreshProps {
  /** Reports its own errors. */
  onRefresh: () => Promise<void>;
}

/**
 * Phone: pulling down from the top of the element this sits in, usually a scroller, refreshes it.
 */
function MobilePullToRefresh({ onRefresh }: Readonly<PullToRefreshProps>) {
  const { t } = useTranslation("app");
  const ref = useRef<HTMLDivElement>(null);
  const [refreshing, setRefreshing] = useState(false);
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;

  useEffect(() => {
    const indicator = ref.current;
    const area = indicator?.parentElement;
    if (!indicator || !area) return;

    let start: { x: number; y: number } | null = null;
    let pulling = false;
    let offset = 0;
    let busy = false;

    const settle = () => {
      start = null;
      pulling = false;
      offset = 0;
      indicator.style.removeProperty("--pull");
      delete indicator.dataset.pulling;
    };

    const refresh = async () => {
      busy = true;
      setRefreshing(true);
      await Promise.allSettled([
        refreshRef.current(),
        new Promise((resolve) => setTimeout(resolve, MIN_SPIN_MS)),
      ]);
      busy = false;
      setRefreshing(false);
    };

    /** Nothing above the finger's place, in lists inside the area too. */
    const isAtTop = (target: EventTarget | null) => {
      let el = target instanceof Element ? target : null;
      while (el && el !== area) {
        if (el.scrollTop > 0) return false;
        el = el.parentElement;
      }
      return area.scrollTop <= 0;
    };

    const onStart = ({ touches, target }: TouchEvent) => {
      settle();
      if (busy || touches.length !== 1 || !isAtTop(target)) return;
      start = { x: touches[0].clientX, y: touches[0].clientY };
    };
    const onMove = (event: TouchEvent) => {
      if (!start) return;
      const dx = event.touches[0].clientX - start.x;
      const dy = event.touches[0].clientY - start.y;
      if (!pulling) {
        // Also given up when something else already uses this touch.
        if (!isPull(dx, dy) || !event.cancelable || event.defaultPrevented) {
          start = null;
          return;
        }
        pulling = true;
        indicator.dataset.pulling = "true";
      }
      // Keeps the browser from taking the finger over as a scroll.
      event.preventDefault();
      const before = offset;
      offset = pullOffset(dy);
      indicator.style.setProperty("--pull", String(offset));
      if (before < PULL_REFRESH_PX && offset >= PULL_REFRESH_PX) {
        navigator.vibrate?.(20);
      }
    };
    const onEnd = () => {
      const enough = pulling && offset >= PULL_REFRESH_PX;
      settle();
      if (enough) void refresh();
    };

    area.addEventListener("touchstart", onStart, { passive: true });
    // React's own touch handlers are passive and could not stop the scroll.
    area.addEventListener("touchmove", onMove, { passive: false });
    area.addEventListener("touchend", onEnd);
    area.addEventListener("touchcancel", settle);
    return () => {
      area.removeEventListener("touchstart", onStart);
      area.removeEventListener("touchmove", onMove);
      area.removeEventListener("touchend", onEnd);
      area.removeEventListener("touchcancel", settle);
    };
  }, []);

  return (
    <div
      ref={ref}
      className={cn("pull-to-refresh", {
        "pull-to-refresh--refreshing": refreshing,
      })}
      role="status"
      aria-label={refreshing ? t("refreshing") : undefined}
    >
      <SyncIcon size={20} />
    </div>
  );
}

export function PullToRefresh(props: Readonly<PullToRefreshProps>) {
  return isMobile ? <MobilePullToRefresh {...props} /> : null;
}
