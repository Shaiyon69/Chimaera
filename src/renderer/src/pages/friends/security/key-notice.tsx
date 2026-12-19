import { useTranslation } from "react-i18next";
import { AlertIcon } from "@primer/octicons-react";

import { Button } from "@renderer/components";

interface KeyNoticeProps {
  name: string;
  onCompare: () => void;
  onAccept: () => void;
}

/** Above the composer when a verified contact's key changed: sending waits for the user. */
// An unverified contact's change is only a grey line in the thread (chat-panel).
export function KeyNotice({
  name,
  onCompare,
  onAccept,
}: Readonly<KeyNoticeProps>) {
  const { t } = useTranslation("chat_security");

  return (
    <div
      className="chat-security__notice chat-security__notice--blocked"
      role="alert"
    >
      <AlertIcon size={16} />
      <div className="chat-security__section">
        <h3>{t("key_blocked_title", { name })}</h3>
        <p className="chat-security__text">
          {t("key_blocked_description", { name })}
        </p>
        <div className="chat-security__actions">
          <Button theme="primary" onClick={onCompare}>
            {t("compare")}
          </Button>
          <Button theme="outline" onClick={onAccept}>
            {t("accept_key")}
          </Button>
        </div>
      </div>
    </div>
  );
}
