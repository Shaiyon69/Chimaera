import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Modal } from "@renderer/components";
import { logger } from "@renderer/logger";

import { BACKUP_BANNER, chatToken } from "../messapp/e2ee-chat";
import { RecoveryCode } from "./recovery-code";
import "./security.scss";

interface RecoveryCodeModalProps {
  visible: boolean;
  onClose: () => void;
}

/** Makes a new recovery code each time it opens: codes are never stored, so none can be shown again. */
export function RecoveryCodeModal({
  visible,
  onClose,
}: Readonly<RecoveryCodeModalProps>) {
  const { t } = useTranslation("chat_security");
  const [code, setCode] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setCode(null);
    setFailed(false);
    chatToken()
      .then((token) => window.electron.chatNewRecoveryCode(token))
      .then((next) => {
        // The old code stopped working just now: ask again unless this one gets saved.
        localStorage.setItem(BACKUP_BANNER, "1");
        if (!cancelled) setCode(next);
      })
      .catch((err) => {
        logger.error("Failed to make a recovery code", err);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [visible]);

  let body: React.ReactNode = (
    <p className="chat-security__text" role="status">
      {t("code_making")}
    </p>
  );
  if (failed) {
    body = (
      <p className="chat-security__text" role="alert">
        {t("code_failed")}
      </p>
    );
  } else if (code) {
    body = (
      <RecoveryCode
        code={code}
        onCopy={() => navigator.clipboard.writeText(code)}
        onSave={() =>
          void window.electron
            .chatSaveRecoveryCode(code)
            .catch((err) => logger.error("Failed to save recovery code", err))
        }
        onDone={() => {
          localStorage.removeItem(BACKUP_BANNER);
          onClose();
        }}
      />
    );
  }

  return (
    <Modal visible={visible} title={t("backup_title")} onClose={onClose}>
      <div className="chat-security">{body}</div>
    </Modal>
  );
}
