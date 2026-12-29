import assert from "node:assert/strict";
import test from "node:test";
import { accountProblems, deviceFrom, joinAnswer } from "./join-core.js";

test("a visitor's device is found from the browser", () => {
  const windows =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
  const linux =
    "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0";
  const android =
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
  const iphone =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
  // Also what an iPad sends.
  const mac =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";

  assert.equal(deviceFrom(windows), "windows");
  assert.equal(deviceFrom(linux), "linux");
  assert.equal(deviceFrom(android), "android");
  assert.equal(deviceFrom(iphone), "apple");
  assert.equal(deviceFrom(mac), "apple");
  assert.equal(deviceFrom("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)"), null);
  assert.equal(deviceFrom(""), null);
});

const good = {
  username: " Ana B ",
  email: " Ana@Example.com ",
  password: " 8 chars",
};

test("an account the server accepts has no problems", () => {
  for (const change of [
    {},
    { username: "日本" },
    { username: "a_b-c.d 1" },
    { password: "a".repeat(72) },
  ]) {
    assert.deepEqual(accountProblems({ ...good, ...change }), {});
  }
});

test("every wrong field is named at once", () => {
  assert.deepEqual(accountProblems({ username: "", email: "", password: "" }), {
    username: "name_invalid",
    email: "email_invalid",
    password: "password_short",
  });
  for (const username of [" a ", "<b>", "a".repeat(33), "Ana!"]) {
    assert.deepEqual(accountProblems({ ...good, username }), {
      username: "name_invalid",
    });
  }
  for (const email of ["ana", "ana@example", "a b@example.com"]) {
    assert.deepEqual(accountProblems({ ...good, email }), {
      email: "email_invalid",
    });
  }
  // The server counts bytes, and "é" is two.
  for (const password of ["a".repeat(73), "é".repeat(37)]) {
    assert.deepEqual(accountProblems({ ...good, password }), {
      password: "password_long",
    });
  }
});

test("a made account says whether web is allowed", () => {
  const email = "ana@example.com";
  assert.deepEqual(joinAnswer(201, { email, webAllowed: true }, false), {
    kind: "made",
    webAllowed: true,
  });
  // The account exists even when the rest of the answer is lost.
  for (const body of [{ email, webAllowed: false }, { email }, null]) {
    assert.deepEqual(joinAnswer(201, body, false), {
      kind: "made",
      webAllowed: false,
    });
  }
});

test("a refused field is named", () => {
  const refused = (status: number, error: string) =>
    joinAnswer(status, { error }, false);

  assert.deepEqual(refused(409, "This email already has an account."), {
    kind: "refused",
    problems: { email: "email_taken" },
  });
  // From Supabase Auth, passed on by the function.
  for (const error of [
    "Password is known to be weak and easy to guess, please choose a different one.",
    "Password should contain at least one character of each: abc, 0123456789",
  ]) {
    assert.deepEqual(refused(400, error), {
      kind: "refused",
      problems: { password: "password_weak" },
    });
  }
  for (const error of [
    "Enter a valid email address.",
    "Unable to validate email address: invalid format",
    'Email address "password@example.com" is invalid',
  ]) {
    assert.deepEqual(refused(400, error), {
      kind: "refused",
      problems: { email: "email_invalid" },
    });
  }
  assert.deepEqual(refused(400, "Display name must be 2-32 characters."), {
    kind: "refused",
    problems: { username: "name_invalid" },
  });
});

test("a dead link after an answer that never came may have made the account", () => {
  const body = { error: "This invite link was already used." };
  assert.deepEqual(joinAnswer(410, body, false), { kind: "dead" });
  assert.deepEqual(joinAnswer(410, body, true), { kind: "maybe_made" });
});

test("anything else leaves it unclear whether the account was made", () => {
  for (const [status, body] of [
    [0, null],
    [500, { error: "Something went wrong. Try again." }],
    [504, "<html>"],
    [429, null],
    [400, { error: "Unknown action." }],
    [400, { error: 5 }],
  ] as const) {
    assert.deepEqual(joinAnswer(status, body, false), { kind: "unclear" });
  }
});
