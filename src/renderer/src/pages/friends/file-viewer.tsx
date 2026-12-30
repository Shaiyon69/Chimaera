import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { DownloadIcon } from "@primer/octicons-react";

import { Button, Modal } from "@renderer/components";
import { logger } from "@renderer/logger";
import { formatBytes } from "@shared";
import type { MessageAttachment } from "./messapp/attachments";
import { viewKind } from "./messapp/file-kinds-core";
import { FilePercent } from "./file-percent";
import { FileTypeIcon } from "./file-type-icon";
import { type LoadChatFile, useChatFile } from "./use-chat-file";

const MAX_TEXT_BYTES = 512 * 1024;

interface FileViewerProps {
  attachment: MessageAttachment;
  mine: boolean;
  load: LoadChatFile;
  save: (attachment: MessageAttachment) => Promise<unknown>;
  onClose: () => void;
}

/** Shows a file's text or sound; anything else gets its details. Always offers the download. */
export function FileViewer({
  attachment,
  mine,
  load,
  save,
  onClose,
}: Readonly<FileViewerProps>) {
  const { t } = useTranslation("messapp");
  const [text, setText] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const kind = viewKind(attachment.file_type, attachment.file_name);
  const tooLong = kind === "text" && attachment.file_size > MAX_TEXT_BYTES;
  const { url, failed, retry } = useChatFile(
    attachment,
    mine,
    load,
    kind !== "none" && !tooLong
  );

  useEffect(() => {
    if (kind !== "text" || !url) return;
    let cancelled = false;
    fetch(url)
      .then((response) => response.text())
      .then((content) => {
        if (!cancelled) setText(content);
      })
      .catch((err) => logger.error("Failed to read chat file", err));
    return () => {
      cancelled = true;
    };
  }, [kind, url]);

  const body = () => {
    if (failed) {
      return (
        <div className="friends__retry" role="alert">
          <p className="friends__empty">{t("file_unavailable")}</p>
          <Button theme="outline" onClick={retry}>
            {t("retry")}
          </Button>
        </div>
      );
    }
    if (kind === "none" || tooLong) {
      return (
        <div className="friends__viewer-none">
          <FileTypeIcon
            type={attachment.file_type}
            name={attachment.file_name}
            size={40}
          />
          <p>{t(tooLong ? "file_too_long" : "file_no_preview")}</p>
        </div>
      );
    }
    if (kind === "audio" && url) {
      // A friend's own file comes without captions.
      // eslint-disable-next-line jsx-a11y/media-has-caption
      return <audio src={url} controls autoPlay />;
    }
    if (text !== null) {
      // Focusable so the arrow keys can scroll it.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      return <pre tabIndex={0}>{text}</pre>;
    }
    return (
      <p>
        <span role="status">{t("file_loading")}</span>
        <FilePercent size={attachment.file_size} />
      </p>
    );
  };

  return (
    <Modal
      visible
      large={kind === "text"}
      title={attachment.file_name}
      description={formatBytes(attachment.file_size)}
      onClose={onClose}
    >
      <div className="friends__viewer">
        {body()}
        <Button
          disabled={saving}
          onClick={() => {
            setSaving(true);
            void save(attachment).finally(() => setSaving(false));
          }}
        >
          <DownloadIcon size={16} />
          {t("download")}
          {saving && <FilePercent size={attachment.file_size} />}
        </Button>
      </div>
    </Modal>
  );
}
