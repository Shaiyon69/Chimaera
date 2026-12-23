/* Messapp's chat colors and wallpapers. The ids are shared: both apps read them from dm_rooms. */

export interface ChatLook {
  themeId: string;
  wallpaper: string;
}

interface ChatTheme {
  id: string;
  own: string;
  ownText: string;
}

/** The ids Messapp's `theme_id` column accepts. `mono` is an untouched chat: Chimaera's blue. */
const SHARED_THEMES: ChatTheme[] = [
  { id: "mono", own: "#2b6be0", ownText: "#ffffff" },
  { id: "ocean", own: "#38bdf8", ownText: "#082f49" },
  { id: "forest", own: "#34d399", ownText: "#022c22" },
  { id: "sunset", own: "#fb7185", ownText: "#4c0519" },
  { id: "lavender", own: "#a78bfa", ownText: "#2e1065" },
  { id: "amber", own: "#fbbf24", ownText: "#422006" },
];

/** Saved as `mono` plus this color in `theme_color`, since the column refuses other ids. */
const COLOR_THEMES: ChatTheme[] = [
  { id: "gold", own: "#e8c77d", ownText: "#121212" },
  { id: "teal", own: "#14b8a6", ownText: "#042f2e" },
  { id: "ice", own: "#bae6fd", ownText: "#0c4a6e" },
  { id: "indigo", own: "#4f46e5", ownText: "#ffffff" },
  { id: "rose", own: "#f472b6", ownText: "#500724" },
  { id: "cherry", own: "#be123c", ownText: "#ffffff" },
  { id: "lime", own: "#a3e635", ownText: "#1a2e05" },
  { id: "graphite", own: "#475569", ownText: "#ffffff" },
];

export const CHAT_THEMES = [...SHARED_THEMES, ...COLOR_THEMES];

interface ChatWallpaper {
  id: string;
  css: string;
  size?: string;
  position?: string;
  repeat?: string;
}

/** A repeating picture drawn in faint white, from the inside of an SVG. */
const tile = (size: number, shapes: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" fill="#fff" fill-opacity="0.06">${shapes}</svg>`
  )}")`;

const GLOW =
  "radial-gradient(ellipse at 80% 100%, var(--theme-20), transparent 55%)";

