export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

/** How far a flick carries on after the release, in ms at its last speed. */
const GLIDE_MS = 160;

interface Point {
  x: number;
  y: number;
}

/** The corner of the window a box is let go at: the nearest one, or the one it is flicked to. */
export const cornerAt = (
  center: Point,
  /** In pixels per ms. */
  speed: Point,
  room: { width: number; height: number }
): Corner => {
  const x = center.x + speed.x * GLIDE_MS;
  const y = center.y + speed.y * GLIDE_MS;
  return `${y < room.height / 2 ? "top" : "bottom"}-${x < room.width / 2 ? "left" : "right"}`;
};

/** The corner an arrow key moves the box to; null for other keys. */
export const cornerFor = (key: string, corner: Corner): Corner | null => {
  const [y, x] = corner.split("-") as ["top" | "bottom", "left" | "right"];
  if (key === "ArrowUp") return `top-${x}`;
  if (key === "ArrowDown") return `bottom-${x}`;
  if (key === "ArrowLeft") return `${y}-left`;
  if (key === "ArrowRight") return `${y}-right`;
  return null;
};
