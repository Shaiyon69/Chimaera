import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Modal } from "@renderer/components";
import { logger } from "@renderer/logger";
import type { MessageAttachment } from "./messapp/attachments";
import { chatTime } from "./messapp/chat-feel-core";
import { chatToken } from "./messapp/e2ee-chat";
import { type ChatLine, toChatLine } from "./messapp/e2ee-lines";
import { fileKind } from "./messapp/file-kinds-core";
import { readHidden } from "./messapp/hidden-messages";
import { ChatFile } from "./chat-file";
import { SpoilerImage } from "./spoiler-image";
import type { LoadChatFile } from "./use-chat-file";

function useCollection(
  userId: string,
  roomId: string,
  which: "pinned" | "files"
) {
  const [lines, setLines] = useState<ChatLine[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    (async () => {
      try {
        const found = await window.electron.chatCollection(
          await chatToken(),
          roomId,
          which
        );
        if (cancelled) return;
        const hidden = new Set(readHidden(userId));
        setLines(
          found
            .filter((message) => !hidden.has(message.id))
            .map((message) => toChatLine(message, userId))
        );
      } catch (err) {
        logger.error("Failed to list chat messages", err);
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, roomId, which, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const drop = (id: string) =>
    setLines((current) => current?.filter((l) => l.id !== id) ?? null);
  return { lines, failed, retry, drop };
}

function CollectionStatus({
  failed,
  onRetry,
}: Readonly<{ failed: boolean; onRetry: () => void }>) {
  const { t } = useTranslation("messapp");
  if (!failed) {
    return (
      <p className="friends__empty" role="status">
        {t("loading_messages")}
      </p>
    );
  }
  return (
    <div className="friends__retry" role="alert">
      <p className="friends__empty">{t("action_failed")}</p>
      <Button theme="outline" onClick={onRetry}>
        {t("retry")}
      </Button>
    </div>
  );
}

function When({ at }: Readonly<{ at: string }>) {
  return (
    <time
      className="friends__when"
      dateTime={at}
      title={new Date(at).toLocaleString()}
    >
      {chatTime(at)}
    </time>
  );
}

interface PinnedModalProps {
  userId: string;
  roomId: string;
  nameOf: (id: string) => string;
  snippet: (line: ChatLine) => string;
  onOpen: (id: string) => void;
  /** False when it failed. */
  onUnpin: (line: ChatLine) => Promise<boolean>;
  onClose: () => void;
}

/** The chat's pinned messages. Anyone in the chat pins and unpins, for everyone. */
export function PinnedModal({
  userId,
  roomId,
  nameOf,
  snippet,
  onOpen,
  onUnpin,
  onClose,
}: Readonly<PinnedModalProps>) {
  const { t } = useTranslation("messapp");
  const { lines, failed, retry, drop } = useCollection(
    userId,
    roomId,
    "pinned"
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [unpinFailed, setUnpinFailed] = useState(false);

  const unpin = async (line: ChatLine) => {
    setBusyId(line.id);
    setUnpinFailed(false);
    if (await onUnpin(line)) drop(line.id);
    else setUnpinFailed(true);
    setBusyId(null);
  };

  return (
    <Modal visible title={t("pinned_messages")} onClose={onClose}>
      {unpinFailed && (
        <p className="friends__error" role="alert">
          {t("pin_failed")}
        </p>
      )}
      {!lines && <CollectionStatus failed={failed} onRetry={retry} />}
      {lines?.length === 0 && (
        <p className="friends__empty">{t("no_pinned_messages")}</p>
      )}
      <ul className="friends__group">
        {lines?.map((line) => (
          <li key={line.id} className="friends__row">
            <button
              type="button"
              className="friends__select"
              onClick={() => onOpen(line.id)}
            >
              <span className="friends__person">
                <span className="friends__name">{nameOf(line.sender)}</span>
                <span className="friends__status">{snippet(line)}</span>
              </span>
              <When at={line.createdAt} />
            </button>
            <Button
              theme="outline"
              disabled={busyId !== null}
              onClick={() => void unpin(line)}
            >
              {t("unpin")}
            </Button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

interface OpenedPhoto {
  attachment: MessageAttachment;
  mine: boolean;
  sender: string;
  hide?: () => void;
}

interface MediaModalProps {
  userId: string;
  roomId: string;
  nameOf: (id: string) => string;
  load: LoadChatFile;
  /** A photo or a file is open over the list, so a click there must not close the list. */
  covered: boolean;
  onOpenPhoto: (photo: OpenedPhoto) => void;
  onOpenFile: (attachment: MessageAttachment, mine: boolean) => void;
  onClose: () => void;
}

const MEDIA_TABS = ["media", "files"] as const;

/** Every photo, clip and file of the chat. */
export function MediaModal({
  userId,
  roomId,
  nameOf,
  load,
  covered,
  onOpenPhoto,
  onOpenFile,
  onClose,
}: Readonly<MediaModalProps>) {
  const { t } = useTranslation("messapp");
  const { lines, failed, retry } = useCollection(userId, roomId, "files");
  const [tab, setTab] = useState<(typeof MEDIA_TABS)[number]>("media");
  const shown = lines
    ?.flatMap((line) =>
      line.attachments.map((attachment) => ({
        line,
        attachment,
        kind: fileKind(attachment.file_type, attachment.file_name),
      }))
    )
    .filter(
      ({ kind }) => (kind === "image" || kind === "video") === (tab === "media")
    );

  return (
    <Modal
      visible
      large
      title={t("media_files")}
      clickOutsideToClose={!covered}
      onClose={onClose}
    >
      <div className="friends__collection">
        <div className="friends__tabs" role="tablist">
          {MEDIA_TABS.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={`friends__tab${tab === key ? " friends__tab--active" : ""}`}
              onClick={() => setTab(key)}
            >
              {t(`tab_${key}`)}
            </button>
          ))}
        </div>
        <div role="tabpanel" aria-label={t(`tab_${tab}`)}>
          {!shown && <CollectionStatus failed={failed} onRetry={retry} />}
          {shown?.length === 0 && (
            <p className="friends__empty">{t(`no_${tab}`)}</p>
          )}
          <ul className={`friends__collection-${tab}`}>
            {shown?.map(({ line, attachment, kind }) => (
              <li key={attachment.id}>
                {kind === "image" ? (
                  <SpoilerImage
                    attachment={attachment}
                    mine={line.mine}
                    sender={nameOf(line.sender)}
                    load={load}
                    onOpen={(hide) =>
                      onOpenPhoto({
                        attachment,
                        mine: line.mine,
                        sender: nameOf(line.sender),
                        hide,
                      })
                    }
                  />
                ) : (
                  <ChatFile
                    attachment={attachment}
                    mine={line.mine}
                    load={load}
                    onOpen={onOpenFile}
                  />
                )}
                {tab === "files" && (
                  <span className="friends__collection-from">
                    <span className="friends__name">{nameOf(line.sender)}</span>
                    <When at={line.createdAt} />
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Modal>
  );
}