/** `default` is what an untouched chat has, so it stays quiet: one soft glow. */
export const CHAT_WALLPAPERS: ChatWallpaper[] = [
  {
    id: "none",
    css: "none",
  },
  {
    id: "default",
    css: "radial-gradient(ellipse at 8% 4%, var(--theme-10), transparent 48%)",
    size: "100% 100%",
    repeat: "no-repeat",
  },
  {
    id: "doodles",
    css: "repeating-linear-gradient(0deg, rgba(255,255,255,0.025) 0 1px, transparent 1px 4px), repeating-linear-gradient(90deg, rgba(148,163,184,0.035) 0 1px, transparent 1px 5px), radial-gradient(ellipse at 8% 12%, rgba(251,191,36,0.11), transparent 38%), radial-gradient(ellipse at 94% 88%, var(--theme-10), transparent 42%)",
    size: "auto, auto, 100% 100%, 100% 100%",
    repeat: "repeat, repeat, no-repeat, no-repeat",
  },
  {
    id: "galaxy",
    css: "radial-gradient(ellipse at 18% -8%, rgba(56,189,248,0.24) 0%, transparent 44%), radial-gradient(ellipse at 82% 4%, rgba(168,85,247,0.20) 0%, transparent 42%), radial-gradient(ellipse at 54% 108%, rgba(16,185,129,0.18) 0%, transparent 46%), linear-gradient(118deg, transparent 28%, var(--theme-10) 48%, transparent 68%), linear-gradient(160deg, rgba(255,255,255,0.035), transparent 54%)",
    size: "100% 100%",
    repeat: "no-repeat",
  },
  {
    id: "emerald",
    css: "linear-gradient(rgba(56,189,248,0.075) 1px, transparent 1px), linear-gradient(90deg, rgba(56,189,248,0.075) 1px, transparent 1px), linear-gradient(rgba(148,163,184,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.035) 1px, transparent 1px), radial-gradient(ellipse at 85% 10%, var(--theme-20), transparent 42%)",
    size: "64px 64px, 64px 64px, 16px 16px, 16px 16px, 100% 100%",
    repeat: "repeat, repeat, repeat, repeat, no-repeat",
  },
  {
    id: "topography",
    css: "radial-gradient(ellipse at -12% 22%, transparent 0 46%, var(--theme-20) 47% 48%, transparent 49% 58%, rgba(148,163,184,0.07) 59% 60%, transparent 61%), radial-gradient(ellipse at 112% 82%, transparent 0 43%, rgba(45,212,191,0.10) 44% 45%, transparent 46% 55%, var(--theme-10) 56% 57%, transparent 58%), linear-gradient(145deg, rgba(255,255,255,0.025), transparent 52%)",
    size: "100% 100%",
    position: "center",
    repeat: "no-repeat",
  },
  {
    id: "midnight",
    css: "radial-gradient(circle, rgba(255,255,255,0.26) 0 1px, transparent 1.6px), radial-gradient(circle, var(--theme-50) 0 1.2px, transparent 1.8px), linear-gradient(32deg, transparent 49.5%, rgba(148,163,184,0.055) 50%, transparent 50.5%), radial-gradient(ellipse at 72% 18%, var(--theme-10), transparent 38%)",
    size: "53px 53px, 79px 79px, 110px 110px, 100% 100%",
    position: "3px 7px, 31px 17px, 8px 24px, center",
    repeat: "repeat, repeat, repeat, no-repeat",
  },
  {
    id: "confetti",
    css: "radial-gradient(circle at 12% 18%, rgba(244,114,182,0.18) 0 2%, transparent 10%), radial-gradient(circle at 82% 14%, rgba(45,212,191,0.16) 0 2%, transparent 11%), radial-gradient(circle at 72% 78%, rgba(251,191,36,0.15) 0 1.5%, transparent 9%), radial-gradient(circle at 24% 86%, var(--theme-20) 0 2%, transparent 12%), radial-gradient(circle at 48% 42%, rgba(255,255,255,0.11) 0 0.8%, transparent 6%), linear-gradient(135deg, transparent, rgba(255,255,255,0.025), transparent)",
    size: "100% 100%",
    position: "center",
    repeat: "no-repeat",
  },
  {
    id: "waves",
    css: "radial-gradient(ellipse at 44% 118%, rgba(56,189,248,0.18) 0%, transparent 58%), radial-gradient(ellipse at 96% 72%, rgba(45,212,191,0.12) 0%, transparent 46%), radial-gradient(ellipse at 2% 8%, var(--theme-10) 0%, transparent 42%), linear-gradient(118deg, transparent 30%, rgba(255,255,255,0.045) 47%, transparent 64%), linear-gradient(180deg, rgba(56,189,248,0.035), transparent 65%)",
    size: "100% 100%",
    position: "center",
    repeat: "no-repeat",
  },
  {
    id: "sunrise",
    css: "radial-gradient(circle at 8% 92%, rgba(251,191,36,0.25) 0%, transparent 34%), radial-gradient(ellipse at 92% 4%, rgba(251,113,133,0.20) 0%, transparent 40%), radial-gradient(ellipse at 55% 115%, rgba(249,115,22,0.12) 0%, transparent 48%), linear-gradient(135deg, rgba(255,255,255,0.04), transparent 52%)",
    size: "100% 100%",
    repeat: "no-repeat",
  },
  {
    id: "checker",
    css: "conic-gradient(from 28deg at 14% 18%, transparent 0 12%, rgba(244,114,182,0.12) 13% 19%, transparent 20% 100%), conic-gradient(from 205deg at 86% 24%, transparent 0 9%, rgba(45,212,191,0.11) 10% 16%, transparent 17% 100%), conic-gradient(from 116deg at 72% 84%, transparent 0 10%, var(--theme-10) 11% 18%, transparent 19% 100%), radial-gradient(ellipse at 18% 88%, rgba(251,191,36,0.09), transparent 28%), linear-gradient(145deg, rgba(255,255,255,0.025), transparent 58%)",
    size: "100% 100%",
    position: "center",
    repeat: "no-repeat",
  },
  {
    id: "petals",
    css: "radial-gradient(ellipse 13% 7% at 16% 22%, rgba(244,114,182,0.18) 0 42%, transparent 54%), radial-gradient(ellipse 11% 6% at 28% 34%, rgba(251,207,232,0.14) 0 42%, transparent 55%), radial-gradient(ellipse 14% 8% at 82% 72%, rgba(244,114,182,0.13) 0 42%, transparent 54%), radial-gradient(ellipse 9% 5% at 68% 84%, var(--theme-10) 0 42%, transparent 56%), linear-gradient(128deg, transparent 0 33%, rgba(148,163,184,0.045) 34% 34.5%, transparent 35% 100%), radial-gradient(ellipse at 12% 10%, rgba(244,114,182,0.07), transparent 38%)",
    size: "100% 100%",
    position: "center",
    repeat: "no-repeat",
  },
  {
    id: "dots",
    css: `radial-gradient(circle, rgba(255,255,255,0.10) 0 1.5px, transparent 2px), ${GLOW}`,
    size: "24px 24px, 100% 100%",
    repeat: "repeat, no-repeat",
  },
  {
    id: "stripes",
    css: "repeating-linear-gradient(135deg, var(--theme-10) 0 14px, transparent 14px 28px)",
  },
  {
    id: "plaid",
    css: "repeating-linear-gradient(0deg, var(--theme-10) 0 22px, transparent 22px 66px), repeating-linear-gradient(90deg, var(--theme-10) 0 22px, transparent 22px 66px)",
  },
  {
    id: "aurora",
    css: "radial-gradient(ellipse 90% 40% at 20% 12%, rgba(56,189,248,0.24), transparent 70%), radial-gradient(ellipse 80% 34% at 88% 34%, rgba(45,212,191,0.20), transparent 70%), radial-gradient(ellipse 110% 40% at 50% 100%, var(--theme-20), transparent 70%)",
    size: "100% 100%",
    repeat: "no-repeat",
  },
  {
    id: "dusk",
    css: "linear-gradient(180deg, rgba(30,58,138,0.42), rgba(131,24,67,0.24) 62%, rgba(232,199,125,0.20))",
    size: "100% 100%",
    repeat: "no-repeat",
  },
  {
    id: "bokeh",
    css: "radial-gradient(circle at 18% 24%, var(--theme-20) 0 9%, transparent 9.6%), radial-gradient(circle at 78% 16%, rgba(255,255,255,0.05) 0 6%, transparent 6.6%), radial-gradient(circle at 66% 58%, var(--theme-10) 0 13%, transparent 13.6%), radial-gradient(circle at 26% 82%, rgba(255,255,255,0.045) 0 10%, transparent 10.6%), radial-gradient(circle at 90% 88%, var(--theme-20) 0 7%, transparent 7.6%)",
    size: "100% 100%",
    repeat: "no-repeat",
  },
  {
    id: "hearts",
    css: `${tile(72, '<path d="M18 28C6 19 8 9 15 11q3 1 3 4 0-3 3-4c7-2 9 8-3 17zM54 64c-12-9-10-19-3-17q3 1 3 4 0-3 3-4c7-2 9 8-3 17z"/>')}, ${GLOW}`,
    size: "72px 72px, 100% 100%",
    repeat: "repeat, no-repeat",
  },
  {
    id: "stars",
    css: `${tile(84, '<path d="M20 8l3 9 9 3-9 3-3 9-3-9-9-3 9-3zM62 48l4 10 10 4-10 4-4 10-4-10-10-4 10-4z"/>')}, ${GLOW}`,
    size: "84px 84px, 100% 100%",
    repeat: "repeat, no-repeat",
  },
  {
    id: "paws",
    css: `${tile(88, '<g><ellipse cx="22" cy="29" rx="8" ry="6.5"/><circle cx="12" cy="20" r="3.4"/><circle cx="18.5" cy="14" r="3.4"/><circle cx="26" cy="14" r="3.4"/><circle cx="32" cy="20" r="3.4"/></g><g transform="rotate(24 66 66) translate(44 44)"><ellipse cx="22" cy="29" rx="8" ry="6.5"/><circle cx="12" cy="20" r="3.4"/><circle cx="18.5" cy="14" r="3.4"/><circle cx="26" cy="14" r="3.4"/><circle cx="32" cy="20" r="3.4"/></g>')}, ${GLOW}`,
    size: "88px 88px, 100% 100%",
    repeat: "repeat, no-repeat",
  },
];

