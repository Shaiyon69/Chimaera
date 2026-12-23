export interface FileCache {
  /** The cached file, or `load`'s result. Calls for one file share one load. */
  get: (id: string, load: () => Promise<Blob>) => Promise<Blob>;
  keep: (id: string, blob: Blob) => void;
  /** Drops every file of a message; attachment ids are `<message id>:<index>`. */
  forget: (messageId: string) => void;
  clear: () => void;
}

/** Opened chat files, newest use last, dropped oldest first past `maxBytes`. */
export function createFileCache(maxBytes: number): FileCache {
  const files = new Map<string, Blob>();
  const loading = new Map<string, Promise<Blob>>();
  let total = 0;

  const drop = (id: string) => {
    const blob = files.get(id);
    if (!blob) return;
    total -= blob.size;
    files.delete(id);
  };

  const keep = (id: string, blob: Blob) => {
    drop(id);
    if (blob.size > maxBytes) return;
    files.set(id, blob);
    total += blob.size;
    for (const oldest of files.keys()) {
      if (total <= maxBytes) break;
      drop(oldest);
    }
  };

  return {
    keep,
    get: (id, load) => {
      const cached = files.get(id);
      if (cached) {
        files.delete(id);
        files.set(id, cached);
        return Promise.resolve(cached);
      }
      const running = loading.get(id);
      if (running) return running;
      const next: Promise<Blob> = load()
        .then((blob) => {
          // A message deleted or signed out of meanwhile must not come back.
          if (loading.get(id) === next) keep(id, blob);
          return blob;
        })
        .finally(() => {
          if (loading.get(id) === next) loading.delete(id);
        });
      loading.set(id, next);
      return next;
    },
    forget: (messageId) => {
      const belongs = (id: string) =>
        id === messageId || id.startsWith(`${messageId}:`);
      for (const id of [...files.keys()]) if (belongs(id)) drop(id);
      for (const id of [...loading.keys()]) if (belongs(id)) loading.delete(id);
    },
    clear: () => {
      files.clear();
      loading.clear();
      total = 0;
    },
  };
}
