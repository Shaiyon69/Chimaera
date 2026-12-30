import assert from "node:assert/strict";
import { test } from "node:test";

import {
  deviceNameFor,
  OPEN_ELSEWHERE,
  phaseAfterError,
  phaseFor,
  restoreProblem,
} from "./e2ee-start-core.js";

const status = (registered: boolean, needsRecovery: boolean) => ({
  registered,
  needsRecovery,
});

test("a registered device opens its chats", () => {
  assert.equal(phaseFor(status(true, false), true), "ready");
  assert.equal(phaseFor(status(true, false), false), "ready");
});

test("an account with chat asks for the recovery code", () => {
  assert.equal(phaseFor(status(false, true), true), "recover");
  assert.equal(phaseFor(status(false, true), false), "recover");
});

test("only the apps set an account up by themselves", () => {
  assert.equal(phaseFor(status(false, false), false), "set_up");
  assert.equal(phaseFor(status(false, false), true), "no_chat");
});

test("a website whose first code was never confirmed asks again", () => {
  assert.equal(phaseFor(status(true, false), true, true), "no_chat");
  assert.equal(phaseFor(status(true, false), false, true), "ready");
  assert.equal(phaseFor(status(false, true), true, true), "recover");
});

test("another tab is told apart from a failure", () => {
  assert.equal(phaseAfterError(OPEN_ELSEWHERE), "elsewhere");
  assert.equal(phaseAfterError(new Error(OPEN_ELSEWHERE)), "elsewhere");
  assert.equal(phaseAfterError("Chat storage did not open: x"), "error");
  assert.equal(phaseAfterError(undefined), "error");
});

test("a failed restore says what to do", () => {
  assert.equal(
    restoreProblem("That recovery code is not right. Check it and try again."),
    "wrong_code"
  );
  assert.equal(
    restoreProblem(
      "There is no recovery backup for this account. Set up chat encryption first."
    ),
    "no_backup"
  );
  assert.equal(restoreProblem(new Error("offline")), "other");
});

const CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

test("the apps are named after their system", () => {
  assert.equal(deviceNameFor(CHROME, false), "Chimaera on Windows");
  assert.equal(
    deviceNameFor("Mozilla/5.0 (Linux; Android 15) Chrome/140.0", false),
    "Chimaera on Android"
  );
  assert.equal(
    deviceNameFor("Mozilla/5.0 (X11; Linux)", false),
    "Chimaera on Linux"
  );
});

test("a browser is named after itself and its system", () => {
  const names: [string, string][] = [
    [CHROME, "Chrome on Windows"],
    [`${CHROME} Edg/140.0.0.0`, "Edge on Windows"],
    [`${CHROME} OPR/120.0.0.0`, "Opera on Windows"],
    [
      "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
      "Firefox on Linux",
    ],
    [
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36",
      "Samsung Internet on Android",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Safari/605.1.15",
      "Safari on Mac",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1",
      "Safari on iPhone",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1",
      "Chrome on iPhone",
    ],
    ["something else", "Browser"],
  ];
  for (const [agent, name] of names)
    assert.equal(deviceNameFor(agent, true), name);
});
