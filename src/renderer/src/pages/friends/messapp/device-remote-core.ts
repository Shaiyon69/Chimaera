/** Messages on the private `device:<user id>` topic, between a phone and its owner's PCs. */

export type RemoteAction = "launch" | "install";

/** The newest achievement of the game played last. */
export interface LatestUnlock {
  /** The game's `remoteKey`. */
  key: string;
  name: string;
  icon: string | null;
}

/** What a PC shares through presence while it accepts commands. */
export interface PcState {
  pcId: string;
  /** Keys of the games this PC can start. */
  installed: string[];
  running: string | null;
  /** Missing from a PC on an older version. */
  latest?: LatestUnlock | null;
}

export interface RemoteCommand {
  id: string;
  pcId: string;
  action: RemoteAction;
  shop: string;
  objectId: string;
}

export const REMOTE_ERRORS = [
  "disabled",
  "not_found",
  "not_installed",
  "busy",
  "failed",
] as const;
export type RemoteError = (typeof REMOTE_ERRORS)[number];

export const remoteKey = (shop: string, objectId: string) =>
  `${shop}:${objectId}`;

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 200;

/** The command, or null when it is malformed or meant for another PC. */
export const parseCommand = (
  payload: unknown,
  pcId: string
): RemoteCommand | null => {
  const command = payload as Partial<RemoteCommand> | null;
  if (!command || command.pcId !== pcId) return null;
  const { id, action, shop, objectId } = command;
  if (!isText(id) || !isText(shop) || !isText(objectId)) return null;
  if (action !== "launch" && action !== "install") return null;
  return { id, pcId, action, shop, objectId };
};

export const parseError = (value: unknown): RemoteError | null =>
  value === null
    ? null
    : (REMOTE_ERRORS.find((code) => code === value) ?? "failed");

/** The newest unlock in a list that has it first; null while nothing is unlocked. */
export const latestUnlock = (
  key: string,
  achievements: { displayName: string; icon: string; unlocked: boolean }[]
): LatestUnlock | null => {
  const newest = achievements[0];
  return newest?.unlocked
    ? { key, name: newest.displayName, icon: newest.icon || null }
    : null;
};

const parseLatest = (value: unknown): LatestUnlock | null => {
  const latest = value as Partial<LatestUnlock> | null | undefined;
  if (!isText(latest?.key) || !isText(latest.name)) return null;
  // A picture stored on the PC cannot load here.
  const icon = latest.icon;
  const isOnline = typeof icon === "string" && icon.startsWith("https://");
  return { key: latest.key, name: latest.name, icon: isOnline ? icon : null };
};

/** The PCs in a presence state; a reconnecting PC can show twice, so the last entry per PC wins. */
export const parsePcs = (entries: unknown[]): PcState[] => {
  const pcs = new Map<string, PcState>();
  for (const entry of entries as Partial<PcState>[]) {
    if (!isText(entry?.pcId) || !Array.isArray(entry.installed)) continue;
    pcs.set(entry.pcId, {
      pcId: entry.pcId,
      installed: entry.installed.filter(isText),
      running: isText(entry.running) ? entry.running : null,
      latest: parseLatest(entry.latest),
    });
  }
  return [...pcs.values()];
};

/** What the phone can do with a game now, and on which PC; null when nothing. */
export const actionFor = (
  pcs: PcState[],
  shop: string,
  objectId: string
): { action: RemoteAction; pcId: string } | null => {
  const key = remoteKey(shop, objectId);
  const owners = pcs.filter((pc) => pc.installed.includes(key));
  const owner = owners.find((pc) => !pc.running) ?? owners[0];
  if (owner) return { action: "launch", pcId: owner.pcId };
  if (shop === "steam" && pcs[0]) {
    return { action: "install", pcId: pcs[0].pcId };
  }
  return null;
};

/** Stands in for a PC that is not connected, so its games keep their button. */
export const lastKnownPc = (installed: Set<string> | null): PcState => ({
  pcId: "",
  installed: [...(installed ?? [])],
  running: null,
});
