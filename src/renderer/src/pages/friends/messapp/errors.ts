// Never show a raw SDK/network error to the user; map the few cases we can
// name to calm copy and fall back to one generic message otherwise.
export const isNetworkError = (err: unknown) =>
  err instanceof Error && /failed to fetch|network/i.test(err.message);

/** `account_suspended` refuses a data request, `user_banned` a sign-in. */
export const isSuspended = (err: unknown) =>
  typeof err === "object" &&
  err !== null &&
  "code" in err &&
  (err.code === "account_suspended" || err.code === "user_banned");

export type AuthErrorKind =
  | "invalid_credentials"
  | "suspended"
  | "rate_limited"
  | "same_password"
  | "weak_password"
  | "network"
  | "unknown";

/** The `messapp` string for each kind. */
export const AUTH_ERROR_KEYS = {
  invalid_credentials: "sign_in_failed",
  suspended: "account_suspended",
  rate_limited: "rate_limited",
  same_password: "same_password",
  weak_password: "weak_password",
  network: "network_error",
  unknown: "action_failed",
} as const satisfies Record<AuthErrorKind, string>;

export const classifyAuthError = (err: unknown): AuthErrorKind => {
  if (isNetworkError(err)) return "network";
  if (!(err instanceof Error)) return "unknown";
  if (err.message === "Invalid login credentials") return "invalid_credentials";
  if (isSuspended(err)) return "suspended";
  // "For security purposes, you can only request this after 40 seconds."
  if (/rate limit|too many|security purposes/i.test(err.message)) {
    return "rate_limited";
  }
  if (/different from the old password/i.test(err.message)) {
    return "same_password";
  }
  if (/password should|weak password/i.test(err.message)) {
    return "weak_password";
  }
  return "unknown";
};

export type UnlockErrorKind =
  | "wrong_pin"
  | "no_backup"
  | "key_mismatch"
  | "network"
  | "unknown";

// Only a failed PIN decrypt may say "Incorrect PIN"; any other failure would send the user guessing PINs.
export const classifyUnlockError = (err: unknown): UnlockErrorKind => {
  if (isNetworkError(err)) return "network";
  if (!(err instanceof Error)) return "unknown";
  if (err.message === "Incorrect PIN") return "wrong_pin";
  if (err.message.startsWith("No key backup")) return "no_backup";
  if (err.message.startsWith("Key backup does not match")) {
    return "key_mismatch";
  }
  return "unknown";
};
