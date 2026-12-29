import assert from "node:assert/strict";
import { it } from "node:test";

import { resetLink, resetToken } from "./reset-link-core.js";

const TOKEN = "aB3_-".repeat(8) + "xyz";

it("builds the link on the public address, with the token after the #", () => {
  assert.equal(
    resetLink(TOKEN),
    `https://chimaera-app.vercel.app/reset#reset=${TOKEN}`
  );
});

it("reads the token back from a built link", () => {
  assert.equal(resetToken(resetLink(TOKEN)), TOKEN);
  assert.equal(resetToken(new URL(resetLink(TOKEN)).hash), TOKEN);
});

it("refuses a broken link and an invite link", () => {
  const page = "https://chimaera-app.vercel.app/reset";
  for (const link of [
    "",
    page,
    `${page}#reset=`,
    `${page}#reset=${TOKEN.slice(1)}`,
    `${page}#reset=${TOKEN}a`,
    `${page}#reset=${TOKEN.slice(1)}%`,
    `${page}#reset=${TOKEN}\n`,
    `${page}?reset=${TOKEN}`,
    `${page}#invite=${TOKEN}`,
  ]) {
    assert.equal(resetToken(link), null, link);
  }
});
