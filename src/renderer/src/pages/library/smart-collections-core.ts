import type { BacklogStatus, HowLongToBeatCategory, LibraryGame } from "@types";
import { getDisplayedPlayTimeInMilliseconds } from "../../../../shared/playtime.js";

export const SHORT_GAME_HOURS = 10;

export type SmartCollectionId =
  | `__${BacklogStatus}__`
  | "__unplayed__"
  | "__short__";

export const SMART_COLLECTION_IDS: SmartCollectionId[] = [
  "__playing__",
  "__finished__",
  "__dropped__",
  "__unplayed__",
  "__short__",
];

export const isSmartCollectionId = (
  id: string | null
): id is SmartCollectionId =>
  (SMART_COLLECTION_IDS as (string | null)[]).includes(id);

/** Main-story hours from HowLongToBeat, which writes "8½ Hours" and "50 Mins". */
export const mainStoryHours = (
  categories: HowLongToBeatCategory[] | null
): number | null => {
  const main = categories?.find(({ title }) => title === "Main Story");
  const match = main?.duration.match(/^(\d*)(½?) (Hours?|Mins?)$/);
  if (!match || (!match[1] && !match[2])) return null;
  const value = Number(match[1]) + (match[2] ? 0.5 : 0);
  return match[3].startsWith("Min") ? value / 60 : value;
};

export const inSmartCollection = (
  game: LibraryGame,
  id: SmartCollectionId,
  isInstalled: (game: LibraryGame) => boolean,
  hours: number | null | undefined
): boolean => {
  if (id === "__unplayed__") {
    return (
      isInstalled(game) &&
      !game.lastTimePlayed &&
      getDisplayedPlayTimeInMilliseconds(game) === 0
    );
  }
  if (id === "__short__") return hours != null && hours < SHORT_GAME_HOURS;
  return id === `__${game.backlogStatus}__`;
};
