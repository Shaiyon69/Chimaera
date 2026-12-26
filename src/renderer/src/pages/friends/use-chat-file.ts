import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { logger } from "@renderer/logger";
import type { MessageAttachment } from "./messapp/attachments";

/** Must be stable between renders, or the file is loaded again each time. */
export type LoadChatFile = (
  attachment: MessageAttachment,
  mine: boolean
) => Promise<Blob | null>;

/** True from the moment the element is `margin` away from scrolling into view. */
export function useNear(ref: RefObject<HTMLElement | null>, margin = "200px") {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || near) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setNear(true);
      },
      // A margin counts only around the box that scrolls, not around the window.
      {
        root: element.closest(".friends__messages, .overlay__messages"),
        rootMargin: margin,
      }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, near, margin]);
  return near;
}

/** Loads the file once `wanted`, and frees its object URL when the message goes. */
export function useChatFile(
  attachment: MessageAttachment,
  mine: boolean,
  load: LoadChatFile,
  wanted: boolean
) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Every sync builds new attachment objects; only the id says it is another file.
  const attachmentRef = useRef(attachment);
  attachmentRef.current = attachment;

  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    setUrl(null);
    setFailed(false);

    load(attachmentRef.current, mine)
      .then((blob) => {
        if (cancelled) return;
        if (!blob) {
          setFailed(true);
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((err) => {
        logger.error("Failed to load chat file", err);
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [load, attachment.id, mine, wanted, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { url, failed, loading: wanted && !url && !failed, retry };
}
