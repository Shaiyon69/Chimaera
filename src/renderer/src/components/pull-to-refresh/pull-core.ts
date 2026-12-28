/** How far the indicator is pulled down before letting go refreshes. */
export const PULL_REFRESH_PX = 56;
const PULL_MAX_PX = 88;

/** Mostly downward: up is a scroll, sideways belongs to a strip or a swipe. */
export const isPull = (dx: number, dy: number) => dy > Math.abs(dx);

/** The indicator follows at half the finger's speed, up to a limit. */
export const pullOffset = (dy: number) =>
  Math.min(Math.max(dy / 2, 0), PULL_MAX_PX);
