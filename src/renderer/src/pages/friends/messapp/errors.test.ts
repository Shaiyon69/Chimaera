import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  classifyAuthError,
  classifyUnlockError,
  isSuspended,
} from "./errors.js";

describe("classifyAuthError", () => {
  it("names the cases it recognises", () => {
    assert.equal(
      classifyAuthError(new Error("Invalid login credentials")),
      "invalid_credentials"
    );
    assert.equal(
      classifyAuthError(new Error("email rate limit exceeded")),
      "rate_limited"
    );
    assert.equal(classifyAuthError(new Error("Failed to fetch")), "network");
  });

  it("tells a reused password from a weak one", () => {
    assert.equal(
      classifyAuthError(
        new Error("New password should be different from the old password.")
      ),
      "same_password"
    );
    assert.equal(
      classifyAuthError(new Error("Password should be at least 6 characters.")),
      "weak_password"
    );
  });

  it("knows the wait between two emails", () => {
    assert.equal(
      classifyAuthError(
        new Error(
          "For security purposes, you can only request this after 40 seconds."
        )
      ),
      "rate_limited"
    );
  });

  it("knows a suspended account by the server's code", () => {
    assert.equal(
      classifyAuthError(
        Object.assign(new Error("User is banned"), { code: "user_banned" })
      ),
      "suspended"
    );
  });

  it("falls back to unknown", () => {
    assert.equal(classifyAuthError(new Error("boom")), "unknown");
    assert.equal(classifyAuthError("boom"), "unknown");
  });
});

describe("isSuspended", () => {
  it("knows the refusal of a data request and of a sign-in", () => {
    // A data request answers with a plain object, not an Error.
    assert.equal(
      isSuspended({
        code: "account_suspended",
        message: "This account is suspended",
      }),
      true
    );
    assert.equal(
      isSuspended(
        Object.assign(new Error("User is banned"), { code: "user_banned" })
      ),
      true
    );
  });

  it("leaves every other failure alone", () => {
    const others = [
      null,
      undefined,
      "account_suspended",
      new TypeError("Failed to fetch"),
      // Offline, as a data request reports it.
      { code: "", message: "TypeError: Failed to fetch" },
      // A server without own_web_access.
      { code: "PGRST202", message: "Could not find the function" },
      { code: "42501", message: "permission denied" },
      { code: "PGRST303", message: "JWT expired" },
      { message: "This account is suspended" },
    ];
    for (const err of others) assert.equal(isSuspended(err), false);
  });
});

describe("classifyUnlockError", () => {
  it("only blames the PIN for a failed decrypt", () => {
    assert.equal(classifyUnlockError(new Error("Incorrect PIN")), "wrong_pin");
    assert.equal(classifyUnlockError(new Error("Failed to fetch")), "network");
    assert.equal(classifyUnlockError(new Error("JWT expired")), "unknown");
  });

  it("maps backup problems", () => {
    assert.equal(
      classifyUnlockError(
        new Error("No key backup. Set a PIN in MESSAPP first.")
      ),
      "no_backup"
    );
    assert.equal(
      classifyUnlockError(
        new Error("Key backup does not match your published key.")
      ),
      "key_mismatch"
    );
  });
});
