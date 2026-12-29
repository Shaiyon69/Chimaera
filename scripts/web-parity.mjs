// Fails the website's build when what is left in it after tree shaking needs the installed app.
// Looking at the built code, not the sources, leaves out branches that `isWebsite` switches off.
import { readFileSync } from "node:fs";

/** The channels with a web version: the exports of src/web/electron.ts. */
export const webVersions = (source) =>
  new Set(
    [...source.matchAll(/^export const (\w+)/gm)].map(([, name]) => name)
  );

/** `modules`: what the build kept of each source file, by path. */
export const webProblems = (modules, versions) =>
  Object.entries(modules).flatMap(([file, code]) => {
    if (!code) return [];
    if (file.includes("/node_modules/@tauri-apps/"))
      return [`${file}: Tauri code only runs in the apps`];
    const uses = code.matchAll(
      /\b(?:window|globalThis)\??\.electron\b(?:\??\.(\w+))?/g
    );
    const names = new Set([...uses].map(([, name]) => name));
    return [...names].flatMap((name) => {
      if (!name)
        return [`${file}: name the channel, as in window.electron.name`];
      return versions.has(name)
        ? []
        : [`${file}: window.electron.${name} has no web version`];
    });
  });

export const webParity = () => ({
  name: "web-parity",
  generateBundle(_options, bundle) {
    const modules = Object.fromEntries(
      Object.values(bundle).flatMap((chunk) =>
        Object.entries(chunk.modules ?? {}).map(([id, { code }]) => [id, code])
      )
    );
    const versions = webVersions(
      readFileSync(new URL("../src/web/electron.ts", import.meta.url), "utf8")
    );
    const problems = webProblems(modules, versions);
    if (problems.length)
      this.error(
        `These need a web version in src/web/electron.ts, or must not reach the website:\n${problems.join("\n")}`
      );
  },
});
