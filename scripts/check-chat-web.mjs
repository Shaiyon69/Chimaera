// Runs the website's chat code in headless Chromium and Firefox, with invented data and an
// in-memory server: node scripts/check-chat-web.mjs [chromium|firefox]
// Playwright is no dependency of this repo: PLAYWRIGHT=<path to its index.js> names one, with its
// browsers installed; CHROMIUM=<path> takes another Chromium. Nothing leaves this machine, every other address is refused.
/* global globalThis */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { answer } from "./serve-web.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const { default: playwright } = await import(
  process.env.PLAYWRIGHT ?? "playwright"
);

const run = (...args) =>
  execFileSync("node", args, { cwd: root, stdio: "inherit" });
run("scripts/build-chat-web.mjs", "--fake");
run(
  "node_modules/vite/bin/vite.js",
  "build",
  "--config=scripts/chat-web-test/vite.config.ts",
  "--logLevel=warn"
);

const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
};

// The test page under the headers of the site's app page.
const site = createServer((request, response) => {
  const { pathname } = new URL(request.url ?? "/", "http://localhost");
  const file = join(
    root,
    "out/chat-web-page",
    pathname === "/" ? "index.html" : pathname
  );
  const { headers } = answer(pathname, () => true);
  if (!existsSync(file)) return response.writeHead(404).end();
  response
    .writeHead(200, { ...headers, "Content-Type": TYPES[extname(file)] })
    .end(readFileSync(file));
});
await new Promise((done) => site.listen(0, "127.0.0.1", done));
const address = `http://localhost:${site.address().port}`;

const ANA = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const ROOM = "room-1";

