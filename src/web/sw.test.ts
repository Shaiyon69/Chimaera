import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const code = readFileSync(new URL("./public/sw.js", import.meta.url), "utf8");
const SITE = "https://chimaera-app.vercel.app";

const start = (pages: { url: string; visibilityState: string }[]) => {
  const did: unknown[] = [];
  const handlers: Record<string, (event: unknown) => void> = {};
  const self = {
    addEventListener: (name: string, run: (event: unknown) => void) => {
      handlers[name] = run;
    },
    clients: {
      matchAll: async () =>
        pages.map((page) => ({
          ...page,
          postMessage: (message: { opened: object }) =>
            did.push(["tell", page.url, { ...message.opened }]),
          focus: async () => did.push(["focus", page.url]),
        })),
      openWindow: async (url: string) => did.push(["open", url]),
    },
    registration: {
      getNotifications: async ({ tag }: { tag: string }) => [
        { close: () => did.push(["close", tag]) },
      ],
      showNotification: async (title: string) => did.push(["show", title]),
    },
  };
  runInNewContext(code, { self, URL });
  const send = async (name: string, event: object) => {
    let work: unknown;
    handlers[name]({ ...event, waitUntil: (w: unknown) => (work = w) });
    await work;
    return did.splice(0);
  };
  return { handlers, send };
};

const push = (type: string) => ({
  data: {
    json: () => ({
      notification: {
        title: "Bo",
        tag: "t",
        navigate: `${SITE}/#/friends?chat=bo`,
        data: { type, sender_id: "bo" },
      },
    }),
  },
});
const tap = {
  notification: {
    close: () => {},
    data: {
      type: "dm_message",
      sender_id: "bo",
      navigate: `${SITE}/#/friends?chat=bo`,
    },
  },
};
const page = (path: string, visibilityState = "hidden") => ({
  url: SITE + path,
  visibilityState,
});

test("shows a push, unless the app is on screen", async () => {
  const shown = [["show", "Bo"]];
  assert.deepEqual(await start([]).send("push", push("dm_message")), shown);
  assert.deepEqual(
    await start([page("/#/friends")]).send("push", push("dm_message")),
    shown
  );
  assert.deepEqual(
    await start([page("/download", "visible")]).send(
      "push",
      push("dm_message")
    ),
    shown
  );
  assert.deepEqual(
    await start([page("/#/friends", "visible")]).send(
      "push",
      push("dm_message")
    ),
    []
  );
});

test("a call that ended takes its notification away", async () => {
  assert.deepEqual(await start([]).send("push", push("call_ended")), [
    ["close", "t"],
  ]);
});

test("a tap opens the chat in an app page, or in a new one", async () => {
  const [app, other] = [page("/#/settings"), page("/download")];
  assert.deepEqual(await start([other, app]).send("notificationclick", tap), [
    ["tell", app.url, { type: "dm_message", sender_id: "bo" }],
    ["focus", app.url],
  ]);
  assert.deepEqual(await start([other]).send("notificationclick", tap), [
    ["open", "/#/friends?chat=bo"],
  ]);
});

test("it never answers for files", () => {
  assert.equal(start([]).handlers.fetch, undefined);
});
