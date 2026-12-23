const HOUR_MS = 60 * 60 * 1000;

/** How long a message stays, in milliseconds; 0 keeps it. As in Messapp. */
export const DISAPPEAR_CHOICES = [
  { ms: 0, key: "disappear_off" },
  { ms: HOUR_MS, key: "disappear_1h" },
  { ms: 24 * HOUR_MS, key: "disappear_24h" },
  { ms: 7 * 24 * HOUR_MS, key: "disappear_7d" },
];

const storageKey = (chat: string) => `chimaera:disappear:${chat}`;

export const readDisappear = (chat: string) => {
  const saved = Number(localStorage.getItem(storageKey(chat)));
  return DISAPPEAR_CHOICES.some((c) => c.ms === saved) ? saved : 0;
};

export const saveDisappear = (chat: string, ms: number) => {
  if (ms) localStorage.setItem(storageKey(chat), String(ms));
  else localStorage.removeItem(storageKey(chat));
};

interface Expiring {
  createdAt: string;
  expiresAt?: number;
  status?: string;
}

/** Lines still being sent stay, so text that failed to send is never lost. */
export const isExpired = (line: Expiring, now: number) =>
  !line.status && line.expiresAt !== undefined && line.expiresAt <= now;

/** The same time to live, counted from a new send. */
export const renewedExpiry = (line: Expiring, now: number) =>
  line.expiresAt === undefined
    ? undefined
    : now + line.expiresAt - Date.parse(line.createdAt);
