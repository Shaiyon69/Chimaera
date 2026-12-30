import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ChecklistIcon,
  CommentDiscussionIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FileIcon,
  ImageIcon,
  PaperAirplaneIcon,
  PencilIcon,
  PlusIcon,
  ReplyIcon,
  TrashIcon,
  UnlockIcon,
  XIcon,
} from "@primer/octicons-react";
import { ImagePlay } from "lucide-react";

import { PullToRefresh } from "@renderer/components/pull-to-refresh/pull-to-refresh";
import { Button, ConfirmationModal } from "@renderer/components";
import { ContextMenu } from "@renderer/components/context-menu/context-menu";
import { formatBytes } from "@shared";
import {
  downloadUrl,
  isTouch,
  isWebsite,
  useMobileLayout,
} from "@renderer/device";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import { ChatFile } from "./chat-file";
import { EmojiText } from "./emoji-text";
import { FileViewer } from "./file-viewer";
import { GIFS_ENABLED, GifModal } from "./gif-modal";
import { MediaEditor } from "./media-editor";
import { MessageText } from "./message-text";
import { MessageToolbar, type MessageAction } from "./message-toolbar";
import { QuickReactionsModal } from "./quick-reactions-modal";
import { ReactBar } from "./react-bar";
import {
  MESSAGE_PAGE_SIZE,
  deleteMessage,
  fetchProfiles,
  setReaction,
  useBlockedIds,
  type MessappProfile,
} from "./messapp/api";
import { isOutsideFile } from "./messapp/attachment-blob";
import {
  FILE_ERROR_KEYS,
  ImageError,
  prepareFile,
  removeAttachmentFiles,
  type MessageAttachment,
  type PreparedImage,
} from "./messapp/attachments";
import {
  hasUnsentFile,
  lineKey,
  localId,
  mergeLines,
  messageIdOf,
  type ChatLine,
} from "./messapp/e2ee-lines";
import { themeVars } from "./messapp/chat-look-core";
import { isNetworkError } from "./messapp/errors";
import { chatFiles } from "./messapp/file-cache";
import { fileKind } from "./messapp/file-kinds-core";
import { klipyGif } from "./messapp/klipy-core";
import { dayDiff, groupLines } from "./messapp/message-groups";
import { useMinuteClock } from "./messapp/presence";
import { shownName } from "./messapp/profile-merge";
import {
  groupReactions,
  nextReaction,
  withReaction,
} from "./messapp/reactions-core";
import {
  SendRefused,
  channelFileKey,
  channelFileUrl,
  createPoll,
  findMyPoll,
  channelWarmer,
  fetchChannelMessages,
  fetchChannelMessagesById,
  loadChannelFile,
  moderateMessage,
  sendChannelFile,
  sendChannelMessage,
  subscribeToChannel,
  undoChannelFile,
  updateChannelMessage,
  votePoll,
} from "./messapp/servers";
import {
  canModerate,
  isAfter,
  nextPollChoice,
  refreshLines,
  isThreadGone,
  serverErrorKey,
  tallyPoll,
  toChannelLine,
  withMyVotes,
  type ChatServer,
  type ServerChannel,
} from "./messapp/servers-core";
import { KlipyGif } from "./klipy-gif";
import { PendingFile } from "./pending-file";
import { PersonAvatar } from "./person-avatar";
import { PhotoViewer } from "./photo-viewer";
import { PollCard, PollModal } from "./server-poll";
import { SpoilerImage } from "./spoiler-image";
import { useKeyboardImages } from "./use-keyboard-images";
import { useKeepPlace } from "./use-keep-place";
import { useTouchGestures } from "./use-touch-gestures";

const STICK_TO_BOTTOM_PX = 80;
const EPOCH = new Date(0).toISOString();

/** What each channel or thread last showed, so opening it again draws at once while it refreshes. */
const shown = new Map<
  string,
  {
    lines: ChatLine[];
    hasOlder: boolean;
    people: Map<string, MessappProfile | null>;
    originals: Map<string, ChatLine | null>;
  }
>();

// shortcut: unsent messages last until the app closes. Store them if people lose some that way.
const unsent = new Map<string, ChatLine[]>();
/** The files of messages not sent yet, by line id. */
const outgoing = new Map<string, PreparedImage>();
/** The conversation on screen, which takes its unsent messages back right away. */
let onScreen: { key: string; add: (lines: ChatLine[]) => void } | null = null;
const keepUnsent = (key: string, lines: ChatLine[]) => {
  if (!lines.length) return;
  if (onScreen?.key === key) onScreen.add(lines);
  else unsent.set(key, [...(unsent.get(key) ?? []), ...lines]);
};

// What was typed and not sent, so a look at another channel or thread doesn't lose it.
const drafts = new Map<string, string>();

type Composing = { mode: "reply" | "edit"; line: ChatLine };

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Covers a message marked as a spoiler until it is clicked. */
function SpoilerText({ children }: Readonly<{ children: React.ReactNode }>) {
  const { t } = useTranslation("messapp");
  const [shown, setShown] = useState(false);
  const textRef = useRef<HTMLSpanElement>(null);
  return (
    // The button goes away when clicked, so the focus moves to the text.
    <span ref={textRef} tabIndex={-1} className="friends__spoiler-text">
      {shown ? (
        children
      ) : (
        <button
          type="button"
          onClick={() => {
            setShown(true);
            textRef.current?.focus({ preventScroll: true });
          }}
        >
          <EyeIcon size={16} />
          {t("show_spoiler")}
        </button>
      )}
    </span>
  );
}

interface ComposerProps {
  /** Set while editing: the text to start from. */
  editing: string | null;
  /** Where the unsent text is kept, so an edit doesn't lose what was being typed. */
  draftKey: string;
  inputRef: React.RefObject<HTMLTextAreaElement>;
  /** A reply or an edit is under way. */
  composing: boolean;
  /** A picked file waits; it can go out without text. */
  hasFile: boolean;
  onSubmit: (text: string) => void;
  onEditLast: () => boolean;
  onCancel: () => void;
  /** Null when a picture from the phone's keyboard could not be read. */
  onFile: (file: File | null) => void;
  onGif: (address: string) => void;
  /** Missing where a poll can't go. */
  onNewPoll?: () => void;
}

