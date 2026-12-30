// Serves the built website (out/web) with the rewrites and headers of its vercel.json, to test it
// under its real security policy: node scripts/serve-web.mjs [port]
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const config = JSON.parse(
  readFileSync(new URL("../src/web/public/vercel.json", import.meta.url))
);

// shortcut: reads a source as a plain regular expression, which holds while vercel.json uses only
// groups in them. Named parts such as :path* would need path-to-regexp.
const matches = (source, path) => new RegExp(`^${source}$`).test(path);

/** What Vercel answers for a path: files first, then the rewrites. `file` is null for a 404. */
export function answer(path, isFile) {
  const rules = config.headers.filter(({ source }) => matches(source, path));
  const file = isFile(path)
    ? path
    : (config.rewrites.find(({ source }) => matches(source, path))
        ?.destination ?? null);
  return {
    file,
    rules: rules.length,
    headers: Object.fromEntries(
      rules.flatMap(({ headers }) =>
        headers.map(({ key, value }) => [key, value])
      )
    ),
  };
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../out/web", import.meta.url));
  const port = Number(process.argv[2] ?? 4173);
  createServer((request, response) => {
    // The parser also resolves "..", so a path cannot leave the folder.
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    const { file, headers } = answer(
      pathname,
      (path) =>
        existsSync(join(root, path)) && statSync(join(root, path)).isFile()
    );
    response.writeHead(file ? 200 : 404, {
      ...headers,
      "Content-Type": file ? (TYPES[extname(file)] ?? "") : "text/plain",
    });
    response.end(file ? readFileSync(join(root, file)) : "Not found");
  }).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}`));
}
