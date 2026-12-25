import { isId } from "./call-core.js";
import { fromBase64, toBase64 } from "./crypto.js";

/**
 * Whoever may open a call's topic can send anything there, also under another member's name. So
 * each device signs what it sends, and the server keeps which member each call id and key belong
 * to (`call_peers`). An offer or answer holds the fingerprint of its connection's certificate,
 * so signing it also ties the sound and picture to that member.
 */

const ALGORITHM = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGNING = { name: "ECDSA", hash: "SHA-256" } as const;

/** What the server says about a call id. */
export interface CallClaim {
  profileId: string;
  publicKey: string;
}

export interface CallProof {
  from: string;
  body: string;
  sig: string;
}

export const newCallKeys = async () => {
  const { privateKey, publicKey } = await crypto.subtle.generateKey(
    ALGORITHM,
    false,
    ["sign", "verify"]
  );
  const spki = await crypto.subtle.exportKey("spki", publicKey);
  return { privateKey, publicKey: toBase64(spki) };
};

/** The topic is in it, so a message can't be sent again in another call. */
const signedBytes = (topic: string, from: string, body: string) =>
  new TextEncoder().encode(`${topic}\n${from}\n${body}`);

export const signCall = async (
  privateKey: CryptoKey,
  topic: string,
  from: string,
  payload: object
): Promise<CallProof> => {
  const body = JSON.stringify(payload);
  const sig = await crypto.subtle.sign(
    SIGNING,
    privateKey,
    signedBytes(topic, from, body)
  );
  return { from, body, sig: toBase64(sig) };
};

/**
 * What a member really sent, with `from` and `profileId` as the server knows them; null when it
 * is not theirs. Throws only when `claimOf` does.
 */
export const openProof = async (
  topic: string,
  payload: unknown,
  claimOf: (id: string) => Promise<CallClaim | null>
): Promise<Record<string, unknown> | null> => {
  const { from, body, sig } = (payload ?? {}) as Partial<CallProof>;
  if (
    // Another shape would make the server refuse the question, which looks like being offline.
    !isId(from) ||
    typeof body !== "string" ||
    typeof sig !== "string"
  ) {
    return null;
  }
  const claim = await claimOf(from);
  if (!claim) return null;
  try {
    const key = await crypto.subtle.importKey(
      "spki",
      fromBase64(claim.publicKey),
      ALGORITHM,
      false,
      ["verify"]
    );
    const genuine = await crypto.subtle.verify(
      SIGNING,
      key,
      fromBase64(sig),
      signedBytes(topic, from, body)
    );
    if (!genuine) return null;
    return { ...JSON.parse(body), from, profileId: claim.profileId };
  } catch {
    // Not a key, not base64 or not JSON.
    return null;
  }
};
