import assert from "node:assert/strict";
import { test } from "node:test";

import {
  groupErrorKey,
  groupInitials,
  groupProfile,
  groupTitle,
} from "./groups-core.js";

const person = (id: string, display_name: string | null = null) => ({
  profile: { id, username: id, display_name },
});
const members = [person("me"), person("ana", "Ana Cruz"), person("bob")];

test("a group without a name is called after its other members", () => {
  assert.equal(groupTitle({ name: "Raid", members }, "me", "Group"), "Raid");
  assert.equal(
    groupTitle({ name: null, members }, "me", "Group"),
    "Ana Cruz, bob"
  );
  assert.equal(
    groupTitle({ name: null, members: [person("me")] }, "me", "Group"),
    "Group"
  );
});

test("initials come from two other members, never from me", () => {
  assert.equal(groupInitials({ name: "Raid", members }, "me"), "AB");
  assert.equal(
    groupInitials({ name: null, members: [person("me")] }, "me"),
    ""
  );
});

test("a group shows its photo, also from a list saved before photos", () => {
  const group = { id: "g", name: "Raid", members };
  const photo = { ...group, photo_url: "https://x/p.webp" };
  assert.equal(groupProfile(photo, "me", "Group").avatar_url, photo.photo_url);
  assert.equal(groupProfile(group, "me", "Group").avatar_url, undefined);
  assert.equal(groupProfile(group, "me", "Group").username, "Raid");
});

test("only known refusals get their own text", () => {
  assert.equal(
    groupErrorKey("Error: you can only add friends"),
    "group_error_friends"
  );
  assert.equal(
    groupErrorKey(new Error("this person is not accepting messages")),
    "group_error_refused"
  );
  assert.equal(groupErrorKey(new Error("boom")), null);
});
