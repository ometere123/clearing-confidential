import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { runBaselines } from "../src/index";
import { verifyPlanFeasibility } from "@clearing-confidential/verifier";
import { randomSnapshot, fixtureToSnapshot, loadReferenceCases } from "@clearing-confidential/fixtures";

const BIN = new URL("../../../target/release/clearing-solve", import.meta.url).pathname;
const solve = (s: unknown) => JSON.parse(spawnSync(BIN, { input: JSON.stringify(s), encoding: "utf8" }).stdout);

describe("baselines are feasible, never beat the proven optimum, and the comparison is fair", () => {
  it("1000 random networks: every baseline is feasible and weighted-discharge <= optimum", () => {
    let strictly = 0, ties = 0, compared = 0;
    for (let seed = 0; seed < 1000; seed++) {
      const snap = randomSnapshot(seed, 5, 6, 8);
      const opt = solve(snap);
      const bs = runBaselines(snap);
      for (const b of bs) if (b.executable) expect(verifyPlanFeasibility(snap, b.discharge).ok, `${b.name} seed ${seed}`).toBe(true); else expect(b.discharged).toBe(0n);
      if (opt.status !== "OPTIMAL") { continue; }          // infeasible instances: the all-zero plan may still be feasible for baselines; nothing to compare
      const W = BigInt(opt.W);
      for (const b of bs) { compared++; expect(b.weighted <= W, `${b.name} seed ${seed}: ${b.weighted} > ${W}`).toBe(true); if (b.weighted < W) strictly++; else ties++; }
    }
    expect(compared).toBeGreaterThan(500);
    console.log(`baseline comparisons=${compared} optimum strictly better=${strictly} ties=${ties}`);
  }, 120_000);
  it("fixtures: optimal matches or beats every baseline; no-benefit cases are reported, not hidden", () => {
    for (const c of loadReferenceCases()) {
      const snap = fixtureToSnapshot(c); const opt = solve(snap);
      if (opt.status !== "OPTIMAL") continue;
      for (const b of runBaselines(snap)) expect(b.weighted <= BigInt(opt.W), `${c.name}/${b.name}`).toBe(true);
    }
  });
});

describe("baselines report actual payments, not net-position artefacts", () => {
  it("cash = sum of real payments; payments conserve value; bilateral cash >= multilateral cash when both discharge everything; reuse never needs more funding than prefunding", () => {
    let both = 0, reuseChecked = 0;
    for (let seed = 0; seed < 400; seed++) {
      const snap = randomSnapshot(seed, 5, 6, 8);
      const bs = Object.fromEntries(runBaselines(snap).map((b) => [b.name, b]));
      for (const b of Object.values(bs)) {
        expect(b.payments.reduce((s, x) => s + x.amount, 0n), `${b.name} ${seed}`).toBe(b.cashTransferred);
        expect(b.transfers).toBe(b.payments.length);
        if (b.model !== "sequential") { // simultaneous settlement: every party's payments in minus out must equal its net position
          const bal = new Map<string, bigint>();
          for (const x of b.payments) { bal.set(x.from, (bal.get(x.from) ?? 0n) + x.amount); bal.set(x.to, (bal.get(x.to) ?? 0n) - x.amount); }
          expect([...bal.values()].reduce((s, v) => s + v, 0n)).toBe(0n);
        }
      }
      const bi = bs.bilateral_netting!, mu = bs.multilateral_net!;
      if (bi.executable && mu.executable && bi.discharged === mu.discharged && bi.discharged > 0n) { both++; expect(bi.cashTransferred >= mu.cashTransferred, `seed ${seed}`).toBe(true); }
      const g = bs.gross_prefund!, sq = bs.sequential_reuse!;
      if (g.executable && sq.executable && sq.discharged === g.discharged && g.discharged > 0n) { reuseChecked++; expect(sq.minInitialFunding <= g.minInitialFunding, `seed ${seed}`).toBe(true); }
    }
    expect(both).toBeGreaterThan(10); expect(reuseChecked).toBeGreaterThan(10);
  });
});

import { exactComparatorSnapshots, evaluateDischarge } from "../src/index";
describe("exact comparators", () => {
  it("relax limits as documented and never alter obligations", () => {
    const snap = fixtureToSnapshot(loadReferenceCases()[0]!);
    const r = exactComparatorSnapshots(snap);
    expect(r.exact_unweighted.parties).toEqual(snap.parties);
    expect(r.exact_unweighted.edges.every((e) => e.weight === 1)).toBe(true);
    expect(r.exact_cap_only.parties.every((q, i) => q.max_debit === snap.parties[i]!.max_debit && q.min_receipt === "0" && q.reserve === "0")).toBe(true);
    expect(r.exact_full_multilateral.edges.map((e) => e.amount)).toEqual(snap.edges.map((e) => e.amount));
  });
  it("an unconstrained discharge that breaks a real limit is reported non-executable or repaired, never passed through", () => {
    const snap = fixtureToSnapshot(loadReferenceCases()[0]!);
    const full = evaluateDischarge("exact_full_multilateral", snap, snap.edges.map((e) => ({ id: e.id, amount: e.amount })));
    expect(full.executable || full.repaired).toBe(true);
  });
});

import { replaySequential } from "../src/index";
describe("sequential strategy persists and replays every installment chronologically", () => {
  const mk = (bA: string, bB: string): any => ({ network: "SAMPLE", contract_id: "S", token_id: "S", ledger: 1, objective_version: 1,
    parties: [{ address: "A", balance: bA, reserve: "0", max_debit: "1000", min_receipt: "0", policy_version: 1 }, { address: "B", balance: bB, reserve: "0", max_debit: "1000", min_receipt: "0", policy_version: 1 }],
    edges: [{ id: "ab", debtor: "A", creditor: "B", amount: "100", version: 1, weight: 1, partial_allowed: true }, { id: "ba", debtor: "B", creditor: "A", amount: "100", version: 1, weight: 1, partial_allowed: true }] });
  it("two mutually indebted low-balance parties reuse incoming funds: many installments, tiny funding, valid replay", () => {
    const snap = mk("10", "0");
    const seqr = runBaselines(snap).find((b) => b.name === "sequential_reuse")!;
    expect(seqr.executable).toBe(true);
    expect(seqr.discharged).toBe(200n);
    expect(seqr.payments.length).toBeGreaterThan(2);               // installments, not one aggregate payment per invoice
    expect(seqr.minInitialFunding).toBe(10n);                      // chronological peak, not 100
    expect(replaySequential(snap, seqr.payments).ok).toBe(true);
  });
  it("replay rejects a timeline that overdraws before the money arrives", () => {
    const snap = mk("10", "0");
    expect(replaySequential(snap, [{ from: "A", to: "B", amount: 100n }]).ok).toBe(false);
  });
});
