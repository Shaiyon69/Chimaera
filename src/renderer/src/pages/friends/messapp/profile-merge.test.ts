import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  applyChimaeraProfile,
  firstName,
  shownName,
  statusExpiry,
} from "./profile-merge.js";

const base = {
  username: "alice",
  avatar_url: "https://x/a.png",
  status_text: "busy",
};

const override = {
  display_name: null,
  avatar_url: null,
  status_text: null,
  status_expires_at: null,
  bio: null,
  banner_url: null,
};

describe("statusExpiry", () => {
  const now = new Date(2026, 0, 5, 22, 30);

  it("gives no end, a number of hours, or the end of the local day", () => {
    assert.equal(statusExpiry("forever", now), null);
    assert.equal(
      statusExpiry("four_hours", now),
      new Date(2026, 0, 6, 2, 30).toISOString()
    );
    assert.equal(
      statusExpiry("today", now),
      new Date(2026, 0, 5, 23, 59, 59, 999).toISOString()
    );
  });
});

describe("applyChimaeraProfile", () => {
  it("shows nothing from MESSAPP when there is no override", () => {
    const merged = applyChimaeraProfile(base, undefined);

    assert.equal(merged.avatar_url, null);
    assert.equal(merged.status_text, null);
    assert.equal(merged.display_name, null);
    assert.equal(shownName(merged), "alice");
  });

  it("uses filled override fields and leaves blank ones blank", () => {
    const merged = applyChimaeraProfile(base, {
      ...override,
      display_name: "Ali the Hunter",
      avatar_url: "   ",
      status_text: "Playing Bloodborne",
    });

    assert.equal(shownName(merged), "Ali the Hunter");
    assert.equal(merged.avatar_url, null);
    assert.equal(merged.status_text, "Playing Bloodborne");
  });

  it("drops an expired status", () => {
    const merged = applyChimaeraProfile(base, {
      ...override,
      status_text: "Playing Bloodborne",
      status_expires_at: new Date(Date.now() - 1000).toISOString(),
    });

    assert.equal(merged.status_text, null);
  });
});

describe("firstName", () => {
  it("keeps only the first word of the shown name", () => {
    const profile = { username: "skib", display_name: " SKIBIDI  SIGMA FART" };
    assert.equal(firstName(profile), "SKIBIDI");
    assert.equal(firstName({ username: "skib", display_name: null }), "skib");
  });
});
