import { useState, type ReactEventHandler, type ReactNode } from "react";
import { resolveImageSource } from "@renderer/pages/library/library-game-card";

export interface GameArtProps {
  /** Best first. Empty entries are skipped: custom games store "" for missing art. */
  sources: (string | null | undefined)[];
  /** Short side in CSS pixels to scale the picture down to. */
  size?: number;
  alt?: string;
  className?: string;
  loading?: "lazy" | "eager";
  onLoad?: ReactEventHandler<HTMLImageElement>;
  /** Shown when there is no art, or every source fails to load. */
  fallback?: ReactNode;
}

/** A game picture that steps to the next source when one is missing or dead. */
export function GameArt({
  sources,
  size,
  alt = "",
  className,
  loading,
  onLoad,
  fallback = null,
}: Readonly<GameArtProps>) {
  const [failed, setFailed] = useState<string[]>([]);
  const src = sources
    .map((url) => resolveImageSource(url, size))
    .find((url) => url && !failed.includes(url));

  if (!src) return <>{fallback}</>;
  return (
    <img
      src={src}
      alt={alt}
      className={className}
      loading={loading}
      decoding="async"
      onLoad={onLoad}
      onError={() => setFailed((urls) => [...urls, src])}
    />
  );
}
