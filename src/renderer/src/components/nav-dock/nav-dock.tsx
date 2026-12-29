import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Tooltip } from "react-tooltip";
import cn from "classnames";

import {
  ClockIcon,
  ColumnsIcon,
  DownloadIcon,
  FileZipIcon,
} from "@primer/octicons-react";
import { useAppSelector } from "@renderer/hooks";
import { useDmInbox } from "@renderer/pages/friends/messapp/use-dm-inbox";
import { useMutedChats } from "@renderer/pages/friends/messapp/muted-chats";
import { hasLoudUnread } from "@renderer/pages/friends/messapp/muted-core";
import { useUnreadPeers } from "@renderer/pages/friends/messapp/unread";
import { useMessappUserId } from "@renderer/pages/friends/messapp/use-messapp";
import { isAndroidApp, isTouch, useMobileLayout } from "@renderer/device";
import { routes } from "../sidebar/routes";
import { dockDownloadState } from "./download-state";
import "./nav-dock.scss";

// Movement past this many pixels turns a press into a drag; a smaller wobble stays a click.
const DRAG_THRESHOLD_PX = 4;

const DOWNLOAD_ICONS = {
  downloading: DownloadIcon,
  extracting: FileZipIcon,
  paused: ColumnsIcon,
  queued: ClockIcon,
};

// No torrents or mod manager on the phone.
const MOBILE_HIDDEN = new Set(["/downloads", "/mods"]);

type Indicator = { top: number; height: number; tint: string } | null;

