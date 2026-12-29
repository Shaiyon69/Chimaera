/** For old-format chats, which cannot mark a forward: the message as a markdown quote */
export const quoteOf = (text: string) =>
  text.trim()
    ? `${text
        .trim()
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n")}\n\n`
    : "";
