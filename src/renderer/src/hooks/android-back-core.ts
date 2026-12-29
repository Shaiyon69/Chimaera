// The phone's dock pages: Back here leaves the app instead of replaying past tabs.
const ROOT_PAGES = new Set(["/", "/library", "/friends"]);

export const EXIT_WINDOW_MS = 2000;

export type BackAction =
  | "close-overlay"
  | "step-back"
  | "leave-inner"
  | "ask"
  | "exit";

export function backAction({
  overlayOpen,
  chatInfoOpen,
  innerOpen,
  pathname,
  search,
  sinceAskedMs,
}: {
  overlayOpen: boolean;
  /** The open chat's info screen covers it. */
  chatInfoOpen: boolean;
  /** The page itself shows something one level in, such as an opened server. */
  innerOpen: boolean;
  pathname: string;
  search: string;
  sinceAskedMs: number;
}): BackAction {
  if (overlayOpen) return "close-overlay";
  if (chatInfoOpen) return "leave-inner";
  // An open chat is /friends?open=<id>, one step above the friends list.
  const chatOpen =
    pathname === "/friends" && new URLSearchParams(search).has("open");
  // The store is /?browse, one step above Home.
  const storeOpen =
    pathname === "/" && new URLSearchParams(search).has("browse");
  if (!ROOT_PAGES.has(pathname) || chatOpen || storeOpen) return "step-back";
  if (innerOpen) return "leave-inner";
  return sinceAskedMs < EXIT_WINDOW_MS ? "exit" : "ask";
}
