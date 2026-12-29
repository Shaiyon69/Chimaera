import { useSyncExternalStore } from "react";

import { readIds, writeIds } from "./id-list";
import { savedQuickReactions } from "./reactions-core";

// shortcut: kept on this device; store it with the profile when people want it on every device.
const KEY = "messapp-quick-reactions";

let current = savedQuickReactions(readIds(KEY));
const listeners = new Set<() => void>();

const show = (emojis: string[]) => {
  current = emojis;
  for (const listener of listeners) listener();
};

// The overlay is a window of its own.
window.addEventListener("storage", (event) => {
  if (event.key === KEY) show(savedQuickReactions(readIds(KEY)));
});

export const setQuickReactions = (emojis: string[]) =>
  show(writeIds(KEY, emojis));

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** My six quick reactions. The first is also what a double tap sends. */
export const useQuickReactions = () =>
  useSyncExternalStore(subscribe, () => current);
