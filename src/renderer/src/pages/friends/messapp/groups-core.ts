import { shownName } from "./profile-merge.js";

export interface GroupPerson {
  id: string;
  username: string;
  display_name?: string | null;
}

interface NamedGroup {
  name: string | null;
  members: { profile: GroupPerson }[];
}

const others = (group: NamedGroup, myId: string) =>
  group.members.map((m) => m.profile).filter((p) => p.id !== myId);

/** The group's name, or its other members' names; `fallback` when everyone else left. */
export const groupTitle = (group: NamedGroup, myId: string, fallback: string) =>
  group.name || others(group, myId).map(shownName).join(", ") || fallback;

/** A group in the shape of a person, for the rows and avatars both share. */
export const groupProfile = (
  group: NamedGroup & { id: string; photo_url?: string | null },
  myId: string,
  fallback: string
) => ({
  id: group.id,
  username: groupTitle(group, myId, fallback),
  avatar_url: group.photo_url,
  unique_tag: null,
  public_key: null,
});

/** First letters of up to two other members, standing in for a group photo. */
export const groupInitials = (group: NamedGroup, myId: string) =>
  others(group, myId)
    .slice(0, 2)
    .map((p) => ([...shownName(p).trim()][0] ?? "").toUpperCase())
    .join("");

/** The refusals of the group functions (Supabase) that the user can act on. */
export const groupErrorKey = (err: unknown) => {
  const text = String(err);
  if (text.includes("you can only add friends")) return "group_error_friends";
  if (/cannot add this person|not accepting messages/.test(text)) {
    return "group_error_refused";
  }
  if (text.includes("at most 50 people")) return "group_error_full";
  if (text.includes("only group admins")) return "group_error_admin";
  return null;
};
