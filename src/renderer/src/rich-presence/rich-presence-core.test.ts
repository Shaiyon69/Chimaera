import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  fillTemplate,
  idleActivity,
  LOGO_URL,
  playingActivity,
  presenceLines,
  type PresenceVars,
} from "./rich-presence-core.js";

const vars: PresenceVars = {
  game: "Hades",
  achievements: "3/40 achievements",
  unlocked: "3",
  total: "40",
  playtime: "12h 05m",
  version: "2.6.0",
};

describe("fillTemplate", () => {
  it("fills known placeholders and keeps unknown ones", () => {
    assert.equal(
      fillTemplate("{game} for {playtime} {oops}", vars),
      "Hades for 12h 05m {oops}"
    );
  });

  it("collapses the gaps an empty placeholder leaves", () => {
    assert.equal(
      fillTemplate("{game}  {achievements}", { ...vars, achievements: "" }),
      "Hades"
    );
  });
});

describe("presenceLines", () => {
  it("uses the defaults for blank templates", () => {
    assert.deepEqual(presenceLines({ details: " ", state: null }, vars), {
      details: "Hades",
      state: "3/40 achievements",
    });
  });

  it("drops a line that renders empty", () => {
    assert.equal(presenceLines({}, { ...vars, achievements: "" }).state, null);
  });
});

describe("playingActivity", () => {
  const lines = { details: "Hades", state: null };

  it("shows the https cover with the logo as small image", () => {
    const activity = playingActivity({
      appId: "1",
      lines,
      title: "Hades",
      coverUrl: "https://cdn.example.com/c.jpg",
      startedAt: 5,
    });
    assert.equal(activity.largeImage, "https://cdn.example.com/c.jpg");
    assert.equal(activity.smallImage, LOGO_URL);
    assert.equal(activity.startedAt, 5);
  });

  it("falls back to the https icon, then to the logo alone", () => {
    const local = { appId: "1", lines, title: "Hades", startedAt: null };
    assert.equal(
      playingActivity({
        ...local,
        coverUrl: "local:/c.jpg",
        iconUrl: "https://cdn.example.com/i.png",
      }).largeImage,
      "https://cdn.example.com/i.png"
    );
    const bare = playingActivity({ ...local, coverUrl: "local:/c.jpg" });
    assert.equal(bare.largeImage, LOGO_URL);
    assert.equal(bare.smallImage, null);
  });
});

it("idle shows the label with no timer", () => {
  const activity = idleActivity("1", "Browsing the library");
  assert.equal(activity.details, "Browsing the library");
  assert.equal(activity.startedAt, undefined);
});
