// The test page, driven by scripts/check-chat-web.mjs. It uses the site's own client and worker;
// only the WebAssembly is another build, whose "test:" calls have an in-memory server.
import { takeFromOtherTab } from "../../src/renderer/src/pages/friends/messapp/one-tab";
import { type ChatClient, openChat } from "../../src/web/chat/client";

/** Everything that crossed between the page and its workers. */
const transcript: string[] = [];
let arrived = () => {};

const RealWorker = globalThis.Worker;
globalThis.Worker = class extends RealWorker {
  constructor(url: string | URL, options?: WorkerOptions) {
    super(url, options);
    this.addEventListener("message", ({ data }) => {
      if (data.arrived) return arrived();
      transcript.push(JSON.stringify(data));
    });
  }

  postMessage(message: unknown) {
    transcript.push(JSON.stringify(message));
    super.postMessage(message);
  }
};

const clients = new Map<string, ChatClient>();

const client = (uid: string) => {
  const open = clients.get(uid);
  if (!open) throw new Error(`${uid} is not open`);
  return open;
};

const moved: string[] = [];

const test = {
  transcript,
  /** The accounts whose chats another tab took. */
  moved,
  take: (uid: string) => takeFromOtherTab(uid),
  /** Holds an account's lock and answers nobody, as a frozen tab does. */
  freeze: (uid: string) =>
    new Promise<void>((held) => {
      void navigator.locks.request(`chimaera-chat:${uid}`, () => {
        held();
        return new Promise<never>(() => {});
      });
    }),
  open: async (uid: string) => {
    const opened = await openChat(
      uid,
      () => {},
      (toOtherTab) => {
        if (toOtherTab) moved.push(uid);
      }
    );
    clients.set(uid, opened);
    return { lost: opened.lost };
  },
  close: (uid: string) => client(uid).stop(),
  /** A second worker for an account that is open already. */
  openAgain: (uid: string) =>
    openChat(uid, () => {}).then(
      () => "opened",
      (error) => String(error)
    ),
  invoke: (uid: string, channel: string, ...args: unknown[]) =>
    client(uid).invoke(channel, ...args),
  /** One call against the in-memory server, which this page keeps between calls and reloads. */
  call: async (uid: string, name: string, ...args: unknown[]) => {
    const world = JSON.parse(localStorage.getItem("world") ?? "{}");
    const { world: after, ...result } = await client(uid).invoke(
      `test:${name}`,
      world,
      uid,
      ...args
    );
    localStorage.setItem("world", JSON.stringify(after));
    return result;
  },
  /** Sends, and ends the worker at the moment the message reaches the server. */
  killWhileSending: (uid: string, room: string, id: string, text: string) =>
    new Promise<void>((resolve) => {
      arrived = () => {
        client(uid).stop();
        resolve();
      };
      test.call(uid, "send", room, id, `hold ${text}`).catch(() => undefined);
    }),
  addRoom: (room: string, members: string[]) => {
    const world = JSON.parse(localStorage.getItem("world") ?? "{}");
    world.rooms = { ...world.rooms, [room]: members };
    localStorage.setItem("world", JSON.stringify(world));
  },
  deleteFiles: async () => {
    const root = await navigator.storage.getDirectory();
    // @ts-expect-error: TypeScript's page types leave the folder's names out.
    for await (const name of root.keys())
      await root.removeEntry(name, { recursive: true });
  },
  deleteSecrets: () =>
    new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase("chimaera-chat");
      request.onsuccess = resolve;
      request.onerror = reject;
    }),
  /** Whether a script on the page can read the key that seals the secrets. */
  readKey: (uid: string) =>
    new Promise<string>((resolve) => {
      const request = indexedDB.open("chimaera-chat");
      request.onsuccess = () => {
        const row = request.result
          .transaction("secrets")
          .objectStore("secrets")
          .get(uid);
        row.onsuccess = () => {
          request.result.close();
          crypto.subtle.exportKey("raw", row.result.key).then(
            () => resolve("readable"),
            () => resolve("refused")
          );
        };
      };
    }),
};

Object.assign(globalThis, { test });
