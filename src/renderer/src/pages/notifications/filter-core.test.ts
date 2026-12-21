import assert from "node:assert/strict";
import { test } from "node:test";

import { matchesFilter, NOTIFICATION_FILTERS } from "./filter-core.js";

const filtersOf = (
  type: "GAME_DISCOUNTED" | "MESSAGE_RECEIVED" | "DOWNLOAD_COMPLETE",
  isRead: boolean
) => NOTIFICATION_FILTERS.filter((f) => matchesFilter({ type, isRead }, f));

test("each notification shows under its own filters only", () => {
  assert.deepEqual(filtersOf("GAME_DISCOUNTED", true), ["all", "discounts"]);
  assert.deepEqual(filtersOf("MESSAGE_RECEIVED", false), [
    "all",
    "unread",
    "messages",
  ]);
  assert.deepEqual(filtersOf("DOWNLOAD_COMPLETE", false), ["all", "unread"]);
});
