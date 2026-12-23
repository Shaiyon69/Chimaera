import { useSyncExternalStore } from "react";

import { readIds, writeIds } from "./id-list";

// Kept on this device, as pinned chats are; the shared schema has no place for them.
const mutedKey = (userId: string) => `messapp-muted:${userId}`;

const NONE: string[] = [];
const listeners = new Set<() => void>();
let owner: string | null = null;
let muted = NONE;

/** Muted chats, by friend or group id. The same array until it changes. */
export const readMuted = (userId: string | null) => {
  if (!userId) return NONE;
  if (owner !== userId) {
    owner = userId;
    muted = readIds(mutedKey(userId));
  }
  return muted;
};

export const toggleMuted = (userId: string, id: string) => {
  const current = readMuted(userId);
  muted = writeIds(
    mutedKey(userId),
    current.includes(id) ? current.filter((m) => m !== id) : [...current, id]
  );
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useMutedChats = (userId: string | null) =>
  useSyncExternalStore(subscribe, () => readMuted(userId));
