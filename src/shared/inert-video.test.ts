import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hideVideoTags, restoreVideoTags } from "./inert-video.js";

describe("inert video tags", () => {
  const html =
    '<p>A video</p><VIDEO autoplay poster="/video.jpg"><source src="a.webm"></VIDEO>';

  it("leaves no video element to parse", () => {
    assert.doesNotMatch(hideVideoTags(html), /<\/?video/i);
  });

  it("gives the tags back and touches nothing else", () => {
    assert.equal(
      restoreVideoTags(hideVideoTags(html)),
      html.replaceAll("VIDEO", "video")
    );
  });
});
