// Lazy chunk: the remark chain loads only once a message holds markup.
import { lazy, Suspense, useContext, useMemo } from "react";
import ReactMarkdown, {
  type Components,
  type ExtraProps,
  type Options,
} from "react-markdown";
import remarkGfm from "remark-gfm";
import { remarkWordEffects } from "./messapp/effects-core";
import { remarkEmojis } from "./messapp/emoji-core";
import { remarkBareLinks } from "./messapp/link-preview-core";
import { codeLanguage, safeHttpUrl } from "./messapp/markdown-core";
import { remarkMentions, type MentionNames } from "./messapp/mentions-core";
import { OpenLinkContext } from "./open-link";

const CodeBlock = lazy(() => import("./code-block"));

// Emojis come last: the effects need their words in one piece.
const PLUGINS = [remarkGfm, remarkBareLinks, remarkWordEffects, remarkEmojis];

type Element = NonNullable<ExtraProps["node"]>;

const textOf = (node: Element) =>
  node.children
    .map((child) => (child.type === "text" ? child.value : ""))
    .join("")
    .replace(/\n$/, "");

function Link({
  url,
  children,
}: Readonly<{ url: string; children: React.ReactNode }>) {
  const openLink = useContext(OpenLinkContext);
  return (
    <a
      href={url}
      className="friends__link"
      onClick={(event) => {
        event.preventDefault();
        openLink(url);
      }}
    >
      {children}
    </a>
  );
}

// Module-level, so react-markdown's memo is not defeated by fresh objects.
const COMPONENTS: Components = {
  // A fenced block: <pre><code class="language-x">. Inline code never has a <pre>.
  pre({ node }) {
    const code = node?.children[0];
    if (code?.type !== "element") return null;
    const source = textOf(code);
    const language = codeLanguage(code.properties.className);
    const plain = (
      <pre className="friends__code-block">
        <code>{source}</code>
      </pre>
    );
    if (!language) return plain;
    return (
      <Suspense fallback={plain}>
        <CodeBlock language={language} source={source} />
      </Suspense>
    );
  },
  code({ children }) {
    return <code className="friends__code">{children}</code>;
  },
  a({ href, children }) {
    const url = safeHttpUrl(href);
    if (!url) return <span>{children}</span>;
    return <Link url={url}>{children}</Link>;
  },
  // Remote images would leak the reader's IP to whoever hosts them.
  img: () => null,
};

export default function MarkdownBody({
  text,
  mentionNames,
}: Readonly<{ text: string; mentionNames?: MentionNames }>) {
  const plugins = useMemo<Options["remarkPlugins"]>(
    () =>
      mentionNames ? [...PLUGINS, [remarkMentions, mentionNames]] : PLUGINS,
    [mentionNames]
  );
  return (
    <div className="friends__markdown">
      <ReactMarkdown remarkPlugins={plugins} components={COMPONENTS}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