/** Holds its own text, so typing doesn't draw the messages again. */
function Composer({
  editing,
  draftKey,
  inputRef,
  composing,
  hasFile,
  onSubmit,
  onEditLast,
  onCancel,
  onFile,
  onGif,
  onNewPoll,
}: Readonly<ComposerProps>) {
  const { t } = useTranslation("messapp");
  const [text, setText] = useState(editing ?? drafts.get(draftKey) ?? "");
  const [attaching, setAttaching] = useState(false);
  const [choosingGif, setChoosingGif] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canSend = Boolean(text.trim()) || hasFile;

  useKeyboardImages(inputRef, (file) => {
    if (editing === null) onFile(file);
  });

  useEffect(() => {
    if (!attaching) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAttaching(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [attaching]);

  // Each kind asks for its own type, so the phone opens its gallery, not the file manager.
  const openPicker = (accept: string) => {
    const input = fileInputRef.current;
    if (!input) return;
    input.value = "";
    input.accept = accept;
    input.click();
  };

  const attachKinds = [
    {
      key: "attach_photo_video",
      icon: <ImageIcon size={20} />,
      open: () => openPicker("image/*,video/*"),
    },
    ...(GIFS_ENABLED
      ? [
          {
            key: "attach_gif",
            icon: <ImagePlay size={20} />,
            open: () => setChoosingGif(true),
          },
        ]
      : []),
    {
      key: "attach_any_file",
      icon: <FileIcon size={20} />,
      open: () => openPicker(""),
    },
    ...(onNewPoll
      ? [
          {
            key: "attach_poll",
            icon: <ChecklistIcon size={20} />,
            open: onNewPoll,
          },
        ]
      : []),
  ];

  const change = (next: string) => {
    setText(next);
    setAttaching(false);
    if (editing === null) drafts.set(draftKey, next);
  };

  const form = (
    <form
      className="friends__composer"
      onSubmit={(event) => {
        event.preventDefault();
        const message = text.trim();
        if (!canSend) return;
        if (editing === null) change("");
        onSubmit(message);
      }}
    >
      {editing === null && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) onFile(file);
            }}
          />
          <Button
            theme="outline"
            className="friends__attach-toggle"
            aria-label={t("attach")}
            aria-expanded={attaching}
            // Keeps the phone's keyboard up.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setAttaching((open) => !open)}
          >
            <PlusIcon size={20} />
          </Button>
        </>
      )}
      <textarea
        ref={inputRef}
        className="friends__input"
        rows={1}
        aria-label={t("message_placeholder")}
        placeholder={t("message_placeholder")}
        value={text}
        onChange={(event) => change(event.target.value)}
        onPaste={(event) => {
          const file = event.clipboardData.files[0];
          if (!file || editing !== null) return;
          event.preventDefault();
          onFile(file);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && composing) {
            event.preventDefault();
            onCancel();
          } else if (event.key === "ArrowUp" && !text && !composing) {
            if (onEditLast()) event.preventDefault();
          } else if (
            // A phone has no Shift+Enter, so there Enter breaks the line.
            !isTouch &&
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
        // Keeps the phone's keyboard up between messages.
        onMouseDown={(event) => event.preventDefault()}
        className={editing === null ? "friends__send-button" : undefined}
        aria-label={t(editing === null ? "send" : "save")}
        disabled={!canSend}
      >
        {editing === null ? <PaperAirplaneIcon size={18} /> : t("save")}
      </Button>
    </form>
  );

  return (
    <>
      {attaching && (
        <div className="friends__attach" role="group" aria-label={t("attach")}>
          {attachKinds.map(({ key, icon, open }) => (
            <button
              key={key}
              type="button"
              className="friends__look-option"
              // Keeps the phone's keyboard up.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setAttaching(false);
                open();
              }}
            >
              {icon}
              {t(key)}
            </button>
          ))}
        </div>
      )}
      {form}
      <GifModal
        visible={choosingGif}
        onPick={(address) => {
          setChoosingGif(false);
          onGif(address);
        }}
        onClose={() => setChoosingGif(false)}
      />
    </>
  );
}

interface ChannelPanelProps {
  userId: string;
  channel: ServerChannel;
  server: ChatServer | undefined;
  /** Stable. `at` is the time of the newest message on screen. */
  onRead: (channelId: string, at: string) => void;
  onBack?: () => void;
}

/** One text channel of a server, or a thread opened from it. Not encrypted, unlike chat-panel.tsx. */
export function ChannelPanel(props: Readonly<ChannelPanelProps>) {
  const [threadId, setThreadId] = useState<string | null>(null);

  // The pressed control goes away with its view, so the focus moves to its counterpart.
  // shortcut: coming back lands on the newest messages. Restore the place if people ask.
  const show = useCallback((next: string | null) => {
    flushSync(() => setThreadId(next));
    if (next || !isTouch) {
      document
        .querySelector<HTMLElement>(
          next ? "[data-thread-back]" : ".friends__input"
        )
        ?.focus();
    }
  }, []);

  return (
    <Conversation
      key={threadId}
      {...props}
      threadId={threadId}
      onThread={show}
    />
  );
}

interface ConversationProps extends ChannelPanelProps {
  /** The message whose thread this shows; null for the channel itself. */
  threadId: string | null;
  /** Stable. Null leads back to the channel. */
  onThread: (messageId: string | null) => void;
}

