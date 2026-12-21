import type { MergedNotification } from "@types";

export const NOTIFICATION_FILTERS = [
  "all",
  "unread",
  "discounts",
  "messages",
] as const;

export type NotificationFilter = (typeof NOTIFICATION_FILTERS)[number];

export const matchesFilter = (
  { type, isRead }: Pick<MergedNotification, "type" | "isRead">,
  filter: NotificationFilter
) => {
  switch (filter) {
    case "unread":
      return !isRead;
    case "discounts":
      return type === "GAME_DISCOUNTED";
    case "messages":
      return type === "MESSAGE_RECEIVED";
    default:
      return true;
  }
};
