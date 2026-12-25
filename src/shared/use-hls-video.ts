import { useEffect, useRef, useState } from "react";
// Type-only: hls.js (~1 MB) is imported on demand when an HLS trailer plays.
import type Hls from "hls.js";

interface UseHlsVideoOptions {
  videoSrc: string | undefined;
  videoType: string | undefined;
  load?: boolean;
  autoplay?: boolean;
  muted?: boolean;
  loop?: boolean;
}

interface HlsVideoLogger {
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}

const defaultLogger: HlsVideoLogger = {
  warn: console.warn,
  error: console.error,
};

export function useHlsVideo(
  videoRef: React.RefObject<HTMLVideoElement>,
  {
    videoSrc,
    videoType,
    load = true,
    autoplay,
    muted,
    loop,
  }: UseHlsVideoOptions,
  log: HlsVideoLogger = defaultLogger
) {
  const hlsRef = useRef<Hls | null>(null);
  const [seen, setSeen] = useState(false);

  // A trailer off screen neither downloads nor plays; it goes on when it comes back.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;

    let visible = false;
    let resume = false;
    const hold = () => {
      if (visible || video.paused) return;
      if (document.pictureInPictureElement === video) return;
      resume = true;
      video.pause();
    };
    const observer = new IntersectionObserver((entries) => {
      visible = entries[entries.length - 1].isIntersecting;
      if (!visible) {
        hold();
        return;
      }
      setSeen(true);
      if (resume) {
        resume = false;
        video.play().catch(() => {});
      }
    });
    observer.observe(video);
    video.addEventListener("play", hold);

    return () => {
      observer.disconnect();
      video.removeEventListener("play", hold);
    };
  }, [videoRef]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !videoSrc || !load || !seen) return;

    const isHls = videoType === "application/x-mpegURL";

    if (!isHls) {
      return undefined;
    }

    let cancelled = false;
    let cleanup: (() => void) | undefined;

    import("hls.js")
      .then(({ default: Hls }) => {
        if (cancelled) return;

        if (Hls.isSupported()) {
          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            // The defaults fetch the best quality and up to 60 MB ahead.
            capLevelToPlayerSize: true,
            maxBufferLength: 10,
            maxMaxBufferLength: 20,
          });

          hlsRef.current = hls;

          hls.loadSource(videoSrc);
          hls.attachMedia(video);

          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (autoplay) {
              video.play().catch((err) => {
                log.warn("Failed to autoplay HLS video:", err);
              });
            }
          });

          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (data.fatal) {
              switch (data.type) {
                case Hls.ErrorTypes.NETWORK_ERROR:
                  log.error("HLS network error, trying to recover");
                  hls.startLoad();
                  break;
                case Hls.ErrorTypes.MEDIA_ERROR:
                  log.error("HLS media error, trying to recover");
                  hls.recoverMediaError();
                  break;
                default:
                  log.error("HLS fatal error, destroying instance");
                  hls.destroy();
                  break;
              }
            }
          });

          cleanup = () => {
            hls.destroy();
            hlsRef.current = null;
          };
        } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
          video.src = videoSrc;
          video.load();
          if (autoplay) {
            video.play().catch((err) => {
              log.warn("Failed to autoplay HLS video:", err);
            });
          }

          cleanup = () => {
            video.src = "";
          };
        } else {
          log.warn("HLS playback is not supported in this browser");
        }
      })
      .catch((err) => log.error("Failed to load hls.js:", err));

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [videoRef, videoSrc, videoType, load, seen, autoplay, muted, loop, log]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (muted !== undefined) {
      video.muted = muted;
    }
    if (loop !== undefined) {
      video.loop = loop;
    }
  }, [videoRef, muted, loop]);

  return hlsRef.current;
}
