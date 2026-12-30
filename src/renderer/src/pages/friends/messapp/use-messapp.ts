import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";

import { isWebsite } from "@renderer/device";
import { logger } from "@renderer/logger";

import { messapp } from "./client";
import {
  fetchFriends,
  onFriendsChange,
  provePassword,
  signOut,
  unlockKeyring,
  type FriendRow,
} from "./api";
import { removeMyFiles } from "./attachments";
import { createKeyring, type DmKeyring } from "./dm-crypto";
import { clearLists } from "./list-cache";

const friendsCacheKey = (userId: string) => `messapp:friends:${userId}`;

export const readFriendsCache = (userId: string): FriendRow[] => {
  try {
    return JSON.parse(localStorage.getItem(friendsCacheKey(userId)) ?? "[]");
  } catch {
    return [];
  }
};

// Supabase refreshes the access token in the background; reading it fresh
// each time (rather than from a closure) keeps the main process's session
// check from failing on a token that expired since the last render.
export const currentAccessToken = async () =>
  (await messapp.auth.getSession()).data.session?.access_token ?? null;

export const currentUserId = async () =>
  (await messapp.auth.getSession()).data.session?.user.id ?? null;

export type FriendsStatus = "loading" | "ready" | "error";

/** Drops Chimaera's old key entry and cached lists, then ends the session. The shared
 * key vault stays, as on a Messapp sign-out: Messapp desktop and Purrch on this PC use it. */
export const logoutMessapp = async (userId: string | null) => {
  try {
    // The website never had the old key entry.
    const token = isWebsite ? null : await currentAccessToken();
    if (token) await window.electron.clearMessappKey(token);
  } catch (err) {
    logger.error("Failed to clear saved key", err);
  }

  try {
    await signOut();
  } finally {
    // Last, because a refresh that ends during the sign-out writes the lists again.
    if (userId) {
      localStorage.removeItem(friendsCacheKey(userId));
      clearLists(userId);
    }
  }
};

/** Deletes the account for good, online and on this device. Safe to retry when it throws. */
export const deleteMessappAccount = async (password: string) => {
  await provePassword(password);
  const userId = await currentUserId();
  const token = await currentAccessToken();
  if (!userId || !token) throw new Error("Not signed in");

  await removeMyFiles(userId);
  await window.electron.chatDeleteAccount(token);

  // The account is gone: whatever fails from here on must not read as "not deleted".
  await logoutMessapp(userId).catch((err) =>
    logger.error("Failed to end the session of a deleted account", err)
  );
  for (const key of Object.keys(localStorage)) {
    if (key.includes(userId)) localStorage.removeItem(key);
  }
};

/** The signed-in Friends user id, for UI outside the Friends page. */
export function useMessappUserId() {
  const [userId, setUserId] = useState<string | null>(null);

  useEffect(() => {
    messapp.auth
      .getSession()
      .then(({ data }) => setUserId(data.session?.user.id ?? null));

    const { data } = messapp.auth.onAuthStateChange((_event, next) =>
      setUserId(next?.user.id ?? null)
    );

    return () => data.subscription.unsubscribe();
  }, []);

  return userId;
}

/** Accepted friends, cached first so the list shows straight away. */
export function useAcceptedFriends(userId: string | null) {
  const [friends, setFriends] = useState<FriendRow[]>([]);

  useEffect(() => {
    if (!userId) return setFriends([]);
    setFriends(readFriendsCache(userId));
    let current = true;
    const load = () =>
      fetchFriends(userId)
        .then((rows) => {
          if (current) setFriends(rows);
        })
        .catch((err) => logger.error("Failed to load friends", err));
    void load();
    const stop = onFriendsChange(load);
    return () => {
      current = false;
      stop();
    };
  }, [userId]);

  return friends.filter((f) => f.friendship.status === "accepted");
}

export function useMessapp() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [keyring, setKeyring] = useState<DmKeyring | null>(null);
  const [friends, setFriends] = useState<FriendRow[]>([]);
  const [friendsStatus, setFriendsStatus] = useState<FriendsStatus>("loading");

  const userId = session?.user.id ?? null;

  useEffect(() => {
    messapp.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });

    const { data } = messapp.auth.onAuthStateChange((_event, next) =>
      setSession(next)
    );

    return () => data.subscription.unsubscribe();
  }, []);

  // The cache shows the last list instantly and while offline.
  const refreshFriends = useCallback(async () => {
    if (!userId) return;

    const rows = await fetchFriends(userId);
    setFriends(rows);
    setFriendsStatus("ready");
    localStorage.setItem(friendsCacheKey(userId), JSON.stringify(rows));
  }, [userId]);

  const retryFriends = useCallback(async () => {
    setFriendsStatus("loading");
    try {
      await refreshFriends();
    } catch (err) {
      logger.error("Failed to load friends", err);
      setFriendsStatus("error");
    }
  }, [refreshFriends]);

  useEffect(() => {
    if (!userId) {
      setFriends([]);
      setKeyring(null);
      return;
    }

    const cached = readFriendsCache(userId);
    setFriends(cached);
    // A cached list is shown straight away; only an empty one needs the loading state.
    setFriendsStatus(cached.length ? "ready" : "loading");
    retryFriends();

    // The website reads old messages from the chat store, not with the old key.
    if (isWebsite) return;
    // Saved by a previous unlock or by Messapp desktop on this PC (one shared OS vault),
    // keyed in Rust by a session it verifies for itself.
    (async () => {
      const token = await currentAccessToken();
      if (!token) return;

      const saved = await window.electron.loadMessappKey(token);
      if (saved) setKeyring(await createKeyring(saved.private, saved.legacy));
    })().catch((err) => logger.error("Failed to load saved key", err));
  }, [userId, retryFriends]);

  // The list on screen stays if this fails; the next change tries again.
  useEffect(
    () =>
      onFriendsChange(() => {
        refreshFriends().catch((err) =>
          logger.error("Failed to refresh friends", err)
        );
      }),
    [refreshFriends]
  );

  const unlock = useCallback(async (pin: string) => {
    if (isWebsite) return;
    const token = await currentAccessToken();
    if (!token) throw new Error("Not signed in");

    const { keyring: unlocked, privateJwk } = await unlockKeyring(pin);
    await window.electron.saveMessappKey(token, privateJwk);
    setKeyring(unlocked);
  }, []);

  return {
    ready,
    userId,
    keyring,
    friends,
    friendsStatus,
    refreshFriends,
    retryFriends,
    unlock,
  };
}
