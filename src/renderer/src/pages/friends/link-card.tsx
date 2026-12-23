import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PlayIcon } from "@primer/octicons-react";

import { previewOf } from "./use-link-preview";
import { youtubeId } from "./messapp/link-preview-core";
import type { LinkPreview } from "./messapp/e2ee-lines";

// YouTube plays only inside a page with a web address, which Linux's `tauri://` isn't.
const PLAYS_INLINE = location.protocol.startsWith("http");

interface LinkCardProps {
  /** From the message's text, never from the preview, so a card can't name another page. */
  link: string;
  preview?: LinkPreview;
}

/**
 * What a link leads to. A YouTube video plays in place. A message that came without a preview
 * offers to load one: the site sees the reader only after that tap.
 */
export function LinkCard({ link, preview: sent }: Readonly<LinkCardProps>) {
  const { t } = useTranslation("messapp");
  const [state, setState] = useState<"idle" | "loading" | "none">("idle");
  const [loaded, setLoaded] = useState<LinkPreview>();
  const preview = sent ?? loaded;
  const [playing, setPlaying] = useState(false);
  const video = youtubeId(link);
  if (!preview && !video) {
    const load = async () => {
      setState("loading");
      const found = await previewOf(link);
      setLoaded(found ?? undefined);
      setState("none");
    };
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

  const title = preview?.title || t("youtube_video");
  const image = preview?.image && `data:image/jpeg;base64,${preview.image}`;
  const open = () => void window.electron.openExternal(link);

  return (
    <div className="friends__card">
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
        <span className="friends__card-site">{new URL(link).hostname}</span>
        <strong>{title}</strong>
        {preview?.description && <span>{preview.description}</span>}
      </button>
    </div>
  );
}
