/**
 * Cheap "could this text hold markdown?" test, so plain prose skips the remark
 * parse and its lazy chunk. Over-eager on purpose: a false positive only runs
 * the markdown path. Same pattern as MessApp's `markdownText.js`.
 */
const MARKDOWN_HINT = /[\\`*_~[\]()<>{#|!&@=+-]|\d+[.)]\s|https?:\/\/|www\./;

export const hasMarkdown = (text: string) => MARKDOWN_HINT.test(text);

/** Only http(s) links may open; `javascript:`, `file:` and the rest are dropped. */
export const safeHttpUrl = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.href
      : null;
  } catch {
    return null;
  }
};

/** `language-ts` class from a fenced code block, to the bare language name. */
export const codeLanguage = (className: unknown): string | null => {
  const names = Array.isArray(className) ? className : [className];
  for (const name of names) {
    const match = /^language-([\w+#-]+)$/.exec(String(name));
    if (match) return match[1].toLowerCase();
  }
  return null;
};
