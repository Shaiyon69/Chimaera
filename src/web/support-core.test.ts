import assert from "node:assert/strict";
import { test } from "node:test";

import { isAppleMobile, isPhoneOrTablet, supportFor } from "./support-core.js";

const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Safari/605.1.15";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const PC =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

test("an iPad counts as one when it presents itself as a Mac, and a Mac does not", () => {
  assert.equal(isAppleMobile(IPHONE, 5), true);
  assert.equal(isAppleMobile(MAC, 5), true);
  assert.equal(isAppleMobile(MAC, 0), false);
  assert.equal(isAppleMobile(PC, 10), false);
});

test("an iPhone updates first, then needs the Home Screen, then storage", () => {
  const iphone = {
    appleMobile: true,
    ios18_4: true,
    homeScreen: true,
    canKeep: true,
  };
  assert.equal(supportFor(iphone), "ok");
  assert.equal(supportFor({ ...iphone, canKeep: false }), "no_storage");
  assert.equal(
    supportFor({ ...iphone, homeScreen: false, canKeep: false }),
    "home_screen"
  );
  assert.equal(
    supportFor({ ...iphone, homeScreen: false, ios18_4: false }),
    "old_ios"
  );
});

test("elsewhere only storage counts", () => {
  const pc = { appleMobile: false, ios18_4: false, homeScreen: false };
  assert.equal(supportFor({ ...pc, canKeep: true }), "ok");
  assert.equal(supportFor({ ...pc, canKeep: false }), "no_storage");
});

test("phones and tablets are told from computers, also a tablet that asks for desktop pages", () => {
  const linux = "Mozilla/5.0 (X11; Linux x86_64)";
  assert.equal(
    isPhoneOrTablet("Mozilla/5.0 (Linux; Android 16)", 5, true),
    true
  );
  assert.equal(isPhoneOrTablet("Mozilla/5.0 (Macintosh)", 5, false), true);
  assert.equal(isPhoneOrTablet(linux, 5, true), true);
  // A laptop with a touch screen.
  assert.equal(isPhoneOrTablet(linux, 10, false), false);
  assert.equal(isPhoneOrTablet("Mozilla/5.0 (Macintosh)", 0, false), false);
});
