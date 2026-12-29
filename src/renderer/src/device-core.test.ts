import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isMobileView, isTouchDevice } from "./device-core.js";

describe("isMobileView on the website", () => {
  const cases: [string, number, number, boolean][] = [
    ["a phone held upright", 390, 844, true],
    ["a phone on its side", 844, 390, true],
    ["a large phone on its side", 932, 430, true],
    ["an upright tablet", 768, 1024, false],
    ["a tablet on its side", 1024, 768, false],
    ["a touch screen laptop", 1366, 768, false],
    ["a narrow window on a computer", 767, 900, true],
    ["a low window on a computer", 1200, 500, true],
    ["a window just tall enough", 1200, 501, false],
  ];
  for (const [name, width, height, mobile] of cases) {
    it(`gives ${name} the ${mobile ? "mobile" : "desktop"} view`, () => {
      assert.equal(isMobileView("web", width, height), mobile);
    });
  }
});

describe("isMobileView in the installed apps", () => {
  it("keeps the desktop view in a narrow PC window", () => {
    for (const platform of ["linux", "win32", undefined]) {
      assert.equal(isMobileView(platform, 390, 400), false);
    }
  });

  it("keeps the mobile view in the Android app at any size", () => {
    assert.equal(isMobileView("android", 1280, 900), true);
  });
});

describe("isTouchDevice", () => {
  it("follows the main pointer on the website", () => {
    assert.equal(isTouchDevice("web", true), true);
    // A touch screen laptop: its main pointer is the touchpad.
    assert.equal(isTouchDevice("web", false), false);
  });

  it("is always on in the Android app and never on a PC", () => {
    assert.equal(isTouchDevice("android", false), true);
    assert.equal(isTouchDevice("win32", true), false);
  });
});
