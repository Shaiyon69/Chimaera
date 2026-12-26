import { useState, type CSSProperties, type SyntheticEvent } from "react";
import cn from "classnames";
import { logger } from "@renderer/logger";
import { GameArt, type GameArtProps } from "./game-art";
import { logoShape, visibleBox } from "./logo-box-core";
import "./logo-art.scss";

/** Pixels across to read the logo at: enough to find its edges. */
const READ_WIDTH = 320;
/** Around the found edges, for what the smaller copy blurred away. */
const MARGIN = 1;
/** Wider than this for its height, a logo is unreadable in a narrow column. */
const LONG_RATIO = 4;

type LogoStyle = CSSProperties & ReturnType<typeof logoShape>;

/** The logo's place in its picture as CSS, or none when there is nothing to cut off. */
const readBox = async (src: string): Promise<LogoStyle> => {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = src;
  await img.decode();
  const width = READ_WIDTH;
  const height = Math.max(
    1,
    Math.round((width * img.naturalHeight) / img.naturalWidth)
  );
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("no 2d context");
  context.drawImage(img, 0, 0, width, height);
  const box = visibleBox(
    context.getImageData(0, 0, width, height).data,
    width,
    height
  ) ?? { left: 0, top: 0, width, height };
  const left = Math.max(0, box.left - MARGIN);
  const top = Math.max(0, box.top - MARGIN);
  const shownWidth = Math.min(width, box.left + box.width + MARGIN) - left;
  const shownHeight = Math.min(height, box.top + box.height + MARGIN) - top;
  return {
    ...logoShape(shownWidth / shownHeight),
    "--logo-scale": `${(100 * width) / shownWidth}%`,
    "--logo-left": `${(-100 * left) / shownWidth}%`,
    "--logo-top": `${(-100 * top) / shownHeight}%`,
  } as LogoStyle;
};

/**
 * A game's logo without the transparent padding many files have, which made thin logos tiny.
 * Every shape gets the same area, a square of `--logo-size`, unless `--logo-max-width` or
 * `--logo-max-height` stops it: with only those two, a square logo was tiny beside a long one.
 */
export function LogoArt({
  className,
  ...art
}: Readonly<Omit<GameArtProps, "onLoad" | "size">>) {
  const [box, setBox] = useState<LogoStyle>();

  const measure = ({
    currentTarget: img,
  }: SyntheticEvent<HTMLImageElement>) => {
    const { src, naturalWidth, naturalHeight } = img;
    void readBox(src)
      .catch((error) => {
        logger.warn("Could not read a logo's edges", error);
        // An SVG without a size has no ratio of its own.
        const ratio = naturalWidth / naturalHeight || 2;
        return logoShape(ratio);
      })
      .then((style) => {
        // The picture may have changed or left the page meanwhile.
        if (img.isConnected && img.src === src) setBox(style);
      });
  };

  return (
    <span
      className={cn(
        "logo-art",
        {
          "logo-art--ready": box,
          "logo-art--long": box && box["--logo-ratio"] > LONG_RATIO,
        },
        className
      )}
      style={box}
    >
      <GameArt {...art} onLoad={measure} />
    </span>
  );
}
