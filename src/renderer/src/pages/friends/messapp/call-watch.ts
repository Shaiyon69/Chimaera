import { logger } from "@renderer/logger";

import { openLink, type LinkSignal } from "./call-link";
import { getCall } from "./call-session";
import type { ScreenWindow } from "./call-view-core";

/**
 * A track can't leave its page, so a friend's screen goes from this window to the overlay's over a
 * connection inside the computer. It exists only while someone watches.
 */
// shortcut: the picture is encoded again at full size, about half a CPU core at 1080p; send a
// smaller one (scaleResolutionDownBy) if that slows games down.
interface Watcher {
  key: string;
  track?: MediaStreamTrack;
  link?: ReturnType<typeof openLink>;
}

const watchers = new Map<ScreenWindow, Watcher>();

/** Follows the call: a screen can stop, or come back on a new track after a dropped connection. */
export const syncWatchers = () => {
  for (const [target, watcher] of watchers) {
    const { key } = watcher;
    const track = getCall()?.media.find((item) => item.key === key)?.track;
    if (track === watcher.track) continue;
    watcher.link?.close();
    watcher.track = track;
    watcher.link =
      track &&
      openLink(
        { key, kind: "screen", offers: true },
        {
          track,
          local: true,
          send: (signal) =>
            void window.electron
              .sendScreenSignal(target, signal)
              .catch((err) => logger.warn("Failed to show a screen", err)),
          onTrack: () => {},
        }
      );
  }
};

export const unwatchScreen = (target: ScreenWindow, key?: string) => {
  const watcher = watchers.get(target);
  // It may be watching another one by now.
  if (!watcher || (key && watcher.key !== key)) return;
  watcher.link?.close();
  watchers.delete(target);
};

export const watchScreen = (target: ScreenWindow, key: string) => {
  unwatchScreen(target);
  watchers.set(target, { key });
  syncWatchers();
};

export const takeScreenSignal = (target: ScreenWindow, signal: LinkSignal) => {
  const watcher = watchers.get(target);
  if (watcher?.key === signal.key) watcher.link?.receive(signal);
};
