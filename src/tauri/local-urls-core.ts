// `local:<path>` at the start of a value or inside a CSS url(...); stops at the
// quote or paren that closes the url. Skips `local://localhost/`, the converted form
// on Linux and macOS, so reading a src back and setting it again keeps it intact.
const LOCAL_URL = /(^|url\(\s*["']?)local:(?!\/\/localhost\/)([^"')]+)/g;

/** Rewrites every `local:<path>` URL in an attribute or CSS value with `convert`. */
export const rewriteLocalUrls = (
  value: string,
  convert: (path: string) => string
) => {
  if (!value.includes("local:")) return value;
  const convertPath = (rawPath: string) => {
    // Callers often encodeURI the path for CSS; Electron's handler decodes it too.
    try {
      return convert(decodeURI(rawPath));
    } catch {
      // Not encoded: a literal % in the file name.
      return convert(rawPath);
    }
  };
  // A plain URL is one path to its end: quotes and parens in it belong to the file name.
  if (value.startsWith("local:") && !value.startsWith("local://localhost/")) {
    return convertPath(value.slice("local:".length));
  }
  return value.replace(
    LOCAL_URL,
    (_, prefix: string, rawPath: string) => prefix + convertPath(rawPath)
  );
};
