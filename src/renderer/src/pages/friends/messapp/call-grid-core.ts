export const TILE_GAP = 8;

const RATIO = 16 / 9;

/** On a phone tiles fill the stage: one or two people get the whole width, more go in pairs. */
export const tallColumns = (count: number) => (count > 2 ? 2 : 1);

/** The biggest 16:9 tiles that all fit in the stage, side by side and in rows. */
export const fitTiles = (count: number, width: number, height: number) => {
  let best = { width: 0, height: 0 };
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const cellWidth = (width - TILE_GAP * (columns - 1)) / columns;
    const cellHeight = (height - TILE_GAP * (rows - 1)) / rows;
    if (cellWidth <= 0 || cellHeight <= 0) continue;
    // Whole pixels, rounded down: a part of one too many would wrap the row.
    const tileWidth = Math.floor(Math.min(cellWidth, cellHeight * RATIO));
    const tileHeight = Math.floor(tileWidth / RATIO);
    if (tileWidth * tileHeight > best.width * best.height) {
      best = { width: tileWidth, height: tileHeight };
    }
  }
  return best;
};
