import { useTranslation } from "react-i18next";

import type { FriendPresence } from "./messapp/presence-core";
import "./presence-dot.scss";

/** Green is online, a yellow moon idle, a red bar Do Not Disturb: the shape tells them apart too. */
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
