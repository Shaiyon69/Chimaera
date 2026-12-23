import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  Brush,
  Crop,
  Pause,
  Play,
  RotateCw,
  Scissors,
  Type,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";

import { isMobile } from "@renderer/helpers";
import { logger } from "@renderer/logger";
import { clock } from "./messapp/file-kinds-core";
import {
  MAX_ZOOM,
  MEDIA_ASPECTS,
  MIN_CLIP_SECONDS,
  MIN_ZOOM,
  NO_EDITS,
  TEXT_SIZE,
  clamp,
  clampPan,
  drawFrame,
  frameRatio,
  isCropped,
  isUntouched,
  outputSize,
  type MediaAspect,
  type MediaEdits,
  type Point,
  type Size,
} from "./messapp/media-editor-core";
import {
  MediaError,
  exportImage,
  exportVideo,
  readDuration,
} from "./messapp/media-export";
import "./media-editor.scss";

const PREVIEW_SIDE = 1080;
const DRAG_PX = 4;

const COLORS = [
  { value: "#ffffff", name: "color_white" },
  { value: "#000000", name: "color_black" },
  { value: "#ef4444", name: "color_red" },
  { value: "#facc15", name: "color_yellow" },
  { value: "#22c55e", name: "color_green" },
  { value: "#3b82f6", name: "color_blue" },
];

const ASPECT_LABELS: Record<Exclude<MediaAspect, "original">, string> = {
  square: "1:1",
  portrait: "4:5",
  landscape: "16:9",
};

type Tool = "trim" | "crop" | "draw" | "text";

type Gesture =
  | { type: "move"; from: Point; pan: Point }
  | { type: "pinch"; spread: number; zoom: number }
  | { type: "draw" }
  | { type: "text"; index: number; from: Point; moved: boolean };

interface TextDraft {
  /** Null for a new one. */
  index: number | null;
  text: string;
  color: string;
}

function ColorPicker({
  value,
  onPick,
}: Readonly<{ value: string; onPick: (color: string) => void }>) {
  const { t } = useTranslation("messapp");
  return (
    <div
      className="media-editor__colors"
      role="group"
      aria-label={t("chat_colors")}
    >
      {COLORS.map((color) => (
        <button
          key={color.value}
          type="button"
          className="media-editor__color"
          style={{ backgroundColor: color.value }}
          aria-label={t(color.name)}
          aria-pressed={value === color.value}
          onClick={() => onPick(color.value)}
        />
      ))}
    </div>
  );
}

interface MediaEditorProps {
  file: File;
  onCancel: () => void;
  /** Gets the original file back when nothing was changed. */
  onDone: (file: File) => void;
}

