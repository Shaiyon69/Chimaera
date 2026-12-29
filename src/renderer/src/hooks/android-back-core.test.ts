import assert from "node:assert/strict";
import { it } from "node:test";
import { backAction } from "./android-back-core.js";

const press = (over: Partial<Parameters<typeof backAction>[0]>) =>
  backAction({
    overlayOpen: false,
    chatInfoOpen: false,
    innerOpen: false,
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

it("steps back from any other page, an open chat and the store", () => {
  for (const pathname of ["/settings", "/profile/1", "/game/steam/10"])
    assert.equal(press({ pathname, sinceAskedMs: 0 }), "step-back");
  assert.equal(
    press({ pathname: "/friends", search: "?open=1", sinceAskedMs: 0 }),
    "step-back"
  );
  assert.equal(press({ search: "?browse", sinceAskedMs: 0 }), "step-back");
});

it("leaves an opened server or tab before asking, but an open chat first", () => {
  const inner = { pathname: "/friends", innerOpen: true, sinceAskedMs: 0 };
  assert.equal(press(inner), "leave-inner");
  assert.equal(press({ ...inner, search: "?open=1" }), "step-back");
  assert.equal(press({ ...inner, overlayOpen: true }), "close-overlay");
});

it("leaves the chat's info screen before the chat, after its dialogs", () => {
  const info = { pathname: "/friends", search: "?open=1", chatInfoOpen: true };
  assert.equal(press(info), "leave-inner");
  assert.equal(press({ ...info, overlayOpen: true }), "close-overlay");
});

it("closes an open overlay before anything else", () => {
  assert.equal(press({ overlayOpen: true, sinceAskedMs: 0 }), "close-overlay");
});
