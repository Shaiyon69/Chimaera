const missing = (path: string): unknown =>
  new Proxy(() => {}, {
    get: (_target, name) =>
      // A promise asks for "then": this is not one.
      typeof name === "symbol" || name === "then"
        ? undefined
        : missing(`${path}.${name}`),
    apply: () => Promise.reject(new Error(`${path} needs the PC app`)),
  });

/** window.electron for the website. A channel without a web version fails with one clear error. */
export const withWebVersions = (versions: object) =>
  new Proxy(versions, {
    get: (target, name) =>
      typeof name === "symbol" || name in target
        ? Reflect.get(target, name)
        : missing(name),
  });
