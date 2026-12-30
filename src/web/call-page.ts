import { useEffect } from "react";

import { isDownloading } from "@renderer/device";
import { logger } from "@renderer/logger";
import {
  getCall,
  leaveCall,
  reopenMic,
  useCall,
} from "@renderer/pages/friends/messapp/call-session";
import "./noise";

/** What a call needs from the browser: the screen stays on, and closing the page asks first. */
export const useCallPage = () => {
  const inCall = useCall() !== null;
  useEffect(() => {
    if (!inCall) return;
    let screen: WakeLockSentinel | undefined;
    const keepScreenOn = async () => {
      try {
        const lock = await navigator.wakeLock?.request("screen");
        if (getCall()) screen = lock;
        else await lock?.release();
      } catch (err) {
        // Battery saver refuses it.
        logger.debug("The screen may turn off in this call", err);
      }
    };
    const onVisible = () => {
      if (document.hidden) return;
      // The browser let go of it when the page was hidden.
      void keepScreenOn();
      void reopenMic();
    };
    const askFirst = (event: BeforeUnloadEvent) => {
      // It may have ended just now.
      if (getCall() && !isDownloading()) event.preventDefault();
    };
    void keepScreenOn();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("beforeunload", askFirst);
    window.addEventListener("pagehide", leaveCall);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("beforeunload", askFirst);
      window.removeEventListener("pagehide", leaveCall);
      void screen?.release();
    };
  }, [inCall]);
};
