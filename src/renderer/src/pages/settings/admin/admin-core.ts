/** One account as the server's `accounts` function lists it. */
export interface Account {
  id: string;
  email?: string;
  username?: string;
  lastSignIn: string | null;
  isYou: boolean;
  webAccess: boolean;
  suspended: boolean;
}

/** One invite link as the server lists it. The link itself is never sent again. */
export interface Invite {
  id: string;
  note: string | null;
  allowWeb: boolean;
  status: "unused" | "used" | "expired" | "cancelled";
  createdAt: string;
  expiresAt: string;
  accountId: string | null;
}

export interface AccountRow extends Account {
  name: string;
  avatarUrl: string | null;
}

/** The accounts as shown: under the name friends see, your own first, the rest by name. */
export const accountRows = (
  accounts: Account[],
  profiles: ReadonlyMap<
    string,
    { display_name: string | null; avatar_url: string | null }
  >
): AccountRow[] =>
  accounts
    .map((account) => {
      const profile = profiles.get(account.id);
      return {
        ...account,
        name: profile?.display_name || account.username || account.email || "",
        avatarUrl: profile?.avatar_url ?? null,
      };
    })
    .sort(
      (a, b) =>
        Number(b.isYou) - Number(a.isYou) || a.name.localeCompare(b.name)
    );
