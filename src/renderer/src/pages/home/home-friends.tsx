import { useNavigate } from "react-router-dom";

import { buildGameDetailsPath } from "@renderer/helpers";
import type { GameShop } from "@types";
import { ActiveFriends } from "../friends/active-friends";
import { usePresence } from "../friends/messapp/presence";
import {
  useAcceptedFriends,
  useMessappUserId,
} from "../friends/messapp/use-messapp";

/** Online friends, players first. Shows nothing when no friend is online. */
export function HomeFriends() {
  const navigate = useNavigate();
  const friends = useAcceptedFriends(useMessappUserId());
  const presenceOf = usePresence(friends.map((f) => f.profile.id));
  const isPlaying = (friend: (typeof friends)[number]) =>
    Number(Boolean(presenceOf(friend.profile.id).playing));

  return (
    <ActiveFriends
      friends={friends
        .filter((friend) => presenceOf(friend.profile.id).online)
        .sort((a, b) => isPlaying(b) - isPlaying(a))}
      presenceOf={presenceOf}
      showGames
      // A friend in a game opens that game's page; otherwise their chat.
      onSelect={({ profile }) => {
        const { playing } = presenceOf(profile.id);
        navigate(
          playing
            ? buildGameDetailsPath({
                shop: playing.shop as GameShop,
                objectId: playing.objectId,
                title: playing.title,
              })
            : `/friends?chat=${profile.id}`
        );
      }}
    />
  );
}
