import { stripEffects } from "./effects-core.js";

const BEFORE = 24;

/** The part of a message around the words searched for, or null when only its markup had them. */
export const excerpt = (text: string, query: string) => {
  const plain = stripEffects(text).replace(/\s+/g, " ").trim();
  const needle = query.trim().replace(/\s+/g, " ").toLowerCase();
  const at = plain.toLowerCase().indexOf(needle);
  if (!needle || at < 0) return null;
  if (at <= BEFORE) return plain;
  // From the start of a word, if one starts nearby.
  const from = plain.indexOf(" ", at - BEFORE) + 1;
  return `…${plain.slice(from > 0 && from <= at ? from : at)}`;
};
