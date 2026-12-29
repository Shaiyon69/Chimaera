import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { withWebVersions } from "./electron-core.js";

const electron = withWebVersions({
  platform: "web",
  clipboard: { writeText: async (text: string) => `copied ${text}` },
}) as unknown as {
  platform: string;
  clipboard: { writeText: (text: string) => Promise<string> };
  updateLibrary: () => Promise<unknown>;
  hydraApi: { get: (url: string) => Promise<unknown> };
};

describe("the website's window.electron", () => {
  it("answers what has a web version", async () => {
    assert.equal(electron.platform, "web");
    assert.equal(await electron.clipboard.writeText("CODE"), "copied CODE");
  });

  it("fails every other channel with one clear error", async () => {
    await assert.rejects(electron.updateLibrary(), {
      message: "updateLibrary needs the PC app",
    });
  });

  it("fails channels that sit in a group the same way", async () => {
    await assert.rejects(electron.hydraApi.get("/games"), {
      message: "hydraApi.get needs the PC app",
    });
  });
});
