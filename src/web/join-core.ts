import type { System } from "./downloads-core";

/** "apple" is any device Chimaera has no app for: iPhone, iPad and Mac. null is unknown. */
export type Device = System | "apple" | null;

export function deviceFrom(userAgent: string): Device {
  // An iPad says it is a Mac, and Android says it is Linux.
  if (/iPhone|iPad|iPod|Macintosh/.test(userAgent)) return "apple";
  if (/Android/.test(userAgent)) return "android";
  if (/Windows/.test(userAgent)) return "windows";
  if (/Linux/.test(userAgent)) return "linux";
  return null;
}

export interface Account {
  username: string;
  email: string;
  password: string;
}

/** The web string that says what is wrong with each field. */
export type Problems = Partial<Record<keyof Account, string>>;

/** The web string that says what is wrong with a new password, or null. */
export function passwordProblem(password: string) {
  if (password.length < 8) return "password_short";
  if (new TextEncoder().encode(password).length > 72) return "password_long";
  return null;
}

/** The rules of `readAccount` in the `accounts` function, which has the last word. */
export function accountProblems({
  username,
  email,
  password,
}: Account): Problems {
  const problems: Problems = {};
  if (!/^[\p{L}\p{N}_ .-]{2,32}$/u.test(username.trim())) {
    problems.username = "name_invalid";
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    problems.email = "email_invalid";
  }
  const wrong = passwordProblem(password);
  if (wrong) problems.password = wrong;
  return problems;
}

export type JoinAnswer =
  | { kind: "made"; webAllowed: boolean }
  | { kind: "refused"; problems: Problems }
  | { kind: "dead" | "maybe_made" | "unclear" };

/** By the `field` that the `accounts` function sends. */
const REFUSED_FIELDS: Record<string, Problems | undefined> = {
  username: { username: "name_invalid" },
  email: { email: "email_invalid" },
  password: { password: "password_weak" },
};

/**
 * What the `accounts` function's answer means. Status 0 is no answer at all.
 * `unclearBefore`: an earlier try on this link got no clear answer, so it may have used the link.
 */
export function joinAnswer(
  status: number,
  body: unknown,
  unclearBefore: boolean
): JoinAnswer {
  const { field, webAllowed } = (body ?? {}) as Record<string, unknown>;

  if (status === 201) return { kind: "made", webAllowed: webAllowed === true };
  if (status === 410) return { kind: unclearBefore ? "maybe_made" : "dead" };
  if (status === 409) {
    return { kind: "refused", problems: { email: "email_taken" } };
  }
  const problem = status === 400 && REFUSED_FIELDS[String(field)];
  if (problem) return { kind: "refused", problems: problem };
  return { kind: "unclear" };
}
