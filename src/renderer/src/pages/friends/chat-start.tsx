import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertIcon,
  BrowserIcon,
  CommentDiscussionIcon,
} from "@primer/octicons-react";

import { Button, ConfirmationModal } from "@renderer/components";
import { logger } from "@renderer/logger";

import {
  confirmFirstCode,
  getFirstCode,
  moveE2eeHere,
  openE2ee,
  restoreE2ee,
  setUpWithCode,
} from "./messapp/e2ee-chat";
import type { E2eePhase } from "./messapp/e2ee-start-core";
import { isOtherTabInCall } from "./messapp/one-tab";
import { LinkDevice } from "./security/link-device";
import { RecoveryCode } from "./security/recovery-code";
import "./security/security.scss";

const ICONS = {
  no_chat: CommentDiscussionIcon,
  elsewhere: BrowserIcon,
  stuck: BrowserIcon,
  error: AlertIcon,
};

const ACTIONS = {
  no_chat: { run: setUpWithCode, label: "chat_start_set_up" },
  elsewhere: { run: moveE2eeHere, label: "chat_start_use_here" },
  stuck: { run: moveE2eeHere, label: "chat_start_retry" },
  error: { run: openE2ee, label: "chat_start_retry" },
};

interface ChatStartProps {
  userId: string;
  phase: Exclude<E2eePhase, "ready">;
}

/** What the website shows in place of direct messages and groups until this browser can read them. */
export function ChatStart({ userId, phase }: Readonly<ChatStartProps>) {
  const { t } = useTranslation("messapp");
  const codePage = useRef<HTMLElement>(null);
  const before = useRef(phase);
  const code = getFirstCode();
  const [endsCall, setEndsCall] = useState(false);

  // The button that asked for the code is gone. Opening another chat must not move the focus.
  useEffect(() => {
    if (phase === "save_code" && before.current === "loading")
      codePage.current?.focus();
    before.current = phase;
  }, [phase]);

  if (phase === "save_code" && code) {
    return (
      <section
        ref={codePage}
        className="chat-security"
        tabIndex={-1}
        aria-label={t("recovery_title", { ns: "chat_security" })}
      >
        <div className="chat-security__scroll">
          <RecoveryCode
            code={code}
            onCopy={() => navigator.clipboard.writeText(code)}
            onSave={() =>
              void window.electron
                .chatSaveRecoveryCode(code)
                .catch((err) =>
                  logger.error("Failed to save recovery code", err)
                )
            }
            onDone={confirmFirstCode}
          />
        </div>
      </section>
    );
  }
  if (phase === "recover") {
    return (
      <div className="chat-security">
        <div className="chat-security__scroll">
          <LinkDevice onRecover={restoreE2ee} />
        </div>
      </div>
    );
  }
  if (phase === "off" || phase === "loading" || phase === "save_code") {
    return (
      <div className="friends__placeholder" role="status">
        <p className="friends__hint">{t("chat_start_loading")}</p>
      </div>
    );
  }
  const Icon = ICONS[phase];
  const { run, label } = ACTIONS[phase];
  const start = async () => {
    if (run === moveE2eeHere && (await isOtherTabInCall(userId)))
      setEndsCall(true);
    else await run(userId);
  };
  return (
    <div className="friends__placeholder" role="status">
      <Icon size={32} />
      <p className="friends__empty">{t(`chat_start_${phase}`)}</p>
      <p className="friends__hint">{t(`chat_start_${phase}_hint`)}</p>
      <Button
        theme={phase === "no_chat" ? "primary" : "outline"}
        onClick={() => void start()}
      >
        {t(label)}
      </Button>
      <ConfirmationModal
        visible={endsCall}
        title={t("chat_start_call_title")}
        descriptionText={t("chat_start_call_text")}
        confirmButtonLabel={t("chat_start_call_confirm")}
        cancelButtonLabel={t("cancel")}
        onClose={() => setEndsCall(false)}
        onConfirm={() => {
          setEndsCall(false);
          void run(userId);
        }}
      />
    </div>
  );
}
