// Reproducible benchmark: Clearing's exact optimizer vs fair baselines on identical, seeded, SYNTHETIC networks.
// Every baseline is held to the same hard constraints (spend cap, reserve, receipt floor, indivisibility) by the independent checker.
// Output is raw data + a summary generated from it; nothing is hand-edited. Run: pnpm exec tsx scripts/benchmark.ts
import { spawnSync, execSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { Rng, SAMPLE_NETWORK } from "@clearing-confidential/fixtures";
import { runBaselines, exactComparatorSnapshots, evaluateDischarge, type ExactName } from "@clearing-confidential/baselines";
import { verifyResult, parseSnapshot } from "@clearing-confidential/verifier";
import type { Snapshot } from "@clearing-confidential/schema";

const ROOT = new URL("../", import.meta.url).pathname;
const BIN = `${ROOT}target/release/clearing-solve`;
const SIZES = [3, 5, 10, 20, 50];
const PROFILES = ["generous", "tight_cash", "receipt_floors", "hub"] as const;
type Profile = (typeof PROFILES)[number];
const SEEDS_PER_CELL = 40;

function gen(seed: number, n: number, profile: Profile): Snapshot {
  const r = new Rng(seed);
  const names = Array.from({ length: n }, (_, i) => `P${String(i).padStart(2, "0")}`);
  const nEdges = Math.max(3, Math.round(n * 2.5));
  const hub = profile === "hub" ? 0 : -1;
  let indivisible = 0; // the exact solver enumerates 2^k branches for k<=8 indivisible edges; beyond that it honestly reports FEASIBLE_ONLY, so the generator caps k at 8 to measure scale, not that limit
  const edges = Array.from({ length: nEdges }, (_, i) => {
    let d = r.range(0, n - 1), c = r.range(0, n - 1);
    if (hub >= 0 && r.chance(50)) { if (r.chance(50)) d = hub; else c = hub; }
    if (c === d) c = (c + 1) % n;
    return { id: `e${String(i).padStart(3, "0")}`, debtor: names[d]!, creditor: names[c]!, amount: String(r.range(10, 1000)), version: 1, weight: r.range(0, 3), partial_allowed: !(indivisible < 8 && r.chance(10) && ++indivisible) };
  });
  const out = names.map(() => 0n), inn = names.map(() => 0n);
  for (const e of edges) { out[names.indexOf(e.debtor)]! += BigInt(e.amount); inn[names.indexOf(e.creditor)]! += BigInt(e.amount); }
  const parties = names.map((address, i) => {
    const o = out[i]!, net = o - inn[i]!;
    const base = { address, reserve: "0", policy_version: 1 };
    if (profile === "generous") return { ...base, balance: String(o * 2n + 100n), max_debit: String(o + 100n), min_receipt: "0" };
    if (profile === "tight_cash") return { ...base, balance: String(net > 0n ? net / 2n : 0n), max_debit: String(net > 0n ? net / 2n : 0n), min_receipt: "0" };
    if (profile === "receipt_floors") return { ...base, balance: String(o), max_debit: String(net > 0n ? (net * 3n) / 4n : 0n), min_receipt: String(r.chance(30) ? r.range(1, 100) : 0) };
    return { ...base, balance: String(o), max_debit: String(net > 0n ? net : 0n), min_receipt: "0" };
  });
  return { network: SAMPLE_NETWORK, contract_id: "SAMPLE", token_id: "SAMPLE", ledger: 1, objective_version: 1, parties, edges } as Snapshot;
}

const rows: any[] = [];
for (const n of SIZES) for (const profile of PROFILES) for (let k = 0; k < SEEDS_PER_CELL; k++) {
  const seed = n * 100000 + PROFILES.indexOf(profile) * 1000 + k;
  const snap = gen(seed, n, profile);
  const t0 = performance.now();
  const sp = spawnSync(BIN, { input: JSON.stringify(snap), encoding: "utf8", maxBuffer: 1 << 28 });
  const solveMs = performance.now() - t0;
  if (sp.status !== 0) { rows.push({ seed, parties: n, profile, status: "SOLVER_ERROR", error: String(sp.stderr).slice(0, 200) }); continue; }
  const res = JSON.parse(sp.stdout);
  const t1 = performance.now();
  const verdict = verifyResult(snap, res);
  const verifyMs = performance.now() - t1;
  const gross = snap.edges.reduce((s, e) => s + BigInt(e.amount), 0n);
  const row: any = { seed, parties: n, edges: snap.edges.length, profile, gross_owed: gross.toString(), status: res.status, certificate_verified: verdict.verified, solve_ms: +solveMs.toFixed(2), verify_ms: +verifyMs.toFixed(2) };
  if (res.status === "OPTIMAL") {
    row.clearing = { W: res.W, D: res.D, cash: res.cash_moved };
    const base = [...runBaselines(snap), ...(Object.entries(exactComparatorSnapshots(snap)) as [ExactName, Snapshot][]).map(([nm, rs]) => {
      const q = spawnSync(BIN, { input: JSON.stringify(rs), encoding: "utf8", maxBuffer: 1 << 28 });
      const r = q.status === 0 ? JSON.parse(q.stdout) : null;
      return evaluateDischarge(nm, snap, r && r.status === "OPTIMAL" ? r.discharge : []);
    })];
    row.baselines = base.map((b) => ({ name: b.name, executable: b.executable, W: b.weighted.toString(), D: b.discharged.toString(), cash: b.cashTransferred.toString(), transfers: b.transfers, min_funding: b.minInitialFunding.toString(), raw_violations: b.rawViolations, repaired: b.repaired }));
  }
  rows.push(row);
}

// Summary
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)]! : 0; };
const p95 = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]! : 0; };
const statusCounts: Record<string, number> = {};
for (const r of rows) statusCounts[r.status] = (statusCounts[r.status] ?? 0) + 1;
const names = ["gross_prefund", "sequential_reuse", "bilateral_netting", "multilateral_net", "zero_cash_cycles", "cap_only_blind", "exact_full_multilateral", "exact_cap_only", "exact_unweighted"] as const;
const opt = rows.filter((r) => r.status === "OPTIMAL");
const perBaseline = names.map((nm) => {
  let better = 0, tie = 0, worse = 0, nonExec = 0, vsW = 0n, optW = 0n, cashBase = 0n, cashOpt = 0n, fundBase = 0n, xfers = 0, viol = 0, eq = 0, cashLower = 0, cashEqual = 0, cashHigher = 0;
  for (const r of opt) {
    const b = r.baselines.find((x: any) => x.name === nm);
    const W = BigInt(r.clearing.W), bw = BigInt(b.W);
    if (!b.executable) nonExec++;
    if (bw < W) better++; else if (bw === W) tie++; else worse++;
    vsW += bw; optW += W; cashBase += BigInt(b.cash); cashOpt += BigInt(r.clearing.cash); fundBase += BigInt(b.min_funding); xfers += b.transfers; viol += b.raw_violations;
    if (b.executable && BigInt(b.D) === BigInt(r.clearing.D) && bw === W) { eq++; const cb = BigInt(b.cash), co = BigInt(r.clearing.cash); if (co < cb) cashLower++; else if (co === cb) cashEqual++; else cashHigher++; }
  }
  return { baseline: nm, instances: opt.length, optimum_strictly_better: better, ties_no_benefit: tie, baseline_better_than_optimum: worse, baseline_had_no_executable_plan: nonExec,
    equal_outcome_instances: eq, equal_outcome_clearing_cash_lower: cashLower, equal_outcome_cash_equal: cashEqual, equal_outcome_clearing_cash_higher: cashHigher, pooled_cash_transferred_baseline: cashBase.toString(), pooled_cash_transferred_clearing: cashOpt.toString(), pooled_min_funding_baseline: fundBase.toString(), pooled_payment_transfers_baseline: xfers, raw_constraint_violations_before_trimming: viol, pooled_weighted_discharge_baseline: vsW.toString(), pooled_weighted_discharge_clearing: optW.toString(), pooled_ratio: optW === 0n ? null : Number((vsW * 10000n) / optW) / 10000 };
});
const bySize = SIZES.map((n) => {
  const rs = rows.filter((r) => r.parties === n && r.status !== "SOLVER_ERROR");
  return { parties: n, instances: rs.length, optimal: rs.filter((r) => r.status === "OPTIMAL").length, infeasible: rs.filter((r) => r.status === "INFEASIBLE").length, feasible_only_or_other: rs.filter((r) => !["OPTIMAL", "INFEASIBLE"].includes(r.status)).length,
    solve_ms_median: +median(rs.map((r) => r.solve_ms)).toFixed(2), solve_ms_p95: +p95(rs.map((r) => r.solve_ms)).toFixed(2), verify_ms_median: +median(rs.map((r) => r.verify_ms)).toFixed(2), all_certificates_verified: rs.every((r) => r.certificate_verified) };
});
const meta = {
  commit: execSync("git rev-parse HEAD", { cwd: ROOT }).toString().trim(), generated_utc: new Date().toISOString(), node: process.version,
  solver_binary_sha256: createHash("sha256").update(execSync(`cat ${BIN}`, { maxBuffer: 1 << 28 })).digest("hex"),
  scope: "SYNTHETIC seeded networks; solver runs natively (same Rust crate as the WASM build); times are single-machine wall clock including process spawn and JSON I/O.",
  sizes: SIZES, profiles: PROFILES, seeds_per_cell: SEEDS_PER_CELL, total_instances: rows.length,
};
mkdirSync(`${ROOT}benchmarks`, { recursive: true });
writeFileSync(`${ROOT}benchmarks/results.json`, JSON.stringify({ meta, statusCounts, perBaseline, bySize, rows }, null, 1));
const csvCols = ["seed", "parties", "edges", "profile", "status", "certificate_verified", "solve_ms", "verify_ms", "gross_owed"];
writeFileSync(`${ROOT}benchmarks/results.csv`, [csvCols.join(","), ...rows.map((r) => csvCols.map((c) => r[c] ?? "").join(","))].join("\n") + "\n");
const md = [
  `# Benchmark results (generated — do not edit)`, ``, `Commit \`${meta.commit}\` · ${meta.generated_utc} · node ${meta.node}`, ``,
  `**Scope.** ${meta.scope} ${meta.total_instances} instances = ${SIZES.length} sizes × ${PROFILES.length} profiles × ${SEEDS_PER_CELL} seeds. These are synthetic networks, not real invoices, and prove nothing about market demand.`, ``,
  `**Fairness.** Every baseline is checked by the independent feasibility checker against the *same* spend caps, reserves, receipt floors and indivisibility rules as Clearing; a baseline plan that breaks a constraint is repaired (lowest-priority discharges dropped) or reported as having no executable plan. Metric is priority-weighted discharge (W), the objective Clearing maximises, so Clearing cannot lose by construction; the question is *by how much*, and how often it is only a tie.`, ``,
  `## Status distribution`, ``, `| Status | Instances |`, `|---|---|`, ...Object.entries(statusCounts).map(([k, v]) => `| ${k} | ${v} |`), ``,
  `## Clearing vs each baseline (instances with an optimal plan)`, ``,
  `| Baseline | Instances | Clearing strictly better | Tie (no benefit) | Baseline better | Baseline had no executable plan | Pooled baseline W / Clearing W | Pooled cash transferred (baseline vs Clearing) | Pooled min. initial funding (baseline; Clearing = its cash) | Raw violations before trimming |`, `|---|---|---|---|---|---|---|---|---|---|`,
  ...perBaseline.map((b) => `| ${b.baseline} | ${b.instances} | ${b.optimum_strictly_better} | ${b.ties_no_benefit} | ${b.baseline_better_than_optimum} | ${b.baseline_had_no_executable_plan} | ${b.pooled_ratio ?? "n/a"} | ${b.pooled_cash_transferred_baseline} vs ${b.pooled_cash_transferred_clearing} | ${b.pooled_min_funding_baseline} | ${b.raw_constraint_violations_before_trimming} |`), ``,
  `## Cash at equal outcome (the only fair cash comparison)`, ``, `Pooled cash above mixes instances where strategies discharge different amounts: a strategy that discharges less naturally moves less cash. Restricting to instances where the baseline reaches exactly Clearing's W and D:`, ``, `| Baseline | Equal-outcome instances | Clearing moves less cash | Equal cash | Clearing moves more cash |`, `|---|---|---|---|---|`, ...perBaseline.map((b) => `| ${b.baseline} | ${b.equal_outcome_instances} | ${b.equal_outcome_clearing_cash_lower} | ${b.equal_outcome_cash_equal} | ${b.equal_outcome_clearing_cash_higher} |`), ``, `## Solver and verifier time by size`, ``, `| Parties | Instances | Optimal | Infeasible | Other | Solve median ms | Solve p95 ms | Verify median ms | All certificates verified |`, `|---|---|---|---|---|---|---|---|---|`,
  ...bySize.map((b) => `| ${b.parties} | ${b.instances} | ${b.optimal} | ${b.infeasible} | ${b.feasible_only_or_other} | ${b.solve_ms_median} | ${b.solve_ms_p95} | ${b.verify_ms_median} | ${b.all_certificates_verified} |`), ``,
  `Raw rows: \`results.json\`, \`results.csv\`. Reproduce: \`cargo build --release -p clearing-optimizer && pnpm exec tsx scripts/benchmark.ts\`.`, ``,
  `## Chain execution cost (measured on Testnet, not simulated here)`, `On-chain fees and Soroban resources of real settlements are in \`docs/EVIDENCE.md\` (rings of 3, 6 and 12 parties, one transaction each). Those are measurements of Clearing's atomic settlement transaction only. Baselines are modelled strategies, not deployed programs, so no chain cost is claimed for them; a sequential strategy would pay a per-transaction base fee for each payment, which is not measured here.`, ``,
  `## Not measured`, `Cash transferred is the sum of each strategy's actual payments; minimum initial funding is the peak cumulative net outflow per party along the executed sequence (prefunded: all outgoing payments). Lower gross volume is not claimed to mean lower working capital. The three \`exact_*\` rows are the SAME exact solver run on a relaxed copy of the snapshot (\`exact_full_multilateral\`: every participant limit removed; \`exact_cap_only\`: only spend caps, equal priorities; \`exact_unweighted\`: every limit, equal priorities), whose discharge is then held to the real limits like every other row; \`exact_full_multilateral\` can coincide with \`cap_only_blind\` after that repair because both end as the real-limit-feasible full-netting outcome. The sequential strategies persist every installment in chronological order and are replayed against the limits (a timeline that does not replay is non-executable). \`exact_unweighted\` isolates what priority-awareness alone adds. \`cap_only_blind\` is our own model of a netting engine that enforces cash caps but ignores priority and deadlines; it is not a reproduction of any named competitor, and no competitor software was executed.`,
].join("\n");
writeFileSync(`${ROOT}benchmarks/RESULTS.md`, md + "\n");
console.log(md);
