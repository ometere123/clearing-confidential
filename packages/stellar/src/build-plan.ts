import { type Snapshot, parseSnapshot, partyCmp, transferPlan, transfersHash, snapshotHash } from "@clearing-confidential/schema";
import { verifyPlanFeasibility, verifyResult } from "@clearing-confidential/verifier";
import { type Plan, planId } from "./plan";

export interface BuiltPlan { plan: Plan; transfers: { from: string; to: string; amount: string }[]; grossDischarge: bigint; cashMoved: bigint }

/** Turn a verified solver result into a contract `Plan`. Refuses unless the independent TS verifier accepts the result
 *  Only OPTIMAL results with a positive discharge are planned. FEASIBLE_ONLY carries no certificate commitment the contract can bind, so it is never executable;
 *  a zero-discharge optimum needs no settlement and builds no empty batch. */
export function buildPlan(opts: { snapshot: Snapshot; result: any; contractId: string; token: string; expiresLedger: number }): BuiltPlan {
  const { snapshot, result } = opts;
  const verdict = verifyResult(snapshot, result);
  if (result.status === "FEASIBLE_ONLY") throw new Error("FEASIBLE_ONLY results are never executable: no optimality certificate can be committed on-chain");
  if (!verdict.verified || result.status !== "OPTIMAL") throw new Error(`verifier rejected result: ${JSON.stringify(verdict)}`);
  const p = parseSnapshot(snapshot);
  const feas = verifyPlanFeasibility(snapshot, result.discharge);
  if (!feas.ok) throw new Error(`plan infeasible: ${feas.errors.join("; ")}`);

  if (!result.discharge.some((d: any) => BigInt(d.amount) > 0n)) throw new Error("ZERO_DISCHARGE: the optimal outcome discharges nothing, so no settlement is built");
  const used = new Set<number>(); const clearings: Plan["clearings"] = [];
  p.edges.forEach((e, i) => {
    const amt = BigInt(result.discharge[i].amount);
    if (amt > 0n) { clearings.push({ id: e.id, expected_version: Number(e.version), amount: amt }); used.add(e.debtor); used.add(e.creditor); }
  });
  clearings.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const idx = [...used].sort((a, b) => partyCmp(p.parties[a]!.address, p.parties[b]!.address));
  const addrs = idx.map((i) => p.parties[i]!.address);
  const net = idx.map((i) => feas.net[i]!);
  const transfers = transferPlan(addrs, net);
  const th = transfersHash(transfers);
  if (result.transfers_hash && result.transfers_hash !== th) {
    // the solver's transfers span all parties; with only `used` parties the hash must agree because unused parties have zero net
    throw new Error("transfers hash mismatch between solver and plan builder");
  }
  const plan: Plan = {
    version: 1, batch_id: "00".repeat(32), token: opts.token, expires_ledger: opts.expiresLedger,
    snapshot_hash: snapshotHash(snapshot), objective_version: Number(snapshot.objective_version), cert_hash: result.certificate_hash,
    clearings,
    participants: idx.map((i) => ({ address: p.parties[i]!.address, expected_policy_version: Number(p.parties[i]!.policyVersion) })),
    expected_net: net, expected_transfers_hash: th,
  };
  plan.batch_id = planId(opts.contractId, plan);
  return { plan, transfers, grossDischarge: clearings.reduce((s, c) => s + c.amount, 0n), cashMoved: transfers.reduce((s, t) => s + BigInt(t.amount), 0n) };
}
