import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PencilIcon, XIcon } from "@primer/octicons-react";

import { Button } from "@renderer/components";
import { FileTypeIcon } from "./file-type-icon";
import type { PreparedImage } from "./messapp/attachments";
import { fileKind } from "./messapp/file-kinds-core";

interface PendingFileProps {
  file: PreparedImage;
  sending?: boolean;
  removeLabel: string;
  onEdit: (file: File) => void;
  onRemove: () => void;
}

/** The picked file above the composer, until it is sent or removed. */
export function PendingFile({
  file,
  sending = false,
  removeLabel,
  onEdit,
  onRemove,
}: Readonly<PendingFileProps>) {
  const { t } = useTranslation("messapp");
  const [url, setUrl] = useState<string | null>(null);
  const kind = fileKind(file.type, file.name);
  const drawn = kind === "image" || kind === "video";

  useEffect(() => {
    if (!drawn) return;
    const next = URL.createObjectURL(
      new Blob([file.bytes], { type: file.type })
    );
    setUrl(next);
    return () => {
      setUrl(null);
      URL.revokeObjectURL(next);
    };
  }, [file, drawn]);

  // Shown clear: only the sender sees it, to check the pick before sending.
  const preview = () => {
    if (!drawn) {
      return (
        <span className="friends__file-icon">
          <FileTypeIcon type={file.type} name={file.name} size={20} />
        </span>
      );
    }
    if (!url) return <span className="friends__pending-image" />;
    return kind === "video" ? (
      <video
        src={`${url}#t=0.1`}
        className="friends__pending-image"
        muted
        playsInline
        aria-hidden="true"
      />
    ) : (
      <img
        src={url}
        alt=""
        draggable={false}
        className="friends__pending-image"
      />
    );
  };

  return (
    <div className="friends__pending">
      {preview()}
      <span className="friends__name">{file.name}</span>
      {sending && <span className="friends__status">{t("sending")}</span>}
      {drawn && file.type !== "image/gif" && (
        <Button
          theme="outline"
          disabled={sending}
          onClick={() =>
            onEdit(new File([file.bytes], file.name, { type: file.type }))
          }
        >
          <PencilIcon size={16} />
          {t("edit_media")}
        </Button>
      )}
      <Button
        theme="outline"
        aria-label={removeLabel}
        disabled={sending}
        onClick={onRemove}
      >
        <XIcon size={16} />
      </Button>
    </div>
  );
}
