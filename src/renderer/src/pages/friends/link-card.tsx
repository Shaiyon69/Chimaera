import { useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PlayIcon } from "@primer/octicons-react";

import { isWebsite } from "@renderer/device";
import { OpenLinkContext } from "./open-link";
import { useNear } from "./use-chat-file";
import { previewOf } from "./use-link-preview";
import { youtubeId } from "./messapp/link-preview-core";
import type { LinkPreview } from "./messapp/e2ee-lines";

// YouTube plays only inside a page with a web address, which Linux's `tauri://` isn't. The website
// lets no other site into its pages.
const PLAYS_INLINE = location.protocol.startsWith("http") && !isWebsite;

interface LinkCardProps {
  /** From the message's text, never from the preview, so a card can't name another page. */
  link: string;
  preview?: LinkPreview;
  /** Just sent from here with its preview wanted: the site was asked already, so it loads by itself. */
  autoLoad: boolean;
  /** The message is only this link, so the card shows even without a preview. */
  only: boolean;
}

/**
 * What a link leads to. A YouTube video plays in place. A message that came without a preview
 * offers to load one: the site sees the reader only after that tap. A link sent by itself is
 * a plain card with its address instead.
 */
export function LinkCard({
  link,
  preview: sent,
  autoLoad,
  only,
}: Readonly<LinkCardProps>) {
  const { t } = useTranslation("messapp");
  const openLink = useContext(OpenLinkContext);
  const [state, setState] = useState<"idle" | "loading" | "none">("idle");
  const [loaded, setLoaded] = useState<LinkPreview>();
  const preview = sent ?? loaded;
  const [playing, setPlaying] = useState(false);
  const video = youtubeId(link);
  const load = async () => {
    setState("loading");
    const found = await previewOf(link);
    setLoaded(found ?? undefined);
    setState("none");
  };
  const frameRef = useRef<HTMLDivElement>(null);
  const wanted = useNear(frameRef) && autoLoad && !sent;
  useEffect(() => {
    if (wanted) void load();
    // Once per link; `load` is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, link]);

  if (!preview && !video && !only) {
    // The website can only ask YouTube.
    if (isWebsite) return null;
    if (autoLoad) return state === "none" ? null : <div ref={frameRef} />;
    return (
      <button
        type="button"
        className="friends__link friends__show-preview"
        disabled={state !== "idle"}
        onClick={() => void load()}
      >
        {t(
          state === "idle"
            ? "show_preview"
            : state === "loading"
              ? "loading_preview"
              : "no_preview"
        )}
      </button>
    );
  }

  const title =
    preview?.title ||
    (video ? t("youtube_video") : link.replace(/^https?:\/\//i, ""));
  const image = preview?.image && `data:image/jpeg;base64,${preview.image}`;
  const open = () => openLink(link);

  return (
    <div ref={frameRef} className="friends__card">
      {video && playing ? (
        <iframe
          className="friends__card-player"
          src={`https://www.youtube-nocookie.com/embed/${video}?autoplay=1`}
          title={title}
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          // YouTube refuses to play without knowing the page it is on.
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation"
        />
      ) : (
        (image || video) && (
          <button
            type="button"
            className="friends__card-picture"
            aria-label={t(video ? "play_youtube" : "open_in_browser", {
              title,
            })}
            onClick={() => (video && PLAYS_INLINE ? setPlaying(true) : open())}
          >
            {image && <img src={image} alt="" draggable={false} />}
            {video && (
              <span className="friends__card-play">
                <PlayIcon size={24} />
              </span>
            )}
          </button>
        )
      )}
      <button type="button" className="friends__card-text" onClick={open}>
        {(preview || video) && (
          <span className="friends__card-site">{new URL(link).hostname}</span>
        )}
        <strong>{title}</strong>
        {preview?.description && <span>{preview.description}</span>}
      </button>
    </div>
  );
}
