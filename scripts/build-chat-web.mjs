// Builds the website's chat code (src-tauri/chat-web) to WebAssembly in out/chat-web.
// With --fake: the test page's build, with the in-memory server, in out/chat-web-test.
// Needs clang and the wasm32-unknown-unknown Rust target. Cargo skips what did not change.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const workspace = join(root, "src-tauri");
const fake = process.argv.includes("--fake");
const out = join(root, fake ? "out/chat-web-test" : "out/chat-web");
const target = "wasm32-unknown-unknown";

// The tool refuses files from any other version of the library.
const [, version] = readFileSync(join(workspace, "Cargo.lock"), "utf8").match(
  /name = "wasm-bindgen"\nversion = "(.+)"/
);
const tools = join(root, "out/tools", `wasm-bindgen-${version}`);
const bindgen = join(
  tools,
  "bin",
  process.platform === "win32" ? "wasm-bindgen.exe" : "wasm-bindgen"
);

// In src-tauri, whose .cargo/config.toml fetches git crates with the git command.
const cargo = (...args) =>
  execFileSync("cargo", args, { cwd: workspace, stdio: "inherit" });

if (!existsSync(bindgen))
  cargo(
    "install",
    "wasm-bindgen-cli",
    `--version=${version}`,
    "--locked",
    `--root=${tools}`
  );

cargo(
  "build",
  "--locked",
  "--package=chimaera-chat-web",
  "--profile=web",
  `--target=${target}`,
  ...(fake ? ["--features=fake"] : [])
);

const targetDir = process.env.CARGO_TARGET_DIR ?? join(workspace, "target");
execFileSync(
  bindgen,
  [
    join(targetDir, target, "web/chimaera_chat_web.wasm"),
    "--target=web",
    "--no-typescript",
    "--remove-name-section",
    "--remove-producers-section",
    "--out-name=chat_web",
    `--out-dir=${out}`,
  ],
  { stdio: "inherit" }
);

const bytes = readFileSync(join(out, "chat_web_bg.wasm"));
const kb = (size) => `${Math.round(size / 1024)} KB`;
console.log(
  `Chat code: ${kb(bytes.length)}, ${kb(gzipSync(bytes).length)} with gzip, ${kb(brotliCompressSync(bytes).length)} with brotli`
);
