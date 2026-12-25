import assert from "node:assert/strict";
import test from "node:test";

import { channelAction, pushedRing, pushPath } from "./push-core.js";

test("a tapped push opens the sender's chat, the group, or the Friends tab", () => {
  const dm = { type: "dm_message", dm_room_id: "room", sender_id: "ann" };
  assert.equal(pushPath(dm), "/friends?chat=ann");
  assert.equal(pushPath({ ...dm, is_group: "true" }), "/friends?chat=room");
  assert.equal(
    pushPath({ type: "friend_request", sender_id: "ann" }),
    "/friends"
  );
  assert.equal(pushPath({ type: "dm_message" }), "/friends");
  assert.equal(
    pushPath({ type: "channel_message", sender_id: "ann", channel_id: "c1" }),
    "/friends?chat=c1"
  );
});

test("a channel message is announced by the server's level", () => {
  const plain = {
    level: "all",
    mentioned: false,
    inThread: null,
    attachmentKind: null,
  } as const;
  assert.equal(channelAction(plain), "sent_message");
  assert.equal(
    channelAction({ ...plain, attachmentKind: "photo" }),
    "sent_photo"
  );
  assert.equal(
    channelAction({ ...plain, attachmentKind: "voice" }),
    "sent_attachment"
  );
  assert.equal(channelAction({ ...plain, level: "mentions" }), null);
  assert.equal(
    channelAction({ ...plain, level: "mentions", mentioned: true }),
    "mentioned_you"
  );
  assert.equal(
    channelAction({ ...plain, level: "none", mentioned: true }),
    null
  );
  assert.equal(channelAction({ ...plain, inThread: false }), null);
  assert.equal(channelAction({ ...plain, inThread: true }), "sent_message");
});

test("a tapped call opens its chat and rings, answered or not", () => {
  const room = "11111111-1111-4111-8111-111111111111";
  const from = "22222222-2222-4222-8222-222222222222";
  const id = "33333333-3333-4333-8333-333333333333";
  const data = { type: "call", call_id: id, dm_room_id: room, sender_id: from };
  assert.equal(pushPath(data), `/friends?chat=${from}`);
  assert.equal(
    pushPath({ ...data, type: "missed_call", is_group: "true" }),
    `/friends?chat=${room}`
  );
  assert.deepEqual(pushedRing(data), {
    ring: { id, roomId: room, from, video: false },
    answer: false,
  });
  const answered = pushedRing({ ...data, video: "true", answer: "true" });
  assert.equal(answered?.answer, true);
  assert.equal(answered?.ring.video, true);
  assert.equal(pushedRing({ ...data, type: "missed_call" }), null);
  assert.equal(pushedRing({ ...data, call_id: "x" }), null);
});
