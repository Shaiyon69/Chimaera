import assert from "node:assert/strict";
import { test } from "node:test";

import { inviteStanding, readServerInvite } from "./server-invite-core.js";

test("an old invite address gives its code", () => {
  for (const path of [
    "/invite/AB12CD34EF56",
    "/invite/ab12cd34ef56",
    "/invite/AB12CD34EF56/",
  ])
    assert.deepEqual(readServerInvite(path), {
      code: "AB12CD34EF56",
      text: "AB12CD34EF56",
    });
});

test("every other address is no invite", () => {
  for (const path of [
    "/",
    "/friends",
    "/invite",
    "/invite/",
    "/invited/ABC123",
  ])
    assert.equal(readServerInvite(path), null);
});

test("a strange code is kept as text only, and never as a code", () => {
  const cases = [
    [
      "/invite/%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E",
      "<img src=x onerror=alert(1)>",
    ],
    ["/invite/AB12/../CD34", "AB12/../CD34"],
    ["/invite/%zz", "%zz"],
    ["/invite/AB12C", "AB12C"],
  ];
  for (const [path, text] of cases)
    assert.deepEqual(readServerInvite(path), { code: null, text });
});

test("a strange code cannot reorder, break or flood the page", () => {
  assert.equal(readServerInvite("/invite/a%E2%80%AEb%00%0Ac")?.text, "a b c");
  const long = readServerInvite(`/invite/${"%F0%9F%98%80".repeat(5000)}`);
  assert.deepEqual(long, { code: null, text: `${"😀".repeat(64)}…` });
});

test("the preview tells a usable, ended, unknown and already used invite apart", () => {
  const standing = (status: string, is_member = false) =>
    inviteStanding({ status, is_member });
  assert.equal(standing("valid"), "usable");
  assert.equal(standing("invalid"), "unknown");
  for (const status of ["revoked", "expired", "exhausted"]) {
    assert.equal(standing(status), "ended");
    assert.equal(standing(status, true), "member");
  }
  assert.equal(standing("valid", true), "member");
});
