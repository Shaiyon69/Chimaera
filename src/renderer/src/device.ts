import { useSyncExternalStore } from "react";

import { isMobileView, isTouchDevice } from "./device-core";

// Read from the injected globals: this module can load before the preload sets
// window.electron, and Node tests import it with no window at all.
const platform = (
  globalThis as { __CHIMAERA_PROCESS__?: { platform?: string } }
).__CHIMAERA_PROCESS__?.platform;

/** The Android app itself: push, the back gesture, phone screen share, the library's sync role. */
export const isAndroidApp = platform === "android";

export const isWebsite = platform === "web";

/** Behaviour for fingers: swipes, holds, no focus that opens the keyboard, Enter breaks the line. */
export const isTouch = isTouchDevice(
  platform,
  isWebsite && globalThis.matchMedia("(pointer: coarse)").matches
);

/** An open chat or settings section is in the address, so Back closes it. The PC app keeps it in memory. */
export const keepsViewInUrl = isAndroidApp || isWebsite;

/** The mobile view, right now. Components use useMobileLayout, which follows the window. */
export const isMobileLayout = () => {
  if (!isWebsite) return isAndroidApp;
  // Not window.innerWidth, which shrinks in Safari while the page is pinched larger.
  const { clientWidth, clientHeight } = document.documentElement;
  return isMobileView(platform, clientWidth, clientHeight);
};

const onWindowResize = (listener: () => void) => {
  if (!isWebsite) return () => {};
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
};

/** True in the mobile view. Live on the website, fixed in the installed apps. */
export const useMobileLayout = () =>
  useSyncExternalStore(onWindowResize, isMobileLayout);

/**
 * Keeps html.is-mobile, which the styles use, in step with useMobileLayout. Call it before React
 * renders, so the class is already right when components react to a resize.
 */
export const startLayoutClass = () => {
  const update = () =>
    document.documentElement.classList.toggle("is-mobile", isMobileLayout());
  update();
  onWindowResize(update);
};

let downloading = false;

/** True while the page opens a download, which the browser announces like a closing page. */
export const isDownloading = () => downloading;

/** Downloads a file that its server sends as an attachment. The page stays open. */
export const downloadUrl = (url: string) => {
  downloading = true;
  // Listeners run in the order they were added, so a call's own one still reads true.
  window.addEventListener(
    "beforeunload",
    () => {
      downloading = false;
    },
    { once: true }
  );
  window.location.assign(url);
};
