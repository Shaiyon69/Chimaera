import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, CheckboxField } from "@renderer/components";
import { logger } from "@renderer/logger";

import {
  fetchReachSettings,
  saveReachSettings,
  type ReachSettings,
} from "../messapp/api";
import {
  playReceived,
  playsMessageSounds,
  setPlaysMessageSounds,
} from "../messapp/chat-sounds";
import { isNetworkError } from "../messapp/errors";
import { useMessappUserId } from "../messapp/use-messapp";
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

/** Settings > Privacy: the short tones when a message is sent or arrives. */
export function MessageSoundsSetting() {
  const { t } = useTranslation("messapp");
  const [on, setOn] = useState(playsMessageSounds);
  return (
    <section className="settings-context-panel__group">
      <CheckboxField
        label={t("message_sounds")}
        checked={on}
        onChange={() => {
          setPlaysMessageSounds(!on);
          setOn(!on);
          playReceived();
        }}
      />
      <p>{t("message_sounds_hint")}</p>
    </section>
  );
}

const REACH = ["allow_dms", "allow_friend_requests"] as const;

/** Settings > Privacy: who may start a chat or send a friend request. */
export function ReachSetting() {
  const { t } = useTranslation("messapp");
  const userId = useMessappUserId();
  const [settings, setSettings] = useState<ReachSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fail = useCallback(
    (err: unknown) => {
      logger.error("Failed to load or save who may reach you", err);
      setError(t(isNetworkError(err) ? "network_error" : "action_failed"));
    },
    [t]
  );

  useEffect(() => {
    setSettings(null);
    if (!userId) return;
    let cancelled = false;
    fetchReachSettings(userId)
      .then((loaded) => {
        if (!cancelled) setSettings(loaded);
      })
      .catch((err) => {
        if (!cancelled) fail(err);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, fail]);

  if (!userId) return null;

  const toggle = async (key: keyof ReachSettings) => {
    if (!settings) return;
    const change = { [key]: !settings[key] };
    setBusy(true);
    setError(null);
    try {
      await saveReachSettings(userId, change);
      setSettings({ ...settings, ...change });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="settings-context-panel__group">
      {REACH.map((key) => (
        <div key={key}>
          <CheckboxField
            label={t(key)}
            checked={settings?.[key] ?? false}
            disabled={!settings || busy}
            onChange={() => void toggle(key)}
          />
          <p>{t(`${key}_hint`)}</p>
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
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
