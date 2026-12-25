import type { CatalogueSearchResult } from "@types";

/**
 * Ids of the games that get a big card: the first one, then an acclaimed game after at least
 * `between` small cards, or any game after twice that. Adding games never changes earlier picks.
 */
export function pickWideCards(
  games: CatalogueSearchResult[],
  between: number
): Set<string> {
  const wide = new Set<string>();
  let small = between * 2;
  for (const game of games) {
    if (
      game.libraryImageUrl &&
      small >= (game.acclaimed ? between : between * 2)
    ) {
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
