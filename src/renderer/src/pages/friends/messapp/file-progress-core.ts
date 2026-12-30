// How far the large files on their way are. Only the website reports this. It imports nothing that
// reads the page's globals, because src/web/chat loads it before they exist.

export interface Transfer {
  id: number;
  up: boolean;
  /** Encrypted bytes. */
  done: number;
  total: number;
}

// Encryption adds a nonce and a tag.
const MAX_ADDED_BYTES = 64;

const transfers = new Map<number, Transfer>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

export const reportTransfer = (transfer: Transfer) => {
  transfers.set(transfer.id, transfer);
  changed();
};

export const endTransfer = (id: number) => {
  if (transfers.delete(id)) changed();
};

export const endAllTransfers = () => {
  transfers.clear();
  changed();
};

export const onTransfers = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * Whole percent of a file of `size` plain bytes, or null when it is not on its way.
 * shortcut: a transfer is known by its size only, so two files of one size show the same number.
 * Name the message in the transfer if that ever matters.
 */
export const transferPercent = (size: number, up: boolean): number | null => {
  for (const { up: sent, done, total } of transfers.values()) {
    const added = total - size;
    if (sent === up && added >= 0 && added <= MAX_ADDED_BYTES)
      return Math.floor((done / total) * 100);
  }
  return null;
};
