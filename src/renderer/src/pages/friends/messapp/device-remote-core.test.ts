import assert from "node:assert/strict";
import { it } from "node:test";
import {
  actionFor,
  lastKnownPc,
  latestUnlock,
  parseCommand,
  parseError,
  parsePcs,
} from "./device-remote-core.js";

const command = {
  id: "1",
  pcId: "a",
  action: "launch",
  shop: "steam",
  objectId: "10",
};

it("accepts only well-formed commands for this PC", () => {
  assert.deepEqual(parseCommand({ ...command, path: "/bin/sh" }, "a"), command);
  assert.equal(parseCommand(command, "b"), null);
  assert.equal(parseCommand({ ...command, action: "delete" }, "a"), null);
  assert.equal(parseCommand({ ...command, objectId: 10 }, "a"), null);
  assert.equal(parseCommand(null, "a"), null);
});

it("reads results, and treats an unknown error as failed", () => {
  assert.equal(parseError(null), null);
  assert.equal(parseError("busy"), "busy");
  assert.equal(parseError(undefined), "failed");
});

it("keeps one state per PC and drops malformed ones", () => {
  assert.deepEqual(
    parsePcs([
      { pcId: "a", installed: [], running: null },
      { pcId: "a", installed: ["steam:10", 5], running: "steam:10" },
      { installed: [] },
    ]),
    [
      {
        pcId: "a",
        installed: ["steam:10"],
        running: "steam:10",
        latest: null,
      },
    ]
  );
});

it("passes the newest achievement on, without a picture only the PC has", () => {
  const list = [
    { displayName: "New", icon: "https://x/new.jpg", unlocked: true },
    { displayName: "Old", icon: "", unlocked: true },
  ];
  const latest = latestUnlock("steam:10", list);
  const read = (value: unknown) =>
    parsePcs([{ pcId: "a", installed: [], running: null, latest: value }])[0]
      .latest;
  assert.deepEqual(read(latest), {
    key: "steam:10",
    name: "New",
    icon: "https://x/new.jpg",
  });
  assert.equal(read({ ...latest, icon: "local:/home/a.png" })?.icon, null);
  assert.equal(read({ key: "steam:10" }), null);
  assert.equal(latestUnlock("steam:10", []), null);
  assert.equal(
    latestUnlock("steam:10", [{ ...list[0], unlocked: false }]),
    null
  );
});

it("launches where the game is installed, preferring an idle PC", () => {
  const pcs = [
    { pcId: "a", installed: ["steam:10"], running: "steam:9" },
    { pcId: "b", installed: ["steam:10"], running: null },
  ];
  assert.deepEqual(actionFor(pcs, "steam", "10"), {
    action: "launch",
    pcId: "b",
  });
  assert.deepEqual(actionFor(pcs, "steam", "11"), {
    action: "install",
    pcId: "a",
  });
  assert.equal(actionFor(pcs, "launchbox", "11"), null);
  assert.equal(actionFor([], "steam", "10"), null);
});

it("keeps each game's action when no PC is connected", () => {
  const offline = [lastKnownPc(new Set(["steam:10", "launchbox:7"]))];
  assert.equal(actionFor(offline, "steam", "10")?.action, "launch");
  assert.equal(actionFor(offline, "launchbox", "7")?.action, "launch");
  assert.equal(actionFor(offline, "steam", "11")?.action, "install");
  assert.equal(actionFor([lastKnownPc(null)], "launchbox", "7"), null);
});
