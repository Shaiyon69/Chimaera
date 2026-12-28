import { PROFILE_LIMITS, type ChimaeraProfile } from "./profile-merge.js";

export interface LocalProfile {
  displayName: string;
  bio: string;
  profileImageUrl: string | null;
  backgroundImageUrl: string | null;
}

/** The name `default_profile` in hydra_api.rs gives a fresh install. */
const DEFAULT_NAME = "Player";

/**
 * What to change locally so this device shows the saved profile. The first time (`seen` is null)
 * only blanks are filled, so nothing set here is lost; later a save from another device replaces it.
 */
export const profileToRestore = (
  local: LocalProfile,
  saved: ChimaeraProfile,
  version: string,
  seen: string | null
): Partial<LocalProfile> => {
  const first = seen === null;
  // Any other version counts: `updated_at` comes from each device's own clock.
  if (version === seen) return {};

  const patch: Partial<LocalProfile> = {};
  const name = saved.display_name?.trim();
  const localName = local.displayName.trim();
  if (
    name &&
    // The server keeps shorter text, so a cut copy of what is here is not a change.
    name !== localName.slice(0, PROFILE_LIMITS.display_name).trim() &&
    (!first || !localName || localName === DEFAULT_NAME)
  ) {
    patch.displayName = name;
  }

  const bio = saved.bio ?? "";
  if (
    bio !== local.bio.slice(0, PROFILE_LIMITS.bio) &&
    (!first || !local.bio.trim())
  ) {
    patch.bio = bio;
  }

  if (saved.avatar_url !== local.profileImageUrl)
    if (!first || !local.profileImageUrl)
      patch.profileImageUrl = saved.avatar_url;
  if (saved.banner_url !== local.backgroundImageUrl)
    if (!first || !local.backgroundImageUrl)
      patch.backgroundImageUrl = saved.banner_url;

  return patch;
};

/**
 * Whose name and pictures this device holds. Installs from before this was kept only have the
 * versions they saw, by account; null when those do not tell.
 */
export const profileOwner = (
  owner: string | null,
  seenBy: string[],
  userId: string
) => {
  if (owner) return owner;
  return seenBy.length === 1 && seenBy[0] !== userId ? seenBy[0] : null;
};

/** The whole profile of an account that takes over this device. */
export const profileToSwitchTo = (
  kept: LocalProfile | null,
  saved: ChimaeraProfile | null,
  username: string
): LocalProfile =>
  kept ?? {
    displayName: saved?.display_name?.trim() || username,
    bio: saved?.bio ?? "",
    profileImageUrl: saved?.avatar_url ?? null,
    backgroundImageUrl: saved?.banner_url ?? null,
  };
