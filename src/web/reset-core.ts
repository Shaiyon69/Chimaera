export type ResetAnswer =
  | { kind: "changed" | "dead" | "maybe_changed" | "unclear" }
  /** `problem` is the web string that says what is wrong with the password. */
  | { kind: "refused"; problem: string };

/**
 * What the `accounts` function's answer means. Status 0 is no answer at all.
 * `unclearBefore`: an earlier try on this link got no clear answer, so it may have used the link.
 */
export function resetAnswer(
  status: number,
  body: unknown,
  unclearBefore: boolean
): ResetAnswer {
  const { field } = (body ?? {}) as Record<string, unknown>;

  if (status === 200) return { kind: "changed" };
  if (status === 410) return { kind: unclearBefore ? "maybe_changed" : "dead" };
  if (status === 400 && field === "password") {
    return { kind: "refused", problem: "password_weak" };
  }
  return { kind: "unclear" };
}
