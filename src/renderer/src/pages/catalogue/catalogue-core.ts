import type { CatalogueSearchResult } from "@types";

/** Small cards between two wide ones: two full rows, so a wide card stays special. */
const SMALL_BETWEEN_WIDE = 4;

/** Ids of the acclaimed games that get a full-width card. Adding games never changes earlier picks. */
export function pickWideCards(games: CatalogueSearchResult[]): Set<string> {
  const wide = new Set<string>();
  let small = SMALL_BETWEEN_WIDE;
  for (const game of games) {
    if (game.acclaimed && game.libraryImageUrl && small >= SMALL_BETWEEN_WIDE) {
      wide.add(game.id);
      small = 0;
    } else {
      small++;
    }
  }
  return wide;
}

/** Steam's order can shift between two pages, so a game may come back twice. */
export function appendGames(
  shown: CatalogueSearchResult[],
  next: CatalogueSearchResult[]
): CatalogueSearchResult[] {
  const ids = new Set(shown.map((game) => game.id));
  return [...shown, ...next.filter((game) => !ids.has(game.id))];
}
