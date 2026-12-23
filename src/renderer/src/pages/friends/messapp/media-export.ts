import { MAX_FILE_BYTES } from "./file-kinds-core";
import {
  drawFrame,
  isUntouched,
  outputSize,
  type MediaEdits,
  type Size,
} from "./media-editor-core";

const MAX_IMAGE_SIDE = 1920;
const MAX_VIDEO_SIDE = 1280;
const MAX_CLIP_SECONDS = 90;
const VIDEO_BITS_PER_SECOND = 4_000_000;
const FRAME_RATE = 30;

const VIDEO_TYPES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4",
];

export type MediaErrorKind =
  | "decode"
  | "unsupported"
  | "too_long"
  | "too_large"
  | "export";

export class MediaError extends Error {
  constructor(readonly kind: MediaErrorKind) {
    super(kind);
    this.name = "MediaError";
  }
}

const canvasOf = ({ width, height }: Size) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new MediaError("unsupported");
  return { canvas, context };
};

const editedName = (file: File, type: string) =>
  `${file.name.replace(/\.[^.]+$/, "") || "media"}-edited.${type.split("/")[1]}`;

export const exportImage = async (
  file: File,
  image: HTMLImageElement,
  edits: MediaEdits
): Promise<File> => {
  if (isUntouched(edits)) return file;
  const source = { width: image.naturalWidth, height: image.naturalHeight };
  const frame = outputSize(edits, source, MAX_IMAGE_SIDE);
  const { canvas, context } = canvasOf(frame);
  drawFrame(context, image, source, edits, frame);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/webp", 0.92)
  );
  if (!blob) throw new MediaError("export");
  // A webview that can't write WebP hands back a PNG.
  return new File([blob], editedName(file, blob.type), { type: blob.type });
};

const once = (video: HTMLVideoElement, event: string) =>
  new Promise<void>((resolve, reject) => {
    video.addEventListener(event, () => resolve(), { once: true });
    video.addEventListener("error", () => reject(new MediaError("decode")), {
      once: true,
    });
  });

/**
 * The clip's length in seconds. A recorded WebM reports Infinity until the player has been
 * to its end, so this goes there and back.
 */
export const readDuration = async (video: HTMLVideoElement) => {
  if (Number.isFinite(video.duration)) return video.duration;
  const atEnd = once(video, "seeked");
  video.currentTime = Number.MAX_SAFE_INTEGER;
  await atEnd;
  const { duration } = video;
  const atStart = once(video, "seeked");
  video.currentTime = 0;
  await atStart;
  return duration;
};

/**
 * Plays the clip once into a recorder, so it takes as long as the clip. Rejects with the
 * signal's reason when cancelled.
 * shortcut: MediaRecorder writes no length into a WebM, so other players may not seek in it;
 * encode with WebCodecs and a muxer if that matters.
 */
export const exportVideo = async (
  file: File,
  edits: MediaEdits,
  signal: AbortSignal,
  onProgress: (done: number) => void
): Promise<File> => {
  const type =
    typeof MediaRecorder === "undefined"
      ? undefined
      : VIDEO_TYPES.find((x) => MediaRecorder.isTypeSupported(x));

  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.playsInline = true;
  video.preload = "auto";
  video.muted = edits.muted;
  let audio: AudioContext | undefined;
  let stream: MediaStream | undefined;
  let nextFrame = 0;

  try {
    const ready = once(video, "loadedmetadata");
    video.src = url;
    await ready;
    const duration = await readDuration(video);
    if (isUntouched(edits, duration)) return file;
    if (!type || !HTMLCanvasElement.prototype.captureStream) {
      throw new MediaError("unsupported");
    }
    const start = edits.trimStart;
    const end = Math.min(edits.trimEnd ?? duration, duration);
    // Also catches a file that reports no length.
    if (!(end - start <= MAX_CLIP_SECONDS)) throw new MediaError("too_long");

    const source = { width: video.videoWidth, height: video.videoHeight };
    if (!source.width || !source.height) throw new MediaError("decode");
    const frame = outputSize(edits, source, MAX_VIDEO_SIDE);
    const { canvas, context } = canvasOf(frame);
    stream = canvas.captureStream(FRAME_RATE);
    if (!edits.muted) {
      // Goes to the recorder only, so nothing is heard; works without video.captureStream,
      // which Linux's webview lacks.
      audio = new AudioContext();
      const output = audio.createMediaStreamDestination();
      audio.createMediaElementSource(video).connect(output);
      await audio.resume();
      for (const track of output.stream.getAudioTracks()) {
        stream.addTrack(track);
      }
    }

    if (start > 0) {
      const seeked = once(video, "seeked");
      video.currentTime = start;
      await seeked;
    }
    signal.throwIfAborted();

    const recorder = new MediaRecorder(stream, {
      mimeType: type,
      videoBitsPerSecond: VIDEO_BITS_PER_SECOND,
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);

    const draw = () => {
      drawFrame(context, video, source, edits, frame);
      onProgress(Math.min(1, (video.currentTime - start) / (end - start)));
    };
    const played = new Promise<void>((resolve, reject) => {
      const loop = () => {
        draw();
        if (video.currentTime >= end) resolve();
        else nextFrame = requestAnimationFrame(loop);
      };
      loop();
      // Frames stop while the app is in the background; the clip still has to end.
      video.addEventListener("timeupdate", () => {
        if (video.currentTime >= end) resolve();
      });
      video.addEventListener("ended", () => resolve(), { once: true });
      video.addEventListener("error", () => reject(new MediaError("decode")), {
        once: true,
      });
      recorder.onerror = () => reject(new MediaError("export"));
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
    });

    recorder.start(500);
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    try {
      await Promise.all([video.play(), played]);
    } finally {
      if (recorder.state !== "inactive") recorder.stop();
    }
    await stopped;

    const bare = type.split(";")[0];
    const blob = new Blob(chunks, { type: bare });
    if (!blob.size) throw new MediaError("export");
    if (blob.size > MAX_FILE_BYTES) throw new MediaError("too_large");
    return new File([blob], editedName(file, bare), { type: bare });
  } finally {
    cancelAnimationFrame(nextFrame);
    for (const track of stream?.getTracks() ?? []) track.stop();
    void audio?.close();
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
};
