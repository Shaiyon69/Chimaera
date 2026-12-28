// Builds the calls' noise reduction (native/noise) to WebAssembly, for noise-worklet.js.
// Skips when nothing changed: the build takes minutes.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const crate = join(root, "native/noise");
const out = join(root, "src/renderer/public/noise.wasm");
const target = "wasm32-unknown-unknown";

const sources = [
  fileURLToPath(import.meta.url),
  join(crate, "Cargo.toml"),
  join(crate, "Cargo.lock"),
  ...readdirSync(join(crate, "src")).map((file) => join(crate, "src", file)),
];
const changedAt = Math.max(...sources.map((file) => statSync(file).mtimeMs));

if (!existsSync(out) || statSync(out).mtimeMs < changedAt) {
  console.log("Building the noise reduction...");
  execFileSync(
    "cargo",
    ["build", "--release", "--locked", `--target=${target}`],
    {
      cwd: crate,
      stdio: "inherit",
      env: {
        ...process.env,
        CARGO_TARGET_DIR: join(crate, "target"),
        CARGO_ENCODED_RUSTFLAGS: [
          "-Ctarget-feature=+simd128",
          '--cfg=getrandom_backend="custom"',
        ].join("\x1f"),
      },
    }
  );
  copyFileSync(
    join(crate, "target", target, "release/chimaera_noise.wasm"),
    out
  );
}
