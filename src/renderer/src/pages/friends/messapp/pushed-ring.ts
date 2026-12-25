import type { PushedRing } from "./push-core";

/** A tap that started the app comes before the page listens for calls, so it waits here. */
let waiting: PushedRing | null = null;
let listener: ((pushed: PushedRing) => void) | null = null;

/** Hands on the call of a tapped notification, without waiting for its caller to ring again. */
export const offerRing = (pushed: PushedRing) => {
  if (listener) listener(pushed);
  else waiting = pushed;
};

export const onPushedRing = (take: (pushed: PushedRing) => void) => {
  listener = take;
  const first = waiting;
  waiting = null;
  if (first) take(first);
  return () => {
    if (listener === take) listener = null;
  };
};
