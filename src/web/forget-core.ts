// "Forget this browser" for what localStorage holds. A mark says what is still to delete, so a page
// that closes half way goes on at the next visit.
type Store = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem" | "key" | "length"
>;

const MARK = "chimaera-forget:";
const SESSION = "chimaera-messapp-auth";
const ROOMS = "messapp-dm-rooms";
// These hold an ID that is not the account's: the friend of a chat, and a random one for the GIF search.
const NOT_ITS_ID = /^(?:chimaera-chat-e2ee:|messapp:klipy-customer$)/;
const UUID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/i;

const keysOf = (store: Store) =>
  Array.from({ length: store.length }, (_, i) => store.key(i) ?? "");

const parse = (text: string | null) => {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return null;
  }
};

export const startForgetting = (store: Store, uid: string) =>
  store.setItem(MARK + uid, "all");

/** The accounts whose messages and keys are still to delete. */
export const toForget = (store: Store) =>
  keysOf(store)
    .filter((key) => key.startsWith(MARK))
    .map((key) => key.slice(MARK.length));

export const endForgetting = (store: Store, uid: string) =>
  store.removeItem(MARK + uid);

/** For the other tabs: this storage change means the account was forgotten. */
export const saysForgotten = (key: string | null, value: string | null) =>
  Boolean(key?.startsWith(MARK)) && value === "chat";

/** Deletes everything saved for the account but the mark, its session included. */
export const forgetSaved = (store: Store, uid: string) => {
  const rooms = Object.entries(parse(store.getItem(ROOMS)) ?? {}).filter(
    ([key]) => !key.startsWith(uid)
  );
  if (rooms.length)
    store.setItem(ROOMS, JSON.stringify(Object.fromEntries(rooms)));
  else store.removeItem(ROOMS);
  if (parse(store.getItem(SESSION))?.user?.id === uid)
    store.removeItem(SESSION);

  const others = () => keysOf(store).filter((key) => !key.startsWith(MARK));
  for (const key of others()) {
    // Another account's key can name this one second, as the friend of a chat.
    if (
      NOT_ITS_ID.test(key) ||
      UUID.exec(key)?.[0] === uid ||
      store.getItem(key) === uid
    )
      store.removeItem(key);
  }
  // Settings belong to no account by name. They go too, unless someone else uses this browser.
  const shared = others().some(
    (key) => UUID.test(key) || UUID.test(store.getItem(key) ?? "")
  );
  if (!shared) others().forEach((key) => store.removeItem(key));
  store.setItem(MARK + uid, "chat");
};

/** Before the app reads anything: goes on where a closed page stopped. */
export const forgetSavedAtStart = (store: Store) => {
  for (const uid of toForget(store))
    if (store.getItem(MARK + uid) === "all") forgetSaved(store, uid);
};
