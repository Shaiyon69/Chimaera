import assert from "node:assert/strict";
import test from "node:test";
import { resetAnswer } from "./reset-core.js";

test("a changed password is changed even when the rest of the answer is lost", () => {
  for (const body of [{ reset: true }, null]) {
    assert.deepEqual(resetAnswer(200, body, false), { kind: "changed" });
    assert.deepEqual(resetAnswer(200, body, true), { kind: "changed" });
  }
});

test("a password refused by the server can be tried again", () => {
  const body = { error: "Reworded.", field: "password" };
  for (const unclearBefore of [false, true]) {
    assert.deepEqual(resetAnswer(400, body, unclearBefore), {
      kind: "refused",
      problem: "password_weak",
    });
  }
});

test("a dead link after an unclear try may have changed the password", () => {
  const body = { error: "This reset link does not work." };
  assert.deepEqual(resetAnswer(410, body, false), { kind: "dead" });
  assert.deepEqual(resetAnswer(410, body, true), { kind: "maybe_changed" });
});

test("no connection or a server failure is never called a broken link", () => {
  for (const [status, body] of [
    [0, null],
    [429, null],
    [500, { error: "Something went wrong. Try again." }],
    [504, "<html>"],
    [400, { error: "Unknown action." }],
  ] as const) {
    assert.deepEqual(resetAnswer(status, body, false), { kind: "unclear" });
  }
});