export function NavDock() {
  const mobileLayout = useMobileLayout();
  const { t } = useTranslation("sidebar");
  const location = useLocation();
  const navigate = useNavigate();
  const tooltipId = useId();
  const { t: tMessapp } = useTranslation("messapp");
  const { userDetails } = useAppSelector((state) => state.userDetails);
  const hasUnread = hasLoudUnread(
    useUnreadPeers(),
    useMutedChats(useMessappUserId())
  );
  const { lastPacket, extraction } = useAppSelector((state) => state.download);
  const downloadLibrary = useAppSelector(
    (state) => state.library.downloadLibrary
  );
  const downloads = dockDownloadState(
    downloadLibrary.flatMap((game) => game.download ?? []),
    lastPacket,
    extraction
  );

  const dockRef = useRef<HTMLElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const frame = useRef(0);
  const drag = useRef<{ startY: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [indicator, setIndicator] = useState<Indicator>(null);

  useDmInbox();

  // The box sits under the page being dragged over, or else the current page.
  const shownPath = previewPath ?? location.pathname;

  const measure = useCallback(() => {
    const button = dockRef.current?.querySelector<HTMLElement>(
      `[data-dock-path="${CSS.escape(shownPath)}"]`
    );
    setIndicator(
      button
        ? {
            top: button.offsetTop,
            height: button.offsetHeight,
            tint: button.style.getPropertyValue("--tint"),
          }
        : null
    );
  }, [shownPath]);

  useLayoutEffect(() => {
    measure();
    const dock = dockRef.current;
    if (!dock) return;
    // Buttons appear and disappear with sign-in; re-measure when the dock's size changes.
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    return () => observer.disconnect();
  }, [measure, userDetails]);

  // Written to the element, not through React's style: a re-render at drag start would otherwise
  // clear the transform and flash the box at the top before the pointer handler moves it.
  useLayoutEffect(() => {
    if (indicator && !isDragging && indicatorRef.current) {
      indicatorRef.current.style.transform = `translate3d(0, ${indicator.top}px, 0)`;
    }
  }, [indicator, isDragging]);

  const pathAt = (clientY: number) => {
    const buttons =
      dockRef.current?.querySelectorAll<HTMLElement>("[data-dock-path]");
    let closest: { path: string; distance: number } | null = null;
    buttons?.forEach((button) => {
      const box = button.getBoundingClientRect();
      const distance = Math.abs(clientY - (box.top + box.height / 2));
      if (!closest || distance < closest.distance) {
        closest = { path: button.dataset.dockPath ?? "", distance };
      }
    });
    return (closest as { path: string } | null)?.path ?? null;
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    // Reordering by drag is a desktop gesture; on a phone it fights scrolling taps.
    if (isTouch || mobileLayout || event.button !== 0) return;
    if (!(event.target as HTMLElement).closest("[data-dock-path]")) return;
    drag.current = { startY: event.clientY, moved: false };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const state = drag.current;
    if (!state) return;
    if (
      !state.moved &&
      Math.abs(event.clientY - state.startY) < DRAG_THRESHOLD_PX
    ) {
      return;
    }
    if (!state.moved) {
      state.moved = true;
      setIsDragging(true);
      dockRef.current?.setPointerCapture(event.pointerId);
    }
    setPreviewPath(pathAt(event.clientY));

    // The box follows the pointer 1:1 between the first and last item, written straight to the
    // element once per frame so React never re-renders mid-drag.
    const dock = dockRef.current;
    const box = indicatorRef.current;
    if (!dock || !box) return;
    const buttons = dock.querySelectorAll<HTMLElement>("[data-dock-path]");
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (!first || !last) return;
    const y = Math.min(
      Math.max(
        event.clientY -
          dock.getBoundingClientRect().top -
          first.offsetHeight / 2,
        first.offsetTop
      ),
      last.offsetTop
    );
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      box.style.transform = `translate3d(0, ${y}px, 0)`;
    });
  };

  const endDrag = (event: ReactPointerEvent<HTMLElement>, commit: boolean) => {
    const state = drag.current;
    drag.current = null;
    if (!state?.moved) return;
    dockRef.current?.releasePointerCapture(event.pointerId);
    const target = pathAt(event.clientY);
    cancelAnimationFrame(frame.current);
    setIsDragging(false);
    setPreviewPath(null);
    // The click that follows a drag must not navigate a second time. It fires in the same
    // task as pointerup (or not at all under pointer capture), so the flag clears right after.
    suppressClick.current = true;
    setTimeout(() => {
      suppressClick.current = false;
    }, 0);
    if (commit && target && target !== location.pathname) navigate(target);
  };

  const dockButton = (
    path: string,
    label: string,
    icon: ReactNode,
    tint: string,
    badge?: ReactNode
  ) => (
    <button
      key={path}
      type="button"
      data-dock-path={path}
      style={{ "--tint": tint } as CSSProperties}
      aria-label={label}
      aria-current={location.pathname === path ? "page" : undefined}
      data-tooltip-id={tooltipId}
      data-tooltip-content={label}
      className={cn("nav-dock__button", {
        // Only the real page grows: growing the previewed one mid-drag shifts the items
        // under the pointer and makes the dock jump.
        "nav-dock__button--active": location.pathname === path,
      })}
      onClick={() => {
        if (suppressClick.current) {
          suppressClick.current = false;
          return;
        }
        if (path !== location.pathname) navigate(path);
      }}
    >
      {icon}
      {mobileLayout && (
        <span className="nav-dock__label">
          <span>{label}</span>
        </span>
      )}
      {badge}
    </button>
  );

  const downloadsLabel = () => {
    if (!downloads) return t("downloads");
    const { kind, percent, count } = downloads;
    if (kind === "paused" || kind === "queued")
      return t(`dock_${kind}`, { count });
    const status =
      percent === null ? t("dock_preparing") : t(`dock_${kind}`, { percent });
    return count ? t("dock_waiting", { status, count }) : status;
  };

  const downloadsBadge = () => {
    if (!downloads) return null;
    const { kind, percent, count } = downloads;
    const Icon = DOWNLOAD_ICONS[kind];
    const isLive = kind === "downloading" || kind === "extracting";
    return (
      <span
        className={cn("nav-dock__status", { "nav-dock__status--live": isLive })}
        aria-hidden="true"
      >
        {/* The button is already a download arrow, so only the other states need an icon. */}
        {(kind !== "downloading" || percent === null) && <Icon size={10} />}
        {isLive ? percent !== null && `${percent}%` : count}
      </span>
    );
  };

  return (
    <nav
      ref={dockRef}
      className={cn("nav-dock", { "nav-dock--dragging": isDragging })}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => endDrag(event, true)}
      onPointerCancel={(event) => endDrag(event, false)}
    >
      <span
        ref={indicatorRef}
        className="nav-dock__indicator"
        aria-hidden="true"
        style={
          indicator
            ? ({
                height: indicator.height,
                "--tint": indicator.tint,
              } as CSSProperties)
            : { opacity: 0 }
        }
      />
      {routes
        .filter(({ requiresAuth }) => !requiresAuth || userDetails)
        .filter(({ path }) => !isAndroidApp || !MOBILE_HIDDEN.has(path))
        .map(({ nameKey, path, render, tint }) =>
          dockButton(
            path,
            path === "/downloads" ? downloadsLabel() : t(nameKey),
            render(),
            tint,
            path === "/downloads"
              ? downloadsBadge()
              : path === "/friends" && hasUnread && (
                  <span
                    className="nav-dock__badge"
                    role="img"
                    aria-label={tMessapp("unread")}
                  />
                )
          )
        )}
      {/* On phones a page can stack its own icons above the dock (Friends does). */}
      {mobileLayout && <div id="nav-dock-slot" className="nav-dock__slot" />}
      {!mobileLayout && (
        <Tooltip id={tooltipId} place="right" hidden={isDragging} />
      )}
    </nav>
  );
}
