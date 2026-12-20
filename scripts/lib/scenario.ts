// Helpers for real-network evidence scenarios. Throwaway keys; Testnet/localnet only.
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { spawnSync } from "node:child_process";
import { Chain, addr, buildPlan, bytes32, i128, planToScVal, u32, type Plan } from "../../packages/stellar/src/index";
import { verifyResult } from "../../packages/verifier/src/index";
import type { Snapshot } from "../../packages/schema/src/index";
import { ROOT, u, type Deployed } from "./deploy";

export interface TxRef { label: string; hash: string; ledger?: number }
export interface Resources { instructions: number; diskReadBytes: number; writeBytes: number; readOnlyEntries: number; readWriteEntries: number; resourceFeeStroops: string; feeChargedStroops?: string; envelopeBytes: number; authEntries: number }

/** Build a snapshot strictly from chain state for the given obligation ids. */
export async function chainSnapshot(chain: Chain, d: Deployed, ids: string[]): Promise<Snapshot> {
  const src = d.relayer.publicKey();
  const edges = [];
  for (const id of ids) { const o: any = await chain.read(src, d.contractId, "get_obligation", [bytes32(id)]); edges.push({ id, debtor: o.debtor as string, creditor: o.creditor as string, amount: String(o.remaining), version: o.version as number, weight: o.priority as number, partial_allowed: !!o.partial_allowed }); }
  const addrs = [...new Set(edges.flatMap((e) => [e.debtor, e.creditor]))];
  const parties = [];
  for (const a of addrs) {
    const pol: any = await chain.read(src, d.contractId, "get_policy", [addr(a)]);
    let cap = BigInt(pol.max_debit);
    if (BigInt(pol.period_budget) > 0n) { const b: any = await chain.read(src, d.contractId, "get_budget", [addr(a)]); if (b && BigInt(b.remaining) < cap) cap = BigInt(b.remaining); }
    parties.push({ address: a, balance: (await chain.tokenBalance(d.token, a)).toString(), reserve: String(pol.min_balance), max_debit: cap.toString(), min_receipt: String(pol.min_receipt), policy_version: pol.version as number });
  }
  return { network: chain.cfg.passphrase, contract_id: d.contractId, token_id: d.token, ledger: await chain.latestLedger(), objective_version: 1, parties, edges } as Snapshot;
}

export function solveNative(snapshot: Snapshot) {
  const r = spawnSync(ROOT + "target/release/clearing-solve", { input: JSON.stringify(snapshot), encoding: "utf8" });
  if (r.status !== 0) throw new Error(`solver failed: ${r.stdout}${r.stderr}`);
  const result = JSON.parse(r.stdout); const verdict = verifyResult(snapshot, result);
  return { result, verdict };
}

export async function planFor(chain: Chain, d: Deployed, ids: string[], expiresIn = 500) {
  const snapshot = await chainSnapshot(chain, d, ids);
  const { result, verdict } = solveNative(snapshot);
  if (!verdict.verified) throw new Error("independent verifier rejected the solver output");
  const built = buildPlan({ snapshot, result, contractId: d.contractId, token: d.token, expiresLedger: snapshot.ledger + expiresIn });
  return { snapshot, result, built };
}

const g = (o: any, k: string): any => (typeof o?.[k] === "function" ? o[k]() : o?.[k]);
export function measure(txXdrB64: string, feeCharged?: string): Resources {
  const env: any = xdr.TransactionEnvelope.fromXDR(txXdrB64, "base64");
  const tx = g(g(env, "v1") ?? env.value, "tx"); const sd = g(g(tx, "ext"), "sorobanData") ?? g(tx, "ext").value;
  const res = g(sd, "resources"); const fp = g(res, "footprint");
  const op = g(g(g(tx, "operations")[0], "body"), "invokeHostFunctionOp") ?? g(g(tx, "operations")[0], "body").value;
  return { instructions: Number(g(res, "instructions")), diskReadBytes: Number(g(res, "diskReadBytes")), writeBytes: Number(g(res, "writeBytes")), readOnlyEntries: g(fp, "readOnly").length, readWriteEntries: g(fp, "readWrite").length, resourceFeeStroops: g(sd, "resourceFee").toString(), feeChargedStroops: feeCharged, envelopeBytes: Buffer.from(txXdrB64, "base64").length, authEntries: g(op, "auth").length };
}

/** prepare → each signer signs its OWN entry → build → (optionally submit). Returns resources and, when submitted, the landed tx. */
export async function settle(chain: Chain, d: Deployed, plan: Plan, signerKeys: Keypair[], opts: { submit?: boolean; omit?: string[] } = {}) {
  const reqs = await chain.prepareSettleAuth(d.relayer.publicKey(), d.contractId, plan);
  const signed: string[] = [];
  for (const rq of reqs) {
    if (opts.omit?.includes(rq.address)) continue;
    const kp = signerKeys.find((k) => k.publicKey() === rq.address); if (!kp) throw new Error("no key for " + rq.address);
    signed.push(await chain.completeAuthEntry(rq.entry_xdr, rq.address, new Uint8Array(kp.sign(Buffer.from(rq.payload_sha256, "hex"))), rq.valid_until));
  }
  const tx = await chain.buildSettleTx(d.relayer, d.contractId, signed, plan);
  if (opts.submit === false) return { tx, resources: measure(tx.xdr) };
  const sent = await chain.sendRaw(tx.xdr);
  if (sent.status !== "PENDING") throw new Error("send " + sent.status);
  let landed: any = { status: "NOT_FOUND" };
  for (let i = 0; i < 60 && landed.status === "NOT_FOUND"; i++) { await new Promise((r) => setTimeout(r, 1000)); landed = await chain.server.getTransaction(tx.hash); }
  if (landed.status !== "SUCCESS") throw new Error(`settle ended ${landed.status}`);
  const fc = landed.resultXdr?.feeCharged; const fee = (typeof fc === "function" ? fc.call(landed.resultXdr) : fc ?? "").toString();
  return { tx, ledger: landed.ledger as number, resources: measure(tx.xdr, fee) };
}

export async function expectReject(f: () => Promise<unknown>): Promise<string | null> {
  try { await f(); return null; } catch (e: any) { return String(e?.message ?? e).slice(0, 300); }
}
export { u, i128, u32, addr, bytes32, planToScVal };