function Conversation({
  userId,
  channel,
  server,
  threadId,
  onRead,
  onBack,
  onThread,
}: Readonly<ConversationProps>) {
  const mobileLayout = useMobileLayout();
  const { t } = useTranslation("messapp");
  const { showErrorToast } = useToast();
  const channelId = channel.id;
  const unsentKey = `${userId}:${threadId ?? channelId}`;
  const blocked = useBlockedIds();
  const now = useMinuteClock();

  const [before] = useState(() => shown.get(unsentKey));
  const [lines, setLines] = useState(() => [
    ...(before?.lines ?? []),
    ...(unsent.get(unsentKey) ?? []),
  ]);
  const [loaded, setLoaded] = useState(false);
  const [hasOlder, setHasOlder] = useState(before?.hasOlder ?? false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [connected, setConnected] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** Something may be missing from the screen until a load works. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [people, setPeople] = useState<Map<string, MessappProfile | null>>(
    before?.people ?? new Map()
  );
  /** Replied-to messages that are not loaded; null when gone. */
  const [originals, setOriginals] = useState<Map<string, ChatLine | null>>(
    before?.originals ?? new Map()
  );
  const [composing, setComposing] = useState<Composing | null>(null);
  const [deleting, setDeleting] = useState<ChatLine | null>(null);
  const [polling, setPolling] = useState(false);
  const [pending, setPending] = useState<PreparedImage | null>(null);
  const [editingFile, setEditingFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [viewing, setViewing] = useState<{
    line: ChatLine;
    attachment: MessageAttachment;
    /** Blurs a photo in the chat again. */
    hide?: () => void;
  } | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(
    null
  );
  const [away, setAway] = useState(false);
  const [newBelow, setNewBelow] = useState(false);

  // The newest lines, readable between renders; every change goes through `update`.
  const linesRef = useRef(lines);
  /** My latest choice per poll until the server has it; an older answer must not undo it. */
  const choicesRef = useRef(new Map<string, number[]>());
  const update = useCallback(
    (change: (current: ChatLine[]) => ChatLine[]) => {
      linesRef.current = change(linesRef.current).map((l) => {
        const choice = choicesRef.current.get(l.id);
        return l.poll && choice
          ? { ...l, poll: withMyVotes(l.poll, userId, choice) }
          : l;
      });
      setLines(linesRef.current);
    },
    [userId]
  );
  const hasOlderRef = useRef(hasOlder);
  const markOlder = useCallback((older: boolean) => {
    hasOlderRef.current = older;
    setHasOlder(older);
  }, []);

  // Starting, sending or cancelling a reply or an edit all lead back to the text.
  useEffect(() => {
    if (composing !== composedRef.current) inputRef.current?.focus();
    composedRef.current = composing;
  }, [composing]);

  const aliveRef = useRef(true);
  const loadedRef = useRef(false);
  const removedRef = useRef(new Set<string>());
  const fetchesRef = useRef(new Map<string, number>());
  const askedRef = useRef(new Set<string>());
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composedRef = useRef<Composing | null>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  useKeepPlace(messagesRef, pinnedRef);
  const prependFromRef = useRef<number | null>(null);
  const votesRef = useRef(Promise.resolve());
  /** The time of the newest message when the open poll dialog first tried to send. */
  const pollTryRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    const known = new Map(linesRef.current.map((l) => [l.id, l]));
    try {
      const page = await (threadId || loadedRef.current
        ? fetchChannelMessages(channelId, threadId)
        : channelWarmer.take(channelId));
      if (!aliveRef.current) return;
      const { gap, lines: next } = refreshLines(
        linesRef.current,
        page.map((message) => toChannelLine(message, userId)),
        { pageSize: MESSAGE_PAGE_SIZE, known, removed: removedRef.current }
      );
      // With nothing on screen before it, the page alone says whether there is more.
      const empty = linesRef.current.every((l) => l.status);
      if (gap || empty || !loadedRef.current) {
        markOlder(page.length === MESSAGE_PAGE_SIZE);
      }
      loadedRef.current = true;
      setLoaded(true);
      update(() => next);
      setLoadError(null);
    } catch (err) {
      logger.error("Failed to load channel messages", err);
      if (aliveRef.current) {
        setLoadError(
          t(isNetworkError(err) ? "network_error" : "action_failed")
        );
      }
    }
  }, [channelId, threadId, userId, markOlder, update, t]);

  const drop = useCallback(
    (id: string) => {
      // The thread goes with the message it hangs from.
      if (id === threadId) {
        onThread(null);
        return;
      }
      // A failed send takes its message back; the line stays for the retry.
      if (hasUnsentFile(linesRef.current, id)) return;
      removedRef.current.add(id);
      chatFiles.forget(id);
      setViewing((current) => (current?.line.id === id ? null : current));
      update((current) => current.filter((l) => l.id !== id));
      setOriginals((current) =>
        current.has(id) ? new Map(current).set(id, null) : current
      );
      setComposing((current) => (current?.line.id === id ? null : current));
    },
    [threadId, onThread, update]
  );

  const refetch = useCallback(
    async (id: string) => {
      const request = (fetchesRef.current.get(id) ?? 0) + 1;
      fetchesRef.current.set(id, request);
      try {
        const [message] = await fetchChannelMessagesById(channelId, threadId, [
          id,
        ]);
        // An older answer must not replace a newer one.
        if (!aliveRef.current || fetchesRef.current.get(id) !== request) return;
        const known = linesRef.current.some((l) => l.id === id);
        if (!message) {
          if (known) drop(id);
          return;
        }
        if (removedRef.current.has(id)) return;
        // A change to a message further back than what is loaded.
        const oldest = linesRef.current.find((l) => !l.status)?.createdAt;
        if (
          !known &&
          hasOlderRef.current &&
          oldest &&
          message.created_at < oldest
        ) {
          return;
        }
        update((current) =>
          mergeLines(current, [toChannelLine(message, userId)])
        );
      } catch (err) {
        logger.error("Failed to load a channel message", err);
        if (aliveRef.current) void load();
      }
    },
    [channelId, threadId, userId, drop, update, load]
  );

  useEffect(() => {
    aliveRef.current = true;
    unsent.delete(unsentKey);
    const screen = {
      key: unsentKey,
      add: (failed: ChatLine[]) => update((current) => [...current, ...failed]),
    };
    onScreen = screen;
    void load();
    const stop = subscribeToChannel(
      channelId,
      threadId,
      (id, deleted) => {
        if (deleted) drop(id);
        else void refetch(id);
      },
      (up) => {
        setConnected(up);
        // Whatever was said before the socket was up.
        if (up) void load();
      }
    );
    return () => {
      aliveRef.current = false;
      if (onScreen === screen) onScreen = null;
      stop();
      keepUnsent(
        unsentKey,
        linesRef.current.filter((l) => l.status === "failed")
      );
    };
  }, [channelId, threadId, unsentKey, load, drop, refetch, update]);

  useEffect(() => {
    if (!loaded) return;
    // Unsent lines are kept on their own, in `unsent`.
    const sent = lines.filter((l) => !l.status);
    shown.set(unsentKey, {
      lines: sent.slice(-MESSAGE_PAGE_SIZE),
      hasOlder: hasOlder || sent.length > MESSAGE_PAGE_SIZE,
      people,
      originals,
    });
  }, [loaded, unsentKey, lines, hasOlder, people, originals]);

  const visible = useMemo(
    () =>
      lines.filter(
        (l) => !blocked?.has(l.sender) && (!l.expiresAt || l.expiresAt > now)
      ),
    [lines, blocked, now]
  );

  // Names and quoted messages that came with the lines but aren't here yet; each is asked once.
  useEffect(() => {
    const asked = askedRef.current;
    const ids = new Set(lines.map((l) => l.id));
    const quotes = lines.flatMap((l) =>
      l.replyToId && !ids.has(l.replyToId) && !asked.has(l.replyToId)
        ? [l.replyToId]
        : []
    );
    const senders = [
      ...lines.map((l) => l.sender),
      ...[...originals.values()].flatMap((l) => (l ? [l.sender] : [])),
    ].filter((id) => !asked.has(id));

    const ask = (wanted: string[], get: (ids: string[]) => Promise<void>) => {
      const unique = [...new Set(wanted)];
      if (!unique.length) return;
      for (const id of unique) asked.add(id);
      get(unique).catch((err) => {
        // Asked again with the next change.
        for (const id of unique) asked.delete(id);
        logger.error("Failed to load channel details", err);
      });
    };
    ask(senders, async (wanted) => {
      const found = new Map(
        (await fetchProfiles(wanted)).map((p) => [p.id, p])
      );
      setPeople((current) => {
        const next = new Map(current);
        for (const id of wanted) next.set(id, found.get(id) ?? null);
        return next;
      });
    });
    ask(quotes, async (wanted) => {
      const found = new Map(
        (await fetchChannelMessagesById(channelId, threadId, wanted)).map(
          (message) => [message.id, toChannelLine(message, userId)]
        )
      );
      setOriginals((current) => {
        const next = new Map(current);
        for (const id of wanted) next.set(id, found.get(id) ?? null);
        return next;
      });
    });
  }, [lines, originals, channelId, threadId, userId]);

  // Only what is on screen counts as read, and not while a message may be missing from it.
  // `away` runs this again on reaching the bottom.
  const newest = lines.findLast((l) => !l.status)?.createdAt;
  useEffect(() => {
    // Reading a thread says nothing about the channel.
    if (threadId || !loaded || loadError || !newest) return;
    const read = () => {
      if (document.hasFocus() && pinnedRef.current) onRead(channelId, newest);
    };
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [threadId, loaded, loadError, newest, away, channelId, onRead]);

  const toBottom = () => {
    const el = messagesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    pinnedRef.current = true;
    setNewBelow(false);
  };

  const last = visible.findLast((l) => !l.status);
  const seenLastRef = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const el = messagesRef.current;
    if (!el) return;
    if (prependFromRef.current !== null) {
      el.scrollTop = el.scrollHeight - prependFromRef.current;
      prependFromRef.current = null;
    } else if (pinnedRef.current) {
      el.scrollTop = el.scrollHeight;
    } else if (
      last &&
      !last.mine &&
      seenLastRef.current &&
      // A deleted or expired last message leaves an older one: nothing new.
      isAfter(last.createdAt, seenLastRef.current)
    ) {
      setNewBelow(true);
    }
    seenLastRef.current = last?.createdAt;
  }, [visible, people, originals, last]);

  const loadOlder = async () => {
    const oldest = linesRef.current.find((l) => !l.status);
    if (loadingOlder || !oldest) return;
    setLoadingOlder(true);
    try {
      const page = await fetchChannelMessages(
        channelId,
        threadId,
        oldest.createdAt
      );
      if (!aliveRef.current) return;
      // A reconnect may have replaced the lines meanwhile; the page would leave a hole.
      if (!linesRef.current.some((l) => l.id === oldest.id)) return;
      const el = messagesRef.current;
      if (el && page.length) {
        prependFromRef.current = el.scrollHeight - el.scrollTop;
        pinnedRef.current = false;
      }
      update((current) =>
        mergeLines(
          current,
          page
            .filter((message) => !removedRef.current.has(message.id))
            .map((message) => toChannelLine(message, userId))
        )
      );
      markOlder(page.length === MESSAGE_PAGE_SIZE);
    } catch (err) {
      logger.error("Failed to load older channel messages", err);
      if (aliveRef.current) setError(t("action_failed"));
    } finally {
      setLoadingOlder(false);
    }
  };

  /** Pulled down at the top: older messages, and any new ones that did not arrive. */
  const refresh = async () => {
    if (hasOlder) await loadOlder();
    await load();
  };

  const nameOf = (id: string) => {
    if (id === userId) return t("you");
    const person = people.get(id);
    if (person) return shownName(person);
    // Null: asked for, and the server no longer shows them.
    // Undefined: still loading.
    return person === null ? t("former_member") : "…";
  };

  const bodyOf = (line: ChatLine) =>
    line.poll ? t("poll_message", { question: line.poll.question }) : line.text;
  /** One line for a quote. */
  const textOf = (line: ChatLine) =>
    line.spoiler
      ? t("spoiler")
      : (klipyGif(line.text) && t("attach_gif")) ||
        bodyOf(line) ||
        line.attachments.map((a) => a.file_name).join(", ");

  const messageOf = (line: ChatLine) => ({
    id: messageIdOf(line.id),
    userId,
    channelId,
    threadId,
    content: line.text ?? "",
    replyToId: line.replyToId,
  });

  const post = async (line: ChatLine) => {
    setError(null);
    const file = outgoing.get(line.id);
    try {
      const sent = await (file
        ? sendChannelFile(messageOf(line), file)
        : sendChannelMessage(messageOf(line)));
      outgoing.delete(line.id);
      if (!aliveRef.current) return;
      update((current) =>
        sent && !removedRef.current.has(sent.id)
          ? mergeLines(current, [toChannelLine(sent, userId)])
          : current.filter((l) => l.id !== line.id)
      );
    } catch (err) {
      logger.error("Failed to send a channel message", err);
      if (!aliveRef.current) {
        if (threadId && isThreadGone(err)) {
          outgoing.delete(line.id);
          showErrorToast(t("thread_send_gone", { name: channel.name }));
          return;
        }
        keepUnsent(unsentKey, [{ ...line, status: "failed" }]);
        showErrorToast(
          t(threadId ? "thread_send_left" : "channel_send_left", {
            name: channel.name,
          })
        );
        return;
      }
      update((current) =>
        current.map((l) => (l.id === line.id ? { ...l, status: "failed" } : l))
      );
      if (err instanceof SendRefused) setError(t("channel_send_refused"));
    }
  };

  const send = (text: string, file = pending) => {
    const line: ChatLine = {
      id: localId(),
      sender: userId,
      mine: true,
      text,
      createdAt: new Date().toISOString(),
      attachments: [],
      replyToId: composing?.mode === "reply" ? composing.line.id : null,
      edited: false,
      reactions: [],
      status: "sending",
    };
    if (file) {
      const id = messageIdOf(line.id);
      const attachment: MessageAttachment = {
        id,
        message_id: id,
        file_url: "",
        file_type: file.type,
        file_name: file.name,
        file_size: file.size,
        is_spoiler: fileKind(file.type, file.name) === "image",
      };
      line.attachments = [attachment];
      // Under the id the stored copy will have, so nothing is downloaded again.
      chatFiles.keep(
        channelFileKey(attachment),
        new Blob([file.bytes], { type: file.type })
      );
      outgoing.set(line.id, file);
      setPending(null);
    }
    setComposing(null);
    pinnedRef.current = true;
    update((current) => [...current, line]);
    void post(line);
  };

  const retry = (line: ChatLine) => {
    update((current) =>
      current.map((l) => (l.id === line.id ? { ...l, status: "sending" } : l))
    );
    void post(line);
  };

  const discard = (line: ChatLine) => {
    update((current) => current.filter((l) => l.id !== line.id));
    const file = outgoing.get(line.id);
    if (!file) return;
    outgoing.delete(line.id);
    chatFiles.forget(messageIdOf(line.id));
    void undoChannelFile(messageOf(line), file.name);
  };

  // One path for the picker, paste, drop and the photo editor.
  const attachFile = async (file: File | null) => {
    if (composing?.mode === "edit") return;
    setError(null);
    try {
      if (!file) throw new ImageError("read");
      const prepared = await prepareFile(file);
      if (!aliveRef.current) return;
      setPending(prepared);
      if (!isTouch) inputRef.current?.focus();
    } catch (err) {
      if (!aliveRef.current) return;
      setError(
        t(err instanceof ImageError ? FILE_ERROR_KEYS[err.kind] : "file_failed")
      );
    }
  };

  const saveEdit = async (line: ChatLine, text: string) => {
    if (text === line.text) {
      setComposing(null);
      return;
    }
    setError(null);
    try {
      await updateChannelMessage(line.id, text);
      if (!aliveRef.current) return;
      setComposing((current) =>
        current?.mode === "edit" && current.line.id === line.id ? null : current
      );
      update((current) =>
        current.map((l) =>
          l.id === line.id ? { ...l, text, edited: true } : l
        )
      );
    } catch (err) {
      logger.error("Failed to edit a channel message", err);
      if (aliveRef.current) setError(t("edit_failed"));
    }
  };

  const remove = async (line: ChatLine) => {
    setDeleting(null);
    try {
      await (line.mine ? deleteMessage : moderateMessage)(line.id);
      // The server's own notice may have closed this view already.
      if (aliveRef.current) drop(line.id);
    } catch (err) {
      logger.error("Failed to delete a channel message", err);
      if (aliveRef.current) {
        setError(t(serverErrorKey(err) ?? "unsend_failed"));
      }
      return;
    }
    // Only the sender may delete the files; the server clears the rest itself.
    if (!line.mine || !line.attachments.length) return;
    removeAttachmentFiles(line.attachments).catch((err) =>
      logger.error("Failed to delete a channel message's files", err)
    );
  };

  const react = async (line: ChatLine, emoji: string) => {
    const next = nextReaction(line.reactions, userId, emoji);
    update((current) =>
      current.map((l) =>
        l.id === line.id
          ? { ...l, reactions: withReaction(l.reactions, userId, next) }
          : l
      )
    );
    try {
      await setReaction(userId, line.id, next);
    } catch (err) {
      logger.error("Failed to react to a channel message", err);
      if (aliveRef.current) setError(t("reaction_failed"));
      void refetch(line.id);
    }
  };

  const vote = (id: string, index: number) => {
    // From the ref: a second press may come before the first is drawn.
    const poll = linesRef.current.find((l) => l.id === id)?.poll;
    if (!poll) return;
    const { mine } = tallyPoll(poll, userId);
    const choice = nextPollChoice(mine, index, poll.allow_multiple);
    choicesRef.current.set(id, choice);
    update((current) => current);
    // Each vote replaces the last, so they go out in the order they were made.
    votesRef.current = votesRef.current.then(async () => {
      const settle = () => {
        if (choicesRef.current.get(id) === choice) {
          choicesRef.current.delete(id);
        }
      };
      try {
        await votePoll(id, choice);
        settle();
      } catch (err) {
        settle();
        logger.error("Failed to vote", err);
        if (!aliveRef.current) return;
        setError(t(serverErrorKey(err) ?? "action_failed"));
        void refetch(id);
      }
    });
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch (err) {
      logger.error("Failed to copy message", err);
      setError(t("copy_failed"));
    }
  };

  /** Downloads it with the browser. Returns what went wrong, or null. */
  const openFile = async (attachment: MessageAttachment) => {
    try {
      const url = await channelFileUrl(attachment);
      // A browser may block a new tab this long after the click. The server sends its own files as
      // downloads, so the page stays open.
      if (isWebsite && !isOutsideFile(attachment.file_url)) downloadUrl(url);
      else await window.electron.openExternal(url);
      return null;
    } catch (err) {
      logger.error("Failed to open a channel file", err);
      const problem = t("file_unavailable");
      if (aliveRef.current) setError(problem);
      return problem;
    }
  };

  const showMessage = (id: string) => {
    const list = messagesRef.current;
    const before = list?.scrollTop;
    document
      .getElementById(`message-${id}`)
      ?.scrollIntoView({ block: "center" });
    if (list?.scrollTop !== before) pinnedRef.current = false;
  };

  const canEdit = (line: ChatLine) =>
    line.mine &&
    !line.status &&
    Boolean(line.text) &&
    !line.poll &&
    !klipyGif(line.text);

  // An admin's message is also out of a moderator's reach; the server refuses that one.
  const canRemove = (line: ChatLine) =>
    server !== undefined &&
    canModerate(server.myRank) &&
    line.sender !== server.ownerId;

  const actionsFor = (line: ChatLine): MessageAction[] => [
    ...(line.text
      ? [
          {
            id: "copy",
            label: t("copy"),
            icon: <CopyIcon size={16} />,
            onClick: () => void copyText(line.text ?? ""),
          },
        ]
      : []),
    ...(canEdit(line)
      ? [
          {
            id: "edit",
            label: t("edit"),
            icon: <PencilIcon size={16} />,
            movesFocus: true,
            onClick: () => setComposing({ mode: "edit", line }),
          },
        ]
      : []),
    ...(threadId
      ? []
      : [
          {
            id: "thread",
            label: t("thread"),
            icon: <CommentDiscussionIcon size={16} />,
            movesFocus: true,
            onClick: () => onThread(line.id),
          },
        ]),
    ...(line.mine || canRemove(line)
      ? [
          {
            id: "unsend",
            label: t(line.mine ? "unsend" : "remove_message"),
            icon: <TrashIcon size={16} />,
            danger: true,
            onClick: () => setDeleting(line),
          },
        ]
      : []),
  ];

  const removesOther = deleting !== null && !deleting.mine;

  const lineOf = (id: string) => visible.find((l) => l.id === id && !l.status);
  const gestures = useTouchGestures({
    onMenu: (id, x, y) => {
      if (lineOf(id)) setMenu({ id, x, y });
    },
    onSwipe: (id) => {
      const line = lineOf(id);
      if (line) setComposing({ mode: "reply", line });
    },
  });
  const closeMenu = useCallback(() => setMenu(null), []);
  const [editingReactions, setEditingReactions] = useState(false);
  const menuLine = menu && lineOf(menu.id);

  // Phone: the header and composer float over the messages, which pad by their heights.
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!mobileLayout || !root) return;
    const header = root.querySelector<HTMLElement>(":scope > .friends__header");
    const dock = root.querySelector<HTMLElement>(":scope > .friends__dock");
    const observer = new ResizeObserver(() => {
      root.style.setProperty("--chat-top", `${header?.offsetHeight ?? 0}px`);
      root.style.setProperty("--chat-bottom", `${dock?.offsetHeight ?? 0}px`);
    });
    if (header) observer.observe(header);
    if (dock) observer.observe(dock);
    return () => observer.disconnect();
  }, [root, mobileLayout]);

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

  const quoteOf = (id: string) => {
    const here = lines.find((l) => l.id === id);
    const original = here ?? originals.get(id);
    // Undefined: still on its way.
    if (original === undefined) return null;
    if (
      !original ||
      blocked?.has(original.sender) ||
      (original.expiresAt && original.expiresAt <= now)
    ) {
      return <span className="friends__quote">{t("original_gone")}</span>;
    }
    const content = (
      <>
        <span className="friends__quote-name">
          <ReplyIcon size={12} />
          {nameOf(original.sender)}
        </span>
        <span className="friends__quote-text">
          <EmojiText text={textOf(original)} />
        </span>
      </>
    );
    return here ? (
      <button
        type="button"
        className="friends__quote"
        title={t("show_original")}
        onClick={() => showMessage(id)}
      >
        {content}
      </button>
    ) : (
      <span className="friends__quote">{content}</span>
    );
  };

  const messageRow = (
    line: ChatLine,
    startsGroup: boolean,
    endsGroup: boolean
  ) => {
    const time = (
      <time
        className="friends__time"
        dateTime={line.createdAt}
        title={new Date(line.createdAt).toLocaleString()}
      >
        {timeOf(line.createdAt)}
      </time>
    );
    const person = people.get(line.sender);
    // A spoiler stays a covered link, so nothing loads before it is asked for.
    const gif =
      line.spoiler || line.attachments.length ? null : klipyGif(line.text);
    const shown = gif ? null : bodyOf(line);
    return (
      <div
        key={lineKey(line.id)}
        id={`message-${line.id}`}
        data-gesture-id={line.status ? undefined : line.id}
        data-mine={line.mine || undefined}
        className={`friends__message ${line.mine ? "friends__message--mine" : ""} ${startsGroup ? "friends__message--starts" : ""} ${endsGroup ? "friends__message--ends" : ""}`}
      >
        {!line.mine && startsGroup && (
          <span className="friends__sender" aria-hidden="true">
            {nameOf(line.sender)}
          </span>
        )}
        {line.replyToId && quoteOf(line.replyToId)}
        <div className="friends__row">
          {!line.mine && (
            <span className="friends__side">
              {endsGroup && person && <PersonAvatar profile={person} small />}
            </span>
          )}
          {line.poll && (
            <PollCard
              poll={line.poll}
              userId={userId}
              sender={nameOf(line.sender)}
              onVote={(index) => vote(line.id, index)}
            />
          )}
          {shown && !line.poll && (
            <div
              className={`friends__bubble ${line.mine ? "friends__bubble--mine" : ""}`}
            >
              <span className="friends__sr-only">{`${nameOf(line.sender)}: `}</span>
              {line.spoiler ? (
                <SpoilerText>
                  <MessageText text={shown} />
                </SpoilerText>
              ) : (
                <MessageText text={shown} />
              )}
            </div>
          )}
          {gif && (
            <>
              <span className="friends__sr-only">{`${nameOf(line.sender)}: `}</span>
              <KlipyGif address={gif} />
            </>
          )}
          {!shown &&
            line.attachments.map((attachment) => fileOf(line, attachment))}
          {!line.status && (
            <MessageToolbar
              time={time}
              myReaction={
                line.reactions.find((r) => r.profile_id === userId)?.emoji
              }
              onReply={() => setComposing({ mode: "reply", line })}
              onReact={(emoji) => void react(line, emoji)}
              onEditReactions={() => setEditingReactions(true)}
              actions={actionsFor(line)}
            />
          )}
        </div>
        {shown &&
          line.attachments.map((attachment) => (
            <div key={attachment.id} className="friends__row">
              {!line.mine && <span className="friends__side" />}
              {fileOf(line, attachment)}
            </div>
          ))}
        {line.reactions.length > 0 && (
          <div className="friends__reactions">
            {groupReactions(line.reactions, userId).map(
              ({ emoji, count, mine }) => (
                <button
                  key={emoji}
                  type="button"
                  className="friends__reaction"
                  aria-pressed={mine}
                  aria-label={t("reaction_count", { emoji, total: count })}
                  onClick={() => void react(line, emoji)}
                >
                  {emoji}
                  {count > 1 && <span>{count}</span>}
                </button>
              )
            )}
          </div>
        )}
        {!threadId && Boolean(line.threadReplies) && (
          <button
            type="button"
            className="friends__link friends__replies"
            onClick={() => onThread(line.id)}
          >
            {t("thread_replies", { count: line.threadReplies })}
          </button>
        )}
        {line.edited && <span className="friends__time">{t("edited")}</span>}
        {line.status === "sending" && (
          <span className="friends__time">{t("sending")}</span>
        )}
        {line.status === "failed" && (
          <span className="friends__send-state" role="alert">
            <span className="friends__send-failed">{t("send_failed")}</span>
            <button
              type="button"
              className="friends__link"
              onClick={() => retry(line)}
            >
              {t("retry")}
            </button>
            <button
              type="button"
              className="friends__link"
              onClick={() => discard(line)}
            >
              {t("discard")}
            </button>
          </span>
        )}
        {mobileLayout && endsGroup && !line.status && time}
      </div>
    );
  };

  const fileOf = (line: ChatLine, attachment: MessageAttachment) => {
    if (isOutsideFile(attachment.file_url)) return fileChip(line, attachment);
    const shared = {
      attachment,
      mine: line.mine,
      load: loadChannelFile,
    };
    return fileKind(attachment.file_type, attachment.file_name) === "image" ? (
      <SpoilerImage
        key={attachment.id}
        {...shared}
        sender={nameOf(line.sender)}
        onOpen={(hide) => setViewing({ line, attachment, hide })}
      />
    ) : (
      <ChatFile
        key={attachment.id}
        {...shared}
        onOpen={() => setViewing({ line, attachment })}
      />
    );
  };

  /** Only a press loads a file that is not on our server. */
  const fileChip = (line: ChatLine, attachment: MessageAttachment) => (
    <button
      key={attachment.id}
      type="button"
      className="friends__file"
      aria-label={`${nameOf(line.sender)}: ${t("download")} ${attachment.file_name}`}
      onClick={() => void openFile(attachment)}
    >
      <span className="friends__file-icon">
        <DownloadIcon size={16} />
      </span>
      <span className="friends__file-text">
        <span className="friends__file-name">{attachment.file_name}</span>
        <span>{formatBytes(attachment.file_size)}</span>
      </span>
    </button>
  );

  return (
    <div
      ref={setRoot}
      className={`friends__thread ${dragging ? "friends__thread--dragging" : ""}`}
      style={themeVars("mono") as React.CSSProperties}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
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
        if (file) void attachFile(file);
      }}
    >
      {dragging && (
        <div className="friends__drop" aria-hidden="true">
          {t("drop_file")}
        </div>
      )}
      <header className="friends__header">
        {threadId ? (
          <button
            type="button"
            className="friends__back"
            data-thread-back
            aria-label={t("back_to_channel", { name: channel.name })}
            onClick={() => onThread(null)}
          >
            <ArrowLeftIcon size={20} />
          </button>
        ) : (
          onBack && (
            <button
              type="button"
              className="friends__back"
              aria-label={t("back_to_chats")}
              onClick={onBack}
            >
              <ArrowLeftIcon size={20} />
            </button>
          )
        )}
        <div className="friends__header-main">
          <h3 className="friends__title">
            {threadId ? t("thread") : `# ${channel.name}`}
          </h3>
          {threadId ? (
            <span className="friends__status">{`# ${channel.name}`}</span>
          ) : (
            <span
              className="friends__status"
              title={channel.topic ?? undefined}
            >
              {channel.topic || server?.name}
            </span>
          )}
        </div>
        <span
          className="friends__e2ee friends__e2ee--text friends__e2ee--none"
          title={t("servers_not_encrypted")}
        >
          <UnlockIcon size={14} />
          {t("not_encrypted")}
        </span>
      </header>

      <div className="friends__body">
        <div
          ref={messagesRef}
          className="friends__messages"
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          aria-busy={!loaded && !loadError}
          aria-label={t("conversation_with", { name: channel.name })}
          onScroll={(event) => {
            const el = event.currentTarget;
            const below = el.scrollHeight - el.scrollTop - el.clientHeight;
            pinnedRef.current = below < STICK_TO_BOTTOM_PX;
            setAway(!pinnedRef.current);
            if (pinnedRef.current) setNewBelow(false);
          }}
          {...gestures}
        >
          <PullToRefresh onRefresh={refresh} />
          <div className="friends__lines">
            {hasOlder && (
              <Button
                theme="outline"
                className="friends__older"
                disabled={loadingOlder}
                onClick={() => void loadOlder()}
              >
                {t(loadingOlder ? "loading_messages" : "load_older")}
              </Button>
            )}
            {!loaded && !loadError && visible.length === 0 && (
              <div
                className="friends__lines-skeleton"
                role="status"
                aria-label={t("loading_messages")}
              >
                {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                  <span key={n} className="skeleton" />
                ))}
              </div>
            )}
            {loaded && visible.length === 0 && (
              <p className="friends__empty">
                {t(threadId ? "original_gone" : "no_channel_messages")}
              </p>
            )}
            {groupLines(visible).map((item) =>
              item.kind === "day" ? (
                <div key={item.key} className="friends__day">
                  {dayLabel(item.createdAt)}
                </div>
              ) : (
                messageRow(item.line, item.startsGroup, item.endsGroup)
              )
            )}
          </div>
        </div>
        {away && (
          <button
            type="button"
            className={`friends__jump ${newBelow ? "friends__jump--new" : ""}`}
            aria-label={t(newBelow ? "new_messages" : "jump_to_latest")}
            onClick={toBottom}
          >
            {newBelow && t("new_messages")}
            <ArrowDownIcon size={16} />
          </button>
        )}
      </div>

      <div className="friends__dock">
        {loaded && !connected && (
          <p className="toast toast--hint" role="status">
            {t("reconnecting")}
          </p>
        )}
        {(error ?? loadError) && (
          <div className="friends__retry" role="alert">
            <p className="friends__error">{error ?? loadError}</p>
            {loadError && (
              <Button
                theme="outline"
                onClick={() => {
                  setError(null);
                  setLoadError(null);
                  void load();
                }}
              >
                {t("retry")}
              </Button>
            )}
          </div>
        )}
        {composing && (
          <div className="friends__composing">
            {composing.mode === "edit" ? (
              <PencilIcon size={14} />
            ) : (
              <ReplyIcon size={14} />
            )}
            <span className="friends__composing-label">
              {composing.mode === "edit"
                ? t("editing")
                : t("replying_to", { name: nameOf(composing.line.sender) })}
            </span>
            <span className="friends__name">
              <EmojiText text={textOf(composing.line)} />
            </span>
            <button
              type="button"
              className="friends__tool"
              aria-label={t("cancel")}
              onClick={() => setComposing(null)}
            >
              <XIcon size={14} />
            </button>
          </div>
        )}
        {pending && (
          <PendingFile
            file={pending}
            removeLabel={t("remove_file")}
            onEdit={setEditingFile}
            onRemove={() => {
              setPending(null);
              inputRef.current?.focus();
            }}
          />
        )}
        <Composer
          key={composing?.mode === "edit" ? composing.line.id : "new"}
          editing={
            composing?.mode === "edit" ? (composing.line.text ?? "") : null
          }
          draftKey={unsentKey}
          inputRef={inputRef}
          composing={composing !== null}
          hasFile={pending !== null && composing?.mode !== "edit"}
          onFile={(file) => void attachFile(file)}
          // A picked file keeps waiting beside the draft.
          onGif={(address) => send(address, null)}
          onSubmit={(text) => {
            if (composing?.mode === "edit") void saveEdit(composing.line, text);
            else send(text);
          }}
          onEditLast={() => {
            const line = visible.findLast(canEdit);
            if (line) setComposing({ mode: "edit", line });
            return Boolean(line);
          }}
          onCancel={() => setComposing(null)}
          onNewPoll={
            // The server puts polls in the channel only.
            threadId || composing ? undefined : () => setPolling(true)
          }
        />
      </div>

      {polling && (
        <PollModal
          onSend={async (poll) => {
            // After a lost answer the poll may be there already.
            const after = pollTryRef.current;
            const newest = linesRef.current.findLast((l) => !l.status);
            if (loadedRef.current) {
              pollTryRef.current ??= newest?.createdAt ?? EPOCH;
            }
            const id =
              (after && (await findMyPoll(channelId, userId, poll, after))) ??
              (await createPoll(channelId, poll));
            pinnedRef.current = true;
            void refetch(id);
          }}
          onClose={() => {
            pollTryRef.current = null;
            setPolling(false);
          }}
        />
      )}

      {viewing &&
        (fileKind(
          viewing.attachment.file_type,
          viewing.attachment.file_name
        ) === "image" ? (
          <PhotoViewer
            attachment={viewing.attachment}
            mine={viewing.line.mine}
            sender={nameOf(viewing.line.sender)}
            load={loadChannelFile}
            save={viewing.line.status ? undefined : openFile}
            onEdit={
              composing?.mode === "edit"
                ? undefined
                : (file) => {
                    setViewing(null);
                    setEditingFile(file);
                  }
            }
            onHide={
              viewing.hide &&
              (() => {
                viewing.hide?.();
                setViewing(null);
              })
            }
            onClose={() => setViewing(null)}
          />
        ) : (
          <FileViewer
            attachment={viewing.attachment}
            mine={viewing.line.mine}
            load={loadChannelFile}
            save={openFile}
            onClose={() => setViewing(null)}
          />
        ))}
      {editingFile && (
        <MediaEditor
          file={editingFile}
          onCancel={() => setEditingFile(null)}
          onDone={(edited) => {
            setEditingFile(null);
            if (edited !== editingFile) void attachFile(edited);
          }}
        />
      )}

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
              onClick: () => setComposing({ mode: "reply", line: menuLine }),
            },
            ...actionsFor(menuLine),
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
        visible={deleting !== null}
        title={t(removesOther ? "remove_message" : "unsend")}
        descriptionText={t("channel_unsend_confirm")}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && void remove(deleting)}
        cancelButtonLabel={t("cancel")}
        confirmButtonLabel={t(removesOther ? "remove_message" : "unsend")}
        confirmButtonIcon={<TrashIcon size={16} />}
        confirmButtonTheme="danger"
      />
    </div>
  );
}