/** Messenger-style full-screen editor: trim, crop, draw on and write over a photo or clip. */
export function MediaEditor({
  file,
  onCancel,
  onDone,
}: Readonly<MediaEditorProps>) {
  const { t } = useTranslation("messapp");
  const isVideo = file.type.startsWith("video/");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  // Every finger down, so a second one can turn a drag into a pinch.
  const pointersRef = useRef(new Map<number, Point>());
  const gestureRef = useRef<Gesture | null>(null);
  const [url, setUrl] = useState<string>();
  const [source, setSource] = useState<Size | null>(null);
  const [duration, setDuration] = useState(0);
  const [edits, setEdits] = useState<MediaEdits>(NO_EDITS);
  const [tool, setTool] = useState<Tool | null>(isVideo ? "trim" : null);
  const [color, setColor] = useState(COLORS[0].value);
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
  const [undoStack, setUndoStack] = useState<("strokes" | "texts")[]>([]);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const exportRef = useRef<AbortController | null>(null);

  const working = progress !== null;
  const trimEnd = edits.trimEnd ?? duration;
  const change = (patch: Partial<MediaEdits>) =>
    setEdits((current) => ({ ...current, ...patch }));

  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);

  useEffect(() => {
    dialogRef.current?.showModal();
    return () => exportRef.current?.abort();
  }, []);

  // The latest of each, for listeners and loops that are set up once.
  const onEscape = useRef(() => {});
  onEscape.current = () => {
    if (textDraft) setTextDraft(null);
    else onCancel();
  };
  useEffect(() => {
    // Android's Back arrives as this key too.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      onEscape.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const preview = source && outputSize(edits, source, PREVIEW_SIDE);
  const draw = useRef(() => {});
  draw.current = () => {
    const image = isVideo ? videoRef.current : imageRef.current;
    const context = canvasRef.current?.getContext("2d", { alpha: false });
    if (image && context && source && preview) {
      drawFrame(context, image, source, edits, preview);
    }
  };

  useEffect(() => {
    if (!isVideo) draw.current();
  }, [isVideo, edits, source]);

  useEffect(() => {
    if (!isVideo) return;
    let frame = requestAnimationFrame(function loop() {
      draw.current();
      frame = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(frame);
  }, [isVideo]);

  const play = () => {
    videoRef.current?.play().catch((err) => {
      // The webview may refuse sound that nobody pressed play for.
      logger.warn("The clip didn't start by itself", err);
      setPaused(true);
    });
  };

  const stagePoint = (event: React.PointerEvent): Point => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0.5, y: 0.5 };
    return {
      x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((event.clientY - rect.top) / rect.height, 0, 1),
    };
  };

  const spread = () => {
    const [a, b] = [...pointersRef.current.values()];
    return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  };

  const withPan = (next: MediaEdits) =>
    source ? { ...next, pan: clampPan(next, source) } : next;

  const setZoom = (zoom: number) =>
    setEdits((current) =>
      withPan({ ...current, zoom: clamp(zoom, MIN_ZOOM, MAX_ZOOM) })
    );

  const onPointerDown = (event: React.PointerEvent) => {
    if (working || pointersRef.current.size >= 2) return;
    const at = { x: event.clientX, y: event.clientY };
    pointersRef.current.set(event.pointerId, at);
    stageRef.current?.setPointerCapture(event.pointerId);

    if (pointersRef.current.size === 2) {
      // The first finger may have started a line already: a pinch is not a drawing.
      if (gestureRef.current?.type === "draw") {
        change({ strokes: edits.strokes.slice(0, -1) });
        setUndoStack((stack) => stack.slice(0, -1));
      }
      gestureRef.current = {
        type: "pinch",
        spread: spread(),
        zoom: edits.zoom,
      };
      return;
    }

    const caption = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-caption]"
    );
    if (caption) {
      gestureRef.current = {
        type: "text",
        index: Number(caption.dataset.caption),
        from: at,
        moved: false,
      };
    } else if (tool === "draw") {
      const point = stagePoint(event);
      // Twice, so a tap leaves a dot.
      change({
        strokes: [...edits.strokes, { color, points: [point, point] }],
      });
      setUndoStack((stack) => [...stack, "strokes"]);
      gestureRef.current = { type: "draw" };
    } else {
      gestureRef.current = { type: "move", from: at, pan: edits.pan };
    }
  };

  const onPointerMove = (event: React.PointerEvent) => {
    const gesture = gestureRef.current;
    if (!gesture || !pointersRef.current.has(event.pointerId)) return;
    const at = { x: event.clientX, y: event.clientY };
    pointersRef.current.set(event.pointerId, at);

    if (gesture.type === "pinch") {
      setZoom((gesture.zoom * spread()) / gesture.spread);
    } else if (gesture.type === "draw") {
      const point = stagePoint(event);
      setEdits((current) => ({
        ...current,
        strokes: current.strokes.map((stroke, index, all) =>
          index === all.length - 1
            ? { ...stroke, points: [...stroke.points, point] }
            : stroke
        ),
      }));
    } else if (gesture.type === "text") {
      gesture.moved ||=
        Math.hypot(at.x - gesture.from.x, at.y - gesture.from.y) > DRAG_PX;
      if (!gesture.moved) return;
      const point = stagePoint(event);
      setEdits((current) => ({
        ...current,
        texts: current.texts.map((item, index) =>
          index === gesture.index ? { ...item, ...point } : item
        ),
      }));
    } else {
      const rect = event.currentTarget.getBoundingClientRect();
      const pan = {
        x: gesture.pan.x + (at.x - gesture.from.x) / rect.width,
        y: gesture.pan.y + (at.y - gesture.from.y) / rect.height,
      };
      setEdits((current) => withPan({ ...current, pan }));
    }
  };

  const editText = (index: number) => {
    const item = edits.texts[index];
    if (item) setTextDraft({ index, text: item.text, color: item.color });
  };

  const onPointerEnd = (event: React.PointerEvent) => {
    if (!pointersRef.current.delete(event.pointerId)) return;
    const gesture = gestureRef.current;
    gestureRef.current = null;
    if (
      gesture?.type === "text" &&
      !gesture.moved &&
      event.type === "pointerup"
    ) {
      editText(gesture.index);
    }
  };

  const commitText = () => {
    if (!textDraft) return;
    const { index, color } = textDraft;
    const text = textDraft.text.trim();
    setTextDraft(null);
    if (index === null) {
      if (!text) return;
      change({ texts: [...edits.texts, { text, color, x: 0.5, y: 0.45 }] });
      setUndoStack((stack) => [...stack, "texts"]);
    } else if (text) {
      change({
        texts: edits.texts.map((item, i) =>
          i === index ? { ...item, text, color } : item
        ),
      });
    } else {
      // Emptied means removed; one undo step goes with it.
      change({ texts: edits.texts.filter((_, i) => i !== index) });
      setUndoStack((stack) => stack.toSpliced(stack.lastIndexOf("texts"), 1));
    }
  };

  const undo = () => {
    const last = undoStack.at(-1);
    if (!last) return;
    setUndoStack(undoStack.slice(0, -1));
    change({ [last]: edits[last].slice(0, -1) });
  };

  const setTrim = (side: "trimStart" | "trimEnd", value: number) => {
    const next =
      side === "trimStart"
        ? Math.max(0, Math.min(value, trimEnd - MIN_CLIP_SECONDS))
        : Math.min(
            duration,
            Math.max(value, edits.trimStart + MIN_CLIP_SECONDS)
          );
    change({ [side]: next });
    // Shows the frame being cut at.
    if (videoRef.current) {
      videoRef.current.currentTime =
        side === "trimStart" ? next : Math.max(edits.trimStart, next - 1);
    }
  };

  const done = async () => {
    setError(null);
    setProgress(0);
    const abort = new AbortController();
    exportRef.current = abort;
    videoRef.current?.pause();
    try {
      if (isVideo) {
        const edited = await exportVideo(
          file,
          edits,
          abort.signal,
          setProgress
        );
        if (!abort.signal.aborted) onDone(edited);
      } else if (imageRef.current) {
        const edited = await exportImage(file, imageRef.current, edits);
        if (!abort.signal.aborted) onDone(edited);
      }
    } catch (err) {
      if (abort.signal.aborted) return;
      logger.error("Failed to save the edited media", err);
      setError(
        t(`editor_error_${err instanceof MediaError ? err.kind : "export"}`)
      );
      setProgress(null);
    }
  };

  const tools: { id: Tool; label: string; Icon: typeof Crop }[] = [
    ...(isVideo
      ? [{ id: "trim" as const, label: "editor_trim", Icon: Scissors }]
      : []),
    { id: "crop", label: "editor_crop", Icon: Crop },
    { id: "draw", label: "editor_draw", Icon: Brush },
    { id: "text", label: "editor_text", Icon: Type },
  ];

  const pickTool = (id: Tool) => {
    if (id === "text") {
      setTool(null);
      setTextDraft({ index: null, text: "", color: COLORS[0].value });
    } else setTool(tool === id ? null : id);
  };

  return createPortal(
    <dialog
      ref={dialogRef}
      className="media-editor"
      aria-label={t(isVideo ? "editor_video" : "editor_photo")}
      // Escape is handled above, once for the keyboard and Android's Back.
      onCancel={(event) => event.preventDefault()}
    >
      <div className="media-editor__bar">
        <button
          type="button"
          className="media-editor__icon"
          aria-label={t("editor_close")}
          title={t("editor_close")}
          onClick={onCancel}
        >
          <X size={20} />
        </button>
        <button
          type="button"
          className="media-editor__icon"
          aria-label={t("editor_undo")}
          title={t("editor_undo")}
          disabled={working || !undoStack.length}
          onClick={undo}
        >
          <Undo2 size={20} />
        </button>
        <button
          type="button"
          className="media-editor__done"
          disabled={working || !source}
          onClick={() => void done()}
        >
          {t(working ? "editor_working" : "editor_done")}
        </button>
      </div>

      <div className="media-editor__area">
        {/* The buttons and the zoom slider below reach the same things by keyboard. */}
        <div
          ref={stageRef}
          className={`media-editor__stage ${tool === "draw" ? "media-editor__stage--draw" : ""}`}
          style={
            {
              "--ratio": source ? frameRatio(edits, source) : 1,
              "--text-size": TEXT_SIZE,
            } as React.CSSProperties
          }
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onWheel={(event) => {
            if (!working) setZoom(edits.zoom - event.deltaY * 0.002);
          }}
        >
          {preview && (
            <canvas
              ref={canvasRef}
              width={preview.width}
              height={preview.height}
            />
          )}
          {/* The canvas draws the words; these are what fingers and Tab find. */}
          {edits.texts.map((item, index) => (
            <button
              // Texts have no identity but their place in the list.
              // eslint-disable-next-line react/no-array-index-key
              key={index}
              type="button"
              className="media-editor__caption"
              data-caption={index}
              style={{ left: `${item.x * 100}%`, top: `${item.y * 100}%` }}
              aria-label={t("editor_caption_button", { text: item.text })}
              disabled={working}
              onClick={(event) => {
                // A pointer's press is handled above, where a drag is told apart.
                if (event.detail === 0) editText(index);
              }}
            >
              {item.text}
            </button>
          ))}
        </div>

        {isVideo ? (
          // A friend's own clip comes without captions.
          // eslint-disable-next-line jsx-a11y/media-has-caption
          <video
            ref={videoRef}
            src={url}
            className="media-editor__source"
            playsInline
            loop
            muted={edits.muted}
            onLoadedMetadata={(event) => {
              const video = event.currentTarget;
              void readDuration(video)
                .catch(() => NaN)
                .then((length) => {
                  // Closed meanwhile.
                  if (!video.isConnected) return;
                  if (!video.videoWidth || !Number.isFinite(length)) {
                    setError(t("editor_error_decode"));
                    return;
                  }
                  setSource({
                    width: video.videoWidth,
                    height: video.videoHeight,
                  });
                  setDuration(length);
                  play();
                });
            }}
            onPlay={() => setPaused(false)}
            onPause={() => setPaused(true)}
            onTimeUpdate={(event) => {
              const video = event.currentTarget;
              // Loops inside the kept part, so what plays is what is sent.
              if (
                !video.paused &&
                (video.currentTime >= trimEnd ||
                  video.currentTime < edits.trimStart - 0.25)
              ) {
                video.currentTime = edits.trimStart;
              }
            }}
            onError={() => setError(t("editor_error_decode"))}
          />
        ) : (
          url && (
            <img
              ref={imageRef}
              src={url}
              alt=""
              className="media-editor__source"
              onLoad={(event) =>
                setSource({
                  width: event.currentTarget.naturalWidth,
                  height: event.currentTarget.naturalHeight,
                })
              }
              onError={() => setError(t("editor_error_decode"))}
            />
          )
        )}
      </div>

      <div className="media-editor__panel">
        {!working && tool === "crop" && (
          <>
            <div
              className="media-editor__options"
              role="group"
              aria-label={t("editor_crop")}
            >
              {(Object.keys(MEDIA_ASPECTS) as MediaAspect[]).map((aspect) => (
                <button
                  key={aspect}
                  type="button"
                  className="media-editor__chip"
                  aria-pressed={edits.aspect === aspect}
                  onClick={() =>
                    setEdits((current) => withPan({ ...current, aspect }))
                  }
                >
                  {aspect === "original"
                    ? t("editor_original")
                    : ASPECT_LABELS[aspect]}
                </button>
              ))}
              <button
                type="button"
                className="media-editor__icon"
                aria-label={t("editor_rotate")}
                title={t("editor_rotate")}
                onClick={() =>
                  setEdits((current) =>
                    withPan({
                      ...current,
                      rotation: (current.rotation + 90) % 360,
                    })
                  )
                }
              >
                <RotateCw size={18} />
              </button>
              <button
                type="button"
                className="media-editor__chip"
                disabled={!isCropped(edits)}
                onClick={() =>
                  change({
                    aspect: NO_EDITS.aspect,
                    rotation: 0,
                    zoom: 1,
                    pan: NO_EDITS.pan,
                  })
                }
              >
                {t("editor_reset")}
              </button>
            </div>
            <input
              type="range"
              className="media-editor__zoom"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.05}
              value={edits.zoom}
              aria-label={t("editor_zoom")}
              onChange={(event) => setZoom(Number(event.target.value))}
            />
          </>
        )}

        {!working && tool === "draw" && (
          <ColorPicker value={color} onPick={setColor} />
        )}

        {!working && tool === "trim" && duration > 0 && (
          <div>
            <div className="media-editor__trim">
              <span
                className="media-editor__kept"
                style={{
                  left: `${(edits.trimStart / duration) * 100}%`,
                  right: `${100 - (trimEnd / duration) * 100}%`,
                }}
              />
              {(["trimStart", "trimEnd"] as const).map((side) => {
                const value = side === "trimStart" ? edits.trimStart : trimEnd;
                return (
                  <input
                    key={side}
                    type="range"
                    min={0}
                    max={duration}
                    step={0.1}
                    value={value}
                    aria-label={t(
                      side === "trimStart"
                        ? "editor_trim_start"
                        : "editor_trim_end"
                    )}
                    aria-valuetext={clock(value)}
                    onChange={(event) =>
                      setTrim(side, Number(event.target.value))
                    }
                  />
                );
              })}
            </div>
            <div className="media-editor__times">
              <span>{clock(edits.trimStart)}</span>
              <strong>
                {t("editor_keeping", {
                  time: clock(Math.round(trimEnd - edits.trimStart)),
                })}
              </strong>
              <span>{clock(trimEnd)}</span>
            </div>
          </div>
        )}

        {error && (
          <p className="media-editor__error" role="alert">
            {error}
          </p>
        )}
        {working && isVideo && !isUntouched(edits, duration) && (
          <progress
            className="media-editor__progress"
            value={progress}
            aria-label={t("editor_progress")}
          />
        )}

        <div className="media-editor__tools">
          {tools.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              className="media-editor__tool"
              aria-pressed={tool === id}
              disabled={working || !source}
              onClick={() => pickTool(id)}
            >
              <Icon size={20} />
              {t(label)}
            </button>
          ))}
          {isVideo && (
            <>
              <button
                type="button"
                className="media-editor__tool"
                disabled={working || !source}
                onClick={() => change({ muted: !edits.muted })}
              >
                {edits.muted ? <VolumeX size={20} /> : <Volume2 size={20} />}
                {t(edits.muted ? "editor_sound_off" : "editor_sound_on")}
              </button>
              <button
                type="button"
                className="media-editor__tool"
                disabled={working || !source}
                onClick={() => (paused ? play() : videoRef.current?.pause())}
              >
                {paused ? <Play size={20} /> : <Pause size={20} />}
                {t(paused ? "editor_play" : "editor_pause")}
              </button>
            </>
          )}
        </div>
      </div>

      {textDraft && (
        <div className="media-editor__writing">
          <button
            type="button"
            className="media-editor__done"
            onClick={commitText}
          >
            {t("editor_done")}
          </button>
          <textarea
            // The person just asked to type here.
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
            rows={3}
            maxLength={200}
            value={textDraft.text}
            aria-label={t("editor_caption")}
            placeholder={t("editor_caption_placeholder")}
            style={{ color: textDraft.color }}
            onChange={(event) =>
              setTextDraft({ ...textDraft, text: event.target.value })
            }
            onKeyDown={(event) => {
              // A phone has no Shift+Enter, so its Enter breaks the line and Done finishes.
              if (
                !isMobile &&
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                commitText();
              }
            }}
          />
          <ColorPicker
            value={textDraft.color}
            onPick={(value) => setTextDraft({ ...textDraft, color: value })}
          />
        </div>
      )}
    </dialog>,
    document.body
  );
}
