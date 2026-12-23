import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { reportedContent, reportRow } from "./report-core.js";

describe("reportRow", () => {
  it("sends a message's text only when a message is reported", () => {
    const message = { type: "message", id: "m", content: " hi " } as const;
    assert.equal(reportRow("me", message, "spam", "").client_content, "hi");
    const user = { type: "user", id: "u", content: "hi" } as const;
    assert.equal(reportRow("me", user, "spam", "").client_content, null);
  });

  it("leaves blank details out and never cuts an emoji in half", () => {
    const user = { type: "user", id: "u" } as const;
    assert.equal(reportRow("me", user, "spam", "  ").details, null);
    const { details } = reportRow("me", user, "spam", "😀".repeat(1200));
    assert.equal(details, "😀".repeat(1000));
  });
});

it("names the files of a reported message", () => {
  assert.equal(
    reportedContent("look", [{ file_name: "a.png" }]),
    "look\n[a.png]"
  );
  assert.equal(reportedContent(null, []), "");
});
