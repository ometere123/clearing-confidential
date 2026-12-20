import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { verifyResult, verifyPlanFeasibility } from "../src/index";
import { loadReferenceCases, fixtureToSnapshot, randomSnapshot } from "@clearing-confidential/fixtures";
import { snapshotHash, type Snapshot } from "@clearing-confidential/schema";

const BIN = fileURLToPath(new URL("../../../target/release/clearing-solve", import.meta.url));
beforeAll(() => {
  if (!existsSync(BIN)) execFileSync("cargo", ["build", "--release", "-p", "clearing-optimizer"], { cwd: fileURLToPath(new URL("../../..", import.meta.url)), stdio: "inherit" });
});
const solve = (s: Snapshot): any => JSON.parse(execFileSync(BIN, { input: JSON.stringify(s), maxBuffer: 1 << 28 }).toString());
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

describe("golden fixtures: Rust solver output is accepted by the independent TS verifier", () => {
  for (const c of loadReferenceCases()) {
    it(c.name, () => {
      const snap = fixtureToSnapshot(c); const res = solve(snap);
      expect(res.status).toBe(c.expected.status);
      expect(res.snapshot_hash).toBe(snapshotHash(snap)); // cross-language canonical hash parity
      const v = verifyResult(snap, res);
      expect(v.errors).toEqual([]);
      expect(v.verified).toBe(true);
      expect(v.status).toBe(c.expected.status);
    });
  }
});

describe("random networks (seeded): solver + verifier agree", () => {
  it("1000 seeds verify", () => {
    let optimal = 0, infeasible = 0;
    for (let seed = 0; seed < 1000; seed++) {
      const snap = randomSnapshot(seed); const res = solve(snap); const v = verifyResult(snap, res);
      expect(v.errors, `seed ${seed}`).toEqual([]);
      if (v.status === "OPTIMAL") optimal++; else infeasible++;
    }
    console.log(`verifier seeds=1000 optimal=${optimal} infeasible=${infeasible}`);
    expect(optimal).toBeGreaterThan(100); expect(infeasible).toBeGreaterThan(100);
  }, 30_000);
});

describe("I35 mutation testing: every certificate field is checked", () => {
  const c = loadReferenceCases().find((x) => x.name === "cycle_receipt_floors")!;
  const snap = fixtureToSnapshot(c); const base = solve(snap);
  const reject = (mut: (r: any, s: Snapshot) => void, label: string) => {
    const r = clone(base), s = clone(snap); mut(r, s);
    const v = verifyResult(s, r);
    expect(v.verified, `mutation accepted: ${label}`).toBe(false);
  };
  it("baseline passes", () => expect(verifyResult(snap, base).verified).toBe(true));
  const best = () => base.certificate.best as number;
  it("flows", () => { for (let i = 0; i < base.certificate.branches[best()].certificate.flows.length; i++) reject((r) => { const f = r.certificate.branches[best()].certificate.flows; f[i] = (BigInt(f[i]) + 1n).toString(); }, `flow ${i}+1`); });
  it("flows -1", () => { for (let i = 0; i < base.certificate.branches[best()].certificate.flows.length; i++) { const f0 = BigInt(base.certificate.branches[best()].certificate.flows[i]); if (f0 > 0n) reject((r) => { r.certificate.branches[best()].certificate.flows[i] = (f0 - 1n).toString(); }, `flow ${i}-1`); } });
  it("potentials", () => { const n = base.certificate.branches[best()].certificate.potentials.length; let rejected = 0;
    for (let i = 0; i < n; i++) { const r = clone(base); const p = r.certificate.branches[best()].certificate.potentials; p[i] = (BigInt(p[i]) + 10n ** 40n).toString(); if (!verifyResult(snap, r).verified) rejected++; }
    expect(rejected).toBeGreaterThan(0); });
  it("claimed totals", () => { for (const k of ["W", "D", "t", "cost"]) reject((r) => { const cl = r.certificate.branches[best()].certificate.claimed; cl[k] = (BigInt(cl[k]) + 1n).toString(); }, k); });
  it("objective constants", () => { for (const k of ["K1", "K2", "A"]) reject((r) => { r.certificate.objective[k] = (BigInt(r.certificate.objective[k]) + 1n).toString(); }, k); });
  it("snapshot hash / snapshot fields", () => {
    reject((r) => { r.snapshot_hash = "00".repeat(32); }, "result hash");
    reject((r) => { r.certificate.snapshot_hash = "00".repeat(32); }, "cert hash");
    reject((_, s) => { s.edges[0]!.amount = "101"; }, "edge amount");
    reject((_, s) => { s.parties[0]!.max_debit = "21"; }, "policy cap");
    reject((_, s) => { s.parties[1]!.min_receipt = "9"; }, "receipt floor");
    reject((_, s) => { s.ledger = 2; }, "ledger");
    reject((_, s) => { s.edges[0]!.weight = 2; }, "weight");
  });
  it("claims", () => {
    reject((r) => { r.status = "INFEASIBLE"; }, "status");
    reject((r) => { r.certificate.status = "INFEASIBLE"; }, "cert status");
    reject((r) => { r.certificate.best = null; }, "best null");
    reject((r) => { r.certificate_hash = "00".repeat(32); }, "certificate_hash");
    reject((r) => { r.discharge[0].amount = "79"; }, "discharge");
    reject((r) => { r.net_positions[0].net = "21"; }, "net");
    reject((r) => { r.transfers[0].amount = "11"; }, "transfer amount");
    reject((r) => { r.transfers = r.transfers.slice(1); }, "drop transfer");
    reject((r) => { r.transfers_hash = "00".repeat(32); }, "transfers_hash");
    reject((r) => { r.D = "211"; }, "D");
    reject((r) => { r.cash_moved = "21"; }, "cash");
    reject((r) => { r.residual = "31"; }, "residual");
    reject((r) => { r.certificate.branches[best()].certificate.kind = "X"; }, "kind");
    reject((r) => { r.certificate.branches[best()].status = "INFEASIBLE"; }, "branch status flipped");
  });
  it("a suboptimal-but-feasible 'optimum' without valid potentials is rejected", () => {
    // Replace the optimal flows by the cap-only optimum (violates B/C receipt floors) -> must fail bounds/conservation/optimality
    reject((r) => { const f = r.certificate.branches[best()].certificate.flows; f[0] = "80"; f[1] = "80"; f[2] = "60"; }, "wrong flows");
  });
});

