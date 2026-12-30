import assert from "node:assert/strict";
import { test } from "node:test";

import {
  endForgetting,
  forgetSaved,
  forgetSavedAtStart,
  startForgetting,
  toForget,
} from "./forget-core.js";

const ANA = "00000000-0000-4000-8000-00000000000a";
const BO = "00000000-0000-4000-8000-00000000000b";

const storeOf = (saved: Record<string, string>) => {
  const map = new Map(Object.entries(saved));
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
};

const session = (uid: string) => JSON.stringify({ user: { id: uid } });

test("nothing of the only account stays, settings included", () => {
  const store = storeOf({
    "chimaera-messapp-auth": session(ANA),
    [`messapp:groups:${ANA}`]: "[]",
    [`chimaera:disappear:${ANA}:${BO}`]: "1000",
    "messapp-dm-rooms": JSON.stringify({ [`${ANA}:${BO}`]: "room" }),
    "messapp:profile-owner": ANA,
    [`chimaera-chat-e2ee:${BO}`]: "1",
    "messapp:klipy-customer": "11111111-1111-4111-8111-111111111111",
    "messapp:status": "away",
  });
  startForgetting(store, ANA);
  forgetSaved(store, ANA);
  assert.deepEqual(toForget(store), [ANA]);
  endForgetting(store, ANA);
  assert.equal(store.length, 0);
});

test("another account's data and the settings it uses stay", () => {
  const others = {
    "chimaera-messapp-auth": session(BO),
    [`messapp:groups:${BO}`]: JSON.stringify([{ member: ANA }]),
    [`chimaera:disappear:${BO}:${ANA}`]: "1000",
    "messapp:status": "away",
  };
  const store = storeOf({
    ...others,
    [`messapp:groups:${ANA}`]: "[]",
    "messapp-dm-rooms": JSON.stringify({
      [`${ANA}:${BO}`]: "room",
      [`${BO}:${ANA}`]: "room",
    }),
  });
  forgetSaved(store, ANA);
  endForgetting(store, ANA);
  assert.deepEqual(Object.fromEntries(store.map), {
    ...others,
    "messapp-dm-rooms": JSON.stringify({ [`${BO}:${ANA}`]: "room" }),
  });
});

test("a page that closed half way goes on once, and a later sign-in stays", () => {
  const store = storeOf({ "chimaera-messapp-auth": session(ANA) });
  startForgetting(store, ANA);
  forgetSavedAtStart(store);
  assert.equal(store.getItem("chimaera-messapp-auth"), null);
  store.setItem("chimaera-messapp-auth", session(ANA));
  forgetSavedAtStart(store);
  assert.equal(store.getItem("chimaera-messapp-auth"), session(ANA));
  assert.deepEqual(toForget(store), [ANA]);
});
