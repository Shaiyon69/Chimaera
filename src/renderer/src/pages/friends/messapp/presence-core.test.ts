import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  accentHex,
  playtimeLabel,
  toFriendPresence,
  toPayload,
} from "./presence-core.js";

const game = {
  title: "Hades",
  objectId: "1145360",
  shop: "steam",
  iconUrl: null,
};

describe("toFriendPresence", () => {
  it("is offline with no entries", () => {
    assert.deepEqual(toFriendPresence([]), {
      online: false,
      status: "offline",
      playing: null,
    });
  });

  it("is online and not playing when the entry has no game", () => {
    assert.deepEqual(toFriendPresence([{ playing: null, since: 1 }]), {
      online: true,
      status: "online",
      playing: null,
    });
  });

  it("shows the quietest status of several devices and ignores junk", () => {
    const statusOf = (...statuses: unknown[]) =>
      toFriendPresence(
        statuses.map((status, since) => ({ status: status as never, since }))
      ).status;
    assert.equal(statusOf("dnd", "online"), "dnd");
    assert.equal(statusOf("online", "idle"), "idle");
    assert.equal(statusOf("nonsense", 3), "online");
  });

  it("keeps the game when a device without one connects later", () => {
    const result = toFriendPresence([
      { playing: game, since: 5 },
      { playing: null, since: 9 },
    ]);
    assert.equal(result.playing?.title, "Hades");
  });

  it("takes the newest game across several devices", () => {
    const result = toFriendPresence([
      { playing: { ...game, title: "Celeste" }, since: 9 },
      { playing: game, since: 5 },
    ]);
    assert.equal(result.playing?.title, "Celeste");
  });

  it("ignores the entry a dropped connection of the same device left behind", () => {
    const result = toFriendPresence([
      { playing: game, status: "dnd", since: 5, device: "pc" },
      { playing: null, status: "online", since: 9, device: "pc" },
      { playing: null, status: "online", since: 7, device: "phone" },
    ]);
    assert.equal(result.playing, null);
    assert.equal(result.status, "online");
  });

  it("drops a malformed game", () => {
    const result = toFriendPresence([
      { playing: { title: 3 } as never, since: 1 },
    ]);
    assert.deepEqual(result, {
      online: true,
      status: "online",
      playing: null,
    });
  });
});

describe("toPayload", () => {
  it("hides the game when sharing is off", () => {
    assert.equal(toPayload(game, false, "online", 1).playing, null);
    assert.deepEqual(toPayload(game, true, "dnd", 1), {
      status: "dnd",
      playing: game,
      since: 1,
    });
  });
});

describe("playtime", () => {
  it("keeps a valid start time and drops junk", () => {
    const at = (startedAt: unknown) =>
      toFriendPresence(
        [{ playing: { ...game, startedAt } as never, since: 1 }],
        1_000_000
      ).playing?.startedAt;
    assert.equal(at(500_000), 500_000);
    assert.equal(at("500000"), null);
    assert.equal(at(-1), null);
    assert.equal(at(9_000_000_000), null);
  });

  it("formats elapsed time", () => {
    assert.equal(playtimeLabel(null, 0), null);
    assert.equal(playtimeLabel(0, 30_000), null);
    assert.equal(playtimeLabel(1, 12 * 60_000 + 1), "12m");
    assert.equal(playtimeLabel(1, 65 * 60_000 + 1), "1h 05m");
  });
});

describe("accentHex", () => {
  it("averages the vivid pixels and skips greys", () => {
    const px = [220, 30, 30, 255, 128, 128, 128, 255, 10, 10, 10, 255];
    assert.equal(accentHex(px), "#dc1e1e");
  });

  it("is null for grey, transparent or empty images", () => {
    assert.equal(accentHex([128, 128, 128, 255]), null);
    assert.equal(accentHex([220, 30, 30, 0]), null);
    assert.equal(accentHex([]), null);
  });
});
