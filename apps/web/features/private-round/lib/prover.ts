"use client";
// Makes the proof in this browser. The witness never leaves the page.
import type { Prove, Deployment } from "./round.ts";
import { toHex } from "@clearing-confidential/privacy-core/private-round";

async function load(name: string, sha256: string): Promise<Uint8Array> {
  const r = await fetch(`/private-round/${name}`);
  if (!r.ok) throw new Error(`Could not load ${name} (${r.status}).`);
  const data = new Uint8Array(await r.arrayBuffer());
  if (toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", data))) !== sha256) throw new Error(`${name} does not match the deployed contract. No proof was made.`);
  return data;
}
let files: Promise<[Uint8Array, Uint8Array]> | undefined;
export const browserProver = (d: Deployment): Prove => async (input) => {
  files ??= Promise.all([load("private_round.wasm", d.witnessWasmSha256), load("proving_key.zkey", d.provingKeySha256)]);
  let ready; try { ready = await files; } catch (e) { files = undefined; throw e; }
  const snarkjs = await import("snarkjs");
  return snarkjs.groth16.fullProve(input, ready[0], ready[1]);
};
