/** What a user chose to show inside Chimaera. Kept apart from their MESSAPP profile: blank means blank. */
export interface ChimaeraProfile {
  display_name: string | null;
  avatar_url: string | null;
  status_text: string | null;
  status_expires_at: string | null;
  bio: string | null;
  banner_url: string | null;
}

// Mirrors the CHECK constraints on public.app_profiles.
export const PROFILE_LIMITS = { display_name: 40, status_text: 80, bio: 300 };

interface BaseProfile {
  username: string;
}

export type MergedProfile<T extends BaseProfile> = Omit<
  T,
  "avatar_url" | "status_text"
> & {
  avatar_url: string | null;
  status_text: string | null;
  display_name: string | null;
  bio: string | null;
  banner_url: string | null;
};

const filled = (value: string | null | undefined) =>
  value && value.trim() ? value : null;

export type StatusDuration = "forever" | "hour" | "four_hours" | "today";

export const STATUS_DURATIONS: StatusDuration[] = [
  "forever",
  "hour",
  "four_hours",
  "today",
];

export const statusExpiry = (duration: StatusDuration, now = new Date()) => {
  if (duration === "forever") return null;
  if (duration !== "today") {
    const hours = duration === "hour" ? 1 : 4;
    return new Date(now.getTime() + hours * 3_600_000).toISOString();
  }
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  return end.toISOString();
};

export const isStatusExpired = (expiresAt: string | null | undefined) =>
  !!expiresAt && new Date(expiresAt).getTime() < Date.now();

export const applyChimaeraProfile = <T extends BaseProfile>(
  base: T,
  override: ChimaeraProfile | undefined
): MergedProfile<T> => {
  return {
    ...base,
    display_name: filled(override?.display_name),
    // Never fall back to the MESSAPP avatar/status; the two apps keep separate profiles.
    avatar_url: filled(override?.avatar_url),
    status_text: isStatusExpired(override?.status_expires_at)
      ? null
      : filled(override?.status_text),
    bio: filled(override?.bio),
    banner_url: filled(override?.banner_url),
  };
};

/** The name shown in Chimaera; the username stays the handle people search for. */
export const shownName = (profile: {
  username: string;
  display_name?: string | null;
}) => profile.display_name || profile.username;

/** The first word of the shown name, for places too narrow for all of it. */
export const firstName = (profile: Parameters<typeof shownName>[0]) =>
  shownName(profile).trim().split(/\s+/)[0];
