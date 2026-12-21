import { useEffect, useState, type SyntheticEvent } from "react";
import { pickAccent } from "@renderer/pages/game-details/hero-accent";

const accents = new Map<string, Promise<string | null>>();

/** Loads the art small; the GPU downscale is far cheaper than reading it at full size. */
const readAccent = (url: string) =>
  new Promise<string | null>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return reject(new Error("no 2d context"));
        context.drawImage(img, 0, 0, size, size);
        resolve(pickAccent(context.getImageData(0, 0, size, size).data));
      } catch (error) {
        reject(error);
      }
    };
    img.onerror = () => reject(new Error("art failed to load"));
    img.src = url;
  });

/** The art's vivid hue, or null for grey or unreadable art, which keeps the default colours. */
const artAccent = (url: string) => {
  let accent = accents.get(url);
  if (!accent) {
    accent = readAccent(url).catch(() => {
      accents.delete(url);
      return null;
    });
    accents.set(url, accent);
  }
  return accent;
};

export function useArtAccent(url: string | null | undefined) {
  const [accent, setAccent] = useState<string | null>(null);
  useEffect(() => {
    setAccent(null);
    if (!url) return;
    let live = true;
    void artAccent(url).then((color) => {
      if (live) setAccent(color);
    });
    return () => {
      live = false;
    };
  }, [url]);
  return accent;
}

/**
 * `onLoad` for a game picture: sets `--art-accent` on the nearest `data-art-tint`
 * parent, whose labels read it. Written to the DOM so long lists do not re-render.
 */
export const tintFromArt = ({
  currentTarget: img,
}: SyntheticEvent<HTMLImageElement>) => {
  const host = img.closest<HTMLElement>("[data-art-tint]");
  if (!host) return;
  const src = img.src;
  void artAccent(src).then((accent) => {
    // The picture may have changed or left the page meanwhile.
    if (img.src !== src || !img.isConnected) return;
    if (accent) host.style.setProperty("--art-accent", accent);
    else host.style.removeProperty("--art-accent");
  });
};
