import type { LibraryGame } from "@types";
import { remoteKey } from "../friends/messapp/device-remote-core.js";
import { toUserGame } from "../friends/messapp/friend-profile-core.js";
import type { LibraryRow } from "../friends/messapp/library-sync-core.js";

const PC_ONLY_PREFIX = "pc:";

/** A game the phone knows only from the PC's list, so nothing stored on the phone can change. */
export const isPcOnly = (game: { id?: string }) =>
  game.id?.startsWith(PC_ONLY_PREFIX) ?? false;

const keyOf = (game: { shop: string; objectId: string }) =>
  remoteKey(game.shop, game.objectId);

/** The game as the PC has it: every "is it installed" check then answers for the PC. */
export const asOnPc = (
  game: LibraryGame,
  installed: Set<string> | null
): LibraryGame => {
  const onPc = installed?.has(keyOf(game)) ?? false;
  return {
    ...game,
    executablePath: onPc ? (game.executablePath ?? keyOf(game)) : null,
    installedSizeInBytes: onPc ? game.installedSizeInBytes : null,
    discs: onPc ? game.discs : [],
    selectedDiscPath: onPc ? (game.selectedDiscPath ?? keyOf(game)) : null,
  };
};

/** The PC's games that the phone's own library lacks; `known` includes the hidden ones. */
export const pcOnlyGames = (
  rows: LibraryRow[],
  known: LibraryGame[]
): LibraryGame[] => {
  const seen = new Set(
    known.flatMap((game) => [
      keyOf(game),
      // Copies from other launchers already show as one game.
      ...(game.linkedGames ?? []).map(keyOf),
    ])
  );
  return rows
    .filter((row) => !seen.has(remoteKey(row.shop, row.object_id)))
    .map((row) => ({
      ...toUserGame(row),
      id: `${PC_ONLY_PREFIX}${remoteKey(row.shop, row.object_id)}`,
      remoteId: null,
      isDeleted: false,
      download: null,
      playTimeInMilliseconds: row.playtime_ms,
    }));
};
