export type Support =
  | "ok"
  /** iPhone or iPad before 18.4. */
  | "old_ios"
  /** iPhone or iPad in a browser tab, where the system can delete the chats. */
  | "home_screen"
  | "no_storage";

/** An iPad presents itself as a Mac, but no Mac has a touch screen. */
export const isAppleMobile = (agent: string, touchPoints: number) =>
  /iPhone|iPad|iPod/.test(agent) ||
  (/Macintosh/.test(agent) && touchPoints > 1);

/** These use their own noise reduction in calls: the model is a large download and too slow for some. */
export const isPhoneOrTablet = (
  agent: string,
  touchPoints: number,
  coarsePointer: boolean
) =>
  isAppleMobile(agent, touchPoints) || /Android/.test(agent) || coarsePointer;

export const supportFor = (device: {
  appleMobile: boolean;
  /** iOS or iPadOS 18.4 or newer. Says nothing about other systems. */
  ios18_4: boolean;
  homeScreen: boolean;
  canKeep: boolean;
}): Support => {
  if (device.appleMobile && !device.ios18_4) return "old_ios";
  if (device.appleMobile && !device.homeScreen) return "home_screen";
  return device.canKeep ? "ok" : "no_storage";
};
