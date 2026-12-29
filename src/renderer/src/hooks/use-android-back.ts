import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { exit, onBackButtonPress } from "@tauri-apps/api/app";

import { showToast } from "@renderer/features";
import { isAndroidApp } from "@renderer/device";
import { logger } from "@renderer/logger";
import { backAction, EXIT_WINDOW_MS } from "./android-back-core";
import { useAppDispatch } from "./redux";

// Each of these closes on Escape.
const OVERLAYS =
  "dialog[open], [role=dialog], [role=menu], .context-menu, .filter-dropdown__menu, .friends__attach";

// Levels inside a page that are not in the history: Back presses the first one's own button.
const INNER_BACK = [
  "[data-chat-back]",
  "[data-server-back]",
  "[data-first-tab]",
];

const innerBack = () =>
  INNER_BACK.map((selector) =>
    document.querySelector<HTMLElement>(selector)
  ).find(Boolean);

/** A native popover closes on a real Escape only. An old WebView has none, and throws on the selector. */
const openPopover = () =>
  "popover" in HTMLElement.prototype
    ? document.querySelector<HTMLElement>(":popover-open")
    : null;

/** Android's Back: closes overlays, steps back to a dock page and its first view, then asks before exiting. */
export function useAndroidBack() {
  const { t } = useTranslation("app");
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const askedAt = useRef(-Infinity);

  // Moving to another page takes the exit offer back.
  useEffect(() => {
    askedAt.current = -Infinity;
  }, [pathname]);

  const onBack = () => {
    const popover = openPopover();
    if (popover) {
      popover.hidePopover();
      return;
    }
    const now = performance.now();
    const inner = innerBack();
    const action = backAction({
      overlayOpen: document.querySelector(OVERLAYS) !== null,
      chatInfoOpen: inner?.matches("[data-chat-back]") ?? false,
      innerOpen: inner !== undefined,
      pathname,
      search,
      sinceAskedMs: now - askedAt.current,
    });

    if (action === "close-overlay") {
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    } else if (action === "step-back") {
      // React Router numbers its entries; 0 has nothing of ours behind it.
      if (window.history.state?.idx > 0) navigate(-1);
      else navigate("/", { replace: true });
    } else if (action === "leave-inner") {
      inner?.click();
    } else if (action === "ask") {
      askedAt.current = now;
      dispatch(
        showToast({
          title: t("press_back_again_to_exit"),
          type: "hint",
          duration: EXIT_WINDOW_MS,
        })
      );
    } else {
      exit().catch((error) => logger.error("Failed to exit", error));
    }
  };

  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  });

  useEffect(() => {
    if (!isAndroidApp) return;
    const listener = onBackButtonPress(() => latest.current());
    listener.catch((error) => logger.error("No back button events", error));
    return () => {
      listener.then((handle) => handle.unregister()).catch(() => {});
    };
  }, []);
}
