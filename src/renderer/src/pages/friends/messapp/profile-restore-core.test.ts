import assert from "node:assert/strict";
import { test } from "node:test";

import {
  profileOwner,
  profileToRestore,
  profileToSwitchTo,
} from "./profile-restore-core.js";

const saved = {
  display_name: "Sky",
  avatar_url: "https://x/a.png",
  banner_url: "https://x/b.png",
  bio: null,
  status_text: null,
  status_expires_at: null,
};
const fresh = {
  displayName: "Player",
  bio: "",
  profileImageUrl: null,
  backgroundImageUrl: null,
};
const mine = {
  displayName: "Me",
  bio: "hi",
  profileImageUrl: "local:/a.webp",
  backgroundImageUrl: null,
};
const OLD = "2026-12-10T00:00:00+00:00";
const NEW = "2026-12-11T00:00:00+00:00";

test("a fresh install takes the whole saved profile", () => {
  assert.deepEqual(profileToRestore(fresh, saved, NEW, null), {
    displayName: "Sky",
    profileImageUrl: "https://x/a.png",
    backgroundImageUrl: "https://x/b.png",
  });
});

test("the first restore only fills blanks", () => {
  assert.deepEqual(profileToRestore(mine, saved, NEW, null), {
    backgroundImageUrl: "https://x/b.png",
  });
});

test("later, only another save replaces the local profile", () => {
  assert.deepEqual(profileToRestore(mine, saved, NEW, NEW), {});
  assert.deepEqual(profileToRestore(mine, saved, NEW, OLD), {
    displayName: "Sky",
    bio: "",
    profileImageUrl: "https://x/a.png",
    backgroundImageUrl: "https://x/b.png",
  });
});

test("text the server cut short does not cut the local text", () => {
  const long = { ...mine, bio: "b".repeat(500) };
  const patch = profileToRestore(
    long,
    { ...saved, bio: "b".repeat(300) },
    NEW,
    OLD
  );
  assert.equal("bio" in patch, false);
});

test("knows whose profile the device holds", () => {
  assert.equal(profileOwner("a", ["b"], "b"), "a");
  assert.equal(profileOwner(null, ["a"], "b"), "a");
  assert.equal(profileOwner(null, ["b"], "b"), null);
  assert.equal(profileOwner(null, ["a", "b"], "b"), null);
  assert.equal(profileOwner(null, [], "b"), null);
});

test("another account brings its own profile, not the last one's", () => {
  assert.deepEqual(profileToSwitchTo(null, null, "tester"), {
    displayName: "tester",
    bio: "",
    profileImageUrl: null,
    backgroundImageUrl: null,
  });
  assert.equal(profileToSwitchTo(null, saved, "tester").displayName, "Sky");
  assert.equal(profileToSwitchTo(mine, saved, "tester"), mine);
});
