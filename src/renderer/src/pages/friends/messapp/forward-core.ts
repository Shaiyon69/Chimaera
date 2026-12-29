/** For old-format chats, which cannot mark a forward: the message as a markdown quote, with room for the sender's own words under it. */
export const quoteOf = (text: string) =>
  text.trim()
    ? `${text
        .trim()
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n")}\n\n`
    : "";
