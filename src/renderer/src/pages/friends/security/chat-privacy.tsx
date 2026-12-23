import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, CheckboxField } from "@renderer/components";
import { logger } from "@renderer/logger";

import { chatToken, restoreE2ee, useE2eePhase } from "../messapp/e2ee-chat";
import {
  sendsReadReceipts,
  setSendsReadReceipts,
} from "../messapp/read-receipts";
import { Devices } from "./devices";
import { LinkDevice } from "./link-device";
import { RecoveryCodeModal } from "./recovery-code-modal";
import "./security.scss";

/** Settings > Privacy: whether friends see that you read their messages. */
export function ReadReceiptsSetting() {
  const { t } = useTranslation("messapp");
  const [on, setOn] = useState(sendsReadReceipts);
  return (
    <section className="settings-context-panel__group">
      <CheckboxField
        label={t("read_receipts")}
        checked={on}
        onChange={() => {
          setSendsReadReceipts(!on);
          setOn(!on);
        }}
      />
      <p>{t("read_receipts_hint")}</p>
    </section>
  );
}

/** Settings > Privacy: the devices that read your chats, and the recovery code. */
export function ChatPrivacy() {
  const { t } = useTranslation("chat_security");
  const phase = useE2eePhase();
  const [devices, setDevices] = useState<ChatDeviceInfo[]>([]);
  const [failed, setFailed] = useState(false);
  const [removeFailed, setRemoveFailed] = useState(false);
  const [makingCode, setMakingCode] = useState(false);

  const load = useCallback(async () => {
    try {
      setDevices(await window.electron.chatDevices(await chatToken()));
      setFailed(false);
    } catch (err) {
      logger.error("Failed to load chat devices", err);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (phase === "ready") void load();
  }, [phase, load]);

  if (phase === "off") return null;

  if (phase === "recover") {
    return (
      <section className="settings-context-panel__group chat-security">
        <LinkDevice onRecover={restoreE2ee} />
      </section>
    );
  }

  const remove = async (id: string) => {
    setRemoveFailed(false);
    try {
      await window.electron.chatRemoveDevice(await chatToken(), id);
    } catch (err) {
      logger.error("Failed to remove chat device", err);
      setRemoveFailed(true);
    }
    await load();
  };

  return (
    <>
      <section className="settings-context-panel__group chat-security">
        <Devices devices={devices} onRemove={(id) => void remove(id)} />
        {failed && (
          <p className="chat-security__text" role="alert">
            {t("load_failed")}
          </p>
        )}
        {removeFailed && (
          <p className="chat-security__text" role="alert">
            {t("remove_failed")}
          </p>
        )}
      </section>

      <section className="settings-context-panel__group">
        <h3>{t("recovery_code")}</h3>
        <p>{t("new_code_description")}</p>
        <div>
          <Button
            theme="outline"
            disabled={phase !== "ready"}
            onClick={() => setMakingCode(true)}
          >
            {t("new_code")}
          </Button>
        </div>
        <RecoveryCodeModal
          visible={makingCode}
          onClose={() => setMakingCode(false)}
        />
      </section>
    </>
  );
}
