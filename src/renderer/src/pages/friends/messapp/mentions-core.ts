import { splitTextNodes, type TextTreeNode } from "./markdown-core.js";

/*
 * @username mentions, in the same form MessApp writes. A username can hold spaces, which a
 * token cannot, so both sides squash it: "Jane Doe" is written `@JaneDoe`.
 */
const MENTION_TOKEN = /(?:^|\s)@([\p{L}\p{N}_.-]{0,32})$/u;
const MENTION_IN_TEXT = /(^|\s)@([\p{L}\p{N}_.-]{1,32})/gu;

export const normalizeMention = (name: string) =>
  name.trim().toLowerCase().replace(/\s+/g, "");

export const mentionToken = (name: string) =>
  `@${name.trim().replace(/\s+/g, "")}`;

/** The @token the caret sits at the end of, or null. */
export const findMentionQuery = (text: string, caret: number) => {
  const match = MENTION_TOKEN.exec(text.slice(0, caret));
  if (!match) return null;
  return { start: caret - match[1].length - 1, query: match[1] };
};

/** People whose username or shown name holds the query, names that start with it first. */
export const matchPeople = <
  T extends { username: string; display_name?: string | null },
>(
  people: T[],
  query: string,
  limit = 6
): T[] => {
  const needle = normalizeMention(query);
  return people
    .flatMap((person) => {
      const names = [person.username, person.display_name ?? ""].map(
        normalizeMention
      );
      if (!names.some((name) => name.includes(needle))) return [];
      const rank = names.some((name) => name.startsWith(needle)) ? 0 : 1;
      return [{ person, rank, name: names[0] }];
    })
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map(({ person }) => person);
};

/** Swaps the token being typed for a finished mention and a space. */
export const applyMention = (
  text: string,
  start: number,
  caret: number,
  username: string
) => {
  const token = `${mentionToken(username)} `;
  return {
    text: text.slice(0, start) + token + text.slice(caret),
    caret: start + token.length,
  };
};

/** Each mention of one of `names` (already normalized), with where it sits in the text. */
const mentionsIn = (text: string, names: ReadonlySet<string>) =>
  [...text.matchAll(MENTION_IN_TEXT)].flatMap((match) => {
    // "@Jane." ends a sentence, unless the name itself has the dot.
    const token = [match[2], match[2].replace(/[._-]+$/, "")].find((name) =>
      names.has(normalizeMention(name))
    );
    if (!token) return [];
    return [{ token, at: match.index + match[1].length }];
  });

export const mentions = (text: string, username: string) =>
  mentionsIn(text, new Set([normalizeMention(username)])).length > 0;

export interface MentionNames {
  /** Everyone in the chat, normalized. */
  names: ReadonlySet<string>;
  /** The reader, normalized. */
  me: string;
}

/** remark plugin: marks mentions of people in the chat, and those of the reader more. */
export function remarkMentions({ names, me }: MentionNames) {
  return (tree: TextTreeNode) =>
    splitTextNodes(tree, (value) => {
      const found = mentionsIn(value, names);
      if (!found.length) return null;

      const parts: TextTreeNode[] = [];
      let cursor = 0;
      for (const { token, at } of found) {
        parts.push(
          { type: "text", value: value.slice(cursor, at) },
          {
            type: "mention",
            data: {
              hName: "span",
              hProperties: {
                className:
                  normalizeMention(token) === me
                    ? "friends__mention friends__mention--me"
                    : "friends__mention",
              },
            },
            children: [{ type: "text", value: `@${token}` }],
          }
        );
        cursor = at + token.length + 1;
      }
      parts.push({ type: "text", value: value.slice(cursor) });
      return parts.filter((part) => part.value !== "");
    });
}
