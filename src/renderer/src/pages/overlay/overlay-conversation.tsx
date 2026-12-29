import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowLeftIcon,
  PaperAirplaneIcon,
  PaperclipIcon,
} from "@primer/octicons-react";
import cn from "classnames";

import { logger } from "@renderer/logger";

import { ChatFile } from "../friends/chat-file";
import { KlipyGif } from "../friends/klipy-gif";
import { LinkCard } from "../friends/link-card";
import { MessageText } from "../friends/message-text";
import { openDm, type MessappProfile } from "../friends/messapp/api";
import type { MessageAttachment } from "../friends/messapp/attachments";
import { dmCallTopic } from "../friends/messapp/call-core";
import { callText } from "../friends/messapp/call-log";
import { isJumboEmoji } from "../friends/messapp/chat-feel-core";
import { isExpired, readDisappear } from "../friends/messapp/disappearing-core";
import { E2EE_FLAG, chatToken } from "../friends/messapp/e2ee-chat";
import { toChatLine, type ChatLine } from "../friends/messapp/e2ee-lines";
import { parseMessageEffect } from "../friends/messapp/effects-core";
import { fileKind } from "../friends/messapp/file-kinds-core";
import { readHidden } from "../friends/messapp/hidden-messages";
import { klipyGif } from "../friends/messapp/klipy-core";
import { firstLink, isOnlyLink } from "../friends/messapp/link-preview-core";
import { shownName } from "../friends/messapp/profile-merge";
import { loadSealedFile } from "../friends/messapp/sealed-file";
import { onRoomsSynced } from "../friends/messapp/synced-rooms";
import { PhotoViewer } from "../friends/photo-viewer";
import { SpoilerImage } from "../friends/spoiler-image";
import { previewWanted } from "../friends/use-link-preview";
import "../friends/friends.scss";
import type { OverlayChat } from "./overlay-chats";
import { OverlayCallButton } from "./overlay-voice";
import { findLock, nextAttempt, type SendAttempt } from "./overlay-core";

// shortcut: polls instead of a second realtime connection; subscribe if the overlay stays open long.
const SYNC_MS = 5000;

type PeerState = ChatPeer & { profile: MessappProfile };

interface OverlayConversationProps {
  userId: string;
  chat: OverlayChat;
  onBack: () => void;
}

