// The phone's dock pages: Back here leaves the app instead of replaying past tabs.
const ROOT_PAGES = new Set(["/", "/library", "/friends"]);

export const EXIT_WINDOW_MS = 2000;

export type BackAction = "close-overlay" | "step-back" | "ask" | "exit";

export function backAction({
  overlayOpen,
  pathname,
  search,
  sinceAskedMs,
}: {
  overlayOpen: boolean;
  pathname: string;
  search: string;
  sinceAskedMs: number;
}): BackAction {
  if (overlayOpen) return "close-overlay";
  // An open chat is /friends?open=<id>, one step above the friends list.
  const chatOpen =
    pathname === "/friends" && new URLSearchParams(search).has("open");
  if (!ROOT_PAGES.has(pathname) || chatOpen) return "step-back";
  return sinceAskedMs < EXIT_WINDOW_MS ? "exit" : "ask";
}
