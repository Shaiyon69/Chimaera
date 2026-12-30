import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { KeyIcon, XIcon } from "@primer/octicons-react";

import { Button, Modal } from "@renderer/components";

import { BACKUP_BANNER, restoreE2ee, useE2eePhase } from "../messapp/e2ee-chat";
import { LinkDevice } from "./link-device";
import { RecoveryCodeModal } from "./recovery-code-modal";
import "./security.scss";

// "Not now" on the unlock prompt lasts until the app restarts.
let unlockDismissed = false;

interface NoticeProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action: string;
  onAction: () => void;
  onDismiss: () => void;
  /** The dialog the action opens. */
  children?: ReactNode;
}

/** One offer above a chat, with a way to say no. */
export function ChatNotice({
  icon = <KeyIcon size={16} />,
  title,
  description,
  action,
  onAction,
  onDismiss,
  children,
}: Readonly<NoticeProps>) {
  const { t } = useTranslation("chat_security");
  return (
    <div className="chat-security__banner" role="status">
      {icon}
      <div className="chat-security__banner-text">
        <strong>{title}</strong>
        <span>{description}</span>
      </div>
      <Button theme="primary" onClick={onAction}>
        {action}
      </Button>
      <button
        type="button"
        className="chat-security__banner-close"
        aria-label={t("not_now")}
        title={t("not_now")}
        onClick={onDismiss}
      >
        <XIcon size={16} />
      </button>
      {children}
    </div>
  );
}

/** The one place chat security speaks up unasked: back up after setup, or unlock a new PC. */
export function ChatBanner() {
  const { t } = useTranslation("chat_security");
  const phase = useE2eePhase();
  const [backup, setBackup] = useState(false);
  const [unlockHidden, setUnlockHidden] = useState(unlockDismissed);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setBackup(phase === "ready" && localStorage.getItem(BACKUP_BANNER) === "1");
  }, [phase, open]);

  const unlock = phase === "recover" && !unlockHidden;
  if (!unlock && !backup) return null;

  const dismiss = () => {
    if (unlock) {
      unlockDismissed = true;
      setUnlockHidden(true);
    } else {
      localStorage.removeItem(BACKUP_BANNER);
      setBackup(false);
    }
  };

  return (
    <ChatNotice
      title={t(unlock ? "unlock_banner_title" : "backup_title")}
      description={t(
        unlock ? "unlock_banner_description" : "backup_description"
      )}
      action={t(unlock ? "unlock_banner_action" : "backup_action")}
      onAction={() => setOpen(true)}
      onDismiss={dismiss}
    >
      {unlock ? (
        <Modal
          visible={open}
          title={t("link_title")}
          onClose={() => setOpen(false)}
        >
          <div className="chat-security">
            <LinkDevice
              onRecover={async (code) => {
                await restoreE2ee(code);
                setOpen(false);
              }}
            />
          </div>
        </Modal>
      ) : (
        <RecoveryCodeModal visible={open} onClose={() => setOpen(false)} />
      )}
    </ChatNotice>
  );
}
