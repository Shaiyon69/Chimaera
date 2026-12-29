import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { useSyncExternalStore } from "react";

import { logger } from "@renderer/logger";
import { messapp } from "@renderer/pages/friends/messapp/client";
import { isSuspended } from "@renderer/pages/friends/messapp/errors";
import { keepChecking } from "@renderer/pages/friends/messapp/keep-checking";
import { logoutMessapp } from "@renderer/pages/friends/messapp/use-messapp";
import {
  type Answer,
  nextScreen,
  readAccess,
  type Screen,
} from "./access-core";
import { stopChat } from "./stop-chat";

const ANSWER_MS = 10_000;

let screen: Screen = "starting";
const listeners = new Set<() => void>();

const show = (next: Screen) => {
  if (next === screen) return;
  if (screen === "open") stopChat();
  screen = next;
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useScreen = () => useSyncExternalStore(subscribe, () => screen);

// undefined until the browser's saved session was read.
let userId: string | null | undefined;
// Tells an answer for an account that has since left from a current one.
let round = 0;
let stopChecks = () => {};

const ask = async (): Promise<Answer> => {
  const { data, error } = await messapp.auth.getSession();
  if (isSuspended(error)) return "suspended";
  // Offline, a session that needs renewing reads as none. It is still there.
  if (!data.session)
    return isAuthRetryableFetchError(error) ? null : "signed_out";
  return readAccess(await messapp.rpc("own_web_access"));
};

// Offline, the library keeps trying for longer than a person should wait.
const askInTime = () =>
  Promise.race([
    ask().catch((err) => {
      logger.error("Failed to check web access", err);
      return null;
    }),
    new Promise<null>((resolve) => setTimeout(resolve, ANSWER_MS, null)),
  ]);

/** Asks from the start again: after a sign-in, or when the person tries again. */
export const restartAccess = () => {
  const own = ++round;
  stopChecks();
  show("starting");
  stopChecks = keepChecking(async () => {
    const answer = await askInTime();
    // The library signs a suspended account out before it reports why.
    const signedOutFirst = answer === "suspended" && !userId;
    if (own !== round && !signedOutFirst) return;
    // Without this, signing in again to the same account would look like no change.
    if (answer === "signed_out") userId = null;
    show(nextScreen(screen, answer));
    if (answer === "suspended") await endSession();
  });
};

const leave = () => {
  round++;
  stopChecks();
  show(nextScreen(screen, "signed_out"));
};

/** Ends this browser's session only. The other devices stay signed in. */
const endSession = async () => {
  const own = round;
  await logoutMessapp(userId ?? null).catch((err) =>
    logger.error("Failed to sign out", err)
  );
  // The library's own sign-out event normally came first, and someone may have signed in since.
  if (own === round) leave();
};

/** The sign-in form waits until the saved session is gone, which can take a while offline. A
 * person who closes the page earlier must not think they are signed out. */
export const signOutHere = () => {
  round++;
  stopChecks();
  show("signing_out");
  return endSession();
};

/** Call once, before the first render. */
export const startAccess = () => {
  messapp.auth.onAuthStateChange((event, session) => {
    const next = session?.user.id ?? null;
    if (event === "INITIAL_SESSION") {
      // None can also mean offline, which only the first check can tell.
      userId ??= next ?? undefined;
      return;
    }
    if (next === userId) return;

    userId = next;
    if (next) {
      // Later, because the library waits for this callback before it answers anything else.
      setTimeout(restartAccess);
      return;
    }
    leave();
  });
  restartAccess();
};
