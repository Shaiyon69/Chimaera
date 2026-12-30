// The page's one open chat. src/web/electron.ts imports this before the page's globals exist, so
// nothing here may import a renderer module that reads them.
import { OPEN_ELSEWHERE } from "../../renderer/src/pages/friends/messapp/e2ee-start-core";
import { finishForgetting } from "../forget";
import { type ChatClient, openChat, type PageCall } from "./client";
import { wipeChat } from "./wipe";

type RoomsListener = (rooms: string[]) => void;
/** Removed: another device took this browser off the account, and its chats are deleted. */
type End = "moved" | "crashed" | "removed";

const REMOVAL_ANSWER_MS = 3000;
const REMOVAL_CHECK_EVERY_MS = 60_000;

let session: { uid: string; client: Promise<ChatClient> } | null = null;
let onEnd: (why: End) => void = () => {};
let pageCall: PageCall | undefined;
const roomsListeners = new Set<RoomsListener>();

/** Tells the page that these rooms have new messages in this browser's store. */
export const announceRooms = (rooms: string[]) =>
  roomsListeners.forEach((listener) => listener(rooms));

export const listenToRooms = (listener: RoomsListener) => {
  roomsListeners.add(listener);
  return () => {
    roomsListeners.delete(listener);
  };
};

/** Called when the chats ended by themselves, not when `closeChat` ends them. */
export const setEndListener = (listener: (why: End) => void) => {
  onEnd = listener;
};

/** The call that ends when another tab takes the chats. */
export const setPageCall = (call: PageCall) => {
  pageCall = call;
};

/** Ends the worker and frees its storage for another tab. The saved chats stay. */
export const closeChat = () => {
  const closing = session;
  session = null;
  // One that is still opening ends as soon as it has opened. If it fails, it ended itself.
  closing?.client.then(
    (client) => client.stop(),
    () => {}
  );
};

const accountOf = (accessToken: string): string => {
  const payload = accessToken.split(".")[1] ?? "";
  return JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))).sub;
};

const openFor = (uid: string) => {
  if (session?.uid === uid) return session.client;
  closeChat();
  const forget = () => {
    if (session !== opened) return false;
    session = null;
    return true;
  };
  const opened = {
    uid,
    client: openChat(
      uid,
      announceRooms,
      (moved) => {
        if (forget()) onEnd(moved ? "moved" : "crashed");
      },
      pageCall
    ),
  };
  session = opened;
  // The next try must start a new worker.
  opened.client.catch(forget);
  return opened.client;
};

/** One chat channel, the access token first. Only `chatStatus`, the first call, starts the worker. */
export const chatChannel =
  (channel: string) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async (accessToken: string, ...args: unknown[]): Promise<any> => {
    const uid = accountOf(accessToken);
    if (channel !== "chatStatus" && session?.uid !== uid)
      throw new Error("Chat is not open");
    try {
      return await (await openFor(uid)).invoke(channel, accessToken, ...args);
    } catch (error) {
      // A removed browser's syncs and sends fail.
      if (session && Date.now() - checkedAt > REMOVAL_CHECK_EVERY_MS)
        void deleteIfRemoved(uid, accessToken).then(tellRemoved);
      throw error;
    }
  };

let checkedAt = 0;
let checking: Promise<boolean> | null = null;

/** Deletes the chats if the account took this browser off its list. No clear answer deletes nothing. */
const deleteIfRemoved = (uid: string, accessToken: string) => {
  checkedAt = Date.now();
  checking ??= (async () => {
    const asked = session;
    const client = await asked?.client;
    const gone = await client?.invoke("chatWasRemoved", accessToken);
    if (gone !== true || session !== asked) return false;
    closeChat();
    // If this fails after the keys are gone, the next start clears the rest.
    await wipeChat(uid).catch(() => {});
    return true;
  })()
    .catch(() => false)
    .finally(() => {
      checking = null;
    });
  return checking;
};

const tellRemoved = (removed: boolean) => {
  if (removed) onEnd("removed");
};

/** `chatStatus`, after deleting what this browser may no longer keep. */
export const openStatus: typeof window.electron.chatStatus = async (
  accessToken
) => {
  const uid = accountOf(accessToken);
  if (!(await finishForgetting(uid))) throw new Error(OPEN_ELSEWHERE);
  const ask = chatChannel("chatStatus");
  const status = await ask(accessToken);
  if (!status.registered) return status;
  const check = deleteIfRemoved(uid, accessToken);
  // Always, because the caller may not be the one that starts the chats. That one is not started twice.
  void check.then(tellRemoved);
  // A slow server must not keep the chats closed.
  const removed = await Promise.race([
    check,
    new Promise<null>((resolve) =>
      setTimeout(resolve, REMOVAL_ANSWER_MS, null)
    ),
  ]);
  return removed ? ask(accessToken) : status;
};
