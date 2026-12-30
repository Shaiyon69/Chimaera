import { useEffect, useSyncExternalStore } from "react";

import { isWebsite } from "@renderer/device";
import { logger } from "@renderer/logger";

import {
  deviceNameFor,
  type E2eePhase,
  phaseAfterError,
  phaseFor,
} from "./e2ee-start-core";
import { takeFromOtherTab } from "./one-tab";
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

export const deviceName = () => deviceNameFor(navigator.userAgent, isWebsite);

// One value for the whole app, set on sign-in.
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
    const next = phaseFor(status, isWebsite);
    if (next !== "set_up") return settle(next);
    // Never the website: a person must see the code there. The check keeps this out of its build.
    if (!isWebsite) {
      // Nobody sees this first code: the banner makes a new one when the user asks.
      await window.electron.chatSetup(token, deviceName());
      localStorage.setItem(BACKUP_BANNER, "1");
      settle("ready");
    }
  } catch (err) {
    logger.error("Failed to start encrypted chat", err);
    settle(phaseAfterError(err));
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

/** The website's worker crashed, or another tab took the chats. The person can start it again. */
export const loseE2ee = (next: "error" | "elsewhere") => {
  if (owner) setPhase(next);
};

/** The person left, or the page locked. A call that is still running changes nothing after this. */
export const stopE2ee = () => {
  owner = null;
  running = null;
  setPhase("off");
};

/** Starts chat and brings old messages in. */
export const openE2ee = async (userId: string) => {
  const started = startE2ee(userId);
  // The website has nowhere to put them before its chat is open. In the apps old DMs are copied
  // whether or not setup works.
  if (isWebsite) {
    await started;
    if (owner !== userId || phase !== "ready") return;
  }
  void fillChats();
};

/** Website only: moves the chats from the tab that has them to this one. */
export const moveE2eeHere = async (userId: string) => {
  setPhase("loading");
  const free = await takeFromOtherTab(userId).catch((err) => {
    logger.error("Failed to take the chats from the other tab", err);
    return false;
  });
  if (owner !== userId) return;
  if (free) await openE2ee(userId);
  else setPhase("stuck");
};

/** App-level: runs setup on sign-in. If it fails, chats stay on the old format. */
export function useChatSetup(userId: string | null) {
  useEffect(() => {
    if (!userId) {
      stopE2ee();
      return;
    }
    void openE2ee(userId);
  }, [userId]);
}
