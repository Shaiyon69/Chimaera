export const fromBase64 = (data: string) =>
  Uint8Array.from(atob(data), (char) => char.charCodeAt(0));

const hex = (byte: number) => byte.toString(16).padStart(2, "0");

/** The codec name of an H.264 picture, from the format header (SPS) at its start. */
export const h264Codec = (picture: Uint8Array) => {
  for (let at = 0; at + 6 < picture.length; at++) {
    const starts =
      picture[at] === 0 && picture[at + 1] === 0 && picture[at + 2] === 1;
    if (starts && (picture[at + 3] & 0x1f) === 7) {
      return `avc1.${[...picture.subarray(at + 4, at + 7)].map(hex).join("")}`;
    }
  }
  return null;
};
