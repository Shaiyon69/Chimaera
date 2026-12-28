/** Head start for each run of sound, so a late piece leaves no gap. */
const LEAD_S = 0.06;
/** Further behind the picture than this, pieces are skipped. */
const MAX_LAG_S = 0.3;

/** When the next piece of sound plays; null to skip it. */
export const nextStart = (next: number, now: number) => {
  if (next < now) return now + LEAD_S;
  return next - now > MAX_LAG_S ? null : next;
};

/** Left and right from interleaved 16-bit little-endian samples. */
export const fromBase64Pcm = (samples: string) => {
  const bytes = Uint8Array.from(atob(samples), (char) => char.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const frames = Math.floor(bytes.length / 4);
  const side = (offset: number) =>
    Float32Array.from(
      { length: frames },
      (_, frame) => view.getInt16(frame * 4 + offset, true) / 32_768
    );
  return [side(0), side(2)] as const;
};
