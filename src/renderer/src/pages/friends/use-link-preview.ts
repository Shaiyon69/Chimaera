import { useEffect, useRef, useState } from "react";

import { logger } from "@renderer/logger";
import type { LinkPreview } from "./messapp/e2ee-lines";
import { firstLink } from "./messapp/link-preview-core";

const TYPING_PAUSE_MS = 600;
const MAX_REMEMBERED = 30;

const asked = new Map<string, Promise<LinkPreview | null>>();

/** Messages sent from here in this run whose preview was not dismissed. */
export const previewWanted = new Set<string>();

/** The page's preview, or null. One request per link. */
export const previewOf = (link: string): Promise<LinkPreview | null> => {
  const known = asked.get(link);
  if (known) return known;
  const next = window.electron.chatLinkPreview(link).catch((err) => {
    logger.warn("No preview for a link", err);
    asked.delete(link);
    return null;
  });
  if (asked.size >= MAX_REMEMBERED) asked.clear();
  asked.set(link, next);
  return next;
};

/** The preview for the first link being typed, until it is dismissed. */
export function useLinkPreview(text: string, enabled: boolean) {
  const link = enabled ? firstLink(text) : null;
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const lengthRef = useRef(0);

  useEffect(() => {
    setPreview(null);
    setLoading(false);
    if (!link) {
      setDismissed(null);
      return;
    }
    let cancelled = false;
    // A pasted link is whole at once, so it needs no pause.
    const pasted = text.length - lengthRef.current > 1;
    const timer = setTimeout(
      async () => {
        setLoading(true);
        const found = await previewOf(link);
        if (cancelled) return;
        setPreview(found);
        setLoading(false);
      },
      pasted ? 0 : TYPING_PAUSE_MS
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // Only another link asks again, not every key typed after it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link]);

  // After the effect above, which compares with the length before this change.
  useEffect(() => {
    lengthRef.current = text.length;
  }, [text]);

  const wanted = link !== null && link !== dismissed;
  return {
    /** The link whose preview goes out with the message. */
    link: wanted ? link : null,
    preview: wanted ? preview : null,
    loading: wanted && loading,
    dismiss: () => setDismissed(link),
  };
}
