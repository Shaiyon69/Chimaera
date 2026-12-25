import assert from "node:assert/strict";
import { it } from "node:test";

import {
  newCallKeys,
  openProof,
  signCall,
  type CallClaim,
} from "./call-proof-core.js";

const ID = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const TOPIC = "room:a";

it("opens only what the owner of a call id signed for this call", async () => {
  const anna = await newCallKeys();
  const bob = await newCallKeys();
  const claims: Record<string, CallClaim> = {
    [ID]: { profileId: "anna", publicKey: anna.publicKey },
    [OTHER]: { profileId: "bob", publicKey: bob.publicKey },
  };
  const claimOf = async (id: string) => claims[id] ?? null;
  const said = { type: "offer", from: OTHER, profileId: "bob" };
  const proof = await signCall(anna.privateKey, TOPIC, ID, said);

  // The names inside don't count, only whose id it is.
  assert.deepEqual(await openProof(TOPIC, proof, claimOf), {
    type: "offer",
    from: ID,
    profileId: "anna",
  });

  // Bob under Anna's id, Anna's words under Bob's, changed words, another call.
  const posing = await signCall(bob.privateKey, TOPIC, ID, said);
  assert.equal(await openProof(TOPIC, posing, claimOf), null);
  assert.equal(
    await openProof(TOPIC, { ...proof, from: OTHER }, claimOf),
    null
  );
  assert.equal(await openProof(TOPIC, { ...proof, body: "{}" }, claimOf), null);
  assert.equal(await openProof("room:b", proof, claimOf), null);

  assert.equal(await openProof(TOPIC, said, claimOf), null);
  assert.equal(await openProof(TOPIC, { ...proof, sig: "?" }, claimOf), null);
  assert.equal(await openProof(TOPIC, null, claimOf), null);
  assert.equal(await openProof(TOPIC, proof, async () => null), null);
});

it("says when the server could not be asked", async () => {
  const { privateKey } = await newCallKeys();
  const proof = await signCall(privateKey, TOPIC, ID, {});
  const offline = () => Promise.reject(new Error("offline"));
  await assert.rejects(openProof(TOPIC, proof, offline));
  // An id the server would refuse must not look like that.
  const odd = { ...proof, from: "x" };
  assert.equal(await openProof(TOPIC, odd, offline), null);
});
