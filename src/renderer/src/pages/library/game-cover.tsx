import { useState } from "react";
import type { LibraryGame } from "@types";
import { resolveImageSource } from "./library-game-card";

/** Cover with the library grid's fallback order; the title shows only when every image fails. */
export function GameCover({
  game,
  fallbackClassName,
}: Readonly<{ game: LibraryGame; fallbackClassName: string }>) {
  const sources = [
    game.customCoverImageUrl,
    game.coverImageUrl,
    game.libraryImageUrl,
    game.iconUrl,
  ]
    .map(resolveImageSource)
    .filter((src, i, all) => src && all.indexOf(src) === i);
  const [index, setIndex] = useState(0);
  if (index >= sources.length)
    return <span className={fallbackClassName}>{game.title}</span>;
  return (
    <img
      src={sources[index]}
      alt={game.title}
      loading="lazy"
      onError={() => setIndex((i) => i + 1)}
    />
  );
}
