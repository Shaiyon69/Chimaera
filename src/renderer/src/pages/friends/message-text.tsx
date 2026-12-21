import { lazy, Suspense } from "react";
import { hasMarkdown } from "./messapp/markdown-core";

const MarkdownBody = lazy(() => import("./markdown-body"));

/** Message text, through markdown only when it could hold markup. */
export function MessageText({ text }: Readonly<{ text: string }>) {
  if (!hasMarkdown(text)) return <>{text}</>;
  return (
    <Suspense fallback={text}>
      <MarkdownBody text={text} />
    </Suspense>
  );
}
