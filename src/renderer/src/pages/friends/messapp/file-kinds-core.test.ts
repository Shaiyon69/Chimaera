import assert from "node:assert/strict";
import test from "node:test";

import {
  attachmentKind,
  clock,
  fileIcon,
  fileKind,
  isBlurred,
  renamedTo,
  viewKind,
  voiceFileName,
  voiceSeconds,
  waveBars,
} from "./file-kinds-core.js";

test("only known types are shown in the app", () => {
  assert.equal(fileKind("image/png", "a.png"), "image");
  assert.equal(fileKind("encrypted:image/webp", "image"), "image");
  assert.equal(fileKind("video/mp4", "a.mp4"), "video");
  assert.equal(fileKind("image/svg+xml", "a.svg"), "file");
  assert.equal(fileKind("text/html", "a.html"), "file");
  assert.equal(fileKind("audio/mpeg", "song.mp3"), "file");
  // The name alone does not make a file a voice message.
  assert.equal(fileKind("text/html", "voice-message-3s.webm"), "file");
});

test("a voice message's name carries its length", () => {
  const name = voiceFileName(12.4, "audio/webm;codecs=opus");
  assert.equal(name, "voice-message-12s.webm");
  assert.equal(fileKind("audio/webm", name), "voice");
  assert.equal(voiceSeconds(name), 12);
  assert.equal(voiceSeconds(voiceFileName(0.2, "audio/mp4")), 1);
  assert.equal(voiceSeconds("song.mp3"), 0);
});

test("clock", () => {
  assert.equal(clock(7.9), "0:07");
  assert.equal(clock(75), "1:15");
  assert.equal(clock(-1), "0:00");
});

test("a wave is steady for one message and within bounds", () => {
  const bars = waveBars("m1:0");
  assert.deepEqual(bars, waveBars("m1:0"));
  assert.notDeepEqual(bars, waveBars("m2:0"));
  assert.ok(bars.every((bar) => bar >= 0.25 && bar <= 1));
});

test("a file's icon follows its name, then its type", () => {
  assert.equal(fileIcon("", "skibidi.txt"), "text");
  assert.equal(fileIcon("", "save.ZIP"), "archive");
  assert.equal(fileIcon("text/plain", "main.rs"), "code");
  assert.equal(fileIcon("", "setup.exe"), "app");
  assert.equal(fileIcon("audio/mpeg", "song"), "audio");
  assert.equal(fileIcon("application/octet-stream", "blob"), "file");
});

test("the viewer shows text and sound, and nothing it can't draw safely", () => {
  assert.equal(viewKind("text/html", "a.html"), "text");
  assert.equal(viewKind("", "notes.MD"), "text");
  assert.equal(viewKind("audio/mpeg", "song.mp3"), "audio");
  assert.equal(viewKind("image/svg+xml", "a.svg"), "none");
  assert.equal(viewKind("application/pdf", "a.pdf"), "none");
});

test("pictures are blurred, GIFs and keyboard stickers are not", () => {
  assert.equal(isBlurred("image/png", "cat.png"), true);
  assert.equal(isBlurred("image/jpeg", "keyboard.jpeg"), true);
  assert.equal(isBlurred("encrypted:image/webp", "image"), true);
  assert.equal(isBlurred("image/gif", "cat.gif"), false);
  assert.equal(isBlurred("encrypted:image/gif", "image"), false);
  assert.equal(isBlurred("image/png", "keyboard.png"), false);
  assert.equal(isBlurred("image/webp", "keyboard.webp"), false);
});

test("a re-encoded picture gets the ending of its new type", () => {
  assert.equal(renamedTo("my.cat.PNG", "image/webp"), "my.cat.webp");
  assert.equal(renamedTo("cat.png", "image/jpeg"), "cat.jpg");
  assert.equal(renamedTo("image", "image/webp"), "image");
});

test("a sent file is named the way the messages table takes it", () => {
  assert.equal(attachmentKind("image/png", "a.png"), "photo");
  assert.equal(attachmentKind("image/gif", "a.gif"), "gif");
  assert.equal(attachmentKind("video/mp4", "a.mp4"), "video");
  assert.equal(attachmentKind("audio/webm", "voice-message-3s.webm"), "voice");
  assert.equal(attachmentKind("audio/mpeg", "song.mp3"), "audio");
  assert.equal(attachmentKind("", "notes"), "file");
});
