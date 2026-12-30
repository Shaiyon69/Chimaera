/** Where this device stands with encrypted chat. */
export type E2eePhase =
  | "off"
  | "loading"
  | "recover"
  /** Website only: the account never had chat, or nobody confirmed its first recovery code. */
  | "no_chat"
  /** Website only: the first recovery code is on screen, and chat waits until it is saved. */
  | "save_code"
  /** Website only: another tab of this browser has the chats open. */
  | "elsewhere"
  /** Website only: that tab did not answer when this one asked for the chats. */
  | "stuck"
  | "ready"
  | "error";

/** What the chat worker answers while another tab holds the account's chats. */
export const OPEN_ELSEWHERE = "Chat is open in another tab";

const text = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/** `set_up` is the apps' silent first setup. A website must first show the recovery code. */
export const phaseFor = (
  status: { registered: boolean; needsRecovery: boolean },
  website: boolean,
  codeUnsaved = false
): "ready" | "recover" | "no_chat" | "set_up" => {
  if (status.registered) return website && codeUnsaved ? "no_chat" : "ready";
  if (status.needsRecovery) return "recover";
  return website ? "no_chat" : "set_up";
};

export const phaseAfterError = (err: unknown): "elsewhere" | "error" =>
  text(err).includes(OPEN_ELSEWHERE) ? "elsewhere" : "error";

/** Matches the messages in src-tauri/chat/src/restore.rs. */
export const restoreProblem = (
  err: unknown
): "wrong_code" | "no_backup" | "other" => {
  if (text(err).includes("recovery code is not right")) return "wrong_code";
  if (text(err).includes("no recovery backup")) return "no_backup";
  return "other";
};

// The first match wins: most browsers also name Chrome or Safari, and phones name Linux or Mac.
const BROWSERS: [RegExp, string][] = [
  [/Edg(e|A|iOS)?\//, "Edge"],
  [/OPR\/|OPT\//, "Opera"],
  [/SamsungBrowser\//, "Samsung Internet"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/Windows/, "Windows"],
  [/Android/, "Android"],
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Macintosh/, "Mac"],
  [/CrOS/, "ChromeOS"],
  [/Linux/, "Linux"],
];
const find = (list: [RegExp, string][], agent: string) =>
  list.find(([pattern]) => pattern.test(agent))?.[1];

/** The name other devices show for this one. */
export const deviceNameFor = (agent: string, website: boolean) => {
  const system = find(SYSTEMS, agent);
  if (!website) return `Chimaera on ${system ?? "Linux"}`;
  const browser = find(BROWSERS, agent) ?? "Browser";
  return system ? `${browser} on ${system}` : browser;
};
