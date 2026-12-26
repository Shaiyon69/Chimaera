// The groups and servers of the last visit, so the Friends page opens with them instead of an
// empty list. Names, members and read marks only: never message text.
const LISTS = ["groups", "servers"] as const;
type List = (typeof LISTS)[number];

const cacheKey = (list: List, userId: string) => `messapp:${list}:${userId}`;

export const readList = <T>(list: List, userId: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(cacheKey(list, userId)) ?? "null");
  } catch {
    return null;
  }
};

export const writeList = (list: List, userId: string, value: unknown) => {
  try {
    localStorage.setItem(cacheKey(list, userId), JSON.stringify(value));
  } catch {
    // Storage full or off: the next visit loads as if it were the first.
  }
};

export const clearLists = (userId: string) => {
  for (const list of LISTS) localStorage.removeItem(cacheKey(list, userId));
};
