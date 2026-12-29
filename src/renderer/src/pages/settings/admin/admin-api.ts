import { FunctionsHttpError } from "@supabase/supabase-js";

import { messapp } from "@renderer/pages/friends/messapp/client";
import { fetchChimaeraProfiles } from "@renderer/pages/friends/messapp/profile";

import { inviteLink, resetLink } from "@shared";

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
export const makeInviteLink = async (note: string, allowWeb: boolean) => {
  const { data, error } = await messapp.functions.invoke<{ token: string }>(
    "accounts",
    { body: { action: "invite", note, allowWeb } }
  );
  if (error || !data?.token) throw error ?? new Error("No invite token");
  return inviteLink(data.token);
};

/** Makes a password reset link, which replaces the account's last one. The server cannot show it a second time. */
export const makeResetLink = async (account: string) => {
  const { data, error } = await messapp.functions.invoke<{ token: string }>(
    "accounts",
    { body: { action: "make_reset", account } }
  );
  if (error || !data?.token) throw error ?? new Error("No reset token");
  return resetLink(data.token);
};

/** Saves whether an account may use Chimaera web. Gives back the value the server now holds. */
export const setWebAccess = async (account: string, webAccess: boolean) => {
  const { data, error } = await messapp.functions.invoke<{
    webAccess: boolean;
  }>("accounts", { body: { action: "set_web_access", account, webAccess } });
  if (error || !data) throw error ?? new Error("No web access value");
  return data.webAccess;
};

/** Suspends an account or lifts it. Gives back the value the server now holds. */
export const setSuspended = async (account: string, suspended: boolean) => {
  const { data, error } = await messapp.functions.invoke<{
    suspended: boolean;
  }>("accounts", { body: { action: "set_suspended", account, suspended } });
  if (error || !data) throw error ?? new Error("No suspended value");
  return data.suspended;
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
