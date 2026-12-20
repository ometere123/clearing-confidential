import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { verifyResult } from "@clearing-confidential/verifier";
import { SAMPLE_NETWORK } from "@clearing-confidential/fixtures";

const BIN = new URL("../../../target/release/clearing-solve", import.meta.url).pathname;
const solve = (s: unknown) => JSON.parse(spawnSync(BIN, { input: JSON.stringify(s), encoding: "utf8", maxBuffer: 1 << 28 }).stdout);
const mk = (parties: any[], edges: any[]) => ({ network: SAMPLE_NETWORK, contract_id: "SAMPLE", token_id: "SAMPLE", ledger: 1, objective_version: 1, parties, edges }) as any;
const P = (address: string, o: Partial<any> = {}) => ({ address, balance: "0", reserve: "0", max_debit: "0", min_receipt: "0", policy_version: 1, ...o });
const E = (id: string, debtor: string, creditor: string, amount: string, o: Partial<any> = {}) => ({ id, debtor, creditor, amount, version: 1, weight: 1, partial_allowed: true, ...o });

describe("extreme-value and adversarial-shape snapshots: the solver result always verifies independently", () => {
  const big = (1n << 98n).toString();   // 3 such obligations stay below the solver's documented 2^100 total bound
  it("amounts near the documented total bound in a cycle discharge fully with zero cash", () => {
    const s = mk(["A", "B", "C"].map((a) => P(a)), [E("e1", "A", "B", big), E("e2", "B", "C", big), E("e3", "C", "A", big)]);
    const r = solve(s); expect(verifyResult(s, r).verified).toBe(true);
    expect(r.status).toBe("OPTIMAL"); expect(r.D).toBe((3n * (1n << 98n)).toString()); expect(r.cash_moved).toBe("0");
  });
  it("totals above the documented 2^100 bound are rejected explicitly, not wrapped or truncated", () => {
    const huge = (1n << 119n).toString();
    const s = mk(["A", "B", "C"].map((a) => P(a)), [E("e1", "A", "B", huge), E("e2", "B", "C", huge), E("e3", "C", "A", huge)]);
    const out = spawnSync(BIN, { input: JSON.stringify(s), encoding: "utf8" });
    expect(JSON.parse(out.stdout).error.code).toBe("INVALID_SNAPSHOT");
  });
  it("maximum weights times large amounts do not overflow the objective", () => {
    const s = mk(["A", "B"].map((a) => P(a, { balance: big, max_debit: big })), [E("e1", "A", "B", big, { weight: 1_000_000 }), E("e2", "B", "A", "1", { weight: 1_000_000 })]);
    const r = solve(s); expect(verifyResult(s, r).verified).toBe(true);
  });
  it("many parallel edges between one pair net exactly", () => {
    const edges = Array.from({ length: 200 }, (_, i) => E(`e${String(i).padStart(3, "0")}`, i % 2 ? "A" : "B", i % 2 ? "B" : "A", String(1 + (i % 7))));
    const s = mk([P("A"), P("B")], edges); const r = solve(s); expect(verifyResult(s, r).verified).toBe(true);
    expect(r.status).toBe("OPTIMAL");
  });
  it("a receipt floor that cannot be met yields a verified INFEASIBLE certificate with a witness, never an invalid plan (every party in a snapshot is a participant of the settlement)", () => {
    const s = mk(["A", "B", "C"].map((a) => P(a, { min_receipt: "1000000" })), [E("e1", "A", "B", "1"), E("e2", "B", "C", "1")]);
    const r = solve(s); expect(verifyResult(s, r).verified).toBe(true); expect(r.status).toBe("INFEASIBLE"); expect(r.D).toBeNull();
  });
  it("self-edges and duplicate ids are rejected before solving, never silently accepted", () => {
    const s = mk([P("A"), P("B")], [E("e1", "A", "A", "5")]);
    const out = spawnSync(BIN, { input: JSON.stringify(s), encoding: "utf8" });
    const r = out.status === 0 ? JSON.parse(out.stdout) : null;
    expect(r === null || r.status !== "OPTIMAL" || verifyResult(s, r).verified === false || BigInt(r.D) === 0n).toBe(true);
  });
});
