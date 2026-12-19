import assert from "node:assert/strict";
import { it } from "node:test";
import type { Download, DownloadProgress } from "@types";

// @ts-ignore The Node ESM test runner requires the source extension.
import * as downloadState from "./download-state.ts";

const { dockDownloadState } = downloadState;

const make = (objectId: string, extra: Partial<Download>) =>
  ({
    shop: "steam",
    objectId,
    progress: 0,
    queued: false,
    extracting: false,
    ...extra,
  }) as Download;
const packet = (gameId: string, extra: Partial<DownloadProgress>) =>
  ({ gameId, ...extra }) as DownloadProgress;

const active = make("1", { status: "active", progress: 0.2 });
const queued = make("2", { status: "paused", queued: true });
const paused = make("3", { status: "paused" });
const done = make("4", { status: "complete", progress: 1 });

it("shows live progress first, with the queue behind it", () => {
  const all = [done, paused, queued, active];
  const live = packet("steam:1", { progress: 0.999 });
  assert.deepEqual(dockDownloadState(all, live, null), {
    kind: "downloading",
    percent: 99,
    count: 1,
  });
  // A packet left over from another game is not this download's progress.
  const stale = packet("steam:9", { progress: 0.8 });
  assert.equal(dockDownloadState(all, stale, null)?.percent, 20);
  const metadata = packet("steam:1", { isDownloadingMetadata: true });
  assert.equal(dockDownloadState(all, metadata, null)?.percent, null);
});

it("falls back to extracting, queued, paused, then nothing", () => {
  const extraction = { visibleId: "steam:4", progress: 0.5 };
  assert.deepEqual(dockDownloadState([done, paused], null, extraction), {
    kind: "extracting",
    percent: 50,
    count: 0,
  });
  assert.equal(dockDownloadState([paused, queued], null, null)?.kind, "queued");
  assert.equal(dockDownloadState([paused, done], null, null)?.kind, "paused");
  assert.equal(dockDownloadState([done], null, null), null);
});
