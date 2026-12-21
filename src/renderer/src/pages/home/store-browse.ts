export const STORE_BROWSE_ID = "store-browse";

/** Scrolls Home's store front down to the full catalogue. */
export const scrollToStoreBrowse = () =>
  document
    .getElementById(STORE_BROWSE_ID)
    ?.scrollIntoView({ behavior: "smooth", block: "start" });
