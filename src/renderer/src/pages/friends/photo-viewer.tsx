import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Download, Droplet, Pencil, X } from "lucide-react";

import { Button } from "@renderer/components";
import { logger } from "@renderer/logger";
import type { MessageAttachment } from "./messapp/attachments";
import { fileKind } from "./messapp/file-kinds-core";
import type { Point } from "./messapp/media-editor-core";
import {
  CLOSE_DRAG_PX,
  TAP_PHOTO_ZOOM,
  WHOLE_PHOTO,
  clampView,
  zoomAt,
} from "./messapp/photo-view-core";
import { type LoadChatFile, useChatFile } from "./use-chat-file";
import "./photo-viewer.scss";

const DOUBLE_TAP_MS = 300;
const TAP_SLOP_PX = 10;

interface PhotoViewerProps {
  attachment: MessageAttachment;
  mine: boolean;
  sender: string;
  load: LoadChatFile;
  /** Absent where files can't be saved. */
  save?: (attachment: MessageAttachment) => Promise<string | null>;
  /** Absent while nothing can be sent. Gets a copy; the sent photo never changes. */
  onEdit?: (file: File) => void;
  /** Blurs it in the chat again. Absent for pictures that never were. */
  onHide?: () => void;
  onClose: () => void;
}

/** A chat photo on the whole screen: pinch, double-tap or scroll to zoom, drag down to close. */
export function PhotoViewer({
  attachment,
  mine,
  sender,
  load,
  save,
  onEdit,
  onHide,
  onClose,
}: Readonly<PhotoViewerProps>) {
  const { t } = useTranslation("messapp");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const pointersRef = useRef(new Map<number, Point>());
  const startRef = useRef<Point>({ x: 0, y: 0 });
  const pinchedRef = useRef(false);
  const lastTapRef = useRef(0);
  const [view, setView] = useState(WHOLE_PHOTO);
  const [pull, setPull] = useState(0);
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { url, failed, retry } = useChatFile(attachment, mine, load, true);
  // Drawing on a GIF would keep only its first frame.
  const still =
    fileKind(attachment.file_type, attachment.file_name) === "image" &&
    !attachment.file_type.endsWith("image/gif");

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    // Android's Back arrives as this key too.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const sizes = () => {
    const screen = {
      width: stageRef.current?.clientWidth ?? 0,
      height: stageRef.current?.clientHeight ?? 0,
    };
    // The element fills the stage, so the photo's own shape says where its edges are.
    const { naturalWidth = 1, naturalHeight = 1 } = imageRef.current ?? {};
    const fit = Math.min(
      screen.width / naturalWidth,
      screen.height / naturalHeight
    );
    return {
      photo: { width: naturalWidth * fit, height: naturalHeight * fit },
      screen,
    };
  };

  const zoomTo = (next: (zoom: number) => number, client: Point) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || !url) return;
    const at = {
      x: client.x - rect.left - rect.width / 2,
      y: client.y - rect.top - rect.height / 2,
    };
    const { photo, screen } = sizes();
    setView((current) =>
      zoomAt(current, next(current.zoom), at, photo, screen)
    );
  };

  const onPointerDown = (event: React.PointerEvent) => {
    const pointers = pointersRef.current;
    if (pointers.size >= 2) return;
    const at = { x: event.clientX, y: event.clientY };
    if (!pointers.size) {
      startRef.current = at;
      pinchedRef.current = false;
    } else {
      pinchedRef.current = true;
      setPull(0);
    }
    pointers.set(event.pointerId, at);
    stageRef.current?.setPointerCapture(event.pointerId);
    setMoving(true);
  };

  const onPointerMove = (event: React.PointerEvent) => {
    const pointers = pointersRef.current;
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const at = { x: event.clientX, y: event.clientY };
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    pointers.set(event.pointerId, at);
    if (other) {
      const spread = (p: Point) =>
        Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
      const by = spread(at) / spread(before);
      zoomTo((zoom) => zoom * by, {
        x: (at.x + other.x) / 2,
        y: (at.y + other.y) / 2,
      });
    } else if (view.zoom > 1) {
      const { photo, screen } = sizes();
      const dx = at.x - before.x;
      const dy = at.y - before.y;
      setView((current) =>
        clampView(
          { ...current, x: current.x + dx, y: current.y + dy },
          photo,
          screen
        )
      );
    } else if (!pinchedRef.current) {
      setPull(at.y - startRef.current.y);
    }
  };

  const onPointerEnd = (event: React.PointerEvent) => {
    if (!pointersRef.current.delete(event.pointerId)) return;
    if (pointersRef.current.size) return;
    setMoving(false);
    setPull(0);
    if (event.type === "pointercancel" || pinchedRef.current) return;
    const at = { x: event.clientX, y: event.clientY };
    const { x, y } = startRef.current;
    if (Math.hypot(at.x - x, at.y - y) > TAP_SLOP_PX) {
      if (view.zoom === 1 && Math.abs(at.y - y) > CLOSE_DRAG_PX) onClose();
      return;
    }
    const now = performance.now();
    const double = now - lastTapRef.current < DOUBLE_TAP_MS;
    lastTapRef.current = double ? 0 : now;
    if (double) zoomTo((zoom) => (zoom > 1 ? 1 : TAP_PHOTO_ZOOM), at);
  };

  const edit = async () => {
    setBusy(true);
    try {
      const blob = await load(attachment, mine);
      if (!blob) throw new Error("The photo is gone");
      onEdit?.(new File([blob], attachment.file_name, { type: blob.type }));
    } catch (err) {
      logger.error("Failed to open a chat photo for editing", err);
      setNotice(t("image_unavailable"));
      setBusy(false);
    }
  };

  return createPortal(
    <dialog
      ref={dialogRef}
      className="photo-viewer"
      aria-label={t("photo_from", { name: sender })}
      // Escape is handled above, once for the keyboard and Android's Back.
      onCancel={(event) => event.preventDefault()}
    >
      <div className="photo-viewer__bar">
        <button
          type="button"
          className="photo-viewer__close"
          aria-label={t("close_photo")}
          title={t("close_photo")}
          onClick={onClose}
        >
          <X size={20} />
        </button>
        <span className="photo-viewer__sender">{sender}</span>
      </div>

      <div
        ref={stageRef}
        className="photo-viewer__stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onWheel={(event) =>
          zoomTo((zoom) => zoom * Math.exp(-event.deltaY / 400), {
            x: event.clientX,
            y: event.clientY,
          })
        }
      >
        {failed ? (
          <div className="photo-viewer__failed" role="alert">
            <p>{t("image_unavailable")}</p>
            <Button
              theme="outline"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={retry}
            >
              {t("retry")}
            </Button>
          </div>
        ) : url ? (
          <img
            ref={imageRef}
            src={url}
            alt={attachment.file_name}
            draggable={false}
            className={moving ? "" : "photo-viewer__image--settling"}
            style={{
              transform: `translate(${view.x}px, ${view.y + pull}px) scale(${view.zoom})`,
              opacity: 1 - Math.min(Math.abs(pull) / 500, 0.5),
            }}
          />
        ) : (
          <p role="status">{t("photo_loading")}</p>
        )}
      </div>

      <p className="photo-viewer__notice" role="status">
        {notice}
      </p>
      <div className="photo-viewer__actions">
        {onEdit && still && (
          <button
            type="button"
            disabled={!url || busy}
            onClick={() => void edit()}
          >
            <Pencil size={20} />
            {t("edit_media")}
          </button>
        )}
        {save && (
          <button
            type="button"
            disabled={!url || busy}
            onClick={() => {
              setBusy(true);
              void save(attachment)
                .then(setNotice)
                .finally(() => setBusy(false));
            }}
          >
            <Download size={20} />
            {t("save_photo")}
          </button>
        )}
        {onHide && (
          <button type="button" onClick={onHide}>
            <Droplet size={20} />
            {t("blur_photo")}
          </button>
        )}
      </div>
    </dialog>,
    document.body
  );
}
