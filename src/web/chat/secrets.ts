// The website's stand-in for the OS keyring. Each account has one record: its chat secrets as one
// sealed blob, and the key that opens them, which the browser lets no script read out.

interface Row {
  key: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  sealed: ArrayBuffer;
}

const STORE = "secrets";

const openDatabase = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("chimaera-chat", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const keys = new Map<string, CryptoKey>();

const algorithm = (uid: string, iv: Uint8Array<ArrayBuffer>) => ({
  name: "AES-GCM",
  iv,
  additionalData: new TextEncoder().encode(uid),
});

/**
 * Undefined when there are none, or when they no longer open: they are lost either way. A browser
 * that refuses its storage throws instead, because then nothing is known to be lost.
 */
export async function loadSecrets(
  uid: string
): Promise<Uint8Array | undefined> {
  const database = await openDatabase();
  const row = await new Promise<Row | undefined>((resolve, reject) => {
    const request = database.transaction(STORE).objectStore(STORE).get(uid);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).finally(() => database.close());
  if (!row) return undefined;
  try {
    const { key, iv, sealed } = row;
    const secrets = new Uint8Array(
      await crypto.subtle.decrypt(algorithm(uid, iv), key, sealed)
    );
    keys.set(uid, key);
    return secrets;
  } catch {
    return undefined;
  }
}

/** Ends once the browser has written them to disk. Undefined deletes the record, key included. */
export async function saveSecrets(
  uid: string,
  secrets: Uint8Array<ArrayBuffer> | undefined
): Promise<void> {
  let row: Row | undefined;
  if (secrets) {
    const key =
      keys.get(uid) ??
      (await crypto.subtle.generateKey(
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"]
      ));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    // Before the transaction, which would end while waiting for this.
    const sealed = await crypto.subtle.encrypt(
      algorithm(uid, iv),
      key,
      secrets
    );
    row = { key, iv, sealed };
  }
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    // Strict: "complete" comes after the write reached the disk.
    const transaction = database.transaction(STORE, "readwrite", {
      durability: "strict",
    });
    const store = transaction.objectStore(STORE);
    if (row) store.put(row, uid);
    else store.delete(uid);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  }).finally(() => database.close());
  if (row) keys.set(uid, row.key);
  else keys.delete(uid);
}
