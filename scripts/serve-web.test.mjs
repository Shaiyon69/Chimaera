import assert from "node:assert/strict";
import { test } from "node:test";

import { answer } from "./serve-web.mjs";

const FILES = new Set(["/index.html", "/link.html", "/assets/app-1.js"]);
const at = (path) => answer(path, (file) => FILES.has(file));
const policy = (path) => at(path).headers["Content-Security-Policy"];
const devices = (path) => at(path).headers["Permissions-Policy"];

const LINK_PAGES = ["/join", "/join/", "/reset", "/reset/", "/download"];

test("invite, reset and download open the page without the app", () => {
  for (const path of LINK_PAGES) assert.equal(at(path).file, "/link.html");
});

test("every other path opens the app", () => {
  for (const path of ["/", "/friends", "/friends/chat/1", "/joining"])
    assert.equal(at(path).file, "/index.html");
});

test("an old server invite opens the app, whatever its code holds", () => {
  for (const code of [
    "AB12CD34EF56",
    "AB12CD34EF56/",
    "a.b",
    "%3Cimg%20src=x.y%3E",
  ])
    assert.equal(at(`/invite/${code}`).file, "/index.html");
});

test("a missing file is not found, and a present one is itself", () => {
  assert.equal(at("/assets/app-1.js").file, "/assets/app-1.js");
  for (const path of ["/assets/app-0.js", "/assets/old", "/sw.js", "/.env"])
    assert.equal(at(path).file, null);
});

test("the pages outside the app keep the strict policy", () => {
  for (const path of [...LINK_PAGES, "/link.html"]) {
    assert.match(policy(path), /script-src 'self';/);
    assert.doesNotMatch(policy(path), /wasm|blob:|wss:|klipy|youtube|worker/);
    assert.match(devices(path), /camera=\(\), microphone=\(\)/);
  }
});

test("the app page and its scripts get the app's policy, closed to the rest", () => {
  for (const path of ["/", "/friends", "/assets/app-1.js"]) {
    assert.match(policy(path), /^default-src 'none';/);
    assert.match(policy(path), /script-src 'self' 'wasm-unsafe-eval';/);
    assert.match(policy(path), /worker-src 'self';/);
    assert.match(policy(path), /manifest-src 'self';/);
    // Link cards carry their picture as a data: address. Nothing else may.
    assert.match(policy(path), /img-src 'self' blob: data: /);
    assert.doesNotMatch(policy(path).replace(/img-src [^;]*;/, ""), /data:/);
    assert.doesNotMatch(policy(path), /unsafe-inline|'unsafe-eval'|\*/);
    assert.match(devices(path), /camera=\(self\), microphone=\(self\)/);
  }
});

test("each path gets one set of headers", () => {
  for (const path of ["/", "/join", "/assets/app-1.js", "/link.html"])
    assert.equal(at(path).rules, 1);
});
