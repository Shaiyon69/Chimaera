import { useEffect, useState } from "react";

import { logger } from "@renderer/logger";
import type { LinkPreview } from "./messapp/e2ee-lines";
import { firstLink } from "./messapp/link-preview-core";

const TYPING_PAUSE_MS = 600;
const MAX_REMEMBERED = 30;

const asked = new Map<string, Promise<LinkPreview | null>>();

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
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    setPreview(null);
    if (!link) {
      setDismissed(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const found = await previewOf(link);
      if (!cancelled) setPreview(found);
    }, TYPING_PAUSE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [link]);

  const wanted = link !== null && link !== dismissed;
  return {
    /** The link whose preview goes out with the message. */
    link: wanted ? link : null,
    preview: wanted ? preview : null,
    dismiss: () => setDismissed(link),
  };
}
