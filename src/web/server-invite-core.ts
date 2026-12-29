import {
  parseInviteCode,
  type InvitePreview,
} from "../renderer/src/pages/friends/messapp/servers-core.js";

export interface ServerInvite {
  /** null when the address holds nothing a server could have made. */
  code: string | null;
  /** What the address holds, safe to show as text. */
  text: string;
}

const LONGEST = 64;

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** Anyone can write the address, so invisible and direction-changing characters go too. */
const readable = (raw: string) => {
  const text = [...raw.replace(/[\p{C}\p{Z}]+/gu, " ").trim()];
  return text.length > LONGEST
    ? `${text.slice(0, LONGEST).join("")}…`
    : text.join("");
};

/** The invite in an old server invite address, /invite/CODE, or null at any other address. */
export const readServerInvite = (pathname: string): ServerInvite | null => {
  const raw = /^\/invite\/(.+?)\/?$/.exec(pathname)?.[1];
  if (!raw) return null;
  const text = decode(raw);
  const code = parseInviteCode(text);
  return { code, text: code ?? readable(text) };
};

/** What the person can do with the invite, from the server's preview of it. */
export const inviteStanding = ({
  status,
  is_member,
}: Pick<InvitePreview, "status" | "is_member">) => {
  if (is_member) return "member";
  if (status === "valid") return "usable";
  return status === "invalid" ? "unknown" : "ended";
};
