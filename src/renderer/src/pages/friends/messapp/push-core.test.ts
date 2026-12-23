import assert from "node:assert/strict";
import test from "node:test";

import { pushPath } from "./push-core.js";

test("a tapped push opens the sender's chat, the group, or the Friends tab", () => {
  const dm = { type: "dm_message", dm_room_id: "room", sender_id: "ann" };
  assert.equal(pushPath(dm), "/friends?chat=ann");
  assert.equal(pushPath({ ...dm, is_group: "true" }), "/friends?chat=room");
  assert.equal(
    pushPath({ type: "friend_request", sender_id: "ann" }),
    "/friends"
  );
  assert.equal(pushPath({ type: "dm_message" }), "/friends");
});
