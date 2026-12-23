import { lazy, Suspense } from "react";
import { EmojiText } from "./emoji-text";
import { firstLink } from "./messapp/link-preview-core";
import { hasMarkdown } from "./messapp/markdown-core";
import type { MentionNames } from "./messapp/mentions-core";

const MarkdownBody = lazy(() => import("./markdown-body"));

/** Message text, through markdown only when it could hold markup. */
export function MessageText({
  text,
  mentionNames,
}: Readonly<{ text: string; mentionNames?: MentionNames }>) {
  if (!hasMarkdown(text) && !firstLink(text)) {
    return <EmojiText text={text} />;
  }
  return (
    <Suspense fallback={text}>
      <MarkdownBody text={text} mentionNames={mentionNames} />
    </Suspense>
  );
}
