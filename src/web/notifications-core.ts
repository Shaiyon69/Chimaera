export type NotificationState =
  | "on"
  /** The person closed the bar or turned the switch off. */
  | "off"
  /** Nobody answered yet. */
  | "ask"
  | "blocked"
  | "unsupported";

/** `saved` is this account's own answer. The permission belongs to the whole browser. */
export const notificationState = (
  permission: NotificationPermission | null,
  saved: string | null
): NotificationState => {
  if (!permission) return "unsupported";
  if (permission === "denied") return "blocked";
  if (saved === "off") return "off";
  // A permission that was taken back is asked for again.
  return saved === "on" && permission === "granted" ? "on" : "ask";
};
