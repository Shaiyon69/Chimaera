import { useTranslation } from "react-i18next";
import { AlertIcon, InfoIcon } from "@primer/octicons-react";

import { Button } from "@renderer/components";

interface KeyNoticeProps {
  name: string;
  /** The contact was verified before the change, so sending waits for the user. */
  blocked: boolean;
  onCompare: () => void;
  onDismiss: () => void;
}

/** Sits above the composer after a contact's account key changed. */
export function KeyNotice({
  name,
  blocked,
  onCompare,
  onDismiss,
}: Readonly<KeyNoticeProps>) {
  const { t } = useTranslation("chat_security");
  const Icon = blocked ? AlertIcon : InfoIcon;

  return (
    <div
      className={`chat-security__notice ${blocked ? "chat-security__notice--blocked" : ""}`}
      role={blocked ? "alert" : "status"}
    >
      <Icon size={16} />
      <div className="chat-security__section">
        <h3>
          {t(blocked ? "key_blocked_title" : "key_changed_title", { name })}
        </h3>
        <p className="chat-security__text">
          {t(blocked ? "key_blocked_description" : "key_changed_description", {
            name,
          })}
        </p>
        <div className="chat-security__actions">
          <Button theme={blocked ? "primary" : "outline"} onClick={onCompare}>
            {t("compare")}
          </Button>
          <Button theme="outline" onClick={onDismiss}>
            {t(blocked ? "send_anyway" : "dismiss")}
          </Button>
        </div>
      </div>
    </div>
  );
}
