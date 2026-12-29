import assert from "node:assert/strict";
import { it } from "node:test";

import { inviteLink, inviteToken } from "./invite-link-core.js";

const TOKEN = "aB3_-".repeat(8) + "xyz";

it("builds the link on the public address, with the token after the #", () => {
  assert.equal(
    inviteLink(TOKEN),
    `https://chimaera-app.vercel.app/join#invite=${TOKEN}`
  );
});

it("reads the token back from a built link", () => {
  assert.equal(inviteToken(inviteLink(TOKEN)), TOKEN);
  assert.equal(inviteToken(new URL(inviteLink(TOKEN)).hash), TOKEN);
});

it("refuses a broken link", () => {
  const page = "https://chimaera-app.vercel.app/join";
  for (const link of [
    "",
    page,
    `${page}#`,
    `${page}#invite=`,
    `${page}#invite=${TOKEN.slice(1)}`,
    `${page}#invite=${TOKEN}a`,
    `${page}#invite=${TOKEN.slice(1)}%`,
    `${page}#invite=${TOKEN}\n`,
    `${page}#other=${TOKEN}`,
    `${page}?invite=${TOKEN}`,
    `${page}#${TOKEN}`,
  ]) {
    assert.equal(inviteToken(link), null, link);
  }
});
