import { createContext, useContext } from "react";
import { useTranslation } from "react-i18next";
import { Download, MonitorOff, Play } from "lucide-react";
import {
  actionFor,
  lastKnownPc,
  remoteKey,
  type LatestUnlock,
  type PcState,
  type RemoteAction,
} from "../friends/messapp/device-remote-core";
import type { LibraryRow } from "../friends/messapp/library-sync-core";

export interface PcGame {
  shop: string;
  objectId: string;
  title: string;
}

export interface PcRemote {
  /** The PCs that take commands now. */
  pcs: PcState[];
  /** Installed games, from the last time a PC was connected; null before the first time. */
  installed: Set<string> | null;
  /** The PC's whole library, empty until it loads. */
  rows: LibraryRow[];
  /** From the last time a PC was connected. */
  latest: LatestUnlock | null;
  pendingKey: string | null;
  run: (
    game: PcGame,
    target: { action: RemoteAction; pcId: string }
  ) => Promise<void>;
  explainOffline: () => void;
}

export const PcRemoteContext = createContext<PcRemote | null>(null);

/** Null on the PC itself. */
export const usePcRemote = () => useContext(PcRemoteContext);

/**
 * What the phone's button for this game does on the PC; null when it can do nothing.
 * Without a PC it shows what the game last offered, and a tap explains how to connect.
 */
export function usePcAction(game: PcGame) {
  const { t } = useTranslation("my_pc");
  const remote = usePcRemote();
  if (!remote) return null;

  const { pcs, installed, rows, pendingKey, run, explainOffline } = remote;
  const isOffline = pcs.length === 0;
  const target = actionFor(
    isOffline ? [lastKnownPc(installed)] : pcs,
    game.shop,
    game.objectId
  );
  if (!target) return null;

  const key = remoteKey(game.shop, game.objectId);
  const canLaunch = target.action === "launch";
  if (isOffline) {
    return {
      canLaunch: false,
      label: `${t(target.action)}, ${t("offline")}`,
      // Before the first connection nobody knows what is installed.
      Icon: !installed ? MonitorOff : canLaunch ? Play : Download,
      disabled: false,
      onClick: explainOffline,
    };
  }
  // The PC refuses to install a game that is not in its library.
  if (
    !canLaunch &&
    !rows.some((row) => remoteKey(row.shop, row.object_id) === key)
  ) {
    return null;
  }

  const isRunning = pcs.some((pc) => pc.running === key);
  const label =
    pendingKey === key
      ? t("sending")
      : isRunning
        ? t("playing_now")
        : t(target.action);

  return {
    canLaunch,
    label,
    Icon: canLaunch ? Play : Download,
    disabled: pendingKey !== null || isRunning,
    onClick: () => void run(game, target),
  };
}
