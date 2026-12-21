import { iconImage } from "@shared";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import {
  ImageIcon,
  KebabHorizontalIcon,
  PencilIcon,
  PersonIcon,
  ReplyIcon,
  XIcon,
  LockIcon,
  PaperAirplaneIcon,
  ShieldCheckIcon,
  InfoIcon,
  PeopleIcon,
  ArrowLeftIcon,
} from "@primer/octicons-react";

import {
  Button,
  ConfirmationModal,
  Modal,
  TextField,
} from "@renderer/components";
import { DropdownMenu } from "@renderer/components/dropdown-menu/dropdown-menu";
import { logger } from "@renderer/logger";
import { isMobile } from "@renderer/helpers";
import {
  MESSAGE_PAGE_SIZE,
  deleteMessage,
  fetchMessageById,
  fetchMessages,
  fetchProfiles,
  onChatEvent,
  openDm,
  removeFriendship,
  sendMessage,
  setReaction,
  subscribeToRoom,
  updateMessage,
  type ChatGroup,
  type DmMessage,
  type MessappProfile,
} from "./messapp/api";
import { decryptDm, encryptDm, type DmKeyring } from "./messapp/dm-crypto";
import { classifyUnlockError, isNetworkError } from "./messapp/errors";
import { IMAGE_TYPES } from "./messapp/attachment-blob";
import { groupInitials } from "./messapp/groups-core";
import { shownName } from "./messapp/profile-merge";
import { playtimeLabel, type FriendPresence } from "./messapp/presence-core";
import { useMinuteClock } from "./messapp/presence";
import { dayDiff, groupLines } from "./messapp/message-groups";
import {
  TYPING_SEND_MS,
  TYPING_SHOW_MS,
  createThrottle,
} from "./messapp/typing";
import {
  ImageError,
  fetchAttachments,
  loadAttachmentImage,
  prepareImage,
  removeAttachmentFiles,
  sendImageMessage,
  type MessageAttachment,
  type PreparedImage,
} from "./messapp/attachments";
import { hideMessage, readHidden } from "./messapp/hidden-messages";
import {
  groupReactions,
  nextReaction,
  withReaction,
} from "./messapp/reactions-core";
import {
  E2EE_FLAG,
  chatToken,
  restoreE2ee,
  startE2ee,
  useE2eePhase,
} from "./messapp/e2ee-chat";
import {
  fileIndex,
  localId,
  mergeLatest,
  messageIdOf,
  toBase64,
  toChatLine,
  type ChatLine,
} from "./messapp/e2ee-lines";
import { KeyNotice } from "./security/key-notice";
import { LinkDevice } from "./security/link-device";
import { SafetyNumber } from "./security/safety-number";
import "./security/security.scss";
import { PersonAvatar } from "./person-avatar";
import { MessageToolbar } from "./message-toolbar";
import { SpoilerImage } from "./spoiler-image";
import { MessageText } from "./message-text";

// MESSAPP's undo window: the message is gone from view at once and deleted when this runs out.
const UNSEND_UNDO_MS = 5000;

// The attachment row is inserted just after its message, so a message that arrives over realtime may need a second look.
const ATTACHMENT_RETRY_MS = 1500;

const IMAGE_ERROR_KEYS = {
  type: "image_type_unsupported",
  size: "image_too_large",
  read: "image_failed",
} as const;

// Closer than this to the bottom counts as "reading the latest", so new messages keep the view pinned.
const STICK_TO_BOTTOM_PX = 80;

const UNLOCK_ERROR_KEYS = {
  wrong_pin: "wrong_pin",
  no_backup: "no_backup",
  key_mismatch: "key_mismatch",
  network: "network_error",
  unknown: "action_failed",
} as const;

/** What the composer is attached to, if anything. */
interface Composing {
  mode: "reply" | "edit";
  line: ChatLine;
}

interface PendingImage {
  image: PreparedImage;
  previewUrl: string;
  /** Kept across retries, so a send whose reply was lost is not posted twice. */
  messageId: string;
}

interface ChatPanelProps {
  userId: string;
  /** The friend; for a group, its id (also the room id) and its title. */
  peer: MessappProfile;
  group?: ChatGroup;
  /** Shown beside the messages when the header's member count is pressed. */
  membersPanel?: React.ReactNode;
  /** Absent for a group. */
  friendshipId?: string;
  presence: FriendPresence;
  keyring: DmKeyring | null;
  onUnlock: (pin: string) => Promise<void>;
  /** Called after the friendship is deleted or the group is left, so the page can close the chat and reload the list. */
  onRemoved: () => Promise<void>;
  /** Called when a message is sent or arrives, so the friends list can refresh its preview. */
  onActivity?: () => void;
  /** Phone only: the chat fills the screen, so its header leads with a way back to the list. */
  onBack?: () => void;
}

function UnlockForm({
  onUnlock,
  inModal = false,
}: Readonly<{ onUnlock: (pin: string) => Promise<void>; inModal?: boolean }>) {
  const { t } = useTranslation("messapp");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      await onUnlock(pin);
    } catch (err) {
      setError(t(UNLOCK_ERROR_KEYS[classifyUnlockError(err)]));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className={`friends__unlock ${inModal ? "friends__unlock--modal" : ""}`}
      onSubmit={submit}
    >
      {!inModal && <h3 className="friends__title">{t("unlock_title")}</h3>}
      <p className="friends__hint">{t("unlock_description")}</p>
      <TextField
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={6}
        label={t("pin")}
        value={pin}
        onChange={(event) => setPin(event.target.value.replaceAll(/\D/g, ""))}
        error={error}
      />
      <Button type="submit" disabled={busy || pin.length !== 6}>
        {busy ? t("unlocking") : t("unlock")}
      </Button>
    </form>
  );
}

/** The last lines each chat showed, so opening it again draws at once while it refreshes. */
const shownLines = new Map<string, ChatLine[]>();

