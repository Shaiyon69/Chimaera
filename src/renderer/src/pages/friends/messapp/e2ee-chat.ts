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

export const deviceName = () =>
  navigator.userAgent.includes("Windows")
    ? "Chimaera on Windows"
    : "Chimaera on Linux";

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
let running: Promise<void> | null = null;

/** Sets this device up silently the first time, or marks it as needing the recovery code. */
export const startE2ee = () =>
  (running ??= (async () => {
    setPhase("loading");
    try {
      const status = await window.electron.chatStatus(await chatToken());
      if (status.registered) return setPhase("ready");
      if (status.needsRecovery) return setPhase("recover");
      // Nobody sees this first code: the banner makes a new one when the user asks.
      await window.electron.chatSetup(await chatToken(), deviceName());
      localStorage.setItem(BACKUP_BANNER, "1");
      setPhase("ready");
    } catch (err) {
      logger.error("Failed to start encrypted chat", err);
      setPhase("error");
    } finally {
      running = null;
    }
  })());

export const restoreE2ee = async (code: string) => {
  await window.electron.chatRestore(await chatToken(), code, deviceName());
  setPhase("ready");
};

/** App-level: runs setup on sign-in. If it fails, chats stay on the old format. */
export function useChatSetup(userId: string | null) {
  useEffect(() => {
    if (!userId) {
      setPhase("off");
      return;
    }
    void startE2ee();
    // Old DMs are copied whether or not setup works; each room only once.
    void chatToken()
      .then((token) => window.electron.chatImportAll(token))
      .catch((err) => logger.error("Failed to copy old chats", err));
  }, [userId]);
}
