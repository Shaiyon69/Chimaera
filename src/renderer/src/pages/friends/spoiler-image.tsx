import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ImageIcon } from "@primer/octicons-react";
import { Droplet } from "lucide-react";

import { Button } from "@renderer/components";
import type { MessageAttachment } from "./messapp/attachments";
import { isBlurred } from "./messapp/file-kinds-core";
import { type LoadChatFile, useChatFile, useNear } from "./use-chat-file";

interface SpoilerImageProps {
  attachment: MessageAttachment;
  mine: boolean;
  /** Who sent it, so the reveal control says which image it opens. */
  sender: string;
  load: LoadChatFile;
  /** Opens it on the whole screen. `hide` blurs it here again. */
  onOpen: (hide?: () => void) => void;
}

/**
 * A chat image that stays blurred until clicked; the next click opens it, and the corner
 * button blurs it again. GIFs and stickers just show.
 */
export function SpoilerImage({
  attachment,
  mine,
  sender,
  load,
  onOpen,
}: Readonly<SpoilerImageProps>) {
  const { t } = useTranslation("messapp");
  const frameRef = useRef<HTMLDivElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  const blurred = isBlurred(attachment.file_type, attachment.file_name);
  const [revealed, setRevealed] = useState(!blurred);
  const near = useNear(frameRef, "1000px");
  const { url, failed, retry } = useChatFile(attachment, mine, load, near);

  if (failed) {
    return (
      <div className="friends__retry" role="alert">
        <p className="friends__empty">{t("image_unavailable")}</p>
        <Button theme="outline" onClick={retry}>
          {t("retry")}
        </Button>
      </div>
    );
  }

  if (!url) {
    return (
      <div
        ref={frameRef}
        className="friends__spoiler friends__spoiler--loading"
        aria-busy="true"
      />
    );
  }

  return (
    <div className="friends__spoiler">
      {/* One button for both states, so keyboard focus survives the reveal. */}
      <button
        ref={openRef}
        type="button"
        className="friends__spoiler-open"
        aria-label={t(revealed ? "open_photo_named" : "view_photo_named", {
          name: sender,
        })}
        onClick={() => {
          if (!revealed) setRevealed(true);
          else onOpen(blurred ? () => setRevealed(false) : undefined);
        }}
      >
        <img
          src={url}
          // The button says what this is.
          alt=""
          draggable={false}
          className={`friends__spoiler-image ${revealed ? "" : "friends__spoiler-image--hidden"}`}
        />
        {!revealed && (
          <span className="friends__spoiler-pill">
            <ImageIcon size={16} />
            {t("view_photo")}
          </span>
        )}
      </button>
      {blurred && revealed && (
        <button
          type="button"
          className="friends__spoiler-blur"
          aria-label={t("blur_photo")}
          title={t("blur_photo")}
          onClick={() => {
            setRevealed(false);
            // This button goes away, so the focus moves to the one that stays.
            openRef.current?.focus({ preventScroll: true });
          }}
        >
          <Droplet size={18} />
        </button>
      )}
    </div>
  );
}
