import assert from "node:assert/strict";
import test from "node:test";

import { klipyGif } from "./klipy-core.js";

const GIF =
  "https://static.klipy.com/ii/935d7ab9d8c6202580a668421940ec81/14/af/8GCrVAB7.gif";

test("a text that is only a KLIPY media address is a GIF", () => {
  assert.equal(klipyGif(GIF), GIF);
  for (const host of ["static1", "static2"]) {
    const address = `https://${host}.klipy.com/ii/a/b.gif`;
    assert.equal(klipyGif(address), address);
  }
});

test("other hosts and look-alikes are not", () => {
  for (const host of [
    "klipy.com",
    "api.klipy.com",
    "static3.klipy.com",
    "static.klipy.com.evil.com",
    "evil-static.klipy.com.co",
    "xstatic.klipy.com",
    "static-klipy.com",
    "static.klipy.com.",
    "static.klіpy.com",
    "evil.com/static.klipy.com",
    "evil.com#static.klipy.com",
    "evil.com\\static.klipy.com",
  ]) {
    assert.equal(klipyGif(`https://${host}/a.gif`), null, host);
  }
});

test("only plain HTTPS counts", () => {
  for (const scheme of [
    "http:",
    "ftp:",
    "javascript:",
    "data:",
    "blob:https:",
  ]) {
    assert.equal(klipyGif(`${scheme}//static.klipy.com/a.gif`), null, scheme);
  }
  assert.equal(klipyGif("//static.klipy.com/a.gif"), null);
  assert.equal(klipyGif("https://static.klipy.com:8443/a.gif"), null);
});

test("sign-in details in the address are refused", () => {
  assert.equal(klipyGif("https://me:pw@static.klipy.com/a.gif"), null);
  assert.equal(klipyGif("https://me@static.klipy.com/a.gif"), null);
  assert.equal(klipyGif("https://static.klipy.com@evil.com/a.gif"), null);
});

test("any other text around the address is refused", () => {
  for (const text of [
    `look ${GIF}`,
    `${GIF} haha`,
    `${GIF}\n${GIF}`,
    ` ${GIF}`,
    `${GIF}\n`,
    `> ${GIF}`,
    `||${GIF}||`,
    `<${GIF}>`,
  ]) {
    assert.equal(klipyGif(text), null, text);
  }
});

test("no text is no GIF", () => {
  for (const text of [null, undefined, "", "hello"]) {
    assert.equal(klipyGif(text), null);
  }
});
