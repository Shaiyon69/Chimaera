import { useTranslation } from "react-i18next";

import type { FriendPresence } from "./messapp/presence-core";

/** Filled is online, a ring is idle, a bar is Do Not Disturb: shape tells them apart, not hue. */
export function PresenceDot({
  status,
}: Readonly<{ status: FriendPresence["status"] }>) {
  const { t } = useTranslation("messapp");
  if (status === "offline") return null;
  return (
    <span
      className={`friends__online friends__online--${status}`}
      title={t(status)}
    />
  );
}
