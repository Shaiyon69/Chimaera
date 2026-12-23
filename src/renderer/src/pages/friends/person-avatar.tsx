import { Avatar } from "@renderer/components";
import type { MessappProfile } from "./messapp/api";
import { shownName } from "./messapp/profile-merge";
import { tintFor } from "../library/library-game-row";

interface PersonAvatarProps {
  profile: MessappProfile;
  large?: boolean;
  /** Beside a run of messages. */
  small?: boolean;
  /** Letters to show without a photo; the name's first letter by default. */
  initials?: string;
}

/** A photo, or tinted letters without one. Decorative: the name always stands beside it. */
export function PersonAvatar({
  profile,
  large,
  small,
  initials,
}: Readonly<PersonAvatarProps>) {
  if (profile.avatar_url) {
    const size = small ? 28 : large ? 52 : 44;
    return <Avatar size={size} src={profile.avatar_url} alt="" />;
  }

  const name = shownName(profile);
  const [background, color] = tintFor(name);
  return (
    <span
      className={`friends__letter ${large ? "friends__letter--large" : ""} ${small ? "friends__letter--small" : ""}`}
      style={{ background, color }}
      aria-hidden="true"
    >
      {initials || name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
