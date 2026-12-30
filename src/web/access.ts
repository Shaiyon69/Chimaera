import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { useSyncExternalStore } from "react";

import { logger } from "@renderer/logger";
import { messapp } from "@renderer/pages/friends/messapp/client";
import { chatToken } from "@renderer/pages/friends/messapp/e2ee-chat";
import { isSuspended } from "@renderer/pages/friends/messapp/errors";
import { keepChecking } from "@renderer/pages/friends/messapp/keep-checking";
import { takeFromOtherTab } from "@renderer/pages/friends/messapp/one-tab";
import { logoutMessapp } from "@renderer/pages/friends/messapp/use-messapp";
import {
  type Answer,
  nextScreen,
  readAccess,
  type Screen,
} from "./access-core";
import { chatChannel, closeChat } from "./chat/session";
import { finishForgetting } from "./forget";
import {
  forgetSaved,
  saysForgotten,
  startForgetting,
  toForget,
} from "./forget-core";
import { dropSubscription } from "./push-browser";
import { stopChat } from "./stop-chat";
import { leaveCall } from "@renderer/pages/friends/messapp/call-session";

const ANSWER_MS = 10_000;

let screen: Screen = "starting";
const listeners = new Set<() => void>();

const dropNotifications = () =>
  step("drop the notifications", dropSubscription);

const show = (next: Screen) => {
  if (next === screen) return;
  if (screen === "open") stopChat();
  screen = next;
  // Also when the session was ended from elsewhere.
  if (next === "sign_in" || next === "suspended") void dropNotifications();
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
// Until everything is deleted, the sign-in form must not show.
let forgetting = false;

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
  if (forgetting) return;
  round++;
  stopChecks();
  show(nextScreen(screen, "signed_out"));
};

/** Ends this browser's session only. The other devices stay signed in. */
const endSession = async () => {
  const own = round;
  await dropNotifications();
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

/** Takes this browser off the account's device list. */
const leaveDeviceList = async (uid: string, signal: AbortSignal) => {
  const token = await chatToken();
  await takeFromOtherTab(uid);
  // Too late: the chats may be deleted by now, and this would open them again.
  if (signal.aborted) return;
  const { registered } = await chatChannel("chatStatus")(token);
  if (registered) await chatChannel("chatRemoveSelf")(token);
};

/** Waits for one step of forgetting. None may keep the rest from being deleted. */
const step = async (
  what: string,
  run: (signal: AbortSignal) => Promise<unknown>
) => {
  const signal = AbortSignal.timeout(ANSWER_MS);
  try {
    await Promise.race([
      run(signal),
      new Promise((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason))
      ),
    ]);
  } catch (err) {
    logger.error(`Failed to ${what}`, err);
  }
};

/** Signs out and deletes all this browser saved for the account. What a closed page or another tab
 * holds up goes on at the next visit. */
export const forgetHere = async () => {
  const uid = userId;
  if (!uid) return signOutHere();
  forgetting = true;
  startForgetting(localStorage, uid);
  round++;
  stopChecks();
  show("signing_out");
  await dropNotifications();
  // Fails offline and on the only device. The list drops an unused browser after 60 days.
  await step("leave the device list", (signal) => leaveDeviceList(uid, signal));
  closeChat();
  await step("sign out", () => logoutMessapp(uid));
  await step("delete the chats", () => finishForgetting(uid));
  forgetSaved(localStorage, uid);
  await step("delete the chats", () => finishForgetting(uid));
  // Loading again also empties the memory. An invite in the path stays.
  history.replaceState(null, "", location.pathname);
  if (navigator.onLine) return location.reload();
  forgetting = false;
  leave();
  window.addEventListener("online", () => location.reload());
};

/** Call once, before the first render. */
export const startAccess = () => {
  for (const uid of toForget(localStorage))
    finishForgetting(uid).catch((err) =>
      logger.error("Failed to delete a forgotten account's chats", err)
    );
  window.addEventListener("storage", ({ key, newValue }) => {
    // This tab still has the account's data in memory, and could save it again.
    if (!saysForgotten(key, newValue)) return;
    // A call would hold the page open with a question.
    leaveCall();
    location.reload();
  });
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
