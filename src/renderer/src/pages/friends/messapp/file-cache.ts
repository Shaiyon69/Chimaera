import { createFileCache } from "./file-cache-core";

/** Decrypted chat files, in memory only and emptied at sign-out. */
export const chatFiles = createFileCache(96 * 1024 * 1024);
