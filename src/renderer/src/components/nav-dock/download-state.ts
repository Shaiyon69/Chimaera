import type { Download, DownloadProgress } from "@types";

export interface DockDownloadState {
  kind: "downloading" | "extracting" | "paused" | "queued";
  /** Whole percent; null while the size is unknown, and for paused and queued. */
  percent: number | null;
  /** Paused downloads for "paused", else the ones waiting in the queue. */
  count: number;
}

/** What the Downloads button shows; the first kind that applies wins. */
export const dockDownloadState = (
  downloads: Download[],
  lastPacket: DownloadProgress | null,
  extraction: { visibleId: string; progress: number } | null
): DockDownloadState | null => {
  const percent = (progress: number) => Math.floor(progress * 100);
  const idle = downloads.filter((d) => d.status === "paused" && !d.extracting);
  const queued = idle.filter((d) => d.queued).length;
  const paused = idle.length - queued;

  const active = downloads.find((d) => d.status === "active" && !d.extracting);
  if (active) {
    const live =
      lastPacket?.gameId === `${active.shop}:${active.objectId}`
        ? lastPacket
        : null;
    return {
      kind: "downloading",
      percent: live?.isDownloadingMetadata
        ? null
        : percent(live?.progress ?? active.progress),
      count: queued,
    };
  }

  const extracting = downloads.find((d) => d.extracting);
  if (extraction || extracting) {
    return {
      kind: "extracting",
      percent: percent(
        extraction?.progress ?? extracting?.extractionProgress ?? 0
      ),
      count: queued,
    };
  }
  if (queued) return { kind: "queued", percent: null, count: queued };
  if (paused) return { kind: "paused", percent: null, count: paused };
  return null;
};
