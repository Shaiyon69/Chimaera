import type { RichPresenceActivity } from "@types";

export const DEFAULT_DETAILS = "{game}";
export const DEFAULT_STATE = "{achievements}";
export const PLACEHOLDERS = [
  "game",
  "achievements",
  "unlocked",
  "total",
  "playtime",
  "version",
] as const;

/** Discord downloads images itself, so the logo must live on a public https host. */
export const LOGO_URL =
  "https://shaiyon69.github.io/Skibidevs/assets/img/apps/chimaera.png";

export type PresenceVars = Record<(typeof PLACEHOLDERS)[number], string>;

export interface PresenceLines {
  details: string | null;
  state: string | null;
}

/** Fills `{name}` placeholders; unknown ones stay as typed so a typo is visible. */
export const fillTemplate = (template: string, vars: PresenceVars) =>
  template
    .replace(/\{(\w+)\}/g, (match, name: string) =>
      Object.hasOwn(vars, name) ? vars[name as keyof PresenceVars] : match
    )
    .replace(/\s+/g, " ")
    .trim();

/** A blank template line means "use the default"; a line that renders empty is dropped. */
export const presenceLines = (
  templates: { details?: string | null; state?: string | null },
  vars: PresenceVars
): PresenceLines => {
  const line = (template: string | null | undefined, fallback: string) =>
    fillTemplate(template?.trim() || fallback, vars) || null;
  return {
    details: line(templates.details, DEFAULT_DETAILS),
    state: line(templates.state, DEFAULT_STATE),
  };
};

const httpsOrNull = (url: string | null | undefined) =>
  url && /^https:\/\//i.test(url) ? url : null;

export const playingActivity = (input: {
  appId: string;
  lines: PresenceLines;
  title: string;
  coverUrl?: string | null;
  iconUrl?: string | null;
  startedAt: number | null;
}): RichPresenceActivity => {
  const cover = httpsOrNull(input.coverUrl) ?? httpsOrNull(input.iconUrl);
  return {
    appId: input.appId,
    details: input.lines.details,
    state: input.lines.state,
    largeImage: cover ?? LOGO_URL,
    largeText: input.title,
    // The logo is already the large image when the game has no cover.
    smallImage: cover ? LOGO_URL : null,
    smallText: cover ? "Chimaera" : null,
    startedAt: input.startedAt,
  };
};

export const idleActivity = (
  appId: string,
  label: string
): RichPresenceActivity => ({
  appId,
  details: label,
  largeImage: LOGO_URL,
  largeText: "Chimaera",
});