describe("I36 infeasibility is evidenced, never faked", () => {
  const c = loadReferenceCases().find((x) => x.name === "cycle_infeasible")!;
  const snap = fixtureToSnapshot(c); const base = solve(snap);
  it("accepts the genuine witness", () => { const v = verifyResult(snap, base); expect(v.verified).toBe(true); expect(v.status).toBe("INFEASIBLE"); });
  it("rejects a forged witness", () => {
    const r = clone(base); r.certificate.branches[0].witness = { kind: "HOFFMAN_CUT", nodes: [] }; expect(verifyResult(snap, r).verified).toBe(false);
    const r2 = clone(base); r2.certificate.branches[0].witness = { kind: "EMPTY_INTERVAL", party: "A" }; expect(verifyResult(snap, r2).verified).toBe(false);
  });
  it("rejects claiming a feasible optimum for an infeasible snapshot", () => {
    const ok = solve(fixtureToSnapshot(loadReferenceCases().find((x) => x.name === "cycle_receipt_floors")!));
    expect(verifyResult(snap, ok).verified).toBe(false);
  });
  it("rejects stripping the certificate", () => { const r = clone(base); delete r.certificate; expect(verifyResult(snap, r).verified).toBe(false); });
});

describe("branch enumeration coverage (indivisible edges)", () => {
  const c = loadReferenceCases().find((x) => x.name === "indivisible_invoice")!;
  const snap = fixtureToSnapshot(c); const base = solve(snap);
  it("2^k branches verify", () => { expect(base.certificate.branches).toHaveLength(4); expect(verifyResult(snap, base).verified).toBe(true); });
  it("dropping or duplicating a branch is rejected", () => {
    const r = clone(base); r.certificate.branches.pop(); expect(verifyResult(snap, r).verified).toBe(false);
    const r2 = clone(base); r2.certificate.branches[3] = clone(r2.certificate.branches[2]); expect(verifyResult(snap, r2).verified).toBe(false);
  });
  it("choosing a worse feasible branch as best is rejected", () => {
    const r = clone(base); const feas = r.certificate.branches.map((b: any, i: number) => (b.status === "FEASIBLE" ? i : -1)).filter((i: number) => i >= 0);
    const worse = feas.find((i: number) => i !== r.certificate.best); expect(worse).toBeDefined();
    r.certificate.best = worse; expect(verifyResult(snap, r).verified).toBe(false);
  });
});

describe("FEASIBLE_ONLY is labelled, not promoted", () => {
  it("9 indivisible edges", () => {
    const parties = [{ address: "S", balance: "1000", reserve: "0", max_debit: "1000", min_receipt: "0", policy_version: 1 }];
    const edges: any[] = [];
    for (let i = 0; i < 9; i++) { parties.push({ address: `R${i}`, balance: "0", reserve: "0", max_debit: "0", min_receipt: "0", policy_version: 1 }); edges.push({ id: `e${i}`, debtor: "S", creditor: `R${i}`, amount: String(10 + i), version: 1, weight: 1, partial_allowed: false }); }
    const snap: Snapshot = { network: "n", contract_id: "c", token_id: "t", ledger: 1, objective_version: 1, parties, edges };
    const res = solve(snap); expect(res.status).toBe("FEASIBLE_ONLY");
    const v = verifyResult(snap, res); expect(v.status).toBe("FEASIBLE_ONLY"); expect(v.verified).toBe(true);
    const bad = clone(res); bad.discharge[0].amount = "5"; expect(verifyResult(snap, bad).verified).toBe(false); // indivisible partial
    expect(verifyPlanFeasibility(snap, bad.discharge).ok).toBe(false);
  });
});

describe("input order never changes the outcome (deterministic shuffled-input test)", () => {
  const shuffle = <T,>(a: T[], seed: number): T[] => { const r = [...a]; let x = seed >>> 0 || 1; for (let i = r.length - 1; i > 0; i--) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; const j = x % (i + 1); [r[i], r[j]] = [r[j]!, r[i]!]; } return r; };
  for (const c of loadReferenceCases().slice(0, 8)) {
    it(`${c.name}: shuffled parties/edges give the same hash, status, certificate and per-id discharge`, () => {
      const base = fixtureToSnapshot(c), a = solve(base);
      for (const seed of [1, 7, 99]) {
        const sh: Snapshot = { ...clone(base), parties: shuffle(clone(base.parties), seed), edges: shuffle(clone(base.edges), seed + 1) };
        const b = solve(sh);
        expect(b.snapshot_hash).toBe(a.snapshot_hash);
        expect(b.status).toBe(a.status);
        expect(b.certificate_hash).toBe(a.certificate_hash);
        const byId = (r: any) => Object.fromEntries(r.discharge.map((d: any) => [d.id, d.amount]));
        expect(byId(b)).toEqual(byId(a));
        expect(verifyResult(sh, b).verified).toBe(a.status === "UNKNOWN" ? false : true);
      }
    });
  }
});
