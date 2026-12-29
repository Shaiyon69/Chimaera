import { messapp } from "./client";
import {
  fetchMyChimaeraProfile,
  fetchMyProfileVersion,
  fetchMyUsername,
  saveMyChimaeraProfile,
  uploadProfileImage,
  type ProfileImageKind,
} from "./profile";
import { PROFILE_LIMITS } from "./profile-merge";
import {
  profileOwner,
  profileToRestore,
  profileToSwitchTo,
  type LocalProfile,
} from "./profile-restore-core";

type SyncedImages = Partial<Record<ProfileImageKind, string>>;

const syncedKey = (userId: string) => `messapp:synced-images:${userId}`;

// Remembers which local image each uploaded copy came from, so saving the
// profile does not re-upload an unchanged picture every time.
const readSynced = (userId: string): SyncedImages => {
  try {
    return JSON.parse(localStorage.getItem(syncedKey(userId)) ?? "{}");
  } catch {
    return {};
  }
};

export const toFile = async (localUrl: string) => {
  const blob = await (await fetch(localUrl)).blob();
  return new File([blob], `image.${blob.type.split("/")[1] ?? "webp"}`, {
    type: blob.type,
  });
};

const VERSION_PREFIX = "messapp:profile-version:";
const versionKey = (userId: string) => `${VERSION_PREFIX}${userId}`;

const OWNER_KEY = "messapp:profile-owner";
/** What this device showed for an account when another one took over. */
const keptKey = (userId: string) => `messapp:profile-kept:${userId}`;

const readKept = (userId: string): LocalProfile | null => {
  try {
    return JSON.parse(localStorage.getItem(keptKey(userId)) ?? "null");
  } catch {
    return null;
  }
};

const readOwner = (userId: string) =>
  profileOwner(
    localStorage.getItem(OWNER_KEY),
    Object.keys(localStorage)
      .filter((key) => key.startsWith(VERSION_PREFIX))
      .map((key) => key.slice(VERSION_PREFIX.length)),
    userId
  );

const restore = async (userId: string) => {
  const [me, saved, version] = await Promise.all([
    window.electron.getMe(),
    fetchMyChimaeraProfile(userId),
    fetchMyProfileVersion(userId),
  ]);
  if (!me) return false;

  let local: LocalProfile = {
    displayName: me.displayName,
    bio: me.bio ?? "",
    profileImageUrl: me.profileImageUrl,
    backgroundImageUrl: me.backgroundImageUrl,
  };

  // The device holds one profile, so another account must not show or save the last one's.
  const owner = readOwner(userId);
  const switched = !!owner && owner !== userId;
  if (switched) {
    const next = profileToSwitchTo(
      readKept(userId),
      saved,
      await fetchMyUsername(userId)
    );
    localStorage.setItem(keptKey(owner), JSON.stringify(local));
    await window.electron.hydraApi.patch("/profile", { data: next });
    local = next;
  }
  localStorage.setItem(OWNER_KEY, userId);
  if (!saved || !version) return switched;

  const patch = profileToRestore(
    local,
    saved,
    version,
    localStorage.getItem(versionKey(userId))
  );
  const changed = Object.keys(patch).length > 0;
  // Not updateProfile: that one reads its images from files on this device.
  if (changed)
    await window.electron.hydraApi.patch("/profile", { data: patch });
  localStorage.setItem(versionKey(userId), version);
  return changed || switched;
};

let lastRestore: Promise<unknown> = Promise.resolve();

/**
 * Brings the account's profile (name, bio, avatar, banner) to this device after sign-in, a
 * switch of account or an edit made on another device. Returns whether the local one changed.
 * One at a time: a second run halfway a switch would mix the two accounts.
 */
export const restoreProfileFromFriends = (userId: string) => {
  const run = lastRestore.then(() => restore(userId));
  lastRestore = run.catch(() => {});
  return run;
};

/**
 * Before an edit: while this device still shows another account's profile, the edit would mix the
 * two. Returns whether it had to switch; fails when it cannot (offline).
 */
export const finishProfileSwitch = async () => {
  const userId = (await messapp.auth.getSession()).data.session?.user.id;
  if (!userId) return false;
  const owner = readOwner(userId);
  if (!owner || owner === userId) return false;
  await restoreProfileFromFriends(userId);
  // Not its result: a restore that was already on its way can have made the switch.
  return localStorage.getItem(OWNER_KEY) === userId;
};

/**
 * Pushes the local profile (name, bio, avatar, banner) to the Friends server so
 * friends see what the user edits in Chimaera. No-op when not signed in to Friends.
 * `status` is Friends-only; omit it to keep the saved one and its expiry.
 */
export const syncLocalProfileToFriends = async (status?: {
  text: string;
  expiresAt: string | null;
}) => {
  const userId = (await messapp.auth.getSession()).data.session?.user.id;
  if (!userId) return;

  // A device that never read the saved profile would overwrite it with its own blanks.
  // Nor may one that still holds another account's profile save that as this one's.
  if (
    !localStorage.getItem(versionKey(userId)) ||
    localStorage.getItem(OWNER_KEY) !== userId
  ) {
    await restoreProfileFromFriends(userId);
  }

  const [me, current] = await Promise.all([
    window.electron.getMe(),
    fetchMyChimaeraProfile(userId),
  ]);
  if (!me) return;

  const synced = readSynced(userId);
  const nextSynced: SyncedImages = {};

  const image = async (kind: ProfileImageKind, local: string | null) => {
    const uploaded = current?.[`${kind}_url`] ?? null;
    if (!local) return null;
    if (!local.startsWith("local:")) return local;
    if (local === synced[kind] && uploaded) {
      nextSynced[kind] = local;
      return uploaded;
    }

    const url = await uploadProfileImage(userId, await toFile(local), kind);
    nextSynced[kind] = local;
    return url;
  };

  const statusText =
    (status ? status.text : current?.status_text)?.trim() || null;

  // shortcut: clamps to the server's column limits, so a longer local bio is cut for friends; upgrade by raising the limits server-side.
  const version = await saveMyChimaeraProfile(userId, {
    display_name: me.displayName.slice(0, PROFILE_LIMITS.display_name),
    bio: me.bio?.slice(0, PROFILE_LIMITS.bio) || null,
    status_text: statusText,
    status_expires_at: statusText
      ? ((status ? status.expiresAt : current?.status_expires_at) ?? null)
      : null,
    avatar_url: await image("avatar", me.profileImageUrl),
    banner_url: await image("banner", me.backgroundImageUrl),
  });

  try {
    localStorage.setItem(versionKey(userId), version);
    localStorage.setItem(syncedKey(userId), JSON.stringify(nextSynced));
  } catch {
    // Worst case the next save re-uploads the images.
  }
};
