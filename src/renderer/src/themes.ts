export interface ThemePreset {
  id: string;
  name: string;
  css: string;
  /** swatch colours: background, surface, accent */
  preview: [string, string, string];
}

export const DEFAULT_PRESET = "chimaera";
const NOCTALIA_PRESET = "noctalia";
const NOCTALIA_POLL_MS = 2000;
let noctaliaTimer: ReturnType<typeof setInterval> | undefined;
const STORAGE_KEY = "chimaera.themePreset";

export const THEME_PRESETS: ThemePreset[] = [
  // The 2026-12 Orion redesign: #121212 ground, gray tonal surfaces, blue accent, gold highlight.
  {
    id: "chimaera",
    name: "Chimaera",
    css: `:root {
      --bg: #121212; --backdrop: #121212; --shade: 0 0 0;
      --bg-2: #1b1c1f;
      --glass-1: #1b1c1f; --glass-2: #24262b; --glass-3: #2e3138;
      --fill: #24262b; --fill-hover: #2e3138;
      --line: rgb(255 255 255 / 0.08); --line-strong: #2e3138;
      --rim: 0 0 transparent;
      --accent: #adc6ff; --accent-text: #adc6ff; --on-accent: #0f1d3a;
      --accent-container: #2c4068;
      --danger: #e5676f;
      --text: #e6e6ea; --muted: #b6bac4; --faint: #9a9fab;
    }`,
    preview: ["#121212", "#24262b", "#adc6ff"],
  },
  // Pure #000 surfaces (pixels off) separated by borders, grayscale accent.
  {
    id: "oled",
    name: "OLED",
    css: `:root {
      --bg: #000; --backdrop: #000; --shade: 0 0 0;
      --glass-1: #000; --glass-2: #000; --glass-3: #000;
      --bar: #000;
      --line: rgb(255 255 255 / 0.1); --line-strong: rgb(255 255 255 / 0.16);
      --rim: inset 0 0 0 1px var(--line);
      --accent: #fff; --accent-text: #fff; --on-accent: #000;
      --selection-bg: #fff; --selection-text: #000;
    }`,
    preview: ["#000", "#000", "#fff"],
  },
  {
    id: "crimson",
    name: "Crimson",
    css: ":root { --accent: #e5303c; --accent-text: #ff6b74; }",
    preview: ["#000", "#0f0f0f", "#e5303c"],
  },
  {
    id: "midnight",
    name: "Midnight",
    css: `:root {
      --bg: #0b1020; --backdrop: #0b1020; --shade: 11 16 32;
      --glass-1: #121a30; --glass-2: #162039; --glass-3: #1b2644;
      --accent: #6e8bff; --accent-text: #9db1ff;
    }`,
    preview: ["#0b1020", "#162039", "#6e8bff"],
  },
  {
    id: "glass",
    name: "Glass",
    css: `:root {
      --bg: #12141a; --bg-2: rgb(0 0 0 / 0.26); --shade: 10 12 18;
      --backdrop:
        radial-gradient(900px 600px at 8% -10%, rgb(10 132 255 / 0.3), transparent 60%),
        radial-gradient(800px 600px at 100% 105%, rgb(191 90 242 / 0.2), transparent 60%),
        radial-gradient(600px 400px at 90% 0%, rgb(48 209 200 / 0.1), transparent 60%),
        rgb(10 12 18 / 0.58);
      --glass-1: rgb(34 38 50 / 0.34); --glass-2: rgb(30 34 46 / 0.5); --glass-3: rgb(24 27 38 / 0.66);
      --blur: blur(30px) saturate(180%);
      --rim: inset 0 1px 0 rgb(255 255 255 / 0.16), inset 0 0 0 0.5px rgb(255 255 255 / 0.12);
      --lift: 0 10px 30px rgb(0 0 0 / 0.28), 0 2px 6px rgb(0 0 0 / 0.18);
    }`,
    preview: ["#1b2233", "#2a3040", "#0a84ff"],
  },
  // Follows the Noctalia desktop theme (Linux only); css is filled live from its generated file.
  ...(navigator.userAgent.includes("Linux")
    ? [
        {
          id: NOCTALIA_PRESET,
          name: "Noctalia",
          css: "",
          preview: ["#121212", "#1e1e1e", "#adc6ff"] as [
            string,
            string,
            string,
          ],
        },
      ]
    : []),
];

// Must come after the app CSS to beat tokens.scss, but before Hydra's
// #custom-css so user themes still layer on top.
function applyPreset(css: string) {
  let el = document.getElementById("theme-preset");
  if (!el) {
    el = document.createElement("style");
    el.id = "theme-preset";
    document.head.insertBefore(el, document.getElementById("custom-css"));
  }
  if (el.textContent !== css) el.textContent = css; // the Noctalia poll re-sends unchanged css
}

export function getPresetId(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? DEFAULT_PRESET;
  } catch {
    return DEFAULT_PRESET;
  }
}

export function setPreset(id: string) {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // storage blocked: preset still applies for this session
  }
  clearInterval(noctaliaTimer);
  noctaliaTimer = undefined;
  if (id === NOCTALIA_PRESET) {
    // shortcut: polls a 1 KB file; switch to a Rust file watcher + event if more live files appear.
    const sync = () =>
      window.electron
        .getNoctaliaTheme()
        .then((css) => applyPreset(css ?? ""))
        .catch(() => {});
    sync();
    noctaliaTimer = setInterval(sync, NOCTALIA_POLL_MS);
    return;
  }
  applyPreset(THEME_PRESETS.find((p) => p.id === id)?.css ?? "");
}

// One-time move to the redesign palette; the user can pick another preset afterwards.
const REDESIGN_KEY = "chimaera.redesignPreset";

export function loadPreset() {
  try {
    if (!localStorage.getItem(REDESIGN_KEY)) {
      localStorage.setItem(REDESIGN_KEY, "1");
      localStorage.setItem(STORAGE_KEY, DEFAULT_PRESET);
    }
  } catch {
    // storage blocked: getPresetId falls back to the default anyway
  }
  setPreset(getPresetId());
}
