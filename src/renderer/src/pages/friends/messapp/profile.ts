import { logger } from "@renderer/logger";

import { messapp } from "./client";
import { IMAGE_TYPES } from "./attachment-blob";
import type { ChimaeraProfile } from "./profile-merge";

const APP = "chimaera";
const COLUMNS =
  "profile_id, display_name, avatar_url, status_text, status_expires_at, bio, banner_url";
const MAX_PROFILE_IMAGE_BYTES = 5 * 1024 * 1024;

export type ProfileImageKind = "avatar" | "banner";

export class ProfileImageError extends Error {
  constructor(readonly kind: "type" | "size") {
    super(`Profile image rejected: ${kind}`);
  }
}

export const fetchChimaeraProfiles = async (ids: string[]) => {
  const profiles = new Map<string, ChimaeraProfile>();
  if (!ids.length) return profiles;

  const { data, error } = await messapp
    .from("app_profiles")
    .select(COLUMNS)
    .eq("app", APP)
    .in("profile_id", ids);
  if (error) throw new Error(error.message);

  for (const row of data as (ChimaeraProfile & { profile_id: string })[]) {
    profiles.set(row.profile_id, row);
  }
  return profiles;
};

export const fetchMyChimaeraProfile = async (myId: string) =>
  (await fetchChimaeraProfiles([myId])).get(myId) ?? null;

export const fetchMyUsername = async (myId: string) => {
  const { data, error } = await messapp
    .from("profiles")
    .select("username")
    .eq("id", myId)
    .single();
  if (error) throw new Error(error.message);
  return data.username as string;
};

/** When the saved profile last changed; null when there is none. */
export const fetchMyProfileVersion = async (myId: string) => {
  const { data, error } = await messapp
    .from("app_profiles")
    .select("updated_at")
    .eq("app", APP)
    .eq("profile_id", myId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.updated_at as string | undefined) ?? null;
};

/** Returns the saved row's version. */
export const saveMyChimaeraProfile = async (
  myId: string,
  fields: ChimaeraProfile
) => {
  const { data, error } = await messapp
    .from("app_profiles")
    .upsert(
      {
        profile_id: myId,
        app: APP,
        ...fields,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "profile_id,app" }
    )
    .select("updated_at")
    .single();
  if (error) throw new Error(error.message);
  return data.updated_at as string;
};

/**
 * Uploads a game's own cover so other devices and friends can see it. The name comes from
 * the content, so the same picture is stored once.
 */
export const uploadGameArt = async (userId: string, file: File) => {
  const type = file.type.toLowerCase();
  if (!IMAGE_TYPES.includes(type)) throw new ProfileImageError("type");
  if (file.size > MAX_PROFILE_IMAGE_BYTES) throw new ProfileImageError("size");

  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", await file.arrayBuffer())
  );
  const hash = Array.from(digest, (b) => b.toString(16).padStart(2, "0"));
  const name = `${userId}-avatar-game-${hash.join("")}.${type.split("/")[1]}`;

  const bucket = messapp.storage.from("avatars");
  const { error } = await bucket.upload(name, file, {
    contentType: type,
    cacheControl: "31536000",
    upsert: false,
  });
  if (error && !/already exists/i.test(error.message)) {
    throw new Error(error.message);
  }
  return bucket.getPublicUrl(name).data.publicUrl;
};

/**
 * Uploads to the public `avatars` bucket. Its policy needs every object name to
 * start with `<uid>-avatar-`, so banners, server and group pictures carry an infix after that prefix.
 */
export const uploadProfileImage = async (
  userId: string,
  file: File,
  kind: ProfileImageKind | "server" | "group"
) => {
  const type = file.type.toLowerCase();
  if (!IMAGE_TYPES.includes(type)) throw new ProfileImageError("type");
  if (file.size > MAX_PROFILE_IMAGE_BYTES) throw new ProfileImageError("size");

  const ext =
    /\.([a-z0-9]{2,5})$/i.exec(file.name)?.[1]?.toLowerCase() ?? "webp";
  const name = `${userId}-avatar-${kind === "avatar" ? "" : `${kind}-`}${crypto.randomUUID()}.${ext}`;

  const { error } = await messapp.storage.from("avatars").upload(name, file, {
    contentType: type,
    cacheControl: "31536000",
    upsert: false,
  });
  if (error) throw new Error(error.message);

  return messapp.storage.from("avatars").getPublicUrl(name).data.publicUrl;
};

/**
 * Deletes a server or group picture I uploaded. Anyone who manages the server or group can point
 * it at any address, so only the name `uploadProfileImage` gives such pictures counts.
 */
export const deletePicture = async (
  userId: string,
  url: string,
  kind: "server" | "group"
) => {
  const name = url.split("/avatars/")[1];
  if (!name?.startsWith(`${userId}-avatar-${kind}-`)) return;
  const { error } = await messapp.storage.from("avatars").remove([name]);
  if (error) logger.error("Failed to delete a picture", error.message);
};
