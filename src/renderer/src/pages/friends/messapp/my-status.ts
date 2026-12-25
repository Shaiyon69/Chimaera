import { useSyncExternalStore } from "react";

import { toStatus, type PresenceStatus } from "./presence-core";

// Kept on this device, as muted chats are: each device tracks its own presence.
const STATUS_KEY = "messapp:status";

const load = (): PresenceStatus => {
  try {
    return toStatus(localStorage.getItem(STATUS_KEY));
  } catch {
    return "online";
  }
};

const listeners = new Set<() => void>();
let status = load();

export const getMyStatus = () => status;

export const setMyStatus = (next: PresenceStatus) => {
  status = next;
  try {
    localStorage.setItem(STATUS_KEY, next);
  } catch {
    // Storage off: the status lasts until the app restarts.
  }
  listeners.forEach((listener) => listener());
};

export const onMyStatus = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useMyStatus = () => useSyncExternalStore(onMyStatus, getMyStatus);
