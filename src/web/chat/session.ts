// The page's one open chat. src/web/electron.ts imports this before the page's globals exist, so
// nothing here may import a renderer module that reads them.
import { type ChatClient, openChat } from "./client";

type RoomsListener = (rooms: string[]) => void;

let session: { uid: string; client: Promise<ChatClient> } | null = null;
let onEnd: (moved: boolean) => void = () => {};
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

/** Called when the worker crashed or its chats moved to another tab, not when `closeChat` ends it. */
export const setEndListener = (listener: (moved: boolean) => void) => {
  onEnd = listener;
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
    client: openChat(uid, announceRooms, (moved) => {
      if (forget()) onEnd(moved);
    }),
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
    return (await openFor(uid)).invoke(channel, accessToken, ...args);
  };
