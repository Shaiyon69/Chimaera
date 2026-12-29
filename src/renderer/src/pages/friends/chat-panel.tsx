import { iconImage } from "@shared";
import {
  memo,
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
  ArrowDownIcon,
  BellIcon,
  BellSlashIcon,
  BlockedIcon,
  ClockIcon,
  CopyIcon,
  EyeClosedIcon,
  EyeIcon,
  FileIcon,
  DeviceCameraIcon,
  ImageIcon,
  PlusIcon,
  DownloadIcon,
  PaintbrushIcon,
  KebabHorizontalIcon,
  PencilIcon,
  PersonIcon,
  PinIcon,
  ReplyIcon,
  SearchIcon,
  SmileyIcon,
  SparkleFillIcon,
  XIcon,
  LockIcon,
  ReportIcon,
  PaperAirplaneIcon,
  ShieldCheckIcon,
  InfoIcon,
  PeopleIcon,
  ArrowLeftIcon,
  AlertIcon,
  TrashIcon,
} from "@primer/octicons-react";
import {
  ChevronDown,
  Forward as ForwardIcon,
  ImagePlay,
  Mic,
  Phone,
  PhoneMissed,
  Video,
} from "lucide-react";

import {
  Button,
  ConfirmationModal,
  Modal,
  TextField,
} from "@renderer/components";
import { PullToRefresh } from "@renderer/components/pull-to-refresh/pull-to-refresh";
import { ContextMenu } from "@renderer/components/context-menu/context-menu";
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
  blockUser,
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
import { toggleMuted, useMutedChats } from "./messapp/muted-chats";
import { markRead } from "./messapp/unread";
import { CallButtons } from "./call-buttons";
import { dmCallTopic } from "./messapp/call-core";
import { callText } from "./messapp/call-log";
import { joinCall, type CallPlace } from "./messapp/call-session";
import { GIFS_ENABLED, GifModal } from "./gif-modal";
import { groupInitials } from "./messapp/groups-core";
import { shownName } from "./messapp/profile-merge";
import { playtimeLabel, type FriendPresence } from "./messapp/presence-core";
import { useMinuteClock } from "./messapp/presence";
import { dayDiff, foldCalls, groupLines } from "./messapp/message-groups";
import { isJumboEmoji, seenMessage } from "./messapp/chat-feel-core";
import {
  applyMessageEffect,
  applyWordEffect,
  parseMessageEffect,
  stripEffects,
  type ScreenEffectName,
} from "./messapp/effects-core";
import { CHIMAERA_EMOJIS, type ChimaeraEmoji } from "./messapp/emoji-core";
import {
  applyMention,
  findMentionQuery,
  matchPeople,
  normalizeMention,
  type MentionNames,
} from "./messapp/mentions-core";
import { useChatLook } from "./messapp/chat-look";
import { themeVars, wallpaperStyle } from "./messapp/chat-look-core";
import { ChatLookModal } from "./chat-look-modal";
import { MediaModal, PinnedModal } from "./chat-collections";
import type { Forward } from "./forward-modal";
import { quoteOf } from "./messapp/forward-core";
import {
  useMessageTimes,
  useReads,
  useReportRead,
} from "./messapp/read-receipts";
import {
  TYPING_SEND_MS,
  TYPING_SHOW_MS,
  createThrottle,
} from "./messapp/typing";
import {
  FILE_ERROR_KEYS,
  ImageError,
  fetchAttachments,
  loadAttachmentImage,
  prepareFile,
  prepareImage,
  readFile,
  removeAttachmentFiles,
  sendImageMessage,
  type MessageAttachment,
  type PreparedImage,
} from "./messapp/attachments";
import {
  DISAPPEAR_CHOICES,
  isExpired,
  readDisappear,
  renewedExpiry,
  saveDisappear,
} from "./messapp/disappearing-core";
import { chatFiles } from "./messapp/file-cache";
import { loadSealedFile } from "./messapp/sealed-file";
import { firstLink, isOnlyLink } from "./messapp/link-preview-core";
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
  lineKey,
  localId,
  mergeLatest,
  withoutGone,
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
import { PresenceDot } from "./presence-dot";
import { ReportModal } from "./report-modal";
import { reportedContent, type ReportTarget } from "./messapp/report-core";
import { playSent } from "./messapp/chat-sounds";
import { MessageToolbar, type MessageAction } from "./message-toolbar";
import { useQuickReactions } from "./messapp/quick-reactions";
import { QuickReactionsModal } from "./quick-reactions-modal";
import { ReactBar } from "./react-bar";
import { useTouchGestures } from "./use-touch-gestures";
import { SpoilerImage } from "./spoiler-image";
import { CameraCapture } from "./camera-capture";
import { ChatFile } from "./chat-file";
import { ChatInfo } from "./chat-info";
import { ChatPane } from "./chat-pane";
import { onRoomsSynced } from "./messapp/synced-rooms";
import { DisappearModal } from "./disappear-modal";
import { EffectBubble } from "./effect-bubble";
import { EffectModal } from "./effect-modal";
import { ChatSearchModal } from "./message-search";
import { EmojiText } from "./emoji-text";
import { PendingFile } from "./pending-file";
import { ScreenEffect } from "./screen-effect";
import { FileViewer } from "./file-viewer";
import { PhotoViewer } from "./photo-viewer";
import { LinkCard } from "./link-card";
import { MediaEditor } from "./media-editor";
import { previewOf, previewWanted, useLinkPreview } from "./use-link-preview";
import { useKeyboardImages } from "./use-keyboard-images";
import { useVoiceRecorder } from "./use-voice-recorder";
import { clock, fileKind } from "./messapp/file-kinds-core";
import { MessageText } from "./message-text";

// MESSAPP's undo window: the message is gone from view at once and deleted when this runs out.
const UNSEND_UNDO_MS = 5000;

// The attachment row is inserted just after its message, so a message that arrives over realtime may need a second look.
const ATTACHMENT_RETRY_MS = 1500;

// Closer than this to the bottom counts as "reading the latest", so new messages keep the view pinned.
const STICK_TO_BOTTOM_PX = 80;

// Further up than this, a button leads back to the newest message.
const SHOW_JUMP_PX = 300;

const DOUBLE_TAP_MS = 300;

// The GG takes the send button's place right after a send, so a second tap must not hit it.
const GG_GUARD_MS = 600;
const GG = ":gg:";

const PREVIEW_KEYS = {
  image: "preview_image",
  video: "preview_video",
  voice: "preview_voice",
  file: "preview_file",
} as const;

// How long a message sent right after its link waits for the preview.
const PREVIEW_WAIT_MS = 5000;

// How often a chat with disappearing messages looks for ones whose time is up.
const EXPIRY_CHECK_MS = 15_000;

// A reply can point far back; past this many pages the search gives up.
const MAX_SEARCH_PAGES = 10;
// Search results sit in this device's own history, so paging back to one is cheap.
const MAX_JUMP_PAGES = 100;

const UNLOCK_ERROR_KEYS = {
  wrong_pin: "wrong_pin",
  no_backup: "no_backup",
  key_mismatch: "key_mismatch",
  network: "network_error",
  unknown: "action_failed",
} as const;

/** What the composer is attached to, if anything. */
/** What a message row can start. Read through a ref, so a row that did not redraw still acts on the current chat. */
interface RowActions {
  react: (line: ChatLine, emoji: string) => Promise<void>;
  startReply: (line: ChatLine) => void;
  startEdit: (line: ChatLine) => void;
  showMessage: (id: string) => void;
  loadOlder: (target?: string) => Promise<void>;
  retrySend: (line: ChatLine) => void;
  togglePin: (line: ChatLine) => Promise<boolean>;
  forward: (line: ChatLine) => Promise<void>;
  tapMessage: (event: React.MouseEvent, line: ChatLine) => void;
}

interface RowsProps {
  render: () => React.ReactNode;
  deps: unknown[];
}

const Rows = ({ render }: Readonly<RowsProps>) => render();

/** Draws again only when a dep changes: typing must not redraw the whole history. */
const FrozenRows = memo(Rows, (before, after) =>
  before.deps.every((dep, i) => Object.is(dep, after.deps[i]))
);

type Composing =
  | { mode: "reply" | "edit"; line: ChatLine }
  /** Goes out as it is; what is typed follows as a message of its own. */
  | { mode: "forward"; what: Forward };

interface PickedFile {
  file: PreparedImage;
  /** Kept across retries, so a send whose reply was lost is not posted twice. */
  messageId: string;
}

