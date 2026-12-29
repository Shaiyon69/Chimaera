import { isSuspended } from "../renderer/src/pages/friends/messapp/errors.js";

export type Screen =
  | "starting"
  | "cannot_connect"
  | "sign_in"
  /** Sign-in, with the suspension message. */
  | "suspended"
  | "no_access"
  | "signing_out"
  | "open";

/** null when no usable answer came back, being offline included. */
export type Answer = "signed_out" | "on" | "off" | "suspended" | null;

/** Reads what `own_web_access` answered. */
export const readAccess = ({
  data,
  error,
}: {
  data: unknown;
  error: unknown;
}): Answer => {
  if (isSuspended(error)) return "suspended";
  if (typeof data !== "boolean") return null;
  return data ? "on" : "off";
};

export const nextScreen = (screen: Screen, answer: Answer): Screen => {
  switch (answer) {
    case null:
      // Going offline later must not lock a page that is already open.
      return screen === "starting" ? "cannot_connect" : screen;
    case "signed_out":
      return screen === "suspended" ? screen : "sign_in";
    case "on":
      return "open";
    case "off":
      return "no_access";
    case "suspended":
      return "suspended";
  }
};
