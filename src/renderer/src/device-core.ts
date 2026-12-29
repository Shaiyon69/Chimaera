// What this device is, from plain values, so Node tests can run it (device.ts reads the real ones).

type Platform = string | undefined;

/** Only the website follows its window: the installed apps keep one view at every size. */
export const isMobileView = (
  platform: Platform,
  width: number,
  height: number
) =>
  platform === "web" ? width < 768 || height <= 500 : platform === "android";

/** `coarsePointer`: the main pointer is a finger. A touch screen laptop's is not. */
export const isTouchDevice = (platform: Platform, coarsePointer: boolean) =>
  platform === "web" ? coarsePointer : platform === "android";
