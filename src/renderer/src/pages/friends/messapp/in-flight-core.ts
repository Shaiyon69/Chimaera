/** Wraps `load` so callers that ask while a request is out share its answer, not send their own.
 * Nothing is kept once it settles: the next call asks the server again.
 * `fresh` never joins: after a change, a request already out may answer with the old data. */
export const shareInFlight = <A extends unknown[], T>(
  load: (...args: A) => Promise<T>,
  key: (...args: A) => string = () => ""
) => {
  const running = new Map<string, Promise<T>>();
  const fresh = (...args: A): Promise<T> => {
    const id = key(...args);
    const next = load(...args).finally(() => {
      if (running.get(id) === next) running.delete(id);
    });
    running.set(id, next);
    return next;
  };
  const shared = (...args: A): Promise<T> =>
    running.get(key(...args)) ?? fresh(...args);
  return Object.assign(shared, { fresh });
};
