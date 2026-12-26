export interface LogoBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

// Fainter than this is a glow or leftover noise, not the logo.
const VISIBLE_ALPHA = 24;

/** The part of an RGBA picture that can be seen, in pixels. Null when it is empty. */
export function visibleBox(
  data: Uint8ClampedArray,
  width: number,
  height: number
): LogoBox | null {
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < VISIBLE_ALPHA) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  if (right < 0) return null;
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

/** CSS for a logo this many times as wide as high. CSS has no square root everywhere yet. */
export const logoShape = (ratio: number) => ({
  "--logo-ratio": ratio,
  "--logo-root": Math.sqrt(ratio),
});
