import assert from "node:assert/strict";
import { it } from "node:test";
import { backAction } from "./android-back-core.js";

const press = (over: Partial<Parameters<typeof backAction>[0]>) =>
  backAction({
    overlayOpen: false,
    pathname: "/",
    search: "",
    sinceAskedMs: Infinity,
    ...over,
  });

it("asks first, then exits, on the three dock pages", () => {
  for (const pathname of ["/", "/library", "/friends"]) {
    assert.equal(press({ pathname }), "ask");
    assert.equal(press({ pathname, sinceAskedMs: 500 }), "exit");
    assert.equal(press({ pathname, sinceAskedMs: 2000 }), "ask");
  }
});

it("steps back from any other page and from an open chat", () => {
  for (const pathname of ["/settings", "/profile/1", "/game/steam/10"])
    assert.equal(press({ pathname, sinceAskedMs: 0 }), "step-back");
  assert.equal(
    press({ pathname: "/friends", search: "?open=1", sinceAskedMs: 0 }),
    "step-back"
  );
});

it("closes an open overlay before anything else", () => {
  assert.equal(press({ overlayOpen: true, sinceAskedMs: 0 }), "close-overlay");
});
