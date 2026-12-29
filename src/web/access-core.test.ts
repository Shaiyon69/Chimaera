import assert from "node:assert/strict";
import { test } from "node:test";

import { nextScreen, readAccess } from "./access-core.js";

const suspended = { code: "account_suspended", message: "account_suspended" };

test("the server's answer is read as on, off or suspended", () => {
  assert.equal(readAccess({ data: true, error: null }), "on");
  assert.equal(readAccess({ data: false, error: null }), "off");
  assert.equal(readAccess({ data: null, error: suspended }), "suspended");
});

test("a failed or odd answer is no answer", () => {
  const offline = { message: "TypeError: Failed to fetch", code: "" };
  assert.equal(readAccess({ data: null, error: offline }), null);
  assert.equal(readAccess({ data: null, error: null }), null);
  assert.equal(readAccess({ data: "true", error: null }), null);
});

test("at the start each answer opens its own screen", () => {
  assert.equal(nextScreen("starting", "signed_out"), "sign_in");
  assert.equal(nextScreen("starting", "on"), "open");
  assert.equal(nextScreen("starting", "off"), "no_access");
  assert.equal(nextScreen("starting", "suspended"), "suspended");
  assert.equal(nextScreen("starting", null), "cannot_connect");
});

test("no answer later changes nothing", () => {
  for (const screen of [
    "open",
    "no_access",
    "sign_in",
    "suspended",
    "cannot_connect",
  ] as const) {
    assert.equal(nextScreen(screen, null), screen);
  }
});

test("access switched off locks an open page, and on opens it again", () => {
  assert.equal(nextScreen("open", "off"), "no_access");
  assert.equal(nextScreen("no_access", "on"), "open");
  assert.equal(nextScreen("open", "suspended"), "suspended");
});

test("the connection coming back leaves the retry screen", () => {
  assert.equal(nextScreen("cannot_connect", "on"), "open");
  assert.equal(nextScreen("cannot_connect", "signed_out"), "sign_in");
});

test("the sign-out that follows a suspension keeps its message", () => {
  assert.equal(nextScreen("suspended", "signed_out"), "suspended");
  assert.equal(nextScreen("open", "signed_out"), "sign_in");
});
