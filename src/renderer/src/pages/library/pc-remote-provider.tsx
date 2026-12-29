import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { isAndroidApp } from "@renderer/device";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import { useRemotePcs } from "../friends/messapp/device-remote";
import {
  remoteKey,
  type LatestUnlock,
} from "../friends/messapp/device-remote-core";
import { fetchServerRows } from "../friends/messapp/library-sync";
import type { LibraryRow } from "../friends/messapp/library-sync-core";
import { PcRemoteContext, type PcRemote } from "./use-pc-action";

const NO_ROWS: LibraryRow[] = [];

/** On the phone, connects the library and the game page to the user's PC. Mount once. */
export function PcRemoteProvider({
  userId,
  children,
}: Readonly<{ userId: string | null; children: ReactNode }>) {
  const { t } = useTranslation("my_pc");
  const { showSuccessToast, showErrorToast, showWarningToast } = useToast();
  const phoneUserId = isAndroidApp ? userId : null;
  const { pcs, send } = useRemotePcs(phoneUserId);
  const [rows, setRows] = useState(NO_ROWS);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const isOnline = pcs.length > 0;

  useEffect(() => setRows(NO_ROWS), [phoneUserId]);

  // Again whenever a PC connects, since its library may have changed.
  useEffect(() => {
    if (!phoneUserId) return;
    let live = true;
    fetchServerRows(phoneUserId)
      .then((result) => live && setRows(result))
      .catch((error) => logger.error("Could not load the PC library", error));
    return () => {
      live = false;
    };
  }, [phoneUserId, isOnline]);

  // A string, so the library is rebuilt only when the installed games really changed.
  const shared = isOnline
    ? JSON.stringify([...new Set(pcs.flatMap((pc) => pc.installed))].sort())
    : null;
  const storageKey = `pc-installed-${phoneUserId}`;
  useEffect(() => {
    if (shared) localStorage.setItem(storageKey, shared);
  }, [shared, storageKey]);
  const installed = useMemo(() => {
    const keys = shared ?? localStorage.getItem(storageKey);
    return keys ? new Set<string>(JSON.parse(keys)) : null;
  }, [shared, storageKey]);

  const online = pcs.find((pc) => pc.latest)?.latest;
  const sharedLatest = online ? JSON.stringify(online) : null;
  const latestKey = `pc-latest-${phoneUserId}`;
  useEffect(() => {
    if (sharedLatest) localStorage.setItem(latestKey, sharedLatest);
  }, [sharedLatest, latestKey]);
  const latest = useMemo<LatestUnlock | null>(
    () => JSON.parse(sharedLatest ?? localStorage.getItem(latestKey) ?? "null"),
    [sharedLatest, latestKey]
  );

  const run = useCallback<PcRemote["run"]>(
    async ({ shop, objectId, title }, target) => {
      setPendingKey(remoteKey(shop, objectId));
      const error = await send({ ...target, shop, objectId });
      setPendingKey(null);
      if (error) showErrorToast(title, t(`error_${error}`));
      else showSuccessToast(title, t(`${target.action}_sent`));
    },
    [send, showErrorToast, showSuccessToast, t]
  );

  const explainOffline = useCallback(
    () => showWarningToast(t("offline"), t("offline_hint"), 8000),
    [showWarningToast, t]
  );

  const value = useMemo(
    () =>
      isAndroidApp
        ? { pcs, installed, rows, latest, pendingKey, run, explainOffline }
        : null,
    [pcs, installed, rows, latest, pendingKey, run, explainOffline]
  );

  return (
    <PcRemoteContext.Provider value={value}>
      {children}
    </PcRemoteContext.Provider>
  );
}
