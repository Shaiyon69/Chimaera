import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { User, Users } from "lucide-react";
import type { LibraryGame } from "@types";
import { usePresence } from "../friends/messapp/presence";
import { shownName } from "../friends/messapp/profile-merge";
import {
  useAcceptedFriends,
  useMessappUserId,
} from "../friends/messapp/use-messapp";
import { groupFriendsByGame } from "./friends-playing-core";
import "./friends-playing-badge.scss";

const FriendsByGameContext = createContext(new Map<string, string[]>());

/** One presence subscription for the whole library; only badges re-render when it changes. */
export function PlayingFriendsProvider({
  children,
}: Readonly<{ children: ReactNode }>) {
  const friends = useAcceptedFriends(useMessappUserId());
  const presenceOf = usePresence(friends.map((f) => f.profile.id));

  // Keyed by content: the library re-renders on every scroll step.
  const entries = JSON.stringify([
    ...groupFriendsByGame(
      friends.map(({ profile }) => ({
        name: shownName(profile),
        playing: presenceOf(profile.id).playing,
      }))
    ),
  ]);
  const friendsByGame = useMemo(
    () => new Map<string, string[]>(JSON.parse(entries)),
    [entries]
  );

  return (
    <FriendsByGameContext.Provider value={friendsByGame}>
      {children}
    </FriendsByGameContext.Provider>
  );
}

/** One person when a friend is in this game, a group when several are. */
export function FriendsPlayingBadge({
  game,
}: Readonly<{ game: Pick<LibraryGame, "shop" | "objectId"> }>) {
  const { t } = useTranslation("library");
  const names = useContext(FriendsByGameContext).get(
    `${game.shop}-${game.objectId}`
  );
  if (!names) return null;

  const label = t("friend_playing", {
    count: names.length,
    names: names.join(", "),
  });
  const Icon = names.length > 1 ? Users : User;

  return (
    <span
      className="friends-playing-badge"
      role="img"
      aria-label={label}
      title={label}
    >
      <Icon size={14} strokeWidth={2.5} aria-hidden="true" />
    </span>
  );
}
