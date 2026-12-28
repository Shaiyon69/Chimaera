import { Channel, invoke } from "@tauri-apps/api/core";

import { logger } from "@renderer/logger";
import { fromBase64, h264Codec } from "./phone-screen-core";

/** From ScreenCapture.kt. "full" pictures stand alone; "change" builds on the one before. */
type ScreenEvent =
  | { type: "full" | "change" | "sound"; data: string }
  | { type: "ended" };

type TrackWriter = MediaStreamTrack & { writable: WritableStream<VideoFrame> };

declare global {
  interface Window {
    /** Chromium only; the DOM types do not know it. */
    MediaStreamTrackGenerator?: new (options: { kind: "video" }) => TrackWriter;
  }
}

/** This many pictures behind, the rest wait for the next full one. */
const MAX_BEHIND = 5;
/** Someone who joins while the screen stands still gets a picture this soon. */
const REPEAT_MS = 1000;

const call = (command: string, args?: Record<string, unknown>) =>
  invoke(`plugin:screen-share|${command}`, args);

export const canSharePhoneScreen = () =>
  Boolean(window.MediaStreamTrackGenerator && window.VideoDecoder);

const openPicture = () => {
  const { MediaStreamTrackGenerator } = window;
  if (!MediaStreamTrackGenerator) {
    throw new DOMException("No screen sharing here", "NotSupportedError");
  }
  const track = new MediaStreamTrackGenerator({ kind: "video" });
  const writer = track.writable.getWriter();
  let last: VideoFrame | undefined;
  let shownAt = 0;
  let codec: string | null = null;
  let behind = false;

  const show = (picture: VideoFrame) => {
    shownAt = performance.now();
    const frame = new VideoFrame(picture, { timestamp: shownAt * 1000 });
    last?.close();
    last = picture;
    if ((writer.desiredSize ?? 0) <= 0) return frame.close();
    writer.write(frame).catch(() => frame.close());
  };
  const decoder = new VideoDecoder({
    output: show,
    error: (err) => {
      logger.error("The shared screen stopped", err);
      track.dispatchEvent(new Event("ended"));
    },
  });
  const timer = setInterval(() => {
    if (last && performance.now() - shownAt >= REPEAT_MS) show(last.clone());
  }, REPEAT_MS);

  return {
    track,
    add: (full: boolean, data: string) => {
      if (decoder.state === "closed") return;
      const picture = fromBase64(data);
      if (full) {
        const next = h264Codec(picture);
        if (next && next !== codec) {
          decoder.configure({ codec: next, optimizeForLatency: true });
          codec = next;
        }
        behind = false;
      } else if (decoder.decodeQueueSize > MAX_BEHIND) {
        behind = true;
      }
      if (!codec || behind) return;
      decoder.decode(
        new EncodedVideoChunk({
          type: full ? "key" : "delta",
          timestamp: performance.now() * 1000,
          data: picture,
        })
      );
    },
    close: () => {
      clearInterval(timer);
      if (decoder.state !== "closed") decoder.close();
      last?.close();
      last = undefined;
      writer.close().catch(() => {});
    },
  };
};

/** Asks with Android's own dialog, then shares the screen and what the other apps play. */
export const openPhoneScreen = async (
  notice: string,
  openSound: (
    listen: (play: (samples: string) => void) => () => void
  ) => MediaStreamTrack
) => {
  const picture = openPicture();
  const { track: video } = picture;
  let play: ((samples: string) => void) | null = null;
  const audio = openSound((next) => {
    play = next;
    return () => {
      play = null;
    };
  });
  let ended = false;
  const onEvent = new Channel<ScreenEvent>((event) => {
    if (event.type === "ended") {
      ended = true;
      video.dispatchEvent(new Event("ended"));
    } else if (event.type === "sound") play?.(event.data);
    else picture.add(event.type === "full", event.data);
  });
  try {
    await call("start", { notice, onEvent });
    // Nobody listens to the track yet.
    if (ended) throw new Error("The share ended before it opened");
  } catch (err) {
    audio.stop();
    picture.close();
    throw err;
  }
  const stop = video.stop.bind(video);
  video.stop = () => {
    stop();
    picture.close();
    call("stop").catch((err) =>
      logger.error("Failed to stop the screen share", err)
    );
  };
  return { video, audio };
};
