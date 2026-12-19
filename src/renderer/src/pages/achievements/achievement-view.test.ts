import assert from "node:assert/strict";
import { it } from "node:test";
import type { UserAchievement } from "@types";

// @ts-ignore The Node ESM test runner requires the source extension.
import * as achievementView from "./achievement-view.ts";

const { viewAchievements } = achievementView;

const make = (
  displayName: string,
  extra: Partial<UserAchievement> = {}
): UserAchievement => ({
  name: displayName,
  displayName,
  icon: "",
  icongray: "",
  hidden: false,
  unlocked: false,
  unlockTime: null,
  ...extra,
});

const list = [
  make("Beta", { unlocked: true, globalUnlockPercentage: 50 }),
  make("Unknown"),
  make("Alpha", { globalUnlockPercentage: 0, description: "Beat the boss" }),
  make("Secret", { globalUnlockPercentage: 2, hiddenDescription: "boss" }),
];
const names = (...args: [achievementView.AchievementSort, string]) =>
  viewAchievements(list, "all", ...args).map((a) => a.displayName);

it("sorts without touching the source list", () => {
  assert.deepEqual(names("default", ""), [
    "Beta",
    "Unknown",
    "Alpha",
    "Secret",
  ]);
  assert.deepEqual(names("name", ""), ["Alpha", "Beta", "Secret", "Unknown"]);
  assert.deepEqual(names("rarest", ""), ["Alpha", "Secret", "Beta", "Unknown"]);
  assert.equal(list[0].displayName, "Beta");
});

it("searches names and shown descriptions, never hidden ones", () => {
  assert.deepEqual(names("default", " BOSS "), ["Alpha"]);
  assert.deepEqual(
    viewAchievements(list, "unlocked", "default", "").map((a) => a.name),
    ["Beta"]
  );
});
