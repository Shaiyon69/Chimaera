import { useEffect, useRef } from "react";

import { logger } from "@renderer/logger";

const RETRY_MS = 500;

/**
 * Plays a track in the element. WebKitGTK shows a remote one only when set again on `unmute`, and
 * one that played in an element before (the call was minimized) only when set twice.
 */
export const usePlayer = <T extends HTMLMediaElement>(
  track: MediaStreamTrack
) => {
  const ref = useRef<T>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const play = () => {
      element.srcObject = new MediaStream([track]);
      // Setting the source again breaks off the play before it.
      element.play().catch((err) => logger.debug("Call media", err));
    };
    play();
    track.addEventListener("unmute", play);
    // A phone stops the sound while the page is away.
    const back = () => {
      if (!document.hidden && element.paused) play();
    };
    document.addEventListener("visibilitychange", back);
    const retry = setInterval(() => {
      if (element.readyState > HTMLMediaElement.HAVE_NOTHING) {
        clearInterval(retry);
      } else if (!track.muted) play();
    }, RETRY_MS);
    return () => {
      clearInterval(retry);
      track.removeEventListener("unmute", play);
      document.removeEventListener("visibilitychange", back);
      element.srcObject = null;
    };
  }, [track]);
  return ref;
};
