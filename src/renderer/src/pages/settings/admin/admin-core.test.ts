import assert from "node:assert/strict";
import { it } from "node:test";

import { accountRows, type Account } from "./admin-core.js";

const account = (id: string, over: Partial<Account> = {}): Account => ({
  id,
  email: `${id}@example.com`,
  username: id,
  lastSignIn: null,
  isYou: false,
  webAccess: false,
  suspended: false,
  ...over,
});

it("shows the Chimaera name first, then the username, then the email", () => {
  const rows = accountRows(
    [account("ana"), account("ben"), account("cy", { username: undefined })],
    new Map([
      ["ana", { display_name: "Ana Cruz", avatar_url: "https://x/a.png" }],
      ["ben", { display_name: null, avatar_url: null }],
    ])
  );
  assert.deepEqual(
    rows.map(({ name, avatarUrl }) => [name, avatarUrl]),
    [
      ["Ana Cruz", "https://x/a.png"],
      ["ben", null],
      ["cy@example.com", null],
    ]
  );
});

it("puts your own account first and the rest by name", () => {
  const rows = accountRows(
    [
      account("zed"),
      account("Ben"),
      account("me", { isYou: true }),
      account("ana"),
    ],
    new Map()
  );
  assert.deepEqual(
    rows.map(({ name }) => name),
    ["me", "ana", "Ben", "zed"]
  );
});
