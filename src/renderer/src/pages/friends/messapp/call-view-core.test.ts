import assert from "node:assert/strict";
import { test } from "node:test";

import type { CallPeer } from "./call-core.js";
import type { IncomingCall } from "./call-ring.js";
import type { CallMedia, CallPlace } from "./call-session.js";
import { toCallView } from "./call-view-core.js";

const profile = (id: string, username: string) => ({
  id,
  username,
  unique_tag: null,
  public_key: null,
});
const peer = (id: string, profileId: string, muted = false): CallPeer => ({
  id,
  profileId,
  gtk: false,
  muted,
  tracks: {},
  rev: 0,
});
const media = (
  key: string,
  peerId: string,
  kind: CallMedia["kind"]
): CallMedia => ({ key, peerId, kind, track: {} as MediaStreamTrack });
const place: CallPlace = {
  kind: "dm",
  id: "room",
  topic: "room:room",
  title: "Ana",
  profile: profile("ana", "Ana"),
  ring: ["ana"],
};

test("no call and no ring is nothing to show", () => {
  assert.equal(toCallView(null, null, new Map()), null);
});

test("a call lists me first, with who speaks and who is muted", () => {
  const view = toCallView(
    {
      place,
      phase: "on",
      me: peer("d0", "me", true),
      peers: [peer("d1", "ana"), peer("d2", "stranger")],
      media: [],
      speaking: ["d1"],
      deafened: false,
      startedAt: 5,
    },
    null,
    new Map([
      ["me", profile("me", "Shai")],
      ["ana", profile("ana", "Ana")],
    ])
  );
  assert.deepEqual(
    view?.active?.people.map(({ name, mine, muted, speaking }) => [
      name,
      mine,
      muted,
      speaking,
    ]),
    [
      ["Shai", true, true, false],
      ["Ana", false, false, true],
      ["…", false, false, false],
    ]
  );
  assert.equal(view?.active?.muted, true);
  assert.equal(view?.ring, null);
  // It crosses into another window.
  assert.deepEqual(JSON.parse(JSON.stringify(view?.active?.title)), "Ana");
});

test("only a friend's screen can be watched, not mine or a camera", () => {
  const view = toCallView(
    {
      place,
      phase: "on",
      me: { ...peer("d0", "me"), tracks: { screen: "s0" } },
      peers: [{ ...peer("d1", "ana"), tracks: { camera: "c1", screen: "s1" } }],
      media: [
        media("me/screen", "d0", "screen"),
        media("k1", "d1", "camera"),
        media("k2", "d1", "screen"),
      ],
      speaking: [],
      deafened: false,
      startedAt: 5,
    },
    null,
    new Map([["ana", profile("ana", "Ana")]])
  );
  assert.deepEqual(view?.active?.screens, [{ key: "k2", name: "Ana" }]);
  assert.deepEqual(
    view?.active?.people.map((person) => person.sharesScreen),
    [true, true]
  );
});

test("a ring names the group only when it is one", () => {
  const ring = { id: "r", roomId: "room", from: "ana", video: true };
  const dm: IncomingCall = { ring, place, caller: "Ana", answered: false };
  assert.equal(toCallView(null, dm, new Map())?.ring?.group, null);
  const group: IncomingCall = {
    ...dm,
    place: { ...place, kind: "group", title: "Raid" },
  };
  const view = toCallView(null, group, new Map());
  assert.equal(view?.active, null);
  assert.equal(view?.ring?.group, "Raid");
  assert.equal(view?.ring?.video, true);
});
