import { useEffect, useSyncExternalStore } from "react";

import { logger } from "@renderer/logger";

import { currentAccessToken } from "./use-messapp";

/** `<flag>:<peer id>` is "1" once that chat moved to the new format; it never goes back. */
export const E2EE_FLAG = "chimaera-chat-e2ee";

/** Set after this PC's first setup; cleared when the user saves a code or dismisses the banner. */
export const BACKUP_BANNER = "chimaera-chat-backup";

export const chatToken = async () => {
  const value = await currentAccessToken();
  if (!value) throw new Error("Not signed in");
  return value;
};

export const deviceName = () => {
  // Android's user agent also says Linux.
  const system = ["Windows", "Android"].find((name) =>
    navigator.userAgent.includes(name)
  );
  return `Chimaera on ${system ?? "Linux"}`;
};

/** Where this device stands; one value for the whole app, set on sign-in. */
export type E2eePhase = "off" | "loading" | "recover" | "ready" | "error";

let phase: E2eePhase = "off";
const listeners = new Set<() => void>();
const setPhase = (next: E2eePhase) => {
  phase = next;
  listeners.forEach((listener) => listener());
};

export const useE2eePhase = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => phase
  );

// Each setup call makes a new code and replaces the last one on the server, so StrictMode's
// second effect run must share the first call.
let running: { userId: string; done: Promise<void> } | null = null;

/** The signed-in user; a call started for the one before must not set the phase. */
let owner: string | null = null;

const setUp = async (userId: string) => {
  const settle = (next: E2eePhase) => {
    if (owner === userId) setPhase(next);
  };
  settle("loading");
  try {
    // One token for both calls: a later one could belong to the next user.
    const token = await chatToken();
    if (owner !== userId) return;
    const status = await window.electron.chatStatus(token);
    if (status.registered) return settle("ready");
    if (status.needsRecovery) return settle("recover");
    // Nobody sees this first code: the banner makes a new one when the user asks.
    await window.electron.chatSetup(token, deviceName());
    localStorage.setItem(BACKUP_BANNER, "1");
    settle("ready");
  } catch (err) {
    logger.error("Failed to start encrypted chat", err);
    settle("error");
  }
};

/** Sets this device up silently the first time, or marks it as needing the recovery code. */
export const startE2ee = (userId: string) => {
  owner = userId;
  if (running?.userId === userId) return running.done;
  const run = {
    userId,
    done: setUp(userId).finally(() => {
      if (running === run) running = null;
    }),
  };
  running = run;
  return run.done;
};

/** Copies old DMs over and fills chats in from the backup, so opening one is quick. Each room once. */
const fillChats = () =>
  chatToken()
    .then((token) => window.electron.chatImportAll(token))
    .catch((err) => logger.error("Failed to copy old chats", err));

export const restoreE2ee = async (code: string) => {
  const userId = owner;
  await window.electron.chatRestore(await chatToken(), code, deviceName());
  if (owner === userId) setPhase("ready");
  void fillChats();
};

/** App-level: runs setup on sign-in. If it fails, chats stay on the old format. */
export function useChatSetup(userId: string | null) {
  useEffect(() => {
    if (!userId) {
      owner = null;
      setPhase("off");
      return;
    }
    void startE2ee(userId);
    // Old DMs are copied whether or not setup works.
    void fillChats();
  }, [userId]);
}