/** Unknown values, such as Messapp's uploaded wallpapers, fall back to the defaults. */
export const normalizeLook = (row: {
  theme_id?: string | null;
  theme_color?: string | null;
  wallpaper?: string | null;
}): ChatLook => ({
  themeId:
    SHARED_THEMES.slice(1).find((x) => x.id === row.theme_id)?.id ??
    COLOR_THEMES.find((x) => x.own === row.theme_color)?.id ??
    "mono",
  wallpaper:
    CHAT_WALLPAPERS.find((x) => x.id === row.wallpaper)?.id ?? "default",
});

/** What to store for a theme, so `normalizeLook` finds it again. */
export const themeRow = (themeId: string) => ({
  theme_id: COLOR_THEMES.some((x) => x.id === themeId) ? "mono" : themeId,
  theme_color: CHAT_THEMES.find((x) => x.id === themeId)?.own,
});

/** CSS variables for the thread; the wallpapers tint themselves with `--theme-*`. */
export const themeVars = (themeId: string): Record<string, string> => {
  const { own, ownText } =
    CHAT_THEMES.find((x) => x.id === themeId) ?? CHAT_THEMES[0];
  return {
    "--own": own,
    "--own-text": ownText,
    "--theme-10": `${own}1a`,
    "--theme-20": `${own}33`,
    "--theme-50": `${own}80`,
  };
};

export const wallpaperStyle = (id: string) => {
  const paper = CHAT_WALLPAPERS.find((x) => x.id === id);
  return {
    backgroundImage: paper?.css,
    backgroundSize: paper?.size,
    backgroundPosition: paper?.position,
    backgroundRepeat: paper?.repeat,
  };
};
