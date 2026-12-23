import { type Point, type Size, clamp } from "./media-editor-core.js";

/** How far a photo is zoomed in, and moved from the middle, in pixels. */
export interface PhotoView extends Point {
  zoom: number;
}

export const MAX_PHOTO_ZOOM = 6;
export const TAP_PHOTO_ZOOM = 2.5;
/** Dragging an unzoomed photo this far up or down closes it. */
export const CLOSE_DRAG_PX = 110;
export const WHOLE_PHOTO: PhotoView = { zoom: 1, x: 0, y: 0 };

/** Keeps the photo's edges from coming inside the screen's, or centers it where it is smaller. */
export const clampView = (
  view: PhotoView,
  photo: Size,
  screen: Size
): PhotoView => {
  const zoom = clamp(view.zoom, 1, MAX_PHOTO_ZOOM);
  const x = Math.max(0, (photo.width * zoom - screen.width) / 2);
  const y = Math.max(0, (photo.height * zoom - screen.height) / 2);
  return { zoom, x: clamp(view.x, -x, x), y: clamp(view.y, -y, y) };
};

/** Zooms so that what is under `at` (measured from the middle of the screen) stays there. */
export const zoomAt = (
  view: PhotoView,
  zoom: number,
  at: Point,
  photo: Size,
  screen: Size
): PhotoView => {
  const next = clamp(zoom, 1, MAX_PHOTO_ZOOM);
  const by = next / view.zoom;
  return clampView(
    {
      zoom: next,
      x: at.x - (at.x - view.x) * by,
      y: at.y - (at.y - view.y) * by,
    },
    photo,
    screen
  );
};