async function check(name) {
  const profile = mkdtempSync(join(tmpdir(), "chat-web-"));
  const console_ = [];
  const supabase = [];
  let context;
  let page;

  const start = async () => {
    // Not a private window: Firefox has no private file system there.
    context = await playwright[name].launchPersistentContext(profile, {
      executablePath: name === "chromium" ? process.env.CHROMIUM : undefined,
    });
    await context.route(
      (url) => url.origin !== address,
      (route) => {
        const url = new URL(route.request().url());
        if (!url.hostname.endsWith(".supabase.co")) return route.abort();
        supabase.push(url.pathname);
        const json = url.pathname.endsWith("/auth/v1/user")
          ? { id: ANA }
          : url.pathname.includes("/rpc/")
            ? null
            : [];
        return route.fulfill({
          json,
          headers: {
            "access-control-allow-origin": "*",
            "access-control-allow-headers": "*",
          },
        });
      }
    );
    page = await context.newPage();
    page.on("console", (message) => console_.push(message.text()));
    page.on("pageerror", (error) => console_.push(String(error)));
    await page.goto(address);
    await page.waitForFunction(() => "test" in globalThis);
  };
  const on = (method, ...args) => onPage(page, method, ...args);
  const onPage = (tab, method, ...args) =>
    tab.evaluate(([m, a]) => globalThis.test[m](...a), [method, args]);
  const call = async (...args) => (await on("call", ...args)).answer;
  const texts = async (uid) =>
    (await call(uid, "history", ROOM)).map(({ text }) => text).sort();
  const send = async (uid, id, text) => {
    const { arrival } = await on("call", uid, "send", ROOM, id, text);
    assert(
      arrival.writes > 0,
      "the ratchet state was not written before sending"
    );
    assert.equal(
      arrival.unflushed,
      0,
      "a write was not on disk before sending"
    );
  };
  const checkLeaks = async () => {
    const transcript = [
      ...(await page.evaluate(() => globalThis.test.transcript)),
      ...console_,
    ].join("\n");
    for (const uid of [ANA, BOB]) {
      const leaks = await call(uid, "leaks", transcript);
      assert(leaks.secret > 5 && leaks.planted, JSON.stringify(leaks));
      assert.equal(leaks.found, 0, "a secret reached the page or the log");
    }
  };

  try {
    await start();

    // Two devices, one message each way.
    await on("addRoom", ROOM, [ANA, BOB]);
    for (const uid of [ANA, BOB])
      assert.deepEqual(await on("open", uid), { lost: false });
    const code = await call(ANA, "setup", "Ana's browser");
    await call(BOB, "setup", "Bob's browser");
    await send(ANA, "m1", "hello bob");
    await call(BOB, "sync");
    await send(BOB, "m2", "hello ana");
    await call(ANA, "sync");
    assert.deepEqual(await texts(ANA), ["hello ana", "hello bob"]);
    assert.deepEqual(await texts(BOB), ["hello ana", "hello bob"]);
    assert.equal(await on("readKey", ANA), "refused");
    const speed = await call(ANA, "speed");

    // One worker per account.
    assert.match(await on("openAgain", ANA), /Chat is open in another tab/);
    await checkLeaks();

    // The browser closes and opens again.
    const before = [await call(ANA, "state"), await call(BOB, "state")];
    await context.close();
    await start();
    for (const uid of [ANA, BOB])
      assert.deepEqual(await on("open", uid), { lost: false });
    assert.deepEqual(
      [await call(ANA, "state"), await call(BOB, "state")],
      before
    );
    assert.deepEqual(await texts(BOB), ["hello ana", "hello bob"]);
    await send(ANA, "m3", "second hello");
    await call(BOB, "sync");
    assert((await texts(BOB)).includes("second hello"));

    // The worker dies while a message is on its way: the state it was made with is kept.
    const { ratchet } = await call(ANA, "state");
    await on("killWhileSending", ANA, ROOM, "m4", "never arrives");
    assert.deepEqual(await on("open", ANA), { lost: false });
    assert.notEqual((await call(ANA, "state")).ratchet, ratchet);
    await send(ANA, "m5", "after the crash");
    await call(BOB, "sync");
    assert((await texts(BOB)).includes("after the crash"));

    // A crash in the Rust code ends the worker, and says nothing.
    const crash = page.evaluate(
      (uid) => globalThis.test.call(uid, "crash").catch(String),
      ANA
    );
    assert.match(await crash, /Chat stopped/);
    assert(!console_.some((line) => line.includes("no secret in it")));
    assert.deepEqual(await on("open", ANA), { lost: false });

    // Two tabs: the chats move back and forth, and what the old tab was sending still arrives.
    const second = await context.newPage();
    second.on("console", (message) => console_.push(message.text()));
    second.on("pageerror", (error) => console_.push(String(error)));
    await second.goto(address);
    await second.waitForFunction(() => "test" in globalThis);
    let [from, to] = [page, second];
    for (let i = 0; i < 4; i++) {
      const id = `move-${i}`;
      const sending = onPage(from, "call", ANA, "send", ROOM, id, id);
      const [taken] = await Promise.all([onPage(to, "take", ANA), sending]);
      assert.equal(taken, true);
      await from.waitForFunction(
        ([uid, times]) =>
          globalThis.test.moved.filter((id) => id === uid).length === times,
        [ANA, Math.floor(i / 2) + 1]
      );
      await assert.rejects(
        onPage(from, "invoke", ANA, "chatStatus", "token"),
        /Chat stopped/
      );
      assert.deepEqual(await onPage(to, "open", ANA), { lost: false });
      // Bob's chats stay open in the first tab all the time.
      await call(BOB, "sync");
      assert((await texts(BOB)).includes(id), `${id} was lost`);
      [from, to] = [to, from];
    }
    assert(!(await page.evaluate(() => globalThis.test.moved)).includes(BOB));

    // A frozen tab keeps the lock. Closing it frees the lock.
    await onPage(second, "freeze", "frozen");
    assert.equal(await on("take", "frozen"), false);
    await second.close();
    assert.equal(await on("take", "frozen"), true);

    // Half of the data gone, either half: all of it is, and the account asks for its code.
    for (const half of ["deleteFiles", "deleteSecrets"]) {
      for (const uid of [ANA, BOB]) await on("close", uid);
      await on(half);
      assert.deepEqual(await on("open", ANA), { lost: true });
      assert.deepEqual(await on("open", BOB), { lost: true });
      const status = await call(ANA, "status");
      assert.deepEqual(status, {
        registered: false,
        deviceId: null,
        needsRecovery: true,
      });
      await assert.rejects(call(ANA, "setup", "Again"), /recovery/i);
      await call(ANA, "restore", code, "Ana again");
      assert.equal((await call(ANA, "status")).registered, true);
      assert((await call(BOB, "status")).needsRecovery);
    }

    // The site's own calls, with the server answered from here.
    await on("close", ANA);
    await on("deleteFiles").catch(() => undefined);
    await on("close", BOB);
    await on("deleteFiles");
    await on("deleteSecrets");
    assert.deepEqual(await on("open", ANA), { lost: false });
    assert.deepEqual(await on("invoke", ANA, "chatStatus", "token"), {
      registered: false,
      deviceId: null,
      needsRecovery: false,
    });
    assert(supabase.some((path) => path.endsWith("/chat_accounts")));
    await assert.rejects(on("invoke", ANA, "nope"), /Unknown chat call/);
    await on("invoke", ANA, "chatDeleteAccount", "token");
    await assert.rejects(call(ANA, "status"), /was deleted/);
    // A deletion is no loss, and a new key is saved by the time the worker is ready.
    for (let i = 0; i < 2; i++) {
      await on("close", ANA);
      assert.deepEqual(await on("open", ANA), { lost: false });
    }

    console.log(
      `${name}: passed, ${speed} ms per write${console_.length ? `, console:\n${console_.join("\n")}` : ""}`
    );
  } finally {
    await context?.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

try {
  const only = process.argv[2];
  for (const name of ["chromium", "firefox"])
    if (!only || only === name) await check(name);
} finally {
  site.close();
}