export function ChatPanel({
  userId,
  peer,
  group,
  membersPanel,
  friendshipId,
  presence,
  keyring,
  onUnlock,
  onRemoved,
  onActivity,
  onBack,
}: Readonly<ChatPanelProps>) {
  const { t } = useTranslation("messapp");
  const { t: ts } = useTranslation("chat_security");
  const playtime = playtimeLabel(presence.playing?.startedAt, useMinuteClock());
  const cacheKey = `${userId}:${peer.id}`;
  const [lines, setLines] = useState<ChatLine[]>(
    () => shownLines.get(cacheKey) ?? []
  );
  const [roomId, setRoomId] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => !shownLines.has(cacheKey));
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pending, setPending] = useState<PendingImage | null>(null);
  const [typist, setTypist] = useState<string | null>(null);
  const [showMembers, setShowMembers] = useState(false);
  const [dragging, setDragging] = useState(false);
  // Phone: no hover, so a tap picks the message whose time and actions show.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [thread, setThread] = useState<HTMLDivElement | null>(null);

  // Phone: the header and composer float over the messages, which pad by their heights.
  useEffect(() => {
    if (!isMobile || !thread) return;
    const header = thread.querySelector<HTMLElement>(
      ":scope > .friends__header"
    );
    const dock = thread.querySelector<HTMLElement>(":scope > .friends__dock");
    const observer = new ResizeObserver(() => {
      thread.style.setProperty("--chat-top", `${header?.offsetHeight ?? 0}px`);
      thread.style.setProperty("--chat-bottom", `${dock?.offsetHeight ?? 0}px`);
    });
    if (header) observer.observe(header);
    if (dock) observer.observe(dock);
    return () => observer.disconnect();
  }, [thread]);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  // The new format takes over once both people have a device, and stays (spec decision 10):
  // a server that hides the friend's devices then locks the composer instead of downgrading.
  // The new format reads and sends through Rust, which holds every key.
  const e2eeKey = `${E2EE_FLAG}:${peer.id}`;
  const phase = useE2eePhase();
  // Groups exist only in the new format.
  const isGroup = Boolean(group);
  const [e2ee, setE2ee] = useState(
    () => isGroup || localStorage.getItem(e2eeKey) === "1"
  );
  useEffect(() => {
    if (phase !== "ready" || e2ee) return;
    let cancelled = false;
    (async () => {
      const state = await window.electron.chatPeerReady(
        await chatToken(),
        peer.id
      );
      if (cancelled || !state.ready) return;
      localStorage.setItem(e2eeKey, "1");
      setE2ee(true);
    })().catch((err) =>
      logger.error("Failed to check the friend's devices", err)
    );
    return () => {
      cancelled = true;
    };
  }, [phase, e2ee, e2eeKey, peer.id]);
  const e2eeReady = e2ee && phase === "ready";
  // In a group, the member who holds up sending, if any; the key notices are about them.
  const [peerState, setPeerState] = useState<
    (ChatPeer & { profile: MessappProfile }) | null
  >(null);
  const keyPeer = peerState?.profile ?? peer;
  // Everyone else in the chat. A ref, so a change of members doesn't reload the messages.
  const contacts = group
    ? group.members.map((m) => m.profile).filter((p) => p.id !== userId)
    : [peer];
  const contactsRef = useRef(contacts);
  useEffect(() => {
    contactsRef.current = contacts;
  });
  const [verifying, setVerifying] = useState(false);
  const [safetyNumber, setSafetyNumber] = useState<string | null>(null);
  const [composing, setComposing] = useState<Composing | null>(null);
  const [confirming, setConfirming] = useState<{
    action: "hide" | "unsend";
    line: ChatLine;
  } | null>(null);
  const [hidden, setHidden] = useState(() => readHidden(userId));
  const [unsending, setUnsending] = useState<string[]>([]);
  const unsendTimersRef = useRef(
    new Map<string, ReturnType<typeof setTimeout>>()
  );
  // The unsent draft an edit replaced, put back when the edit ends.
  const draftBeforeEditRef = useRef("");
  const lineIdsRef = useRef(new Set<string>());
  const linesNowRef = useRef<ChatLine[]>([]);
  const navigate = useNavigate();
  const typingTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sendTypingRef = useRef<(userId: string) => void>(() => {});
  const allowTypingRef = useRef(createThrottle(TYPING_SEND_MS));
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingUrlRef = useRef<string | null>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const linesRef = useRef<HTMLDivElement>(null);
  const scrollTopRef = useRef(0);
  const draftRef = useRef<HTMLTextAreaElement>(null);
  const pinnedRef = useRef(true);
  // Height before older messages were prepended, so the view can hold its place.
  const prependFromRef = useRef<number | null>(null);

  const peerKey = useMemo<JsonWebKey | null>(() => {
    try {
      return peer.public_key ? JSON.parse(peer.public_key) : null;
    } catch {
      return null;
    }
  }, [peer.public_key]);

  const toLine = useCallback(
    async (
      message: DmMessage,
      attachments: MessageAttachment[] = []
    ): Promise<ChatLine> => {
      const mine = message.profile_id === userId;
      return {
        id: message.id,
        sender: message.profile_id,
        mine,
        text: keyring
          ? await decryptDm(keyring, message.content, mine, peerKey)
          : null,
        createdAt: message.created_at,
        attachments,
        replyToId: message.reply_to_message_id,
        edited: Boolean(message.is_edited),
        reactions: message.message_reactions ?? [],
      };
    },
    [keyring, peerKey, userId]
  );

  // One attachments query per page of history rather than one per message.
  const toLines = useCallback(
    async (rows: DmMessage[]) => {
      const attachments = await fetchAttachments(rows.map((row) => row.id));

      return Promise.all(
        rows.map((row) =>
          toLine(
            row,
            attachments.filter((a) => a.message_id === row.id)
          )
        )
      );
    },
    [toLine]
  );

  // The sender's own insert also arrives over realtime, so appends dedupe by id.
  // A copy that carries attachments replaces one that arrived before them.
  const appendLine = useCallback(
    (line: ChatLine) =>
      setLines((current) => {
        const index = current.findIndex((l) => l.id === line.id);
        if (index === -1) return [...current, line];
        if (!line.attachments.length || current[index].attachments.length) {
          return current;
        }

        const next = [...current];
        next[index] = line;
        return next;
      }),
    []
  );

  const patchLine = useCallback(
    (id: string, patch: Partial<ChatLine>) =>
      setLines((current) =>
        current.map((l) => (l.id === id ? { ...l, ...patch } : l))
      ),
    []
  );

  const dropLine = useCallback(
    (id: string) => setLines((current) => current.filter((l) => l.id !== id)),
    []
  );

  const loadImage = useCallback(
    async (attachment: MessageAttachment, mine: boolean) => {
      if (e2ee) {
        if (!roomId) return null;
        // Rust downloads and decrypts; only the plain image crosses over.
        const file = await window.electron.chatFile(
          await chatToken(),
          roomId,
          attachment.message_id,
          fileIndex(attachment)
        );
        const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
        return URL.createObjectURL(new Blob([bytes], { type: file.mime }));
      }
      return keyring
        ? loadAttachmentImage(attachment, keyring, mine, peerKey)
        : null;
    },
    [e2ee, roomId, keyring, peerKey]
  );

  // Set while the error on screen is about the device check.
  const peerFailedRef = useRef(false);
  const loadPeer = useCallback(async () => {
    const token = await chatToken();
    const states = await Promise.all(
      contactsRef.current.map(async (profile) => ({
        profile,
        ...(await window.electron.chatPeerReady(token, profile.id)),
      }))
    );
    setPeerState(
      states.find((s) => !s.ready) ??
        states.find((s) => s.blocked) ??
        states.find((s) => s.keyChanged) ??
        states[0] ??
          // Everyone else left the group: nobody to wait for.
          {
            profile: peer,
            ready: true,
            verified: false,
            keyChanged: false,
            blocked: false,
          }
    );
    if (peerFailedRef.current) {
      peerFailedRef.current = false;
      setError(null);
    }
    // `peer` is rebuilt on every render; only its id identifies the chat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peer.id]);

  // New members must be checked before anything is sent to them.
  const contactIds = contacts.map((p) => p.id).join(",");
  const checkedIdsRef = useRef(contactIds);
  useEffect(() => {
    if (checkedIdsRef.current === contactIds) return;
    checkedIdsRef.current = contactIds;
    loadPeer().catch((err) =>
      logger.error("Failed to check the members' devices", err)
    );
  }, [contactIds, loadPeer]);

  /** Fetches what is new; true when this room's history changed. */
  const syncRoom = useCallback(
    async (room: string) => {
      const token = await chatToken();
      if (!isGroup) {
        return (await window.electron.chatSync(token)).includes(room);
      }
      // First: a group's room keys arrive here, and its messages need them. A failure here
      // (a backup upload, say) must not hold back the group's own messages.
      const changed = await window.electron
        .chatSync(token)
        .then((rooms) => rooms.includes(room))
        .catch((err) => {
          logger.error("Failed to sync the chat mailbox", err);
          return false;
        });
      const groupChanged = await window.electron.chatGroupSync(token, room);
      return changed || groupChanged;
    },
    [isGroup]
  );

  const loadLatest = useCallback(
    async (room: string) => {
      const page = await window.electron.chatHistory(await chatToken(), room);
      const latest = page.map((m) => toChatLine(m, userId));
      setLines(
        (current) => mergeLatest(current, latest, MESSAGE_PAGE_SIZE).lines
      );
      // The ref holds the rendered list, so the updater above stays free of side effects.
      if (mergeLatest(linesNowRef.current, latest, MESSAGE_PAGE_SIZE).gap) {
        setHasOlder(true);
      }
    },
    [userId]
  );

  // The chats list may sync for a preview and take this room's new messages from the mailbox.
  useEffect(() => {
    if (!e2ee || !roomId) return;
    return window.electron.onChatRoomsChanged((rooms) => {
      if (!rooms.includes(roomId)) return;
      loadLatest(roomId).catch((err) =>
        logger.error("Failed to load new messages", err)
      );
    });
  }, [e2ee, roomId, loadLatest]);

  const clearPending = useCallback(() => {
    if (pendingUrlRef.current) URL.revokeObjectURL(pendingUrlRef.current);
    pendingUrlRef.current = null;
    setPending(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  useEffect(() => clearPending, [clearPending]);

  useEffect(() => {
    if (e2ee ? !e2eeReady : !keyring) return;

    let cancelled = false;
    let unsubscribe = () => {};
    const retryTimers: ReturnType<typeof setTimeout>[] = [];

    setLoading(!shownLines.has(cacheKey));
    setError(null);
    setConnected(true);
    pinnedRef.current = true;

    (async () => {
      try {
        const room = isGroup ? peer.id : await openDm(peer.id);
        let history: ChatLine[];
        let full: boolean;
        if (e2ee) {
          // What this PC holds shows first; the sync below fills in the rest.
          const page = await window.electron.chatHistory(
            await chatToken(),
            room
          );
          history = page.map((m) => toChatLine(m, userId));
          full = page.length === MESSAGE_PAGE_SIZE;
          void (async () => {
            // The composer stays locked without this check, so say so and offer a retry.
            await loadPeer().catch((err) => {
              logger.error("Failed to check the other person's devices", err);
              if (cancelled) return;
              peerFailedRef.current = true;
              setError(t("action_failed"));
            });
            if (!(await syncRoom(room)) || cancelled) return;
            await loadLatest(room);
          })().catch((err) => logger.error("Chat sync failed", err));
        } else {
          const rows = await fetchMessages(room);
          history = await toLines(rows);
          full = rows.length === MESSAGE_PAGE_SIZE;
        }
        if (cancelled) return;

        setRoomId(room);
        setLines(history);
        setHasOlder(full);

        // The new format's messages come through chatSync; the room still carries typing.
        const channel = subscribeToRoom(
          room,
          async (message) => {
            if (e2ee) return;
            const attachments = await fetchAttachments([message.id]).catch(
              () => []
            );
            const line = await toLine(message, attachments);
            if (cancelled) return;
            appendLine(line);
            if (!line.mine) setTypist(null);
            onActivity?.();

            // An image message shows up before its attachment row does.
            if (
              !attachments.length &&
              (message.is_spoiler || line.text === "")
            ) {
              retryTimers.push(
                setTimeout(async () => {
                  const retried = await fetchAttachments([message.id]).catch(
                    () => []
                  );
                  if (!cancelled && retried.length) {
                    appendLine(await toLine(message, retried));
                  }
                }, ATTACHMENT_RETRY_MS)
              );
            }
          },
          (isConnected) => {
            if (!cancelled) setConnected(isConnected);
          },
          (typingId) => {
            if (cancelled) return;
            if (!contactsRef.current.some((p) => p.id === typingId)) return;

            setTypist(typingId);
            clearTimeout(typingTimerRef.current);
            typingTimerRef.current = setTimeout(
              () => setTypist(null),
              TYPING_SHOW_MS
            );
          },
          async (id, deleted) => {
            // Also fires for rows from Messapp, which this chat doesn't list.
            if (cancelled || e2ee || !lineIdsRef.current.has(id)) return;

            if (deleted) {
              dropLine(id);
              onActivity?.();
              return;
            }
            try {
              const message = await fetchMessageById(id);
              const line = message && (await toLine(message));
              if (cancelled) return;

              if (line) {
                patchLine(id, {
                  text: line.text,
                  edited: line.edited,
                  reactions: line.reactions,
                });
              } else {
                dropLine(id);
              }
              onActivity?.();
            } catch (err) {
              logger.error("Failed to refresh a changed message", err);
            }
          }
        );
        sendTypingRef.current = channel.sendTyping;
        unsubscribe = channel.close;
      } catch {
        if (!cancelled) setError(t("action_failed"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      retryTimers.forEach(clearTimeout);
      clearTimeout(typingTimerRef.current);
      sendTypingRef.current = () => {};
      setTypist(null);
      unsubscribe();
    };
  }, [
    e2ee,
    e2eeReady,
    keyring,
    isGroup,
    peer.id,
    userId,
    loadPeer,
    syncRoom,
    loadLatest,
    toLine,
    toLines,
    appendLine,
    patchLine,
    dropLine,
    onActivity,
    t,
    reloadKey,
    cacheKey,
  ]);

  // New messages and membership lines come through the inbox's channel; focus catches anything it missed.
  useEffect(() => {
    if (!e2eeReady || !roomId) return;
    const sync = () => {
      void (async () => {
        if (!(await syncRoom(roomId))) return;
        await loadLatest(roomId);
        setTypist(null);
        onActivity?.();
      })().catch((err) => logger.error("Chat sync failed", err));
    };
    const recheck = () => {
      loadPeer().catch((err) =>
        logger.error("Failed to check the other person's devices", err)
      );
      sync();
    };
    const stop = onChatEvent(sync);
    window.addEventListener("focus", recheck);
    window.addEventListener("online", recheck);
    return () => {
      stop();
      window.removeEventListener("focus", recheck);
      window.removeEventListener("online", recheck);
    };
  }, [e2eeReady, roomId, loadPeer, syncRoom, loadLatest, onActivity]);

  useEffect(() => {
    // No number until they have an account key; the dialog says so instead.
    if (!verifying || !peerState?.ready) return;
    // Never show one member's number under another's name.
    setSafetyNumber(null);
    let cancelled = false;
    (async () => {
      const number = await window.electron.chatSafetyNumber(
        await chatToken(),
        keyPeer.id
      );
      if (!cancelled) setSafetyNumber(number);
    })().catch((err) => {
      logger.error("Failed to load safety number", err);
      if (!cancelled) setError(t("action_failed"));
    });
    return () => {
      cancelled = true;
    };
  }, [verifying, peerState?.ready, keyPeer.id, t]);

  // People the history names who are no longer in the group.
  const [formerMembers, setFormerMembers] = useState<MessappProfile[]>([]);
  const formerIds = isGroup
    ? [
        ...new Set(
          lines.flatMap((l) => [l.sender, l.system?.target ?? l.sender])
        ),
      ]
        .filter((id) => id !== userId && !contacts.some((p) => p.id === id))
        .sort()
        .join(",")
    : "";
  useEffect(() => {
    if (!formerIds) return;
    let cancelled = false;
    fetchProfiles(formerIds.split(","))
      .then((profiles) => {
        if (!cancelled) setFormerMembers(profiles);
      })
      .catch((err) => logger.error("Failed to load former members", err));
    return () => {
      cancelled = true;
    };
  }, [formerIds]);

  const visibleLines = useMemo(
    () =>
      lines.filter((l) => !hidden.includes(l.id) && !unsending.includes(l.id)),
    [lines, hidden, unsending]
  );
  const items = useMemo(() => groupLines(visibleLines), [visibleLines]);

  useEffect(() => {
    lineIdsRef.current = new Set(lines.map((l) => l.id));
    linesNowRef.current = lines;
    // Unsent lines stay out: their send belongs to this panel only.
    if (lines.length)
      shownLines.set(
        cacheKey,
        lines.filter((l) => !l.status)
      );
  }, [lines, cacheKey]);

  useLayoutEffect(() => {
    const el = messagesRef.current;
    if (!el) return;

    if (prependFromRef.current !== null) {
      el.scrollTop += el.scrollHeight - prependFromRef.current;
      prependFromRef.current = null;
    } else if (pinnedRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [lines]);

  // Images finish loading, and bars open above the composer, after the jump to the
  // newest message, so follow every size change until the user scrolls up.
  const unlocked = e2ee ? e2eeReady : keyring !== null;
  useEffect(() => {
    const el = messagesRef.current;
    if (!el || !linesRef.current) return;

    const observer = new ResizeObserver(() => {
      if (pinnedRef.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    observer.observe(linesRef.current);
    return () => observer.disconnect();
  }, [unlocked]);

  // Grow the composer with its content; CSS max-height caps it and scrolls beyond.
  useLayoutEffect(() => {
    const el = draftRef.current;
    if (!el) return;

    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  const loadOlder = async () => {
    if (!roomId || loadingOlder || lines.length === 0) return;

    setLoadingOlder(true);
    setError(null);
    try {
      let older: ChatLine[];
      let full: boolean;
      if (e2ee) {
        const page = await window.electron.chatHistory(
          await chatToken(),
          roomId,
          Date.parse(lines[0].createdAt),
          lines[0].id
        );
        older = page.map((m) => toChatLine(m, userId));
        full = page.length === MESSAGE_PAGE_SIZE;
      } else {
        const rows = await fetchMessages(roomId, lines[0].createdAt);
        older = await toLines(rows);
        full = rows.length === MESSAGE_PAGE_SIZE;
      }

      prependFromRef.current = messagesRef.current?.scrollHeight ?? null;
      setLines((current) => {
        const seen = new Set(current.map((l) => l.id));
        return [...older.filter((l) => !seen.has(l.id)), ...current];
      });
      setHasOlder(full);
    } catch (err) {
      setError(t(isNetworkError(err) ? "network_error" : "action_failed"));
    } finally {
      setLoadingOlder(false);
    }
  };

  // Removes the friend, or leaves the group.
  const removeChat = async () => {
    setConfirmingRemove(false);
    try {
      if (friendshipId) await removeFriendship(friendshipId);
      else await window.electron.chatGroupLeave(await chatToken(), peer.id);
      await onRemoved();
    } catch (err) {
      setError(t(isNetworkError(err) ? "network_error" : "action_failed"));
    }
  };

  // Checked first so nobody unlocks a chat that can't be read, and the friend is named either way.
  if (!e2ee && !peerKey) {
    return (
      <div className="friends__thread">
        <h3 className="friends__title">{shownName(peer)}</h3>
        <p className="friends__empty">{t("peer_no_key")}</p>
      </div>
    );
  }
  if (!e2ee && !keyring) {
    if (!onBack) return <UnlockForm onUnlock={onUnlock} />;
    // Phone: a PIN prompt over the chat list, not a full-screen chat that only asks for it.
    // The marker lets friends.scss keep the list showing behind the modal.
    return (
      <>
        <span className="friends__locked" hidden />
        <Modal visible title={t("unlock_title")} onClose={onBack}>
          <UnlockForm onUnlock={onUnlock} inModal />
        </Modal>
      </>
    );
  }

  // The old format seals in the renderer with the unlocked keyring.
  const sealText = async (text: string) => {
    if (!keyring || !peerKey) throw new Error("Chat is locked");
    return encryptDm(keyring, peerKey, text);
  };

  // Every send in the new format; a verified friend's new key pauses it until the notice is answered.
  const sendE2ee = async (
    send: (
      token: string,
      room: string
    ) => Promise<{ messageId: string; keyChanged: boolean }>
  ) => {
    if (!roomId) throw new Error("No room");
    try {
      const sent = await send(await chatToken(), roomId);
      if (sent.keyChanged) {
        // Sent already; a failed check must not offer to send it again.
        await loadPeer().catch((err) =>
          logger.error("Failed to check the changed key", err)
        );
      }
      return sent;
    } catch (err) {
      if (String(err).includes("KEY_CHANGED")) {
        await loadPeer().catch(() => {});
      }
      throw err;
    }
  };

  const sendContent = (content: ChatContent, messageId?: string) =>
    sendE2ee((token, room) =>
      isGroup
        ? window.electron.chatGroupSend(token, room, content, messageId)
        : window.electron.chatSend(token, room, content, messageId)
    );

  const nameOf = (id: string) => {
    if (id === userId) return t("you");
    if (!group) return shownName(peer);
    const member = [...contacts, ...formerMembers].find((p) => p.id === id);
    return member ? shownName(member) : t("former_member");
  };

  const systemText = (line: ChatLine) =>
    line.system &&
    t(`system_${line.system.kind}`, {
      name: nameOf(line.sender),
      target:
        line.system.target === userId
          ? t("you_object")
          : nameOf(line.system.target ?? ""),
    });

  const acceptKey = async () => {
    try {
      await window.electron.chatAcceptKey(await chatToken(), keyPeer.id);
      await loadPeer();
    } catch (err) {
      logger.error("Failed to accept key", err);
      setError(t("action_failed"));
    }
  };

  const setVerified = async (verified: boolean) => {
    try {
      await window.electron.chatVerify(
        await chatToken(),
        keyPeer.id,
        verified ? safetyNumber : null
      );
    } catch (err) {
      // The key changed while the number was on screen: show the new one.
      logger.error("Failed to verify", err);
      setError(t("action_failed"));
      setSafetyNumber(
        await window.electron.chatSafetyNumber(await chatToken(), keyPeer.id)
      );
    }
    await loadPeer();
  };

  const composerLocked =
    e2ee && (!peerState?.ready || Boolean(peerState?.blocked));

  // One path for the picker, paste and drop; prepareImage rejects anything unsupported.
  const attachFile = async (file: File) => {
    if (composing?.mode === "edit") return;
    setError(null);
    try {
      const image = await prepareImage(file);
      clearPending();

      const previewUrl = URL.createObjectURL(
        new Blob([image.bytes], { type: image.type })
      );
      pendingUrlRef.current = previewUrl;
      setPending({ image, previewUrl, messageId: crypto.randomUUID() });
    } catch (err) {
      setError(
        t(
          err instanceof ImageError
            ? IMAGE_ERROR_KEYS[err.kind]
            : "image_failed"
        )
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const pickImage = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) void attachFile(file);
  };

  const startReply = (line: ChatLine) => {
    if (composing?.mode === "edit") setDraft(draftBeforeEditRef.current);
    setComposing({ mode: "reply", line });
    draftRef.current?.focus();
  };

  const startEdit = (line: ChatLine) => {
    if (composing?.mode !== "edit") draftBeforeEditRef.current = draft;
    setComposing({ mode: "edit", line });
    setDraft(line.text ?? "");
    draftRef.current?.focus();
  };

  const stopComposing = () => {
    if (composing?.mode === "edit") setDraft(draftBeforeEditRef.current);
    setComposing(null);
  };

  const saveEdit = async (line: ChatLine, text: string) => {
    // Only a caption may be emptied; an empty message is an unsend.
    if (!text && !line.attachments.length) return;
    if (text === line.text) {
      stopComposing();
      return;
    }

    setSending(true);
    setError(null);
    try {
      if (e2ee) {
        await sendContent({ type: "edit", target: line.id, text });
      } else {
        await updateMessage(line.id, await sealText(text));
      }
      patchLine(line.id, { text, edited: true });
      stopComposing();
      onActivity?.();
    } catch (err) {
      logger.error("Failed to edit message", err);
      setError(t("edit_failed"));
    } finally {
      setSending(false);
    }
  };

  const react = async (line: ChatLine, emoji: string) => {
    const next = nextReaction(line.reactions, userId, emoji);
    const setMine = (emoji: string | null) =>
      setLines((current) =>
        current.map((l) =>
          l.id === line.id
            ? { ...l, reactions: withReaction(l.reactions, userId, emoji) }
            : l
        )
      );
    const before =
      line.reactions.find((r) => r.profile_id === userId)?.emoji ?? null;
    // Shown at once; put back if the server refuses.
    setMine(next);
    setError(null);
    try {
      if (e2ee) {
        // One reaction each, as in the old format: take the old one back first.
        const current = line.reactions.find(
          (r) => r.profile_id === userId
        )?.emoji;
        const send = (emoji: string, remove: boolean) =>
          sendContent({ type: "reaction", target: line.id, emoji, remove });
        if (current && current !== next) await send(current, true);
        if (next) await send(next, false);
      } else {
        await setReaction(userId, line.id, next);
      }
    } catch (err) {
      setMine(before);
      logger.error("Failed to save reaction", err);
      setError(t("reaction_failed"));
    }
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch (err) {
      logger.error("Failed to copy message", err);
      setError(t("copy_failed"));
    }
  };

  const endUnsend = (id: string) => {
    clearTimeout(unsendTimersRef.current.get(id));
    unsendTimersRef.current.delete(id);
    setUnsending((current) => current.filter((other) => other !== id));
  };

  const unsend = (line: ChatLine) => {
    setError(null);
    setUnsending((current) => [...current, line.id]);
    // Left running when the chat closes, so switching friends doesn't cancel it.
    // shortcut: quitting inside the undo window cancels the unsend, as in MESSAPP; delete on quit if that matters.
    unsendTimersRef.current.set(
      line.id,
      setTimeout(async () => {
        try {
          await deleteMessage(line.id);
          dropLine(line.id);
          onActivity?.();
          // The message is already gone; a leftover encrypted file is not the user's problem.
          removeAttachmentFiles(line.attachments).catch((err) =>
            logger.error("Failed to remove unsent image", err)
          );
        } catch (err) {
          logger.error("Failed to unsend message", err);
          setError(t("unsend_failed"));
        } finally {
          endUnsend(line.id);
        }
      }, UNSEND_UNDO_MS)
    );
  };

  const confirmAction = () => {
    if (!confirming) return;
    const { action, line } = confirming;
    setConfirming(null);
    if (composing?.line.id === line.id) stopComposing();

    if (action === "unsend") {
      unsend(line);
    } else {
      setHidden(hideMessage(userId, line.id));
      onActivity?.();
    }
  };

  const showMessage = (id: string) =>
    document
      .getElementById(`message-${id}`)
      ?.scrollIntoView({ block: "center" });

  const snippet = (line: ChatLine) =>
    line.text ?? t(line.attachments.length ? "preview_image" : "unreadable");

  const sendText = async (
    room: string,
    tempId: string,
    text: string,
    replyToId: string | null
  ) => {
    try {
      if (e2ee) {
        const sent = await sendContent(
          {
            type: "message",
            text,
            reply_to: replyToId ?? undefined,
          },
          messageIdOf(tempId)
        );
        // A sync can list the stored copy first.
        setLines((current) =>
          current.some((l) => l.id === sent.messageId)
            ? current.filter((l) => l.id !== tempId)
            : current.map((l) =>
                l.id === tempId
                  ? { ...l, id: sent.messageId, status: undefined }
                  : l
              )
        );
        onActivity?.();
        // Sent already; the reload only swaps in the stored copy.
        loadLatest(room).catch((err) =>
          logger.error("Failed to reload chat", err)
        );
        return;
      }
      const row = await sendMessage(
        userId,
        room,
        await sealText(text),
        false,
        replyToId
      );
      const line = await toLine(row);

      // The realtime echo can land first, in which case the confirmed row is already listed.
      setLines((current) =>
        current.some((l) => l.id === line.id)
          ? current.filter((l) => l.id !== tempId)
          : current.map((l) => (l.id === tempId ? line : l))
      );
      onActivity?.();
    } catch {
      setLines((current) =>
        current.map((l) => (l.id === tempId ? { ...l, status: "failed" } : l))
      );
    }
  };

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!roomId || sending) return;
    if (composing?.mode === "edit") {
      await saveEdit(composing.line, text);
      return;
    }
    if (!text && !pending) return;
    const replyToId = composing?.line.id ?? null;

    // Text appears at once and settles when the server confirms; images wait because the upload can fail.
    if (!pending) {
      const tempId = localId();
      pinnedRef.current = true;
      setLines((current) => [
        ...current,
        {
          id: tempId,
          sender: userId,
          mine: true,
          text,
          createdAt: new Date().toISOString(),
          attachments: [],
          replyToId,
          edited: false,
          reactions: [],
          status: "sending",
        },
      ]);
      setDraft("");
      setComposing(null);
      setError(null);
      void sendText(roomId, tempId, text, replyToId);
      return;
    }

    setSending(true);
    setError(null);

    try {
      if (e2ee) {
        const { image, messageId } = pending;
        const file = {
          data: toBase64(image.bytes),
          mime: image.type,
          name: image.name,
          caption: text,
          replyTo: replyToId ?? undefined,
          messageId,
        };
        await sendE2ee((token, room) =>
          isGroup
            ? window.electron.chatGroupSendImage(token, room, file)
            : window.electron.chatSendImage(token, room, file)
        );
        // Sent already; a failed reload must not offer to send it again.
        await loadLatest(roomId).catch((err) =>
          logger.error("Failed to reload chat", err)
        );
      } else {
        if (!keyring || !peerKey) throw new Error("Chat is locked");
        const { message, attachment } = await sendImageMessage({
          userId,
          roomId,
          keyring,
          peerKey,
          image: pending.image,
          caption: text,
          replyToId,
        });
        appendLine(await toLine(message, [attachment]));
      }
      onActivity?.();
      clearPending();
      setDraft("");
      setComposing(null);
    } catch {
      // The draft and image stay so the user can retry.
      setError(t("send_failed"));
    } finally {
      setSending(false);
    }
  };

  const retrySend = (line: ChatLine) => {
    if (!roomId || line.text === null) return;

    setLines((current) =>
      current.map((l) => (l.id === line.id ? { ...l, status: "sending" } : l))
    );
    void sendText(roomId, line.id, line.text, line.replyToId);
  };

  const dayLabel = (iso: string) => {
    const diff = dayDiff(iso);
    if (diff === 0) return t("today");
    if (diff === 1) return t("yesterday");

    const date = new Date(iso);
    return date.toLocaleDateString([], {
      weekday: "long",
      month: "long",
      day: "numeric",
      year:
        date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
    });
  };

  const header = (
    <header className="friends__header">
      {onBack && (
        <button
          type="button"
          className="friends__back"
          aria-label={t("back_to_chats")}
          onClick={onBack}
        >
          <ArrowLeftIcon size={20} />
        </button>
      )}
      <span className="friends__avatar">
        <PersonAvatar
          profile={peer}
          large
          initials={group && groupInitials(group, userId)}
        />
        {presence.online && (
          <span className="friends__online" title={t("online")} />
        )}
      </span>
      <div className="friends__header-main">
        <h3 className="friends__title">{shownName(peer)}</h3>
        {presence.playing ? (
          <button
            type="button"
            className="friends__playing"
            onClick={() =>
              navigate(
                `/game/${presence.playing?.shop}/${presence.playing?.objectId}`
              )
            }
          >
            {presence.playing.iconUrl && (
              <img
                src={iconImage(presence.playing.iconUrl, 16)}
                alt=""
                width={16}
              />
            )}
            <span>
              {playtime
                ? t("playing_time", {
                    game: presence.playing.title,
                    time: playtime,
                  })
                : t("playing", { game: presence.playing.title })}
            </span>
          </button>
        ) : (
          peer.status_text && (
            <span className="friends__status">{peer.status_text}</span>
          )
        )}
      </div>

      {group ? (
        <>
          <span
            className="friends__e2ee friends__e2ee--text"
            title={t("e2ee_badge")}
          >
            <LockIcon size={14} />
            {t("encrypted")}
          </span>
          <button
            type="button"
            className="friends__menu friends__members-toggle"
            aria-expanded={showMembers}
            aria-label={t("show_members")}
            title={t("show_members")}
            onClick={() => setShowMembers((shown) => !shown)}
          >
            <PeopleIcon size={16} />
            {group.members.length}
          </button>
        </>
      ) : (
        <span
          className="friends__e2ee"
          role="img"
          aria-label={t("e2ee_badge")}
          title={t("e2ee_badge")}
        >
          <LockIcon size={14} />
        </span>
      )}

      <DropdownMenu
        align="end"
        items={[
          {
            label: t("verify_encryption"),
            icon: <ShieldCheckIcon size={16} />,
            // In a group, each member is verified from their own chat.
            show: e2eeReady && !isGroup,
            onClick: () => setVerifying(true),
          },
          {
            label: t(isGroup ? "leave_group" : "remove_friend_title"),
            icon: <PersonIcon size={16} />,
            onClick: () => setConfirmingRemove(true),
          },
        ]}
      >
        <button
          type="button"
          className="friends__menu"
          aria-label={t("more_actions")}
        >
          <KebabHorizontalIcon size={16} />
        </button>
      </DropdownMenu>
    </header>
  );
  const removeModal = (
    <ConfirmationModal
      visible={confirmingRemove}
      title={t(isGroup ? "leave_group" : "remove_friend_title")}
      descriptionText={t(
        isGroup ? "leave_group_confirm" : "remove_friend_confirm",
        { name: peer.username }
      )}
      onClose={() => setConfirmingRemove(false)}
      onConfirm={removeChat}
      cancelButtonLabel={t("cancel")}
      confirmButtonLabel={t(isGroup ? "leave" : "remove")}
      confirmButtonTheme="danger"
    />
  );

  if (e2ee && phase !== "ready") {
    let step: React.ReactNode;
    if (phase === "recover") {
      step = <LinkDevice onRecover={restoreE2ee} />;
    } else if (phase === "error") {
      step = (
        <div className="friends__hint" role="alert">
          <p>{t("action_failed")}</p>
          <Button theme="outline" onClick={() => void startE2ee(userId)}>
            {t("retry")}
          </Button>
        </div>
      );
    } else if (!error) {
      step = (
        <p className="friends__hint" role="status">
          {t("loading_messages")}
        </p>
      );
    }
    return (
      <div className="friends__thread">
        {header}
        <div className="chat-security">
          <div className="chat-security__scroll">{step}</div>
          {error && (
            <p className="friends__error" role="alert">
              {error}
            </p>
          )}
        </div>
        {removeModal}
      </div>
    );
  }

  return (
    <div
      ref={setThread}
      className={`friends__thread ${dragging ? "friends__thread--dragging" : ""}`}
      onDragOver={(event) => {
        if (roomId && event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(event) => {
        // Moving onto a child also fires leave; only clear when the pointer exits the thread.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDragging(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (roomId && file) void attachFile(file);
      }}
    >
      {header}

      {dragging && (
        <div className="friends__drop" aria-hidden="true">
          {t("drop_image")}
        </div>
      )}

      <div className="friends__body">
        <div
          ref={messagesRef}
          onScroll={(event) => {
            const el = event.currentTarget;
            const atBottom =
              el.scrollHeight - el.scrollTop - el.clientHeight <
              STICK_TO_BOTTOM_PX;
            // Content that grew since the last jump also reads as "not at the bottom";
            // only moving up means the user left it.
            if (atBottom) pinnedRef.current = true;
            else if (el.scrollTop < scrollTopRef.current) {
              pinnedRef.current = false;
            }
            scrollTopRef.current = el.scrollTop;
          }}
          className="friends__messages"
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          aria-busy={loading || loadingOlder}
          aria-label={t("conversation_with", { name: peer.username })}
        >
          <div ref={linesRef} className="friends__lines">
            {hasOlder && !loading && (
              <Button
                theme="outline"
                className="friends__older"
                disabled={loadingOlder}
                onClick={loadOlder}
              >
                {t(loadingOlder ? "loading_messages" : "load_older")}
              </Button>
            )}
            {loading && (
              <div
                className="friends__lines-skeleton"
                role="status"
                aria-label={t("loading_messages")}
              >
                {Array.from({ length: 7 }, (_, index) => (
                  <span key={index} className="skeleton" />
                ))}
              </div>
            )}
            {!loading && !error && visibleLines.length === 0 && (
              <p className="friends__empty">
                {t(isGroup ? "no_group_messages" : "no_messages", {
                  name: peer.username,
                })}
              </p>
            )}
            {items.map((item) => {
              if (item.kind === "day") {
                return (
                  <div key={item.key} className="friends__day">
                    {dayLabel(item.createdAt)}
                  </div>
                );
              }

              const { line, startsGroup, endsGroup } = item;
              if (line.system) {
                return (
                  <p key={line.id} className="friends__system">
                    {systemText(line)}
                  </p>
                );
              }
              // As in Messapp, the quote shows only while the original is loaded.
              const replied = visibleLines.find((l) => l.id === line.replyToId);
              const images = line.attachments.map((attachment) => (
                <SpoilerImage
                  key={attachment.id}
                  attachment={attachment}
                  mine={line.mine}
                  sender={nameOf(line.sender)}
                  load={loadImage}
                />
              ));
              // The toolbar sits beside the bubble, or beside the image when there is no caption.
              const hasBubble = line.text !== "" || !images.length;

              return (
                // The tap only stands in for hover on a phone; keyboard users reach the
                // toolbar's buttons by Tab, which already shows it (:focus-within).
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
                <div
                  key={line.id}
                  id={`message-${line.id}`}
                  className={`friends__message ${line.mine ? "friends__message--mine" : ""} ${startsGroup ? "friends__message--starts" : ""} ${selectedId === line.id ? "friends__message--selected" : ""}`}
                  onClick={
                    isMobile
                      ? (event) => {
                          // Taps on links, images and the toolbar do their own thing.
                          const target = event.target as HTMLElement;
                          if (target.closest("button, a, img, [role='menu']")) {
                            return;
                          }
                          setSelectedId((id) =>
                            id === line.id ? null : line.id
                          );
                        }
                      : undefined
                  }
                >
                  {isGroup && !line.mine && startsGroup && (
                    <span className="friends__sender" aria-hidden="true">
                      {nameOf(line.sender)}
                    </span>
                  )}
                  {replied && (
                    <button
                      type="button"
                      className="friends__quote"
                      onClick={() => showMessage(replied.id)}
                    >
                      <ReplyIcon size={12} />
                      <span className="friends__quote-name">
                        {nameOf(replied.sender)}
                      </span>
                      <span className="friends__name">{snippet(replied)}</span>
                    </button>
                  )}
                  {hasBubble && images}
                  <div className="friends__row">
                    {hasBubble ? (
                      <div
                        className={`friends__bubble ${line.mine ? "friends__bubble--mine" : ""} ${endsGroup ? "friends__bubble--end" : ""}`}
                      >
                        <span className="friends__sr-only">
                          {nameOf(line.sender)}:{" "}
                        </span>
                        {typeof line.text === "string" ? (
                          <MessageText text={line.text} />
                        ) : (
                          <span className="friends__bubble-unreadable">
                            {t("unreadable")}
                          </span>
                        )}
                        {line.oldPhotos ? (
                          <span className="friends__bubble-unreadable">
                            {t("old_photos", { count: line.oldPhotos })}
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      images
                    )}
                    {!line.status && (
                      <MessageToolbar
                        mine={line.mine}
                        hasText={Boolean(line.text)}
                        hasImage={line.attachments.length > 0}
                        unreadable={line.text === null}
                        myReaction={
                          line.reactions.find((r) => r.profile_id === userId)
                            ?.emoji
                        }
                        onReply={() => startReply(line)}
                        onReact={(emoji) => void react(line, emoji)}
                        onCopy={() => void copyText(line.text ?? "")}
                        onEdit={() => startEdit(line)}
                        onHide={() => setConfirming({ action: "hide", line })}
                        onUnsend={
                          // shortcut: the new format has no unsend yet; hide still works. Add a
                          // Content::Delete when the old format goes away.
                          e2ee
                            ? undefined
                            : () => setConfirming({ action: "unsend", line })
                        }
                      />
                    )}
                  </div>
                  {line.reactions.length > 0 && (
                    <div className="friends__reactions">
                      {groupReactions(line.reactions, userId).map((chip) => (
                        <button
                          key={chip.emoji}
                          type="button"
                          className="friends__reaction"
                          aria-pressed={chip.mine}
                          aria-label={t("reaction_count", {
                            emoji: chip.emoji,
                            total: chip.count,
                          })}
                          onClick={() => void react(line, chip.emoji)}
                        >
                          {chip.emoji}
                          {chip.count > 1 && <span>{chip.count}</span>}
                        </button>
                      ))}
                    </div>
                  )}
                  {line.edited && (
                    <span className="friends__time">{t("edited")}</span>
                  )}
                  {line.status === "failed" ? (
                    <span className="friends__send-state" role="alert">
                      <span className="friends__send-failed">
                        {t("send_failed")}
                      </span>
                      <button
                        type="button"
                        className="friends__link"
                        onClick={() => retrySend(line)}
                      >
                        {t("retry")}
                      </button>
                      <button
                        type="button"
                        className="friends__link"
                        onClick={() => dropLine(line.id)}
                      >
                        {t("discard")}
                      </button>
                    </span>
                  ) : line.status === "sending" ? (
                    <span className="friends__time">{t("sending")}</span>
                  ) : (
                    <time
                      className="friends__time"
                      dateTime={line.createdAt}
                      title={new Date(line.createdAt).toLocaleString()}
                    >
                      {new Date(line.createdAt).toLocaleTimeString([], {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </time>
                  )}
                </div>
              );
            })}
            {e2ee && peerState?.keyChanged && !peerState.blocked && (
              <p className="friends__system" role="status">
                <InfoIcon size={14} />
                <span>
                  {ts("key_changed_line", { name: shownName(keyPeer) })}
                </span>
                <button
                  type="button"
                  className="friends__link"
                  onClick={() => setVerifying(true)}
                >
                  {ts("compare")}
                </button>
                <button
                  type="button"
                  className="friends__link"
                  onClick={() => void acceptKey()}
                >
                  {ts("ok")}
                </button>
              </p>
            )}
          </div>
        </div>
        {showMembers && membersPanel}
      </div>

      <div className="friends__dock">
        {/* Beside the composer it locks, not up in a long history. */}
        {e2ee && peerState && !peerState.ready && (
          <p className="friends__empty">
            {ts("peer_not_ready", { name: shownName(keyPeer) })}
          </p>
        )}
        {/* Always rendered so the line appearing never shifts the composer. */}
        <p className="friends__typing" role="status">
          {typist ? t("typing", { name: nameOf(typist) }) : ""}
        </p>

        {!connected && (
          <p className="friends__hint" role="status">
            {t("reconnecting")}
          </p>
        )}

        {error && (
          <div className="friends__retry" role="alert">
            <p className="friends__error">{error}</p>
            {!roomId && (
              <Button
                theme="outline"
                onClick={() => setReloadKey((key) => key + 1)}
              >
                {t("retry")}
              </Button>
            )}
          </div>
        )}

        {unsending.length > 0 && (
          <div className="friends__pending" role="status">
            <span className="friends__name">{t("unsent")}</span>
            <button
              type="button"
              className="friends__link"
              onClick={() => endUnsend(unsending[unsending.length - 1])}
            >
              {t("undo")}
            </button>
          </div>
        )}

        {e2ee && peerState?.blocked && (
          <KeyNotice
            name={shownName(keyPeer)}
            onCompare={() => setVerifying(true)}
            onAccept={() => void acceptKey()}
          />
        )}

        {composing && (
          <div className="friends__composing">
            {composing.mode === "edit" ? (
              <PencilIcon size={14} />
            ) : (
              <ReplyIcon size={14} />
            )}
            <span className="friends__quote-name">
              {composing.mode === "edit"
                ? t("editing")
                : t("replying_to", {
                    name: nameOf(composing.line.sender),
                  })}
            </span>
            <span className="friends__name">{snippet(composing.line)}</span>
            <button
              type="button"
              className="friends__tool"
              aria-label={t("cancel")}
              onClick={stopComposing}
            >
              <XIcon size={14} />
            </button>
          </div>
        )}

        {pending && (
          <div className="friends__pending">
            {/* Shown clear: only the sender sees it, to check the pick before sending. */}
            <img
              src={pending.previewUrl}
              alt=""
              draggable={false}
              className="friends__pending-image"
            />
            <span className="friends__name">{pending.image.name}</span>
            <Button
              theme="outline"
              aria-label={t("remove_image")}
              disabled={sending}
              onClick={clearPending}
            >
              <XIcon size={16} />
            </Button>
          </div>
        )}

        <form className="friends__composer" onSubmit={send}>
          <input
            ref={fileInputRef}
            type="file"
            hidden
            accept={IMAGE_TYPES.join(",")}
            onChange={pickImage}
          />
          <Button
            theme="outline"
            aria-label={t("attach_image")}
            disabled={
              sending || !roomId || composerLocked || composing?.mode === "edit"
            }
            onClick={() => fileInputRef.current?.click()}
          >
            <ImageIcon size={16} />
          </Button>
          <textarea
            ref={draftRef}
            className="friends__input"
            rows={1}
            aria-label={t("message_placeholder")}
            placeholder={t("message_placeholder")}
            value={draft}
            disabled={composerLocked}
            onChange={(event) => {
              setDraft(event.target.value);
              if (composing?.mode === "edit") return;
              if (event.target.value.trim() && allowTypingRef.current()) {
                sendTypingRef.current(userId);
              }
            }}
            onPaste={(event) => {
              const file = event.clipboardData.files[0];
              if (roomId && file) {
                event.preventDefault();
                void attachFile(file);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && composing) {
                event.preventDefault();
                stopComposing();
                return;
              }
              // Up in an empty composer edits your last text message.
              if (event.key === "ArrowUp" && !draft && !composing) {
                const last = visibleLines.findLast(
                  (l) => l.mine && !l.status && !l.system
                );
                if (last?.text && !last.attachments.length) {
                  event.preventDefault();
                  startEdit(last);
                }
                return;
              }
              // Enter sends, Shift+Enter breaks the line; skip while an IME is composing.
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <Button
            type="submit"
            className={
              composing?.mode === "edit" ? undefined : "friends__send-button"
            }
            aria-label={t(composing?.mode === "edit" ? "save" : "send")}
            disabled={
              !roomId ||
              sending ||
              composerLocked ||
              (!draft.trim() &&
                (composing?.mode === "edit"
                  ? !composing.line.attachments.length
                  : !pending))
            }
          >
            {composing?.mode === "edit" ? (
              t("save")
            ) : (
              <PaperAirplaneIcon size={18} />
            )}
          </Button>
        </form>
      </div>

      <ConfirmationModal
        visible={confirming !== null}
        title={t(confirming?.action === "unsend" ? "unsend" : "hide_message")}
        descriptionText={t(
          confirming?.action === "unsend"
            ? "unsend_confirm"
            : isGroup
              ? "hide_group_confirm"
              : "hide_confirm",
          { name: shownName(peer) }
        )}
        onClose={() => setConfirming(null)}
        onConfirm={confirmAction}
        cancelButtonLabel={t("cancel")}
        confirmButtonLabel={t(
          confirming?.action === "unsend" ? "unsend" : "hide_message"
        )}
        confirmButtonTheme={
          confirming?.action === "unsend" ? "danger" : "primary"
        }
      />
      {removeModal}
      <Modal
        visible={verifying}
        title={t("verify_encryption")}
        onClose={() => setVerifying(false)}
      >
        {peerState && !peerState.ready ? (
          <p className="friends__empty">
            {ts("peer_not_ready", { name: shownName(keyPeer) })}
          </p>
        ) : (
          safetyNumber &&
          peerState && (
            <SafetyNumber
              name={shownName(keyPeer)}
              number={safetyNumber}
              verified={peerState.verified && !peerState.keyChanged}
              onVerifiedChange={(verified) => void setVerified(verified)}
            />
          )
        )}
      </Modal>
    </div>
  );
}
