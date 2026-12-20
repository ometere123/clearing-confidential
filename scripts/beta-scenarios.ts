// Computes the expected optimizer results for the beta exercises in docs/beta/ASSIGNMENTS.md using the
// bundled solver and verifies each certificate independently. Synthetic addresses; no network access.
import { loadBundledSolver, verifyResult } from "../packages/sdk/src/index";
const U = 10_000_000n;
const addr = (i: number) => "G" + String(i).padStart(55, "A");
type P = { name: string; max_debit?: bigint; min_receipt?: bigint };
function run(title: string, ps: P[], obs: [number, number, number][]) {
  const parties = ps.map((p, i) => ({ address: addr(i), balance: String(1000n * U), reserve: "0", max_debit: String((p.max_debit ?? 5000n) * U), min_receipt: String((p.min_receipt ?? 0n) * U), policy_version: 2 }));
  const edges = obs.map(([d, c, a], i) => ({ id: `ob${i + 1}`, debtor: addr(d), creditor: addr(c), amount: String(BigInt(a) * U), version: 2, weight: 1, partial_allowed: true }));
  const snap = { network: "Test SDF Network ; September 2015", contract_id: "C" + "A".repeat(55), token_id: "C" + "B".repeat(55), ledger: 1, objective_version: 1, parties, edges };
  const r = loadBundledSolver()(snap as never);
  const ok = verifyResult(snap as never, r).verified;
  const total = obs.reduce((s, o) => s + o[2], 0);
  console.log(`${title}: status=${r.status} total=${total} discharged=${Number(BigInt(r.D) / U)} cash=${Number(BigInt(r.cash_moved) / U)} outstanding=${total - Number(BigInt(r.D) / U)} verified=${ok}`);
}
// Exercise 1 (3 parties): the flagship.
run("flagship", [{ name: "A", max_debit: 20n }, { name: "B", min_receipt: 10n }, { name: "C", min_receipt: 10n }], [[0, 1, 100], [1, 2, 80], [2, 0, 60]]);
// Exercise 2 (6 parties): two cycles bridged by two cross obligations.
// 0 Northwind Hardware, 1 Bluebird Packaging, 2 Cedar Logistics, 3 Delta Plastics, 4 Ember Foods, 5 Fjord Retail
run("six", [{ name: "N" }, { name: "B" }, { name: "C" }, { name: "D" }, { name: "E", min_receipt: 5n }, { name: "F", max_debit: 10n }],
  [[5, 0, 120], [0, 1, 100], [1, 5, 90], [2, 3, 80], [3, 4, 70], [4, 2, 60], [1, 2, 50], [4, 0, 40]]);
// Exercise 3 (10 parties): a ring of ten with one chord.
const ring = [100, 90, 95, 85, 100, 80, 90, 75, 85, 70];
run("ten", Array.from({ length: 10 }, (_, i) => ({ name: "P" + (i + 1), ...(i === 0 ? { max_debit: 15n } : {}), ...(i === 5 ? { min_receipt: 5n } : {}) })),
  [...ring.map((a, i) => [i, (i + 1) % 10, a] as [number, number, number]), [2, 7, 40]]);
