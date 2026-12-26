import { useEffect, useRef } from "react";

import { useAppSelector, useLibrary } from "@renderer/hooks";
import { logger } from "@renderer/logger";

import { messapp } from "./client";
import {
  diff,
  isoDate,
  localArt,
  rowKey,
  toRows,
  type LibraryRow,
  type SyncableGame,
} from "./library-sync-core";
import { uploadGameArt } from "./profile";
import { toFile } from "./sync-profile";

const TABLE = "chimaera_library";
const COLUMNS =
  "profile_id, shop, object_id, title, icon_url, playtime_ms, last_played_at, achievements_unlocked, achievements_total";
/** PostgREST answers at most 1000 rows by default. */
const PAGE = 1000;
const UPSERT_BATCH = 500;
/** Ids per delete request, so the query string stays short. */
const DELETE_BATCH = 100;
const FIRST_SYNC_MS = 5_000;
const DEBOUNCE_MS = 30_000;
/** After a game ends, so friends soon see it as the last played. */
const GAME_ENDED_MS = 2_000;

export const fetchServerRows = async (userId: string) => {
  const rows: LibraryRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await messapp
      .from(TABLE)
      .select(COLUMNS)
      .eq("profile_id", userId)
      .order("shop")
      .order("object_id")
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data as LibraryRow[]));
    if (data.length < PAGE) return rows;
  }
};

/** Friends' libraries read during this run, so a profile opened again shows at once. */
let friendRows = new Map<string, LibraryRow[]>();
messapp.auth.onAuthStateChange((event) => {
  // A new map, so a read still on its way ends up in the dropped one.
  if (event === "SIGNED_OUT") friendRows = new Map();
});

export const knownFriendRows = (userId: string) => friendRows.get(userId);

export const fetchFriendRows = async (userId: string) => {
  const target = friendRows;
  const rows = await fetchServerRows(userId);
  target.set(userId, rows);
  return rows;
};

/** The game someone played last, or null when they share none. */
export const fetchLastPlayed = async (userId: string) => {
  const { data, error } = await messapp
    .from(TABLE)
    .select("shop, object_id, title, icon_url")
    .eq("profile_id", userId)
    .not("last_played_at", "is", null)
    .order("last_played_at", { ascending: false })
    .limit(1)
    .maybeSingle()
    .overrideTypes<
      Pick<LibraryRow, "shop" | "object_id" | "title" | "icon_url">,
      { merge: false }
    >();
  if (error) throw error;
  return data;
};

const push = async (
  userId: string,
  server: LibraryRow[],
  local: LibraryRow[]
) => {
  const { upsert, remove } = diff(server, local);
  for (let i = 0; i < upsert.length; i += UPSERT_BATCH) {
    const { error } = await messapp
      .from(TABLE)
      .upsert(upsert.slice(i, i + UPSERT_BATCH), {
        onConflict: "profile_id,shop,object_id",
      });
    if (error) throw error;
  }

  const byShop = new Map<string, string[]>();
  for (const row of remove) {
    byShop.set(row.shop, [...(byShop.get(row.shop) ?? []), row.object_id]);
  }
  for (const [shop, ids] of byShop) {
    for (let i = 0; i < ids.length; i += DELETE_BATCH) {
      const { error } = await messapp
        .from(TABLE)
        .delete()
        .eq("profile_id", userId)
        .eq("shop", shop)
        .in("object_id", ids.slice(i, i + DELETE_BATCH));
      if (error) throw error;
    }
  }
};

/** Uploaded copies by local address, so a picture is read once per run of the app. */
const uploadedArt = new Map<string, string>();

/** Gives games whose picture is only on this PC a web address for it. */
const withSharedArt = async (
  userId: string,
  games: SyncableGame[],
  server: LibraryRow[]
) => {
  const saved = new Map(server.map((row) => [rowKey(row), row.icon_url]));
  return Promise.all(
    games.map(async (game) => {
      const local = localArt(game);
      if (!local) return game;
      let iconUrl = uploadedArt.get(local);
      try {
        if (!iconUrl) {
          iconUrl = await uploadGameArt(userId, await toFile(local));
          uploadedArt.set(local, iconUrl);
        }
        return { ...game, iconUrl };
      } catch (err) {
        logger.error("Game picture upload failed", err);
        // Keep the copy shared earlier.
        const old = saved.get(
          rowKey({ shop: game.shop, object_id: game.objectId })
        );
        return { ...game, iconUrl: old };
      }
    })
  );
};

/** Local store first: a new PC has to get the saved games back before it may push its own list. */
const restore = (userId: string, rows: LibraryRow[], mirror: boolean) =>
  window.electron.restoreLibrary(
    userId,
    rows.map((row) => ({
      ...row,
      last_played_at: isoDate(row.last_played_at),
    })),
    mirror
  );

/** The phone's side: the PC's saved library, with playtimes, copied into the phone's own. */
export function useLibraryMirror(userId: string | null) {
  const { updateLibrary } = useLibrary();

  useEffect(() => {
    if (!userId) return;

    const run = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const rows = await fetchServerRows(userId);
        if (await restore(userId, rows, true)) await updateLibrary();
      } catch (err) {
        logger.error("Library restore failed", err);
      }
    };

    void run();
    document.addEventListener("visibilitychange", run);
    return () => document.removeEventListener("visibilitychange", run);
  }, [userId, updateLibrary]);
}

/**
 * Keeps MESSAPP's chimaera_library in step with this library, so friends see it
 * (link plan milestone 4). Only games friends may see are sent; mount once, app-wide.
 */
export function useLibrarySync(userId: string | null) {
  const games = useAppSelector((state) => state.library.value);
  const hasLoaded = useAppSelector((state) => state.library.hasLoaded);
  const isPlaying = useAppSelector(
    (state) => state.gameRunning.gameRunning !== null
  );
  const wasPlaying = useRef(false);
  // Stays set until a sync starts, so a library change meanwhile does not bring back the long wait.
  const gameEnded = useRef(false);
  const { updateLibrary } = useLibrary();
  // What the server holds after the last good sync; null means read it again first.
  const synced = useRef<{ userId: string; rows: LibraryRow[] } | null>(null);
  // One sync at a time, so two writes never race.
  const queue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (wasPlaying.current && !isPlaying) gameEnded.current = true;
    wasPlaying.current = isPlaying;
    if (!userId || !hasLoaded) return;

    const run = async () => {
      try {
        let server = synced.current?.rows;
        if (!server || synced.current?.userId !== userId) {
          server = await fetchServerRows(userId);
          if (await restore(userId, server, false)) {
            await updateLibrary();
          }
        }
        // Read now, not from the render: a list from before the restore would delete saved rows.
        const library = await window.electron.getLibrary(true);
        const local = toRows(
          await withSharedArt(userId, library, server),
          userId
        );
        await push(userId, server, local);
        synced.current = { userId, rows: local };
      } catch (err) {
        // A part-written sync leaves the server unknown; the next one reads it again.
        synced.current = null;
        logger.error("Library sync failed", err);
      }
    };

    const settled =
      synced.current?.userId === userId ? DEBOUNCE_MS : FIRST_SYNC_MS;
    const timer = setTimeout(
      () => {
        gameEnded.current = false;
        queue.current = queue.current.then(run);
      },
      gameEnded.current ? GAME_ENDED_MS : settled
    );
    return () => clearTimeout(timer);
  }, [userId, hasLoaded, games, isPlaying, updateLibrary]);
}