interface ChatPanelProps {
  userId: string;
  /** The friend; for a group, its id (also the room id) and its title. */
  peer: MessappProfile;
  group?: ChatGroup;
  /** The info screen's members view. */
  membersPanel?: React.ReactNode;
  /** Group members who are online now, you included. */
  activeMembers?: number;
  /** Absent for a group. */
  friendshipId?: string;
  presence: FriendPresence;
  keyring: DmKeyring | null;
  onUnlock: (pin: string) => Promise<void>;
  /** Called after the friendship is deleted or the group is left, so the page can close the chat and reload the list. */
  onRemoved: () => Promise<void>;
  /** Called when a message is sent or arrives, so the friends list can refresh its preview. */
  onActivity?: () => void;
  /** A message to show once the chat has loaded, from the list's search. */
  jumpTo?: string;
  onJumped?: () => void;
  /** Asks which chat a message goes to. */
  onForward: (forward: Forward) => void;
  /** Forwarded here: goes into the composer once the chat can send. */
  forwarded?: Forward;
  onForwarded: () => void;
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
  activeMembers = 0,
  friendshipId,
  presence,
  keyring,
  onUnlock,
  onRemoved,
  onActivity,
  jumpTo,
  onJumped,
  onForward,
  forwarded,
  onForwarded,
  onBack,
}: Readonly<ChatPanelProps>) {
  const { t } = useTranslation("messapp");
  const { t: ts } = useTranslation("chat_security");
  const playtime = playtimeLabel(presence.playing?.startedAt, useMinuteClock());
  const cacheKey = `${userId}:${peer.id}`;
  const [lines, setLines] = useState<ChatLine[]>(
    () =>
      shownLines.get(cacheKey)?.filter((l) => !isExpired(l, Date.now())) ?? []
  );
  const [roomId, setRoomId] = useState<string | null>(null);
  const { reads, onRead } = useReads(userId, roomId);
  const { look, changeLook } = useChatLook(cacheKey, roomId);
  const [disappearMs, setDisappearMs] = useState(() => readDisappear(cacheKey));
  // The view the info screen shows; the "..." button opens it on "info".
  const [pane, setPane] = useState<
    | "info"
    | "members"
    | "verify"
    | "search"
    | "pinned"
    | "files"
    | "look"
    | "timer"
    | null
  >(null);
  const closePane = () => setPane(null);
  const [pinsSaved, setPinsSaved] = useState(0);
  const [choosingEffect, setChoosingEffect] = useState(false);
  const [screenEffect, setScreenEffect] = useState<{
    effect: ScreenEffectName;
    key: number;
  } | null>(null);
  const playScreenEffect = useCallback(
    (effect: ScreenEffectName) => setScreenEffect({ effect, key: Date.now() }),
    []
  );
  const stopScreenEffect = useCallback(() => setScreenEffect(null), []);
  const [caret, setCaret] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  // Where the @ of a dismissed suggestion list sits, so it stays closed for that name.
  const [mentionClosedAt, setMentionClosedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(() => !shownLines.has(cacheKey));
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pending, setPending] = useState<PickedFile | null>(null);
  const [editingFile, setEditingFile] = useState<File | null>(null);
  const [viewing, setViewing] = useState<{
    attachment: MessageAttachment;
    mine: boolean;
  } | null>(null);
  const [viewingPhoto, setViewingPhoto] = useState<{
    attachment: MessageAttachment;
    mine: boolean;
    sender: string;
    hide?: () => void;
  } | null>(null);
  // Files of lines still being sent, by line id, for another try.
  const outgoingRef = useRef(new Map<string, PreparedImage>());
  const voice = useVoiceRecorder();
  const [typist, setTypist] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // The message menu: a sheet on a phone (hold), at the cursor elsewhere (right-click).
  const [menu, setMenu] = useState<{
    id: string;
    x: number;
    y: number;
    selection: string;
  } | null>(null);
  const [away, setAway] = useState(false);
  const [newBelow, setNewBelow] = useState(false);
  const lastTapRef = useRef({ id: "", at: 0 });
  const lastSentAtRef = useRef(0);
  // Phone: no hover, so a tap picks the message whose time shows.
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
  const [confirmingBlock, setConfirmingBlock] = useState(false);
  const [reporting, setReporting] = useState<{
    target: ReportTarget;
    name: string;
  } | null>(null);
  const muted = useMutedChats(userId).includes(peer.id);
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
      // The server shows someone's devices only to people they share a chat with.
      await openDm(peer.id);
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
  const verifying = pane === "verify";
  const [safetyNumber, setSafetyNumber] = useState<string | null>(null);
  const [composing, setComposing] = useState<Composing | null>(null);
  const linkPreview = useLinkPreview(
    draft,
    e2ee &&
      composing?.mode !== "edit" &&
      // What is typed under a forward is a message of its own.
      (!pending || composing?.mode === "forward")
  );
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
        expiresAt: message.expires_at
          ? Date.parse(message.expires_at)
          : undefined,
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

  const dropLine = useCallback((id: string) => {
    outgoingRef.current.delete(id);
    chatFiles.forget(lineKey(id));
    setLines((current) => current.filter((l) => l.id !== id));
  }, []);

  const loadFile = useCallback(
    async (attachment: MessageAttachment, mine: boolean) => {
      if (e2ee) {
        if (!roomId) return null;
        return loadSealedFile(roomId, attachment);
      }
      if (!keyring) return null;
      return chatFiles.get(
        `${attachment.message_id}:${attachment.id}`,
        async () => {
          const image = await loadAttachmentImage(
            attachment,
            keyring,
            mine,
            peerKey
          );
          if (!image) throw new Error("The image could not be read");
          return image;
        }
      );
    },
    [e2ee, roomId, keyring, peerKey]
  );

  /** False when the user backed out, null when it failed. */
  const saveFile = useCallback(
    async (attachment: MessageAttachment) => {
      if (!roomId) return null;
      setError(null);
      try {
        return await window.electron.chatSaveFile(
          await chatToken(),
          roomId,
          attachment.message_id,
          fileIndex(attachment)
        );
      } catch (err) {
        logger.error("Failed to save chat file", err);
        setError(t("save_file_failed"));
        return null;
      }
    },
    [roomId, t]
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
      const token = await chatToken();
      const known = new Set(linesNowRef.current.map((l) => l.id));
      const page = await window.electron.chatHistory(token, room);
      const latest = page
        .map((m) => toChatLine(m, userId))
        .filter((l) => !isExpired(l, Date.now()));
      const kept = (current: ChatLine[]) =>
        withoutGone(current, latest, known, MESSAGE_PAGE_SIZE);
      const stay = new Set(kept(linesNowRef.current).map((l) => l.id));
      for (const { id } of linesNowRef.current) {
        if (!stay.has(id)) chatFiles.forget(lineKey(id));
      }
      setViewing((current) =>
        current &&
        known.has(current.attachment.message_id) &&
        !stay.has(current.attachment.message_id)
          ? null
          : current
      );
      setLines(
        (current) => mergeLatest(kept(current), latest, MESSAGE_PAGE_SIZE).lines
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
    return onRoomsSynced((rooms) => {
      if (!rooms.includes(roomId)) return;
      loadLatest(roomId).catch((err) =>
        logger.error("Failed to load new messages", err)
      );
    });
  }, [e2ee, roomId, loadLatest]);

  const clearPending = useCallback(() => {
    setPending(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  useEffect(() => clearPending, [clearPending]);

  // Goes up when a file still being prepared is no longer wanted.
  const attachRunRef = useRef(0);
  const dropFile = () => {
    attachRunRef.current += 1;
    clearPending();
  };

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
            // Asked for first: new messages must not wait for the check below.
            const synced = syncRoom(room);
            // The composer stays locked without this check, so say so and offer a retry.
            loadPeer().catch((err) => {
              logger.error("Failed to check the other person's devices", err);
              if (cancelled) return;
              peerFailedRef.current = true;
              setError(t("action_failed"));
            });
            if (!(await synced) || cancelled) return;
            await loadLatest(room);
          })().catch((err) => {
            logger.error("Chat sync failed", err);
            // An empty chat would read as "no messages yet"; one with messages retries on focus.
            if (!cancelled && !linesNowRef.current.length) {
              setError(t("action_failed"));
            }
          });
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
            if (cancelled || !lineIdsRef.current.has(id)) return;

            if (deleted) {
              dropLine(id);
              onActivity?.();
              return;
            }
            // The new format's edits and reactions come through chatSync.
            if (e2ee) return;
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
          },
          onRead
        );
        sendTypingRef.current = channel.sendTyping;
        unsubscribe = channel.close;
      } catch (err) {
        const refused =
          err instanceof Error && /not accepting/.test(err.message);
        if (!cancelled) setError(t(refused ? "dms_closed" : "action_failed"));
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
    onRead,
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

  const mentionNames = useMemo<MentionNames | undefined>(() => {
    const names = group?.members.map(({ profile }) => profile);
    if (!names) return undefined;
    return {
      names: new Set(names.map((p) => normalizeMention(p.username))),
      me: normalizeMention(names.find((p) => p.id === userId)?.username ?? ""),
    };
  }, [group, userId]);

  const visibleLines = useMemo(() => {
    const ids = new Set(lines.map((l) => l.id));
    return lines.filter(
      (l) =>
        !hidden.includes(l.id) &&
        !unsending.includes(l.id) &&
        !isExpired(l, Date.now()) &&
        // A sync can list the stored copy while its send is still settling.
        !(l.status && ids.has(lineKey(l.id)))
    );
  }, [lines, hidden, unsending]);
  const [openCalls, setOpenCalls] = useState<string[]>([]);
  const items = useMemo(
    () => foldCalls(groupLines(visibleLines), openCalls),
    [visibleLines, openCalls]
  );
  const times = useMessageTimes(
    roomId,
    visibleLines.findLast((l) => !l.status && !l.system)?.id
  );
  const newestTheirs = visibleLines.findLast((l) => !l.mine && !l.system);
  useReportRead(userId, roomId, newestTheirs && times[newestTheirs.id]);
  const seen = useMemo(
    () =>
      seenMessage(
        visibleLines
          .filter((l) => times[l.id])
          .map((l) => ({ ...l, createdAt: times[l.id] })),
        reads
      ),
    [visibleLines, reads, times]
  );

  const newestLine = visibleLines.at(-1);
  const newestId = newestLine?.id;
  useEffect(() => {
    // An older line becomes the last one when the newest is hidden or unsent.
    if (!newestId || lineIdsRef.current.has(newestId)) return;
    if (!newestLine?.mine && !pinnedRef.current) setNewBelow(true);
    // Only a new last message counts, not a change to it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newestId]);

  useEffect(() => {
    lineIdsRef.current = new Set(lines.map((l) => l.id));
    linesNowRef.current = lines;
    // Unsent lines stay out: their send belongs to this panel only.
    if (lines.length || shownLines.has(cacheKey))
      shownLines.set(
        cacheKey,
        lines.filter((l) => !l.status)
      );
  }, [lines, cacheKey]);

  const nextExpiry = lines.reduce(
    (first, l) => (l.status ? first : Math.min(first, l.expiresAt ?? Infinity)),
    Infinity
  );
  useEffect(() => {
    if (nextExpiry === Infinity) return;
    const sweep = () => {
      const now = Date.now();
      if (nextExpiry > now) return;
      const gone = new Set(
        linesNowRef.current.filter((l) => isExpired(l, now)).map((l) => l.id)
      );
      for (const id of gone) chatFiles.forget(id);
      setLines((current) => current.filter((l) => !gone.has(l.id)));
      setViewing((current) =>
        current && gone.has(current.attachment.message_id) ? null : current
      );
      // Reading the newest page also makes Rust delete what expired.
      if (e2ee && roomId) {
        loadLatest(roomId).catch((err) =>
          logger.error("Failed to remove expired messages", err)
        );
      }
      onActivity?.();
    };
    sweep();
    const timer = setInterval(sweep, EXPIRY_CHECK_MS);
    return () => clearInterval(timer);
    // `onActivity` is a new function on every render of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextExpiry, e2ee, roomId, loadLatest]);

  const jumpToRef = useRef<string | null>(null);
  const showMessage = (id: string) => {
    const el = document.getElementById(`message-${id}`);
    const list = messagesRef.current;
    if (!el || !list) return;
    const before = list.scrollTop;
    el.scrollIntoView({ block: "center" });
    // Or the next size change would jump back to the newest message.
    if (list.scrollTop !== before) pinnedRef.current = false;
    el.animate(
      [
        { backgroundColor: "rgb(232 199 125 / 0.3)" },
        { backgroundColor: "transparent" },
      ],
      { duration: 1600, easing: "ease-in" }
    );
  };

  useLayoutEffect(() => {
    const el = messagesRef.current;
    if (!el) return;

    if (prependFromRef.current !== null) {
      el.scrollTop += el.scrollHeight - prependFromRef.current;
      prependFromRef.current = null;
    } else if (pinnedRef.current) {
      el.scrollTop = el.scrollHeight;
    }
    if (jumpToRef.current) {
      showMessage(jumpToRef.current);
      jumpToRef.current = null;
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

  const olderThan = async (room: string, line: ChatLine) => {
    if (e2ee) {
      const page = await window.electron.chatHistory(
        await chatToken(),
        room,
        Date.parse(line.createdAt),
        line.id
      );
      return {
        older: page.map((m) => toChatLine(m, userId)),
        full: page.length === MESSAGE_PAGE_SIZE,
      };
    }
    const rows = await fetchMessages(room, line.createdAt);
    return {
      older: await toLines(rows),
      full: rows.length === MESSAGE_PAGE_SIZE,
    };
  };

  /** Loads one older page or, given a message, pages until it is there, and shows it. */
  const loadOlder = async (target?: string, maxPages = MAX_SEARCH_PAGES) => {
    if (!roomId || loadingOlder || lines.length === 0) return;

    setLoadingOlder(true);
    setError(null);
    try {
      let older: ChatLine[] = [];
      let full = true;
      let found = false;
      const pages = target ? maxPages : 1;
      for (let page = 0; page < pages && full && !found; page++) {
        const next = await olderThan(roomId, older[0] ?? lines[0]);
        older = [...next.older, ...older];
        full = next.full;
        found = next.older.some((l) => l.id === target);
      }

      if (found && target) jumpToRef.current = target;
      else if (target) setError(t("original_gone"));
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

  /** Pulled down at the top: older messages, and any new ones that did not arrive. */
  const refresh = async () => {
    if (hasOlder) await loadOlder();
    if (!roomId || !e2ee) {
      if (!hasOlder) setReloadKey((key) => key + 1);
      return;
    }
    try {
      if (await syncRoom(roomId)) await loadLatest(roomId);
    } catch (err) {
      logger.error("Failed to refresh the chat", err);
      setError(t(isNetworkError(err) ? "network_error" : "action_failed"));
    }
  };

  const openMessage = (id: string) => {
    if (lines.some((l) => l.id === id)) showMessage(id);
    else void loadOlder(id, e2ee ? MAX_JUMP_PAGES : MAX_SEARCH_PAGES);
  };

  const canJump =
    Boolean(jumpTo && roomId) && !loading && !loadingOlder && lines.length > 0;
  useEffect(() => {
    if (!canJump || !jumpTo) return;
    openMessage(jumpTo);
    onJumped?.();
    // Once per target; the functions are new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canJump, jumpTo]);

  const attachFileRef = useRef<(file: File) => Promise<unknown>>(
    async () => {}
  );
  const takeForwardRef = useRef<(what: Forward) => Promise<void>>(
    async () => {}
  );
  const canTakeForward =
    Boolean(forwarded && roomId) &&
    !loading &&
    unlocked &&
    voice.seconds === null &&
    (!e2ee || Boolean(peerState?.ready && !peerState.blocked));
  useEffect(() => {
    if (!canTakeForward || !forwarded) return;
    void takeForwardRef.current(forwarded);
    draftRef.current?.focus();
    onForwarded();
  }, [canTakeForward, forwarded, onForwarded]);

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

  const blockPeer = async () => {
    setConfirmingBlock(false);
    try {
      await blockUser(userId, peer.id);
      // The chat leaves the list, so nothing else could clear its unread mark.
      markRead(peer.id);
      await onRemoved();
    } catch (err) {
      logger.error("Failed to block", err);
      setError(t(isNetworkError(err) ? "network_error" : "action_failed"));
    }
  };

  // Checked first so nobody unlocks a chat that can't be read, and the friend is named either way.
  const lineOf = (id: string) => visibleLines.find((l) => l.id === id);

  const gestures = useTouchGestures({
    onMenu: (id, x, y) => {
      const selected = window.getSelection();
      const inMessage = (node: Node | null | undefined) =>
        (node instanceof Element
          ? node
          : node?.parentElement
        )?.closest<HTMLElement>("[data-gesture-id]")?.dataset.gestureId === id;
      // Text picked in another message is not what this menu copies.
      const own =
        inMessage(selected?.anchorNode) && inMessage(selected?.focusNode);
      setMenu({ id, x, y, selection: own ? String(selected) : "" });
    },
    onSwipe: (id) => {
      const line = lineOf(id);
      if (line) startReply(line);
    },
  });
  const closeMenu = useCallback(() => setMenu(null), []);
  const quickReactions = useQuickReactions();
  const [editingReactions, setEditingReactions] = useState(false);

  const rowRef = useRef({} as RowActions);

  const [attaching, setAttaching] = useState<"kinds" | "emoji" | null>(null);
  const [filming, setFilming] = useState(false);
  // Typing or moving through the chat closes the plus button's panel; the buttons stay.
  const closeTools = () => setAttaching(null);
  const [choosingGif, setChoosingGif] = useState(false);
  useEffect(() => {
    if (!attaching) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAttaching(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [attaching]);

  useKeyboardImages(draftRef, (file) => {
    if (!roomId || sending) return;
    if (file) void attachFileRef.current(file);
    else setError(t("image_failed"));
  });

  const recording = voice.seconds !== null;
  // The button that was pressed is gone in both directions, so focus moves by hand.
  const recordingBarRef = useRef<HTMLDivElement>(null);
  const wasRecordingRef = useRef(false);
  useEffect(() => {
    if (recording) {
      recordingBarRef.current
        ?.querySelector<HTMLElement>(".friends__send-button")
        ?.focus();
    } else if (wasRecordingRef.current && !isMobile) {
      draftRef.current?.focus();
    }
    wasRecordingRef.current = recording;
  }, [recording]);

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

  const personOf = (id: string) =>
    group ? [...contacts, ...formerMembers].find((p) => p.id === id) : peer;

  const nameOf = (id: string) => {
    if (id === userId) return t("you");
    const person = personOf(id);
    return person ? shownName(person) : t("former_member");
  };

  const callPlace: CallPlace | null = roomId
    ? {
        kind: isGroup ? "group" : "dm",
        id: roomId,
        topic: dmCallTopic(roomId),
        title: shownName(peer),
        profile: peer,
        ring: group
          ? group.members
              .map((member) => member.profile.id)
              .filter((id) => id !== userId)
          : [peer.id],
      }
    : null;

  const systemText = (line: ChatLine) => {
    const { system } = line;
    if (system?.kind === "call") return callText(system, line.mine);
    return (
      system &&
      t(`system_${system.kind}`, {
        name: nameOf(line.sender),
        target:
          system.target === userId
            ? t("you_object")
            : nameOf(system.target ?? ""),
      })
    );
  };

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

  // One path for the picker, paste and drop. Old-format chats take images only, which
  // prepareImage checks.
  /** Returns whether the file is ready to send. */
  const attachFile = async (file: File, forwarding = false) => {
    const taken = composing !== null && composing.mode !== "reply";
    if (recording || (taken && !forwarding)) return false;
    // The file wins over a microphone question that is still open.
    voice.cancel();
    setError(null);
    const run = ++attachRunRef.current;
    try {
      const prepared = await (e2ee ? prepareFile : prepareImage)(file);
      if (run !== attachRunRef.current) return false;
      voice.cancel();
      clearPending();

      setPending({
        file: prepared,
        messageId: crypto.randomUUID(),
      });
      return true;
    } catch (err) {
      if (run !== attachRunRef.current) return false;
      setError(
        t(
          err instanceof ImageError
            ? FILE_ERROR_KEYS[err.kind]
            : e2ee
              ? "file_failed"
              : "image_failed"
        )
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
      return false;
    }
  };

  /** Puts back what an edit replaced, and drops a forward's file. */
  const endComposing = () => {
    if (composing?.mode === "edit") setDraft(draftBeforeEditRef.current);
    if (composing?.mode === "forward") dropFile();
  };

  const takeForward = async (what: Forward) => {
    endComposing();
    if (!e2ee) {
      setComposing(null);
      setDraft((current) => quoteOf(what.text) + current);
      if (what.file) await attachFile(what.file, true);
      return;
    }
    dropFile();
    setComposing({ mode: "forward", what });
    if (what.file && !(await attachFile(what.file, true))) {
      setComposing((current) =>
        current?.mode === "forward" && current.what === what ? null : current
      );
    }
  };

  attachFileRef.current = attachFile;
  takeForwardRef.current = takeForward;

  const pickFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) void attachFile(file);
  };

  // Each kind asks for its own type, so the phone opens its gallery, not the file manager.
  const openPicker = (accept: string) => {
    const input = fileInputRef.current;
    if (!input) return;
    setAttaching(null);
    input.value = "";
    input.accept = accept;
    input.click();
  };

  // Old-format chats hold images only.
  const attachKinds = [
    {
      key: e2ee ? "attach_photo_video" : "attach_photo",
      icon: <ImageIcon size={20} />,
      open: () => openPicker(e2ee ? "image/*,video/*" : "image/*"),
    },
    ...(GIFS_ENABLED
      ? [
          {
            key: "attach_gif",
            icon: <ImagePlay size={20} />,
            open: () => {
              setAttaching(null);
              setChoosingGif(true);
            },
          },
        ]
      : []),
    {
      key: "emojis",
      icon: <SmileyIcon size={20} />,
      open: () => setAttaching("emoji"),
    },
    ...(e2ee
      ? [
          {
            key: "attach_any_file",
            icon: <FileIcon size={20} />,
            open: () => openPicker(""),
          },
        ]
      : []),
    // The phone's bar has no room for this one beside the text.
    ...(isMobile && draft.trim()
      ? [
          {
            key: "effects",
            icon: <SparkleFillIcon size={20} />,
            open: () => {
              setAttaching(null);
              setChoosingEffect(true);
            },
          },
        ]
      : []),
  ];
  const cannotAttach =
    sending ||
    !roomId ||
    composerLocked ||
    composing?.mode === "edit" ||
    composing?.mode === "forward";

  const startReply = (line: ChatLine) => {
    endComposing();
    setComposing({ mode: "reply", line });
    draftRef.current?.focus();
  };

  const startEdit = (line: ChatLine) => {
    if (composing?.mode === "forward") dropFile();
    if (composing?.mode !== "edit") draftBeforeEditRef.current = draft;
    setComposing({ mode: "edit", line });
    setDraft(line.text ?? "");
    draftRef.current?.focus();
  };

  const stopComposing = () => {
    lastSentAtRef.current = Date.now();
    endComposing();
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

  /** Pins or unpins for everyone in the chat; false when it failed. */
  const togglePin = async (line: ChatLine) => {
    const pinned = !line.pinned;
    patchLine(line.id, { pinned });
    setError(null);
    try {
      await sendContent({
        type: "reaction",
        target: line.id,
        // What an app without pins shows.
        emoji: "📌",
        remove: !pinned,
        pin: true,
      });
      // The line changed before the pin was stored, so an open list reads again now.
      setPinsSaved((n) => n + 1);
      return true;
    } catch (err) {
      patchLine(line.id, { pinned: !pinned });
      logger.error("Failed to pin message", err);
      setError(t("pin_failed"));
      return false;
    }
  };

  // shortcut: only the first file goes along; every message sent from here has at most one.
  const forward = async (line: ChatLine) => {
    setError(null);
    try {
      const [attachment] = line.attachments;
      const blob = attachment && (await loadFile(attachment, line.mine));
      if (attachment && !blob) throw new Error("The file could not be read");
      onForward({
        text: stripEffects(line.text ?? ""),
        file: blob
          ? new File([blob], attachment.file_name, { type: blob.type })
          : null,
        preview: line.preview,
      });
    } catch (err) {
      logger.error("Failed to forward message", err);
      setError(t("forward_failed"));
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
          if (e2ee) {
            // Rust also deletes the server's copies and the files.
            await sendContent({
              type: "edit",
              target: line.id,
              text: "",
              unsend: true,
            });
          } else {
            await deleteMessage(line.id);
          }
          dropLine(line.id);
          onActivity?.();
          if (e2ee) return;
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
    if (composing?.mode !== "forward" && composing?.line.id === line.id) {
      stopComposing();
    }

    if (action === "unsend") {
      unsend(line);
    } else {
      setHidden(hideMessage(userId, line.id));
      onActivity?.();
    }
  };

  /** Who answered whom, as Messenger puts it. */
  const replyLabel = (line: ChatLine, original?: ChatLine) => {
    const name = nameOf(line.sender);
    if (!original) return t(line.mine ? "replied_you" : "replied", { name });
    const other = nameOf(original.sender);
    if (line.mine) {
      return original.mine
        ? t("replied_you_self")
        : t("replied_you_to", { name: other });
    }
    if (original.mine) return t("replied_to_you", { name });
    return original.sender === line.sender
      ? t("replied_to_self", { name })
      : t("replied_to", { name, other });
  };

  const snippet = (line: ChatLine) =>
    (line.text && stripEffects(line.text)) ||
    t(
      line.attachments.length
        ? PREVIEW_KEYS[
            fileKind(
              line.attachments[0].file_type,
              line.attachments[0].file_name
            )
          ]
        : "unreadable"
    );

  /** A forwarded link goes by its card's title, as its address is not shown either. */
  const forwardSnippet = ({ text, file, preview }: Forward) =>
    (preview && isOnlyLink(text) && preview.title) || text || file?.name || "";

  const scrollToNewest = () => {
    pinnedRef.current = true;
    const el = messagesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  const actionsFor = (line: ChatLine, selection = ""): MessageAction[] => [
    ...(line.text
      ? [
          {
            id: "copy",
            label: t("copy"),
            icon: <CopyIcon size={16} />,
            onClick: () =>
              void copyText(selection || stripEffects(line.text ?? "")),
          },
        ]
      : []),
    // Edited, it would pass off new words as someone else's.
    ...(line.mine && line.text !== null && !line.forwarded
      ? [
          {
            id: "edit",
            label: line.attachments.length
              ? t(line.text ? "edit_caption" : "add_caption")
              : t("edit"),
            icon: <PencilIcon size={16} />,
            movesFocus: true,
            onClick: () => rowRef.current.startEdit(line),
          },
        ]
      : []),
    ...(line.text || line.attachments.length
      ? [
          {
            id: "forward",
            label: t("forward"),
            icon: <PaperAirplaneIcon size={16} />,
            onClick: () => void rowRef.current.forward(line),
          },
        ]
      : []),
    ...(e2ee && line.text !== null
      ? [
          {
            id: "pin",
            label: t(line.pinned ? "unpin" : "pin_message"),
            icon: <PinIcon size={16} />,
            onClick: () => void rowRef.current.togglePin(line),
          },
        ]
      : []),
    {
      id: "hide",
      label: t("hide_message"),
      icon: <EyeClosedIcon size={16} />,
      onClick: () => setConfirming({ action: "hide", line }),
    },
    ...(e2ee
      ? line.attachments.map((attachment) => ({
          id: `save-${attachment.id}`,
          label: t("save_file"),
          icon: <DownloadIcon size={16} />,
          onClick: () => void saveFile(attachment),
        }))
      : []),
    ...(!line.mine && !line.system
      ? [
          {
            id: "report",
            label: t("report"),
            icon: <ReportIcon size={16} />,
            onClick: () =>
              setReporting({
                target: {
                  type: "message",
                  id: line.id,
                  content: reportedContent(line.text, line.attachments),
                },
                name: nameOf(line.sender),
              }),
          },
        ]
      : []),
    ...(line.mine && !line.system && !line.status
      ? [
          {
            id: "unsend",
            label: t("unsend"),
            icon: <TrashIcon size={16} />,
            danger: true,
            onClick: () => setConfirming({ action: "unsend", line }),
          },
        ]
      : []),
  ];

  const menuLine = menu && lineOf(menu.id);

  // One tap shows the time, a second one right after it hearts the message.
  const tapMessage = (event: React.MouseEvent, line: ChatLine) => {
    // Taps on links, images and buttons do their own thing.
    const target = event.target as HTMLElement;
    if (target.closest("button, a, img, input, video, [role='menu']")) return;
    const last = lastTapRef.current;
    const double = last.id === line.id && Date.now() - last.at < DOUBLE_TAP_MS;
    lastTapRef.current = { id: double ? "" : line.id, at: Date.now() };
    if (double && !line.status) void react(line, quickReactions[0]);
    setSelectedId((id) => (id === line.id ? null : line.id));
  };

  const sendFile = async (line: ChatLine, picked: PreparedImage) => {
    const file = {
      data: toBase64(picked.bytes),
      mime: picked.type,
      name: picked.name,
      caption: line.text ?? "",
      replyTo: line.replyToId ?? undefined,
      messageId: messageIdOf(line.id),
      expiresAt: line.expiresAt,
      forwarded: line.forwarded,
    };
    const post = () =>
      sendE2ee((token, room) =>
        isGroup
          ? window.electron.chatGroupSendFile(token, room, file)
          : window.electron.chatSendFile(token, room, file)
      );
    await post().catch((err) => {
      // A long upload can outlive the session. The file is up already, so the second
      // try only sends the message, with a fresh token.
      if (!String(err).includes("SESSION_EXPIRED")) throw err;
      return post();
    });
  };

  /** Sends a line that is already on screen. `link` still waits for its preview. */
  const sendLine = async (room: string, line: ChatLine, link?: string) => {
    const tempId = line.id;
    try {
      if (e2ee) {
        const file = outgoingRef.current.get(tempId);
        let { preview } = line;
        if (file) {
          await sendFile(line, file);
        } else {
          if (link && !preview) {
            const found = await Promise.race([
              previewOf(link),
              new Promise<null>((resolve) =>
                setTimeout(() => resolve(null), PREVIEW_WAIT_MS)
              ),
            ]);
            preview = found ?? undefined;
            // The link turns into its preview while the message is still going out.
            if (preview) patchLine(tempId, { preview });
          }
          await sendContent(
            {
              type: "message",
              text: line.text ?? "",
              reply_to: line.replyToId ?? undefined,
              expires_at: line.expiresAt,
              preview,
              forwarded: line.forwarded,
            },
            messageIdOf(tempId)
          );
        }
        outgoingRef.current.delete(tempId);
        const id = messageIdOf(tempId);
        // A sync can list the stored copy first.
        setLines((current) =>
          current.some((l) => l.id === id)
            ? current.filter((l) => l.id !== tempId)
            : current.map((l) =>
                l.id === tempId ? { ...l, id, preview, status: undefined } : l
              )
        );
        playSent();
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
        await sealText(line.text ?? ""),
        false,
        line.replyToId,
        line.expiresAt
      );
      playSent();
      const sent = await toLine(row);

      // The realtime echo can land first, in which case the confirmed row is already listed.
      setLines((current) =>
        current.some((l) => l.id === sent.id)
          ? current.filter((l) => l.id !== tempId)
          : current.map((l) => (l.id === tempId ? sent : l))
      );
      onActivity?.();
    } catch (err) {
      logger.error("Failed to send message", err);
      setLines((current) =>
        current.map((l) => (l.id === tempId ? { ...l, status: "failed" } : l))
      );
    }
  };

  const expiryFromNow = () =>
    disappearMs ? Date.now() + disappearMs : undefined;

  /**
   * Shows the message at once; it settles when the server confirms, which the returned promise
   * waits for. Goes out only once `after` is done.
   */
  const postLine = (
    room: string,
    text: string,
    file?: PreparedImage,
    { forward, after }: { forward?: Forward; after?: Promise<void> } = {}
  ) => {
    const tempId = localId();
    const messageId = messageIdOf(tempId);
    const typedLink = forward ? firstLink(text) : linkPreview.link;
    const link = file ? null : typedLink;
    const card = forward ? forward.preview : linkPreview.preview;
    if (link) previewWanted.add(messageId);
    const line: ChatLine = {
      id: tempId,
      sender: userId,
      mine: true,
      text,
      createdAt: new Date().toISOString(),
      attachments: [],
      replyToId: composing?.mode === "reply" ? composing.line.id : null,
      edited: false,
      reactions: [],
      status: "sending",
      expiresAt: expiryFromNow(),
      preview:
        link && firstLink(text) === link ? (card ?? undefined) : undefined,
      forwarded: forward && true,
    };
    if (file) {
      // The id the stored copy will have, so nothing is downloaded again.
      const id = `${messageId}:0`;
      line.attachments = [
        {
          id,
          message_id: messageId,
          file_url: "",
          file_type: file.type,
          file_name: file.name,
          file_size: file.size,
          is_spoiler: fileKind(file.type, file.name) === "image",
        },
      ];
      chatFiles.keep(id, new Blob([file.bytes], { type: file.type }));
      outgoingRef.current.set(tempId, file);
    }
    pinnedRef.current = true;
    lastSentAtRef.current = Date.now();
    setLines((current) => [...current, line]);
    setComposing(null);
    setError(null);
    return (after ?? Promise.resolve()).then(() =>
      sendLine(room, line, link ?? undefined)
    );
  };

  const mentionQuery = group ? findMentionQuery(draft, caret) : null;
  const suggestions =
    group && mentionQuery && mentionQuery.start !== mentionClosedAt
      ? matchPeople(
          group.members
            .map(({ profile }) => profile)
            .filter((p) => p.id !== userId),
          mentionQuery.query
        )
      : [];
  const suggested = Math.min(mentionIndex, suggestions.length - 1);

  const moveCaret = (at: number) => {
    setCaret(at);
    // After React has put the new text in the box.
    requestAnimationFrame(() => {
      draftRef.current?.focus();
      draftRef.current?.setSelectionRange(at, at);
    });
  };

  const pickMention = (username: string) => {
    if (!mentionQuery) return;
    const next = applyMention(draft, mentionQuery.start, caret, username);
    setDraft(next.text);
    setMentionIndex(0);
    moveCaret(next.caret);
  };

  const insertEmoji = (emoji: ChimaeraEmoji) => {
    const at = Math.min(caret, draft.length);
    const next = `${draft.slice(0, at)}:${emoji}: `;
    setDraft(next + draft.slice(at));
    setCaret(next.length);
    // Without focus the phone's keyboard is down, and picking should not raise it.
    if (document.activeElement === draftRef.current) moveCaret(next.length);
  };

  /** Puts effect markup in the draft, and the caret after it. */
  const applyEffect = (next: string) => {
    setDraft(next);
    setChoosingEffect(false);
    moveCaret(next.length);
  };

  const canGg =
    !draft.trim() && !pending && (!composing || composing.mode === "reply");
  const sendGg = () => {
    if (!roomId || Date.now() - lastSentAtRef.current < GG_GUARD_MS) return;
    void postLine(roomId, GG);
  };

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    await sendText(draft.trim());
  };

  const sendText = async (text: string) => {
    if (!roomId || sending) return;
    if (composing?.mode === "edit") {
      await saveEdit(composing.line, text);
      return;
    }
    if (composing?.mode === "forward") {
      const { what } = composing;
      // Its file is still being prepared.
      if (what.file && !pending) return;
      setDraft("");
      dropFile();
      const sent = postLine(roomId, what.text, pending?.file, {
        forward: what,
      });
      if (text) void postLine(roomId, text, undefined, { after: sent });
      return;
    }
    if (!text && !pending) return;

    if (!pending || e2ee) {
      setDraft("");
      clearPending();
      void postLine(roomId, text, pending?.file);
      return;
    }
    await sendOldImage(roomId, pending, text);
  };

  // The old format's images wait in the composer, because the upload can fail.
  const sendOldImage = async (
    roomId: string,
    pending: PickedFile,
    text: string
  ) => {
    const reply = composing?.mode === "reply" ? composing : null;
    const replyToId = reply?.line.id ?? null;
    setSending(true);
    setError(null);

    try {
      if (!keyring || !peerKey) throw new Error("Chat is locked");
      const { message, attachment } = await sendImageMessage({
        userId,
        roomId,
        keyring,
        peerKey,
        image: pending.file,
        caption: text,
        replyToId,
        expiresAt: expiryFromNow(),
      });
      appendLine(await toLine(message, [attachment]));
      onActivity?.();
      clearPending();
      lastSentAtRef.current = Date.now();
      // What was typed or picked during the upload belongs to the next message.
      const unsent = (current: string) =>
        current.trim() === text ? "" : current;
      setDraft(unsent);
      draftBeforeEditRef.current = unsent(draftBeforeEditRef.current);
      if (reply) {
        setComposing((current) => (current === reply ? null : current));
      }
    } catch (err) {
      logger.error("Failed to send chat file", err);
      // The draft and file stay so the user can retry.
      setError(t("send_failed"));
    } finally {
      setSending(false);
    }
  };

  const startVoice = async () => {
    setError(null);
    try {
      await voice.start();
    } catch (err) {
      logger.error("Failed to start recording", err);
      const refused = err instanceof Error && err.name === "NotAllowedError";
      setError(t(refused ? "mic_refused" : "mic_failed"));
    }
  };

  const sendVoice = async () => {
    // The thumb takes this button's place for a moment once the recording ends.
    lastSentAtRef.current = Date.now();
    try {
      const recorded = await voice.finish();
      if (!recorded || !roomId) return;
      void postLine(roomId, "", await readFile(recorded));
    } catch (err) {
      logger.error("Failed to finish recording", err);
      setError(t("mic_failed"));
    }
  };

  const retrySend = (line: ChatLine) => {
    if (!roomId || line.text === null) return;

    const now = Date.now();
    const again: ChatLine = {
      ...line,
      status: "sending",
      createdAt: new Date(now).toISOString(),
      expiresAt: renewedExpiry(line, now),
    };
    setLines((current) => current.map((l) => (l.id === line.id ? again : l)));
    void sendLine(roomId, again);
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

  const typistProfile = typist ? personOf(typist) : undefined;

  rowRef.current = {
    react,
    startReply,
    startEdit,
    showMessage,
    togglePin,
    forward,
    loadOlder,
    retrySend,
    tapMessage,
  };

  const openProfile = () => navigate(`/profile/${peer.id}`);
  const headerAvatar = (
    <>
      <PersonAvatar
        profile={peer}
        large
        initials={group && groupInitials(group, userId)}
      />
      <PresenceDot status={presence.status} />
    </>
  );
  let statusText: string | null = null;
  if (group) {
    statusText =
      activeMembers > 0
        ? t("members_active", { count: activeMembers })
        : t("member_count", { count: group.members.length });
  } else if (presence.playing) {
    const game = presence.playing.title;
    statusText = playtime
      ? t("playing_time", { game, time: playtime })
      : t("playing", { game });
  } else if (peer.status_text || presence.online) {
    statusText = peer.status_text || t(presence.status);
  }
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
      {isGroup ? (
        <span className="friends__avatar">{headerAvatar}</span>
      ) : (
        <button
          type="button"
          className="friends__avatar friends__avatar--link"
          aria-label={t("user_profile:see_profile")}
          title={t("user_profile:see_profile")}
          onClick={openProfile}
        >
          {headerAvatar}
        </button>
      )}
      <div className="friends__header-main">
        <h3 className="friends__title">{shownName(peer)}</h3>
        {!group && presence.playing ? (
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
            <span>{statusText}</span>
          </button>
        ) : (
          statusText && <span className="friends__status">{statusText}</span>
        )}
      </div>

      {callPlace && <CallButtons userId={userId} place={callPlace} />}
      {group ? (
        <span
          className="friends__e2ee friends__e2ee--text"
          title={t("e2ee_badge")}
        >
          <LockIcon size={14} />
          {t("encrypted")}
        </span>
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

      <button
        type="button"
        className="friends__menu"
        aria-label={t("chat_info")}
        title={t("chat_info")}
        aria-expanded={pane !== null}
        onClick={() => setPane(pane ? null : "info")}
      >
        <KebabHorizontalIcon size={16} />
      </button>
    </header>
  );
  // The open list sits beside a live chat: pins, new files, edits and deletes must reach it.
  const paneVersion =
    pane === "pinned" || pane === "files"
      ? JSON.stringify([
          pinsSaved,
          // Not visibleLines: an unsent message leaves that before it is deleted.
          lines
            .filter(
              (l) =>
                !l.status &&
                !hidden.includes(l.id) &&
                (pane === "pinned" ? l.pinned : l.attachments.length > 0)
            )
            .map((l) => [l.id, l.text]),
        ])
      : "";
  // Beside the chat the list stays, to go on to the next message; one that covers the chat closes.
  const openFromPane = (id: string) => {
    const width = thread?.querySelector<HTMLElement>(
      ":scope > .friends__pane"
    )?.offsetWidth;
    if (width === thread?.offsetWidth) closePane();
    openMessage(id);
  };
  const timerKey = DISAPPEAR_CHOICES.find((c) => c.ms === disappearMs)?.key;
  const paneTitles = {
    info: t("chat_info"),
    members: t("members"),
    verify: t("verify_encryption"),
    search: t("search_chat"),
    pinned: t("pinned_messages"),
    files: t("media_files"),
    look: t("chat_look"),
    timer: t("disappearing"),
  };
  const opensPane = (view: Exclude<typeof pane, null>) => ({
    label: paneTitles[view],
    opens: true,
    onClick: () => setPane(view),
  });
  const infoScreen = pane && (
    <ChatPane
      title={paneTitles[pane]}
      onBack={pane === "info" ? undefined : () => setPane("info")}
      onClose={closePane}
    >
      {pane === "info" && (
        <ChatInfo
          avatar={headerAvatar}
          name={shownName(peer)}
          status={statusText}
          shortcuts={[
            {
              label: t("profile"),
              icon: <PersonIcon size={20} />,
              show: !isGroup,
              onClick: openProfile,
            },
            {
              label: t(muted ? "call_unmute" : "call_mute"),
              icon: muted ? (
                <BellSlashIcon size={20} />
              ) : (
                <BellIcon size={20} />
              ),
              onClick: () => toggleMuted(userId, peer.id),
            },
            {
              label: t("search_people"),
              icon: <SearchIcon size={20} />,
              show: e2eeReady && roomId !== null,
              onClick: () => setPane("search"),
            },
          ]}
          groups={[
            [
              {
                ...opensPane("members"),
                icon: <PeopleIcon size={16} />,
                show: isGroup,
                value: group && String(group.members.length),
              },
              {
                ...opensPane("pinned"),
                icon: <PinIcon size={16} />,
                show: e2eeReady && roomId !== null,
              },
              {
                ...opensPane("files"),
                icon: <ImageIcon size={16} />,
                show: e2eeReady && roomId !== null,
              },
            ],
            [
              {
                ...opensPane("look"),
                icon: <PaintbrushIcon size={16} />,
                show: roomId !== null,
              },
              {
                ...opensPane("timer"),
                icon: <ClockIcon size={16} />,
                show: roomId !== null,
                value: timerKey && t(timerKey),
              },
              {
                ...opensPane("verify"),
                icon: <ShieldCheckIcon size={16} />,
                // In a group, each member is verified from their own chat.
                show: e2eeReady && !isGroup,
              },
            ],
            [
              {
                label: t("report"),
                icon: <ReportIcon size={16} />,
                // In a group, a message is reported instead.
                show: !isGroup,
                onClick: () =>
                  setReporting({
                    target: { type: "user", id: peer.id },
                    name: shownName(peer),
                  }),
              },
              {
                label: t("block"),
                icon: <BlockedIcon size={16} />,
                show: !isGroup,
                onClick: () => setConfirmingBlock(true),
              },
              {
                label: t(isGroup ? "leave_group" : "remove_friend_title"),
                icon: <XIcon size={16} />,
                onClick: () => setConfirmingRemove(true),
              },
            ],
          ]}
        />
      )}
      {pane === "members" && membersPanel}
      {roomId && pane === "search" && (
        <ChatSearchModal
          userId={userId}
          roomId={roomId}
          labelOf={({ from }) => nameOf(from)}
          onOpen={({ id }) => openFromPane(id)}
        />
      )}
      {roomId && pane === "pinned" && (
        <PinnedModal
          userId={userId}
          roomId={roomId}
          version={paneVersion}
          nameOf={nameOf}
          snippet={snippet}
          onOpen={openFromPane}
          onUnpin={togglePin}
        />
      )}
      {roomId && pane === "files" && (
        <MediaModal
          userId={userId}
          roomId={roomId}
          version={paneVersion}
          nameOf={nameOf}
          load={loadFile}
          onOpenPhoto={setViewingPhoto}
          onOpenFile={(attachment, mine) => setViewing({ attachment, mine })}
        />
      )}
      {pane === "look" && <ChatLookModal look={look} onChange={changeLook} />}
      {pane === "timer" && (
        <DisappearModal
          value={disappearMs}
          onChange={(ms) => {
            saveDisappear(cacheKey, ms);
            setDisappearMs(ms);
          }}
        />
      )}
      {verifying && (
        <>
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
        </>
      )}
    </ChatPane>
  );
  const confirmModals = (
    <>
      <ConfirmationModal
        visible={confirmingRemove}
        title={
          isGroup
            ? t("leave_group")
            : t("remove_friend_named", { name: shownName(peer) })
        }
        descriptionText={t(
          isGroup ? "leave_group_confirm" : "remove_friend_confirm",
          { name: shownName(peer) }
        )}
        onClose={() => setConfirmingRemove(false)}
        onConfirm={removeChat}
        cancelButtonLabel={t(isGroup ? "cancel" : "keep_friend")}
        confirmButtonLabel={t(isGroup ? "leave" : "remove_friend_title")}
        confirmButtonIcon={<AlertIcon size={16} />}
        confirmButtonTheme="danger"
      />
      <ConfirmationModal
        visible={confirmingBlock}
        title={t("block_named", { name: shownName(peer) })}
        descriptionText={t("block_confirm", { name: shownName(peer) })}
        onClose={() => setConfirmingBlock(false)}
        onConfirm={() => void blockPeer()}
        cancelButtonLabel={t("cancel")}
        confirmButtonLabel={t("block")}
        confirmButtonIcon={<BlockedIcon size={16} />}
        confirmButtonTheme="danger"
      />
      {reporting && (
        <ReportModal
          userId={userId}
          {...reporting}
          onClose={() => setReporting(null)}
        />
      )}
    </>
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
        <div className="friends__body">
          <div className="chat-security">
            <div className="chat-security__scroll">{step}</div>
            {error && (
              <p className="friends__error" role="alert">
                {error}
              </p>
            )}
          </div>
        </div>
        {infoScreen}
        {confirmModals}
      </div>
    );
  }

  return (
    <div
      ref={setThread}
      className={`friends__thread ${dragging ? "friends__thread--dragging" : ""}`}
      style={themeVars(look.themeId) as React.CSSProperties}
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
        if (roomId && file && !sending && !composerLocked && !recording) {
          void attachFile(file);
        }
      }}
    >
      {header}

      {dragging && (
        <div className="friends__drop" aria-hidden="true">
          {t(e2ee ? "drop_file" : "drop_image")}
        </div>
      )}

      <div className="friends__body" style={wallpaperStyle(look.wallpaper)}>
        <div
          ref={messagesRef}
          onScroll={(event) => {
            const el = event.currentTarget;
            const below = el.scrollHeight - el.scrollTop - el.clientHeight;
            const atBottom = below < STICK_TO_BOTTOM_PX;
            setAway(below > SHOW_JUMP_PX);
            if (atBottom) setNewBelow(false);
            // Content that grew since the last jump also reads as "not at the bottom";
            // only moving up means the user left it.
            if (atBottom) pinnedRef.current = true;
            else if (el.scrollTop < scrollTopRef.current) {
              pinnedRef.current = false;
            }
            scrollTopRef.current = el.scrollTop;
          }}
          // Only a finger or a wheel: the chat also scrolls by itself.
          onTouchMove={() => closeTools()}
          onWheel={() => closeTools()}
          className="friends__messages"
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          aria-busy={loading || loadingOlder}
          aria-label={t("conversation_with", { name: peer.username })}
        >
          <PullToRefresh onRefresh={refresh} />
          <div ref={linesRef} className="friends__lines" {...gestures}>
            {hasOlder && !loading && (
              <Button
                theme="outline"
                className="friends__older"
                disabled={loadingOlder}
                onClick={() => void loadOlder()}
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
            <FrozenRows
              // Everything the rows show. Add here what a row starts to show.
              deps={[
                items,
                visibleLines,
                selectedId,
                seen,
                hasOlder,
                loadingOlder,
                userId,
                e2ee,
                roomId,
                group,
                peer,
                formerMembers,
                mentionNames,
                loadFile,
                t,
                new Date().toDateString(),
              ]}
              render={() =>
                items.map((item) => {
                  if (item.kind === "day") {
                    return (
                      <div key={item.key} className="friends__day">
                        {dayLabel(item.createdAt)}
                      </div>
                    );
                  }

                  if (item.kind === "calls") {
                    const { ids, open } = item;
                    return (
                      <button
                        key={`calls-${ids[0]}`}
                        type="button"
                        className="friends__earlier-calls"
                        aria-expanded={open}
                        onClick={() =>
                          setOpenCalls((all) =>
                            open
                              ? all.filter((id) => !ids.includes(id))
                              : [...all, ...ids]
                          )
                        }
                      >
                        <Phone size={16} aria-hidden="true" />
                        {t("earlier_calls", { count: ids.length })}
                        <ChevronDown size={16} aria-hidden="true" />
                      </button>
                    );
                  }

                  const { line, startsGroup, endsGroup } = item;
                  if (line.system?.kind === "call") {
                    const { video, seconds } = line.system;
                    const missed = seconds === undefined && !line.mine;
                    const Icon = video ? Video : missed ? PhoneMissed : Phone;
                    return (
                      <p
                        key={line.id}
                        className={`friends__system ${missed ? "friends__system--missed" : ""}`}
                      >
                        <Icon size={16} aria-hidden="true" />
                        <span>{systemText(line)}</span>
                        <time dateTime={line.createdAt}>
                          {new Date(line.createdAt).toLocaleTimeString([], {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </time>
                        {missed && callPlace && (
                          <button
                            type="button"
                            className="friends__call-back"
                            onClick={() =>
                              void joinCall(callPlace, userId, video)
                            }
                          >
                            {t("call_back")}
                          </button>
                        )}
                      </p>
                    );
                  }
                  if (line.system) {
                    return (
                      <p key={line.id} className="friends__system">
                        {systemText(line)}
                      </p>
                    );
                  }
                  const card =
                    typeof line.text === "string" ? firstLink(line.text) : null;
                  const preview =
                    line.preview?.url === card ? line.preview : undefined;
                  // A link sent by itself shows as its card only, preview or not.
                  const onlyCard =
                    card !== null &&
                    isOnlyLink(line.text ?? "") &&
                    !line.attachments.length;
                  const replied = visibleLines.find(
                    (l) => l.id === line.replyToId
                  );
                  // Old-format chats hold images only, whatever the row claims.
                  const files = line.attachments.map((attachment) =>
                    !e2ee ||
                    fileKind(attachment.file_type, attachment.file_name) ===
                      "image" ? (
                      <SpoilerImage
                        key={attachment.id}
                        attachment={attachment}
                        mine={line.mine}
                        sender={nameOf(line.sender)}
                        load={loadFile}
                        onOpen={(hide) =>
                          setViewingPhoto({
                            attachment,
                            mine: line.mine,
                            sender: nameOf(line.sender),
                            hide,
                          })
                        }
                      />
                    ) : (
                      <ChatFile
                        key={attachment.id}
                        attachment={attachment}
                        mine={line.mine}
                        load={loadFile}
                        onOpen={(attachment, mine) =>
                          setViewing({ attachment, mine })
                        }
                      />
                    )
                  );
                  const sender =
                    !line.mine && endsGroup ? personOf(line.sender) : undefined;
                  // The toolbar sits beside the bubble, or beside the file when there is no caption.
                  const hasBubble = line.text !== "" || !files.length;
                  const text =
                    typeof line.text === "string"
                      ? parseMessageEffect(line.text).text
                      : null;
                  const time = (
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
                  );

                  return (
                    // Phone only, in place of hover; keyboard users reach the toolbar's
                    // buttons by Tab, which already shows it (:focus-within).
                    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
                    <div
                      key={lineKey(line.id)}
                      id={`message-${line.id}`}
                      className={`friends__message ${line.mine ? "friends__message--mine" : ""} ${startsGroup ? "friends__message--starts" : ""} ${endsGroup ? "friends__message--ends" : ""} ${selectedId === line.id ? "friends__message--selected" : ""}`}
                      data-gesture-id={line.status ? undefined : line.id}
                      data-mine={line.mine}
                      onClick={
                        isMobile
                          ? (event) => rowRef.current.tapMessage(event, line)
                          : undefined
                      }
                    >
                      {isGroup && !line.mine && startsGroup && (
                        <span className="friends__sender" aria-hidden="true">
                          {nameOf(line.sender)}
                        </span>
                      )}
                      {line.forwarded && (
                        <span className="friends__forwarded">
                          <ForwardIcon size={12} aria-hidden="true" />
                          {t("forwarded")}
                        </span>
                      )}
                      {line.replyToId && (
                        <button
                          type="button"
                          className="friends__quote"
                          title={t("show_original")}
                          disabled={!replied && loadingOlder}
                          onClick={() => {
                            if (replied) rowRef.current.showMessage(replied.id);
                            else if (hasOlder && line.replyToId) {
                              void rowRef.current.loadOlder(line.replyToId);
                            } else setError(t("original_gone"));
                          }}
                        >
                          <span className="friends__quote-name">
                            <ReplyIcon size={12} />
                            {replyLabel(line, replied)}
                          </span>
                          <span className="friends__quote-text">
                            <EmojiText
                              text={
                                replied ? snippet(replied) : t("show_original")
                              }
                            />
                          </span>
                        </button>
                      )}
                      {hasBubble && files}
                      <div className="friends__row">
                        {!line.mine && (
                          <span className="friends__side">
                            {sender && <PersonAvatar profile={sender} small />}
                          </span>
                        )}
                        {onlyCard ? (
                          <>
                            <span className="friends__sr-only">
                              {nameOf(line.sender)}:{" "}
                            </span>
                            <LinkCard
                              link={card}
                              preview={preview}
                              autoLoad={previewWanted.has(lineKey(line.id))}
                              only
                            />
                          </>
                        ) : hasBubble ? (
                          <EffectBubble
                            line={line}
                            className={`friends__bubble ${line.mine ? "friends__bubble--mine" : ""} ${isJumboEmoji(text) ? "friends__bubble--jumbo" : ""}`}
                            onScreenEffect={playScreenEffect}
                          >
                            <span className="friends__sr-only">
                              {nameOf(line.sender)}:{" "}
                            </span>
                            {text !== null ? (
                              <MessageText
                                text={text}
                                mentionNames={mentionNames}
                              />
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
                          </EffectBubble>
                        ) : (
                          files
                        )}
                        {!line.status && (
                          <MessageToolbar
                            time={time}
                            myReaction={
                              line.reactions.find(
                                (r) => r.profile_id === userId
                              )?.emoji
                            }
                            onReply={() => rowRef.current.startReply(line)}
                            onReact={(emoji) =>
                              void rowRef.current.react(line, emoji)
                            }
                            onEditReactions={() => setEditingReactions(true)}
                            actions={actionsFor(line)}
                          />
                        )}
                      </div>
                      {card &&
                        !onlyCard &&
                        // Its preview may still be on the way.
                        (preview || line.status !== "sending") && (
                          <LinkCard
                            link={card}
                            preview={preview}
                            autoLoad={previewWanted.has(lineKey(line.id))}
                            only={false}
                          />
                        )}
                      {line.reactions.length > 0 && (
                        <div className="friends__reactions">
                          {groupReactions(line.reactions, userId).map(
                            (chip) => (
                              <button
                                key={chip.emoji}
                                type="button"
                                className="friends__reaction"
                                aria-pressed={chip.mine}
                                aria-label={t("reaction_count", {
                                  emoji: chip.emoji,
                                  total: chip.count,
                                })}
                                onClick={() =>
                                  void rowRef.current.react(line, chip.emoji)
                                }
                              >
                                {chip.emoji}
                                {chip.count > 1 && <span>{chip.count}</span>}
                              </button>
                            )
                          )}
                        </div>
                      )}
                      {line.expiresAt && (
                        <span
                          className="friends__time"
                          role="img"
                          aria-label={t("disappears_at", {
                            when: new Date(line.expiresAt).toLocaleString(),
                          })}
                          title={t("disappears_at", {
                            when: new Date(line.expiresAt).toLocaleString(),
                          })}
                        >
                          <ClockIcon size={12} />
                        </span>
                      )}
                      {line.pinned && (
                        <span
                          className="friends__time"
                          role="img"
                          aria-label={t("pinned")}
                          title={t("pinned")}
                        >
                          <PinIcon size={12} />
                        </span>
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
                            onClick={() => rowRef.current.retrySend(line)}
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
                        isMobile && time
                      )}
                      {seen?.id === line.id && (
                        <span
                          className="friends__seen"
                          title={seen.by.map(nameOf).join(", ")}
                        >
                          <EyeIcon size={12} />
                          {isGroup
                            ? t("seen_by", {
                                names: seen.by.map(nameOf).join(", "),
                              })
                            : t("seen")}
                        </span>
                      )}
                    </div>
                  );
                })
              }
            />
            {typist && (
              <div className="friends__message friends__message--starts friends__message--ends">
                <div className="friends__row">
                  <span className="friends__side">
                    {typistProfile && (
                      <PersonAvatar profile={typistProfile} small />
                    )}
                  </span>
                  <div className="friends__bubble friends__typing">
                    <span className="friends__sr-only">
                      {t("typing", { name: nameOf(typist) })}
                    </span>
                    <i />
                    <i />
                    <i />
                  </div>
                </div>
              </div>
            )}
            {e2ee && peerState?.keyChanged && !peerState.blocked && (
              <p className="friends__system" role="status">
                <InfoIcon size={14} />
                <span>
                  {ts("key_changed_line", { name: shownName(keyPeer) })}
                </span>
                <button
                  type="button"
                  className="friends__link"
                  onClick={() => setPane("verify")}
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
        {(away || newBelow) && (
          <button
            type="button"
            className={`friends__jump ${newBelow ? "friends__jump--new" : ""}`}
            aria-label={t(newBelow ? "new_messages" : "jump_to_latest")}
            onClick={scrollToNewest}
          >
            {newBelow && t("new_messages")}
            <ArrowDownIcon size={16} />
          </button>
        )}
      </div>

      <div
        className="friends__dock"
        // Holding a button moves the focus to it, which closes the phone's keyboard, so the text takes it back.
        onFocus={(event) => {
          if (
            isMobile &&
            !recording &&
            event.relatedTarget === draftRef.current &&
            (event.target as HTMLElement).closest("button") &&
            // Tab and switch keys must still reach the buttons.
            !event.target.matches(":focus-visible")
          ) {
            draftRef.current?.focus({ preventScroll: true });
          }
        }}
      >
        {/* Beside the composer it locks, not up in a long history. */}
        {e2ee && peerState && !peerState.ready && (
          <p className="friends__empty">
            {ts("peer_not_ready", { name: shownName(keyPeer) })}
          </p>
        )}
        {!connected && (
          <p className="toast toast--hint" role="status">
            {t("reconnecting")}
          </p>
        )}

        {error && (
          <div className="friends__retry" role="alert">
            <p className="friends__error">{error}</p>
            {(!roomId || (!loading && visibleLines.length === 0)) && (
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
            onCompare={() => setPane("verify")}
            onAccept={() => void acceptKey()}
          />
        )}

        {composing && (
          <div className="friends__composing">
            {composing.mode === "edit" && <PencilIcon size={14} />}
            {composing.mode === "reply" && <ReplyIcon size={14} />}
            {composing.mode === "forward" && (
              <ForwardIcon size={14} aria-hidden="true" />
            )}
            <span className="friends__composing-label">
              {composing.mode === "edit" && t("editing")}
              {composing.mode === "reply" &&
                t("replying_to", { name: nameOf(composing.line.sender) })}
              {composing.mode === "forward" && t("forwarded")}
            </span>
            <span className="friends__name">
              <EmojiText
                text={
                  composing.mode === "forward"
                    ? forwardSnippet(composing.what)
                    : snippet(composing.line)
                }
              />
            </span>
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
          <PendingFile
            file={pending.file}
            sending={sending}
            removeLabel={t(e2ee ? "remove_file" : "remove_image")}
            onEdit={setEditingFile}
            onRemove={
              composing?.mode === "forward" ? stopComposing : clearPending
            }
          />
        )}

        {linkPreview.loading && (
          <p className="friends__hint" role="status">
            {t("loading_preview")}
          </p>
        )}

        {linkPreview.preview && (
          <div className="friends__pending" role="status">
            {linkPreview.preview.image && (
              <img
                src={`data:image/jpeg;base64,${linkPreview.preview.image}`}
                alt=""
                draggable={false}
                className="friends__pending-image"
              />
            )}
            <span className="friends__name">{linkPreview.preview.title}</span>
            <Button
              theme="outline"
              aria-label={t("remove_preview")}
              onClick={linkPreview.dismiss}
            >
              <XIcon size={16} />
            </Button>
          </div>
        )}

        {disappearMs > 0 && (
          <p className="friends__hint friends__timer">
            <ClockIcon size={12} />
            {t("disappearing_on", {
              time: t(
                DISAPPEAR_CHOICES.find((c) => c.ms === disappearMs)?.key ?? ""
              ),
            })}
            <button
              type="button"
              className="friends__link"
              onClick={() => setPane("timer")}
            >
              {t("change")}
            </button>
          </p>
        )}

        {voice.seconds !== null && (
          <div ref={recordingBarRef} className="friends__composer">
            <Button
              theme="outline"
              aria-label={t("discard_voice")}
              onClick={voice.cancel}
            >
              <TrashIcon size={16} />
            </Button>
            <span className="friends__recording">
              <span className="friends__recording-dot" aria-hidden="true" />
              <span role="status">{t("recording")}</span>
              <span className="friends__voice-time">
                {clock(voice.seconds)}
              </span>
            </span>
            <Button
              className="friends__send-button"
              aria-label={t("send_voice")}
              onClick={() => void sendVoice()}
            >
              <PaperAirplaneIcon size={18} />
            </Button>
          </div>
        )}

        {suggestions.length > 0 && (
          <div
            id="mention-suggestions"
            className="friends__mentions"
            role="listbox"
            aria-label={t("mention_someone")}
          >
            {suggestions.map((person, i) => (
              <button
                key={person.id}
                id={`mention-${person.id}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={i === suggested}
                className="friends__mention-option"
                // Keeps the caret, and the phone's keyboard, in the composer.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pickMention(person.username)}
              >
                <PersonAvatar profile={person} />
                <span className="friends__name">{shownName(person)}</span>
                <span className="friends__status">@{person.username}</span>
              </button>
            ))}
          </div>
        )}

        {attaching === "emoji" && !recording && !cannotAttach && (
          <div
            className="friends__attach friends__emojis"
            role="group"
            aria-label={t("emojis")}
          >
            {CHIMAERA_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className="friends__look-option"
                aria-label={emoji}
                title={`:${emoji}:`}
                // Keeps the caret, and the phone's keyboard, in the composer.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => insertEmoji(emoji)}
              >
                <span className={`friends__emoji friends__emoji--${emoji}`} />
              </button>
            ))}
          </div>
        )}

        {attaching === "kinds" && !recording && !cannotAttach && (
          <div
            className="friends__attach"
            role="group"
            aria-label={t(e2ee ? "attach_file" : "attach_image")}
          >
            {attachKinds.map(({ key, icon, open }) => (
              <button
                key={key}
                type="button"
                className="friends__look-option"
                // Keeps the phone's keyboard up.
                onMouseDown={(event) => event.preventDefault()}
                onClick={open}
              >
                {icon}
                {t(key)}
              </button>
            ))}
          </div>
        )}

        <form className="friends__composer" hidden={recording} onSubmit={send}>
          <input ref={fileInputRef} type="file" hidden onChange={pickFile} />
          <Button
            theme="outline"
            className="friends__attach-toggle"
            aria-label={t(e2ee ? "attach_file" : "attach_image")}
            aria-expanded={attaching !== null}
            disabled={cannotAttach}
            // Keeps the phone's keyboard up.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setAttaching((open) => (open ? null : "kinds"));
            }}
          >
            <PlusIcon size={20} />
          </Button>
          {isMobile && (
            <Button
              theme="outline"
              aria-label={t("camera")}
              disabled={cannotAttach}
              onClick={() => {
                setAttaching(null);
                setFilming(true);
              }}
            >
              <DeviceCameraIcon size={20} />
            </Button>
          )}
          {e2ee && (
            <Button
              theme="outline"
              aria-label={t("record_voice")}
              disabled={cannotAttach || pending !== null}
              onClick={() => void startVoice()}
            >
              <Mic size={16} />
            </Button>
          )}
          {draft.trim() && !isMobile && (
            <Button
              theme="outline"
              aria-label={t("effects")}
              title={t("effects")}
              disabled={composerLocked}
              onClick={() => {
                setAttaching(null);
                setChoosingEffect(true);
              }}
            >
              <SparkleFillIcon size={16} />
            </Button>
          )}
          <textarea
            ref={draftRef}
            aria-autocomplete={isGroup ? "list" : undefined}
            aria-controls={
              suggestions.length ? "mention-suggestions" : undefined
            }
            aria-activedescendant={
              suggestions.length
                ? `mention-${suggestions[suggested].id}`
                : undefined
            }
            onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
            className="friends__input"
            rows={1}
            aria-label={t("message_placeholder")}
            placeholder={t("message_placeholder")}
            value={draft}
            disabled={composerLocked}
            onChange={(event) => {
              setDraft(event.target.value);
              closeTools();
              setCaret(event.target.selectionStart);
              setMentionIndex(0);
              setMentionClosedAt((at) =>
                at !== null && event.target.value[at] === "@" ? at : null
              );
              if (composing?.mode === "edit") return;
              if (event.target.value.trim() && allowTypingRef.current()) {
                sendTypingRef.current(userId);
              }
            }}
            onPaste={(event) => {
              const file = event.clipboardData.files[0];
              if (roomId && file) {
                event.preventDefault();
                if (!sending) void attachFile(file);
              }
            }}
            onKeyDown={(event) => {
              if (suggestions.length && !event.nativeEvent.isComposing) {
                const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
                if (step) {
                  event.preventDefault();
                  setMentionIndex(
                    (suggested + step + suggestions.length) % suggestions.length
                  );
                  return;
                }
                if (
                  event.key === "Tab" ||
                  (event.key === "Enter" && !event.shiftKey && !isMobile)
                ) {
                  event.preventDefault();
                  pickMention(suggestions[suggested].username);
                  return;
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  setMentionClosedAt(mentionQuery?.start ?? null);
                  return;
                }
              }
              if (event.key === "Escape" && composing) {
                event.preventDefault();
                stopComposing();
                return;
              }
              // Up in an empty composer edits your last text message.
              if (event.key === "ArrowUp" && !draft && !composing) {
                const last = visibleLines.findLast(
                  (l) => l.mine && !l.status && !l.system && !l.forwarded
                );
                if (last?.text && !last.attachments.length) {
                  event.preventDefault();
                  startEdit(last);
                }
                return;
              }
              // Enter sends, Shift+Enter breaks the line; skip while an IME is composing.
              // A phone has no Shift+Enter, so there Enter breaks the line, as in Messenger.
              if (
                !isMobile &&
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
            type={canGg ? "button" : "submit"}
            onClick={canGg ? sendGg : undefined}
            // Keeps the phone's keyboard up between messages.
            onMouseDown={(event) => event.preventDefault()}
            className={
              composing?.mode === "edit"
                ? undefined
                : `friends__send-button ${canGg ? "friends__send-button--gg" : ""}`
            }
            aria-label={
              canGg
                ? t("send_gg")
                : t(composing?.mode === "edit" ? "save" : "send")
            }
            disabled={
              !roomId ||
              sending ||
              composerLocked ||
              (!draft.trim() &&
                composing?.mode === "edit" &&
                !composing.line.attachments.length)
            }
          >
            {composing?.mode === "edit" ? (
              t("save")
            ) : canGg ? (
              <span className="friends__emoji friends__emoji--gg" />
            ) : (
              <PaperAirplaneIcon size={18} />
            )}
          </Button>
        </form>
      </div>

      {menu && menuLine && (
        <ContextMenu
          visible
          position={menu}
          onClose={closeMenu}
          className="friends__message-menu"
          items={[
            {
              id: "reply",
              label: t("reply"),
              icon: <ReplyIcon size={16} />,
              onClick: () => startReply(menuLine),
            },
            ...actionsFor(menuLine, menu.selection),
          ]}
        >
          <ReactBar
            myReaction={
              menuLine.reactions.find((r) => r.profile_id === userId)?.emoji
            }
            onReact={(emoji) => {
              closeMenu();
              void react(menuLine, emoji);
            }}
            onEdit={() => {
              closeMenu();
              setEditingReactions(true);
            }}
          />
        </ContextMenu>
      )}
      <QuickReactionsModal
        visible={editingReactions}
        onClose={() => setEditingReactions(false)}
      />

      <ConfirmationModal
        visible={confirming !== null}
        title={t(confirming?.action === "unsend" ? "unsend" : "hide_message")}
        descriptionText={t(
          confirming?.action === "unsend"
            ? isGroup
              ? "unsend_group_confirm"
              : "unsend_confirm"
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
      {infoScreen}
      {confirmModals}
      {viewing && (
        <FileViewer
          attachment={viewing.attachment}
          mine={viewing.mine}
          load={loadFile}
          save={saveFile}
          onClose={() => setViewing(null)}
        />
      )}
      {viewingPhoto && (
        <PhotoViewer
          attachment={viewingPhoto.attachment}
          mine={viewingPhoto.mine}
          sender={viewingPhoto.sender}
          load={loadFile}
          save={
            e2ee
              ? async (attachment) => {
                  const saved = await saveFile(attachment);
                  if (saved === null) return t("save_file_failed");
                  return saved ? t("photo_saved") : null;
                }
              : undefined
          }
          onEdit={
            cannotAttach || recording
              ? undefined
              : (file) => {
                  setViewingPhoto(null);
                  closePane();
                  setEditingFile(file);
                }
          }
          onHide={
            viewingPhoto.hide &&
            (() => {
              viewingPhoto.hide?.();
              setViewingPhoto(null);
            })
          }
          onClose={() => setViewingPhoto(null)}
        />
      )}
      {editingFile && (
        <MediaEditor
          file={editingFile}
          onCancel={() => setEditingFile(null)}
          onDone={(edited) => {
            setEditingFile(null);
            if (edited !== editingFile) {
              void attachFile(edited, composing?.mode === "forward");
            }
          }}
        />
      )}
      {filming && (
        <CameraCapture
          allowVideo={e2ee}
          onCapture={(file) => {
            setFilming(false);
            void attachFile(file);
          }}
          onClose={() => setFilming(false)}
        />
      )}
      <GifModal
        visible={choosingGif}
        onPick={(gif) => {
          setChoosingGif(false);
          void attachFile(gif);
        }}
        onClose={() => setChoosingGif(false)}
      />
      {screenEffect && (
        <ScreenEffect
          key={screenEffect.key}
          effect={screenEffect.effect}
          onDone={stopScreenEffect}
        />
      )}
      {choosingEffect && (
        <EffectModal
          draft={draft}
          style={themeVars(look.themeId) as React.CSSProperties}
          withMessageEffect={(effect) => applyMessageEffect(draft, effect)}
          withWordEffect={(effect) => {
            const box = draftRef.current;
            return applyWordEffect(
              draft,
              box?.selectionStart ?? 0,
              box?.selectionEnd ?? 0,
              effect
            );
          }}
          onUse={applyEffect}
          onSend={
            composing?.mode === "edit"
              ? undefined
              : (text) => {
                  setChoosingEffect(false);
                  void sendText(text.trim());
                }
          }
          onClose={() => setChoosingEffect(false)}
        />
      )}
    </div>
  );
}
