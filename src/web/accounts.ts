// MESSAPP_URL in the app's messapp/client.ts, which would bring in the Supabase library. The
// function lets anyone redeem a link, so the call needs no key.
const ACCOUNTS =
  "https://boxhdygkyopixoejztuk.supabase.co/functions/v1/accounts";

/** The `accounts` function's answer. Status 0 is no answer at all. */
export const askAccounts = (body: object) =>
  fetch(ACCOUNTS, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  })
    .then(async (response) => ({
      status: response.status,
      body: (await response.json().catch(() => null)) as unknown,
    }))
    .catch(() => ({ status: 0, body: null }));
