/* Ported from Messapp's `mediaEditor.js`. Positions and sizes are fractions of the
   frame, so the preview and the full-size export come out the same. */

export const MEDIA_ASPECTS = {
  original: null,
  square: 1,
  portrait: 4 / 5,
  landscape: 16 / 9,
} as const;

export type MediaAspect = keyof typeof MEDIA_ASPECTS;

export const TEXT_SIZE = 0.07;
export const BRUSH_WIDTH = 0.012;
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 3;
/** Shorter than this is no clip. */
export const MIN_CLIP_SECONDS = 0.5;

export interface Point {
  x: number;
  y: number;
}

export interface MediaText extends Point {
  text: string;
  color: string;
}

export interface MediaEdits {
  aspect: MediaAspect;
  /** 0, 90, 180 or 270. */
  rotation: number;
  zoom: number;
  /** How far the picture is moved, in frame widths and heights. */
  pan: Point;
  strokes: { color: string; points: Point[] }[];
  texts: MediaText[];
  /** Video only, in seconds; a null end is the end of the file. */
  trimStart: number;
  trimEnd: number | null;
  muted: boolean;
}

export interface Size {
  width: number;
  height: number;
}

export const NO_EDITS: MediaEdits = {
  aspect: "original",
  rotation: 0,
  zoom: 1,
  pan: { x: 0, y: 0 },
  strokes: [],
  texts: [],
  trimStart: 0,
  trimEnd: null,
  muted: false,
};

export const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

const rotated = ({ width, height }: Size, rotation: number): Size =>
  rotation % 180 === 0 ? { width, height } : { width: height, height: width };

export const frameRatio = (edits: MediaEdits, source: Size) => {
  const turned = rotated(source, edits.rotation);
  return MEDIA_ASPECTS[edits.aspect] ?? turned.width / turned.height;
};

/** The largest frame the source fills without being enlarged, up to `maxSide`. */
export const outputSize = (
  edits: MediaEdits,
  source: Size,
  maxSide: number
): Size => {
  const turned = rotated(source, edits.rotation);
  const ratio = frameRatio(edits, source);
  const width = Math.min(turned.width, turned.height * ratio);
  const scale = Math.min(1, maxSide / Math.max(width, width / ratio));
  // Video encoders want even sides.
  const even = (side: number) =>
    Math.max(2, Math.round((side * scale) / 2) * 2);
  return { width: even(width), height: even(width / ratio) };
};

/** Pixels of frame per pixel of source, so that the source always covers the frame. */
const coverScale = (edits: MediaEdits, source: Size, frame: Size) => {
  const turned = rotated(source, edits.rotation);
  return (
    Math.max(frame.width / turned.width, frame.height / turned.height) *
    edits.zoom
  );
};

/** Keeps the picture's edges from entering the frame. */
export const clampPan = (edits: MediaEdits, source: Size): Point => {
  const frame = { width: frameRatio(edits, source), height: 1 };
  const turned = rotated(source, edits.rotation);
  const scale = coverScale(edits, source, frame);
  const spare = (drawn: number, shown: number) =>
    Math.max(0, (drawn * scale - shown) / 2 / shown);
  const x = spare(turned.width, frame.width);
  const y = spare(turned.height, frame.height);
  return { x: clamp(edits.pan.x, -x, x), y: clamp(edits.pan.y, -y, y) };
};

export const isCropped = (edits: MediaEdits) =>
  edits.aspect !== "original" ||
  edits.rotation !== 0 ||
  edits.zoom !== 1 ||
  edits.pan.x !== 0 ||
  edits.pan.y !== 0;

/** True when nothing changed, so the original file is sent as it is. */
export const isUntouched = (edits: MediaEdits, duration = Infinity) =>
  !isCropped(edits) &&
  edits.strokes.length === 0 &&
  edits.texts.length === 0 &&
  !edits.muted &&
  edits.trimStart <= 0.05 &&
  (edits.trimEnd === null || edits.trimEnd >= duration - 0.05);

const drawText = (
  context: CanvasRenderingContext2D,
  { text, color, x, y }: MediaText,
  frame: Size
) => {
  const size = Math.max(8, TEXT_SIZE * Math.min(frame.width, frame.height));
  context.save();
  context.font = `700 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineJoin = "round";
  // An outline of the opposite brightness keeps text readable on any photo.
  context.lineWidth = Math.max(2, size * 0.14);
  context.strokeStyle =
    color === "#000000" ? "rgba(255,255,255,0.85)" : "rgba(0,0,0,0.75)";
  context.fillStyle = color;
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    const top =
      y * frame.height + (index - (lines.length - 1) / 2) * size * 1.15;
    context.strokeText(line, x * frame.width, top);
    context.fillText(line, x * frame.width, top);
  });
  context.restore();
};

export const drawFrame = (
  context: CanvasRenderingContext2D,
  image: CanvasImageSource,
  source: Size,
  edits: MediaEdits,
  frame: Size
) => {
  const scale = coverScale(edits, source, frame);
  const pan = clampPan(edits, source);
  const width = source.width * scale;
  const height = source.height * scale;

  context.save();
  context.fillStyle = "#050506";
  context.fillRect(0, 0, frame.width, frame.height);
  context.translate((0.5 + pan.x) * frame.width, (0.5 + pan.y) * frame.height);
  context.rotate((edits.rotation * Math.PI) / 180);
  context.drawImage(image, -width / 2, -height / 2, width, height);
  context.restore();

  for (const { color, points } of edits.strokes) {
    context.save();
    context.strokeStyle = color;
    context.lineWidth = BRUSH_WIDTH * Math.min(frame.width, frame.height);
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    points.forEach(({ x, y }, index) => {
      if (index === 0) context.moveTo(x * frame.width, y * frame.height);
      else context.lineTo(x * frame.width, y * frame.height);
    });
    context.stroke();
    context.restore();
  }

  for (const text of edits.texts) drawText(context, text, frame);
};