/** One chat's newest messages and a reply box. */
export function OverlayConversation({
  userId,
  chat: { profile, group },
  onBack,
}: Readonly<OverlayConversationProps>) {
  const { t } = useTranslation("overlay");
  const { t: tc } = useTranslation("messapp");
  const { t: ts } = useTranslation("chat_security");
  const [roomId, setRoomId] = useState<string | null>(null);
  const [lines, setLines] = useState<ChatLine[] | null>(null);
  const [peers, setPeers] = useState<PeerState[] | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<{
    attachment: MessageAttachment;
    line: ChatLine;
    hide?: () => void;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const attemptRef = useRef<SendAttempt | null>(null);
  /** Everyone here was checked and nothing locks the chat. */
  const checkedRef = useRef(false);

  const isGroup = Boolean(group);
  const contacts = group
    ? group.members.map((m) => m.profile).filter((p) => p.id !== userId)
    : [profile];
  const contactsRef = useRef(contacts);
  contactsRef.current = contacts;
  const contactIds = contacts.map((p) => p.id).join(",");

  const load = useCallback(
    async (room: string) => {
      const page = await window.electron.chatHistory(await chatToken(), room);
      setLines(page.map((message) => toChatLine(message, userId)));
    },
    [userId]
  );

  const loadFile = useCallback(
    async (attachment: MessageAttachment) =>
      roomId ? loadSealedFile(roomId, attachment) : null,
    [roomId]
  );

  const checkPeers = useCallback(async () => {
    const idsNow = () => contactsRef.current.map((p) => p.id).join(",");
    const ids = idsNow();
    const token = await chatToken();
    const states = await Promise.all(
      contactsRef.current.map(async (person) => ({
        profile: person,
        ...(await window.electron.chatPeerReady(token, person.id)),
      }))
    );
    // Members changed meanwhile, and they get their own check.
    if (ids !== idsNow()) return;
    // As in the Friends page: once a friend has the new format, never go back to the old one.
    if (!isGroup && states[0]?.ready) {
      localStorage.setItem(`${E2EE_FLAG}:${states[0].profile.id}`, "1");
    }
    setPeers(states);
  }, [isGroup]);

  useEffect(() => {
    // New members must be checked before anything is sent to them.
    setPeers(null);
    checkPeers().catch((err) => {
      logger.error("Failed to check the chat's devices", err);
      setError(tc("network_error"));
    });
  }, [contactIds, checkPeers, tc]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const sync = async (room: string) => {
      const token = await chatToken();
      // First: a group's room keys arrive here. A failure must not hold back its own messages.
      const rooms = await window.electron
        .chatSync(token)
        .catch((err): string[] => {
          logger.error("Failed to sync the chat mailbox", err);
          return [];
        });
      if (isGroup && (await window.electron.chatGroupSync(token, room))) {
        rooms.push(room);
      }
      // This took the messages, so the main window must hear of them; so does this one.
      if (rooms.length) await window.electron.announceChatRooms(rooms);
    };

    const poll = async (room: string) => {
      await sync(room).catch((err) => logger.error("Failed to sync chat", err));
      if (cancelled) return;
      // A failed check, or a lock that may be gone by now, must not last until the chat reopens.
      if (!checkedRef.current) {
        await checkPeers()
          .then(clearNetworkError)
          .catch((err) => logger.error("Failed to check the devices", err));
        if (cancelled) return;
      }
      setNow(Date.now());
      timer = setTimeout(() => void poll(room), SYNC_MS);
    };

    const clearNetworkError = () =>
      setError((shown) => (shown === tc("network_error") ? null : shown));

    const open = async () => {
      const room = isGroup ? profile.id : await openDm(profile.id);
      if (cancelled) return;
      setRoomId(room);
      await load(room);
      if (!cancelled) await poll(room);
    };
    const openUntilDone = () =>
      open().catch((err) => {
        logger.error("Failed to open the chat", err);
        if (cancelled) return;
        setError(tc("network_error"));
        timer = setTimeout(() => void openUntilDone(), SYNC_MS);
      });
    void openUntilDone();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isGroup, profile.id, load, checkPeers, tc]);

  useEffect(() => {
    if (!roomId) return;
    return onRoomsSynced((rooms) => {
      if (!rooms.includes(roomId)) return;
      load(roomId).catch((err) =>
        logger.error("Failed to load new messages", err)
      );
    });
  }, [roomId, load]);

  const lock = peers && findLock(peers);
  const canWrite = Boolean(roomId && peers && !lock);
  checkedRef.current = Boolean(peers && !lock);
  useEffect(() => {
    if (canWrite) inputRef.current?.focus();
  }, [canWrite]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const body = text.trim();
    if (!body || sending || !roomId || !canWrite) return;
    const attempt = nextAttempt(attemptRef.current, body);
    attemptRef.current = attempt;
    setSending(true);
    setError(null);
    try {
      const token = await chatToken();
      const stay = readDisappear(`${userId}:${profile.id}`);
      const post = isGroup
        ? window.electron.chatGroupSend
        : window.electron.chatSend;
      const sent = await post(
        token,
        roomId,
        {
          type: "message",
          text: body,
          expires_at: stay ? Date.now() + stay : undefined,
        },
        attempt.id
      );
      attemptRef.current = null;
      setText("");
      // Sent already; what fails from here must not offer to send it again.
      if (sent.keyChanged) {
        checkPeers().catch((err) =>
          logger.error("Failed to check the changed key", err)
        );
      }
      window.electron
        .announceChatRooms([roomId])
        .catch((err) => logger.error("Failed to refresh the chat", err));
    } catch (err) {
      logger.error("Failed to send from the overlay", err);
      setError(tc("send_failed"));
      if (String(err).includes("KEY_CHANGED")) {
        await checkPeers().catch(() => {});
      }
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const nameOf = (id: string) => {
    if (id === userId) return tc("you");
    const person = contacts.find((p) => p.id === id);
    return person ? shownName(person) : tc("former_member");
  };

  const hidden = readHidden(userId);
  const shown = (lines ?? []).filter(
    (line) => !hidden.includes(line.id) && !isExpired(line, now)
  );

  const renderFile = (line: ChatLine, attachment: MessageAttachment) => {
    const kind = fileKind(attachment.file_type, attachment.file_name);
    if (kind === "image") {
      return (
        <SpoilerImage
          key={attachment.id}
          attachment={attachment}
          mine={line.mine}
          sender={nameOf(line.sender)}
          load={loadFile}
          onOpen={(hide) => setPhoto({ attachment, line, hide })}
        />
      );
    }
    if (kind === "file") {
      // Name only: the save dialog would open behind the overlay.
      return (
        <div key={attachment.id} className="overlay__bubble overlay__file">
          <PaperclipIcon size={14} />
          {attachment.file_name}
        </div>
      );
    }
    return (
      <ChatFile
        key={attachment.id}
        attachment={attachment}
        mine={line.mine}
        load={loadFile}
        onOpen={() => {}}
      />
    );
  };

  const renderLine = (line: ChatLine, previous?: ChatLine) => {
    if (line.system) {
      return (
        <li key={line.id} className="overlay__system">
          {line.system.kind === "call"
            ? callText(line.system, line.mine)
            : tc(`system_${line.system.kind}`, {
                name: nameOf(line.sender),
                target:
                  line.system.target === userId
                    ? tc("you_object")
                    : nameOf(line.system.target ?? ""),
              })}
        </li>
      );
    }
    const text = line.text && parseMessageEffect(line.text).text;
    const gif = line.attachments.length ? null : klipyGif(line.text);
    const link = text && !gif ? firstLink(text) : null;
    // A link sent by itself shows as its card only, as in the Friends page.
    const onlyCard =
      link !== null && isOnlyLink(text ?? "") && !line.attachments.length;
    const isNewSender = previous?.sender !== line.sender || previous.system;
    return (
      <li
        key={line.id}
        className={cn("overlay__line", { "overlay__line--mine": line.mine })}
      >
        {isGroup && !line.mine && isNewSender && (
          <span className="overlay__sender">{nameOf(line.sender)}</span>
        )}
        {line.forwarded && (
          <span className="overlay__sender">{tc("forwarded")}</span>
        )}
        {line.attachments.map((file) => renderFile(line, file))}
        {gif && <KlipyGif address={gif} />}
        {!gif && !onlyCard && (text !== "" || !line.attachments.length) && (
          <div
            className={cn("overlay__bubble", {
              "overlay__bubble--jumbo": isJumboEmoji(text),
            })}
          >
            {text === null ? (
              tc("unreadable")
            ) : (
              <MessageText text={text || tc("sent_attachment")} />
            )}
          </div>
        )}
        {link && (
          <LinkCard
            link={link}
            preview={line.preview?.url === link ? line.preview : undefined}
            autoLoad={previewWanted.has(line.id)}
            only={onlyCard}
          />
        )}
      </li>
    );
  };

  return (
    <>
      <div className="overlay__chat-header">
        <button
          type="button"
          className="overlay__icon-button"
          onClick={onBack}
          aria-label={tc("back_to_chats")}
          title={tc("back_to_chats")}
        >
          <ArrowLeftIcon size={18} />
        </button>
        <h2 className="overlay__title">{shownName(profile)}</h2>
        {roomId && (
          <OverlayCallButton
            userId={userId}
            place={{
              kind: isGroup ? "group" : "dm",
              id: roomId,
              topic: dmCallTopic(roomId),
              title: shownName(profile),
              profile,
              ring: contacts.map((contact) => contact.id),
            }}
          />
        )}
      </div>

      <div className="overlay__messages">
        <ul>
          {shown.map((line, index) => renderLine(line, shown[index - 1]))}
        </ul>
      </div>

      {lock && (
        <p className="overlay__muted">
          {lock.reason === "not_ready"
            ? ts("peer_not_ready", { name: shownName(lock.state.profile) })
            : t("key_changed", { name: shownName(lock.state.profile) })}
        </p>
      )}
      {error && (
        <p className="overlay__error" role="alert">
          {error}
        </p>
      )}

      <form className="overlay__reply" onSubmit={(event) => void send(event)}>
        <input
          ref={inputRef}
          value={text}
          onChange={(event) => setText(event.target.value)}
          readOnly={sending}
          disabled={!canWrite}
          placeholder={tc("message_placeholder")}
          aria-label={tc("message_placeholder")}
        />
        <button
          type="submit"
          className="overlay__icon-button overlay__send"
          disabled={!canWrite || sending || !text.trim()}
          aria-label={tc("send")}
          title={tc("send")}
        >
          <PaperAirplaneIcon size={16} />
        </button>
      </form>
      {photo && (
        <PhotoViewer
          attachment={photo.attachment}
          mine={photo.line.mine}
          sender={nameOf(photo.line.sender)}
          load={loadFile}
          onHide={
            photo.hide &&
            (() => {
              photo.hide?.();
              setPhoto(null);
            })
          }
          onClose={() => setPhoto(null)}
        />
      )}
    </>
  );
}
