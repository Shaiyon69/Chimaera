import { FunctionsHttpError } from "@supabase/supabase-js";

import { messapp } from "@renderer/pages/friends/messapp/client";
import { fetchChimaeraProfiles } from "@renderer/pages/friends/messapp/profile";

import { inviteLink } from "@shared";

import { accountRows, type Account, type Invite } from "./admin-core";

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

export const fetchAccountsAndInvites = async () => {
  const { data, error } = await messapp.functions.invoke<{
    accounts: Account[];
    invites: Invite[];
  }>("accounts", { method: "GET" });
  if (error || !data?.accounts || !data.invites)
    throw error ?? new Error("No account or invite list");
  return {
    accounts: accountRows(
      data.accounts,
      await fetchChimaeraProfiles(data.accounts.map(({ id }) => id))
    ),
    invites: data.invites,
  };
};

/** Makes an invite and returns its link. The server cannot show it a second time. */
export const makeInviteLink = async (note: string) => {
  const { data, error } = await messapp.functions.invoke<{ token: string }>(
    "accounts",
    { body: { action: "invite", note } }
  );
  if (error || !data?.token) throw error ?? new Error("No invite token");
  return inviteLink(data.token);
};

/** False when someone used the link first, so an account exists. */
export const cancelInvite = async (invite: string) => {
  const { error } = await messapp.functions.invoke("accounts", {
    body: { action: "cancel_invite", invite },
  });
  if (error instanceof FunctionsHttpError && error.context.status === 409)
    return false;
  if (error) throw error;
  return true;
};
