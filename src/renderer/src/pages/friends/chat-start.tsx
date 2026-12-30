import { useTranslation } from "react-i18next";
import {
  AlertIcon,
  BrowserIcon,
  CommentDiscussionIcon,
} from "@primer/octicons-react";

import { Button } from "@renderer/components";

import { moveE2eeHere, openE2ee, restoreE2ee } from "./messapp/e2ee-chat";
import type { E2eePhase } from "./messapp/e2ee-start-core";
import { LinkDevice } from "./security/link-device";
import "./security/security.scss";

const ICONS = {
  no_chat: CommentDiscussionIcon,
  elsewhere: BrowserIcon,
  stuck: BrowserIcon,
  error: AlertIcon,
};

interface ChatStartProps {
  userId: string;
  phase: Exclude<E2eePhase, "ready">;
}

/** What the website shows in place of direct messages and groups until this browser can read them. */
export function ChatStart({ userId, phase }: Readonly<ChatStartProps>) {
  const { t } = useTranslation("messapp");

  if (phase === "recover") {
    return (
      <div className="chat-security">
        <div className="chat-security__scroll">
          <LinkDevice onRecover={restoreE2ee} />
        </div>
      </div>
    );
  }
  if (phase === "off" || phase === "loading") {
    return (
      <div className="friends__placeholder" role="status">
        <p className="friends__hint">{t("chat_start_loading")}</p>
      </div>
    );
  }
  const Icon = ICONS[phase];
  const open =
    phase === "elsewhere" || phase === "stuck" ? moveE2eeHere : openE2ee;
  return (
    <div className="friends__placeholder" role="status">
      <Icon size={32} />
      <p className="friends__empty">{t(`chat_start_${phase}`)}</p>
      <p className="friends__hint">{t(`chat_start_${phase}_hint`)}</p>
      <Button theme="outline" onClick={() => void open(userId)}>
        {t(phase === "elsewhere" ? "chat_start_use_here" : "chat_start_retry")}
      </Button>
    </div>
  );
}
