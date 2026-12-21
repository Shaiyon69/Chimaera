/** Wraps `load` so callers that ask while a request is out share its answer, not send their own.
 * Nothing is kept once it settles: the next call asks the server again. */
export const shareInFlight = <A extends unknown[], T>(
  load: (...args: A) => Promise<T>,
  key: (...args: A) => string = () => ""
) => {
  const running = new Map<string, Promise<T>>();
  return (...args: A): Promise<T> => {
    const id = key(...args);
    const current = running.get(id);
    if (current) return current;
    const next = load(...args).finally(() => running.delete(id));
    running.set(id, next);
    return next;
  };
};
