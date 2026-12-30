import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  isOtherTabInCall,
  onAskedToLeave,
  takeFromOtherTab,
} from "./one-tab.js";

/** A lock that another tab holds until `free` is called. Node 22 has no Web Locks. */
const heldLock = () => {
  let free = () => {};
  const freed = new Promise<void>((resolve) => {
    free = resolve;
  });
  const request = (
    _name: string,
    { signal }: { signal: AbortSignal },
    use: () => void
  ) =>
    new Promise<void>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
      void freed.then(use).then(resolve);
    });
  return { free, locks: { request } as unknown as LockManager };
};

describe("one tab at a time", () => {
  it("waits for the other tab to finish, however long after its answer", async () => {
    const { free, locks } = heldLock();
    const stop = onAskedToLeave("ana", () => {
      setTimeout(free, 300);
      return true;
    });
    assert.equal(await takeFromOtherTab("ana", undefined, locks, 150), true);
    stop();
  });

  it("gives up when the other tab does not answer, and works once it is closed", async () => {
    const { free, locks } = heldLock();
    assert.equal(await takeFromOtherTab("ana", undefined, locks, 50), false);
    free();
    assert.equal(await takeFromOtherTab("ana", undefined, locks, 50), true);
  });

  it("asks again when the other tab could not leave yet", async () => {
    const { free, locks } = heldLock();
    let asked = 0;
    const stop = onAskedToLeave("ana", () => {
      if (++asked < 2) return false;
      free();
      return true;
    });
    assert.equal(await takeFromOtherTab("ana", undefined, locks, 2000), true);
    assert.equal(asked, 2);
    stop();
  });

  it("knows whether the other tab is in a call", async () => {
    assert.equal(await isOtherTabInCall("ana", 50), false);
    let inCall = true;
    const stop = onAskedToLeave(
      "ana",
      () => assert.fail("only asked about the call"),
      () => inCall
    );
    assert.equal(await isOtherTabInCall("ana"), true);
    inCall = false;
    assert.equal(await isOtherTabInCall("ana"), false);
    stop();
  });

  it("does not disturb a tab with another account", async () => {
    const { locks } = heldLock();
    let asked = false;
    const stop = onAskedToLeave("bob", () => (asked = true));
    assert.equal(await takeFromOtherTab("ana", undefined, locks, 100), false);
    assert.equal(asked, false);
    stop();
  });
});
