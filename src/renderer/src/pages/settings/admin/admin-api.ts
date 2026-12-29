import { messapp } from "@renderer/pages/friends/messapp/client";
import { fetchChimaeraProfiles } from "@renderer/pages/friends/messapp/profile";

import { accountRows, type Account } from "./admin-core";

export const fetchIsAdmin = async (userId: string) => {
  const { data, error } = await messapp
    .from("moderator_roles")
    .select("role")
    .eq("profile_id", userId)
    .eq("role", "admin")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data !== null;
};

export const fetchAccounts = async () => {
  const { data, error } = await messapp.functions.invoke<{
    accounts: Account[];
  }>("accounts", { method: "GET" });
  if (error || !data?.accounts) throw error ?? new Error("No account list");
  return accountRows(
    data.accounts,
    await fetchChimaeraProfiles(data.accounts.map(({ id }) => id))
  );
};
