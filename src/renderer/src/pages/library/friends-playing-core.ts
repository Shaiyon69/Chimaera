export interface FriendActivity {
  name: string;
  playing: { shop: string; objectId: string } | null;
}

/** Names of the friends in each game, keyed `shop-objectId`. */
export const groupFriendsByGame = (
  friends: FriendActivity[]
): Map<string, string[]> => {
  const games = new Map<string, string[]>();
  for (const { name, playing } of friends) {
    if (!playing) continue;
    const key = `${playing.shop}-${playing.objectId}`;
    games.set(key, [...(games.get(key) ?? []), name]);
  }
  return games;
};
