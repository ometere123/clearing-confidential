// Off-chain mirror of the contract's canonical encodings (contracts/clearing/src/lib.rs).
// Every function here is cross-checked against vectors produced by the contract tests.
import { Address } from "@stellar/stellar-sdk";
import { Writer, fromHex, sha256, toHex } from "@clearing-confidential/schema";

const enc = new TextEncoder();
const addrXdr = (a: string): Uint8Array => new Uint8Array(new Address(a).toScVal().toXDR());

export function i128be(v: bigint): Uint8Array {
  const u = BigInt.asUintN(128, v); const out = new Uint8Array(16);
  for (let i = 15, x = u; i >= 0; i--, x >>= 8n) out[i] = Number(x & 0xffn);
  return out;
}

export interface PlanClearing { id: string; expected_version: number; amount: bigint }
export interface PlanParticipant { address: string; expected_policy_version: number }
export interface Plan {
  version: number; batch_id: string; token: string; expires_ledger: number;
  snapshot_hash: string; objective_version: number; cert_hash: string;
  clearings: PlanClearing[]; participants: PlanParticipant[]; expected_net: bigint[];
  expected_transfers_hash: string;
}

/** Obligation id = sha256(str("CLEARING-OBLIGATION-V1") || contract xdr || creditor xdr || ref_hash). */
export function obligationId(contractId: string, creditor: string, refHash: string): string {
  const w = new Writer().str("CLEARING-OBLIGATION-V1").raw(addrXdr(contractId)).raw(addrXdr(creditor)).raw(fromHex(refHash));
  return toHex(sha256(w.bytes()));
}

/** Deterministic batch id and plan hash (excludes `batch_id`). */
export function planId(contractId: string, p: Plan): string {
  const w = new Writer().str("CLEARING-BATCH-V1").raw(addrXdr(contractId)).u32(p.version).raw(addrXdr(p.token)).u32(p.expires_ledger)
    .raw(fromHex(p.snapshot_hash)).u32(p.objective_version).raw(fromHex(p.cert_hash)).raw(fromHex(p.expected_transfers_hash)).u32(p.clearings.length);
  for (const c of p.clearings) w.raw(fromHex(c.id)).u32(c.expected_version).raw(i128be(c.amount));
  w.u32(p.participants.length);
  for (const x of p.participants) w.raw(addrXdr(x.address)).u32(x.expected_policy_version);
  for (const n of p.expected_net) w.raw(i128be(n));
  return toHex(sha256(w.bytes()));
}

/** Compare as the contract does (Soroban Address ordering == (type, 32-byte payload)). */
export { partyCmp } from "@clearing-confidential/schema";
export const _enc = enc;
