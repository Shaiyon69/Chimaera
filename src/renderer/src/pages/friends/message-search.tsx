import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { TextField } from "@renderer/components";
import { logger } from "@renderer/logger";
import { chatTime } from "./messapp/chat-feel-core";
import { chatToken } from "./messapp/e2ee-chat";
import { readHidden } from "./messapp/hidden-messages";
import { klipyGif } from "./messapp/klipy-core";
import { excerpt } from "./messapp/search-core";

const DEBOUNCE_MS = 250;
const MIN_QUERY = 2;

interface Hit {
  id: string;
  room: string;
  from: string;
  at: string;
  text: string;
}

interface MessageHitsProps {
  userId: string;
  query: string;
  /** Absent: every chat. */
  roomId?: string;
  /** Who or which chat a hit belongs to; null leaves the hit out. */
  labelOf: (hit: { room: string; from: string }) => string | null;
  onOpen: (hit: { room: string; id: string }) => void;
}

/** Messages on this device that hold the query. The server cannot search: it never sees the text. */
export function MessageHits({
  userId,
  query,
  roomId,
  labelOf,
  onOpen,
}: Readonly<MessageHitsProps>) {
  const { t } = useTranslation("messapp");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [failed, setFailed] = useState(false);
  const trimmed = query.trim();

  useEffect(() => {
    setFailed(false);
    if (trimmed.length < MIN_QUERY) {
      setHits(null);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const found = await window.electron.chatSearch(
          await chatToken(),
          trimmed,
          roomId
        );
        if (cancelled) return;
        const hidden = new Set(readHidden(userId));
        setHits(
          found.flatMap(({ room, message }) => {
            const text = excerpt(message.text, trimmed);
            if (
              text === null ||
              hidden.has(message.id) ||
              // Its address is not something anyone wrote.
              klipyGif(message.text)
            )
              return [];
            return [
              {
                id: message.id,
                room,
                from: message.fromUser,
                at: new Date(message.at).toISOString(),
                text,
              },
            ];
          })
        );
      } catch (err) {
        logger.error("Failed to search messages", err);
        if (!cancelled) setFailed(true);
      }
    }, DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [userId, trimmed, roomId]);

  if (failed) {
    return (
      <p className="friends__error" role="alert">
        {t("action_failed")}
      </p>
    );
  }
  if (!hits) return null;

  const rows = hits.flatMap((hit) => {
    const label = labelOf(hit);
    return label === null ? [] : [{ ...hit, label }];
  });

  return (
    <section>
      <h3 className="friends__heading">{t("messages")}</h3>
      {rows.length === 0 && (
        <p className="friends__empty">{t("no_messages_found")}</p>
      )}
      <ul className="friends__group">
        {rows.map((hit) => (
          <li key={hit.id} className="friends__row">
            <button
              type="button"
              className="friends__select"
              onClick={() => onOpen(hit)}
            >
              <span className="friends__person">
                <span className="friends__name">{hit.label}</span>
                <span className="friends__status">{hit.text}</span>
              </span>
              <time
                className="friends__when"
                dateTime={hit.at}
                title={new Date(hit.at).toLocaleString()}
              >
                {chatTime(hit.at)}
              </time>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Search inside the open chat. */
export function ChatSearchModal(
  props: Readonly<Omit<MessageHitsProps, "query">>
) {
  const { t } = useTranslation("messapp");
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), []);

  return (
    <div className="friends__chat-search">
      <TextField
        ref={inputRef}
        aria-label={t("search_chat")}
        placeholder={t("search_chat_placeholder")}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <MessageHits {...props} query={query} />
    </div>
  );
}
