import type { ChatGroup } from "./api";
import { squarePhoto } from "./attachments";
import { messapp } from "./client";
import { deletePicture, uploadProfileImage } from "./profile";

/**
 * Sets the group's photo, or clears it with null. Like the group's name it is not encrypted:
 * the server can see it, and so can anyone who has its address.
 */
export const saveGroupPhoto = async (
  userId: string,
  group: ChatGroup,
  file: File | null
) => {
  const url =
    file &&
    (await uploadProfileImage(userId, await squarePhoto(file), "group"));
  // Selected back: an update the server's rules filter out is not an error by itself.
  const { error } = await messapp
    .from("dm_rooms")
    .update({ photo_url: url })
    .eq("id", group.id)
    .select("id")
    .single();
  if (error) {
    // Without a code the answer was lost, and the group may already show the new photo.
    if (error.code && url) await deletePicture(userId, url, "group");
    throw error;
  }
  if (group.photo_url) await deletePicture(userId, group.photo_url, "group");
};
