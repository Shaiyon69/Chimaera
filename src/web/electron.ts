// The website's version of each window.electron channel its pages use. One export per channel, with
// the name it has in src/preload/index.ts. `yarn web:build` fails when a page uses one that is not
// here (scripts/web-parity.mjs).

type Electron = typeof window.electron;

export const platform = "web";

export const openExternal: Electron["openExternal"] = async (url) => {
  window.open(url, "_blank", "noopener,noreferrer");
};

// shortcut: a browser may refuse a copy that waited for the server first, when Safari does so
export const clipboard: Pick<Electron["clipboard"], "writeText"> = {
  writeText: (text) => navigator.clipboard.writeText(text),
};
