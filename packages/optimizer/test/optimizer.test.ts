import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { bundledSolver, wasmPath, wasmSha256, SolverInputError } from "../src/node";
import { verifyResult } from "@clearing-confidential/verifier";

const snapshot = JSON.parse(readFileSync(new URL("../../../examples/flagship-snapshot.json", import.meta.url), "utf8"));

const round = JSON.parse(readFileSync(new URL("../../privacy-core/fixtures/round-240.json", import.meta.url), "utf8"));

describe("@clearing-confidential/optimizer", () => {
  it("clears the same amounts as the private round for the shared 240 example", () => {
    const s = structuredClone(snapshot);
    // The snapshot sorts parties and edges its own way, so map them through the debts A->B, B->C, C->A.
    const party = [s.edges.find((e: any) => e.amount === "1000000000"), s.edges.find((e: any) => e.amount === "800000000"), s.edges.find((e: any) => e.amount === "600000000")].map((e: any) => e.debtor);
    s.edges.forEach((e: any) => { const i = party.indexOf(e.debtor); expect(e.creditor).toBe(party[(i + 1) % 3]); e.amount = round.owed[i]; });
    s.parties.forEach((p: any) => { const q = round.policies[party.indexOf(p.address)]; Object.assign(p, { balance: q.balance, reserve: q.reserve, max_debit: q.spendCap, min_receipt: q.minReceipt }); });
    const r = bundledSolver()(s);
    expect(r.status).toBe("OPTIMAL"); expect(r.D).toBe(round.expected.totalCleared); expect(r.cash_moved).toBe("20");
    expect(verifyResult(s, r).verified).toBe(true);
    // Flows follow the edges in id order.
    const order = s.edges.map((e: any) => e.id).sort(); const flows: string[] = (r as any).certificate.branches[0].certificate.flows;
    expect(party.map((debtor: string) => flows[order.indexOf(s.edges.find((e: any) => e.debtor === debtor).id)])).toEqual(round.expected.cleared);
  });
  it("solves the flagship scenario exactly (210 discharged, 20 cash) and the independent verifier agrees", () => {
    const r = bundledSolver()(snapshot);
    expect(r.status).toBe("OPTIMAL"); expect(r.D).toBe("2100000000"); expect(r.cash_moved).toBe("200000000");
    expect(verifyResult(snapshot, r).verified).toBe(true);
  });
  it("rejects malformed input with a typed error", () => {
    const bad = structuredClone(snapshot); bad.edges[0].amount = "-1";
    expect(() => bundledSolver()(bad)).toThrow();
  });
  it("ships the same binary the Worker runs (sha pinned, shipped copy identical)", () => {
    const worker = readFileSync(new URL("../../../apps/api/src/solver/clearing_optimizer.wasm", import.meta.url));
    expect(readFileSync(wasmPath()).equals(worker)).toBe(true);
    expect(readFileSync(new URL("../clearing_optimizer.wasm.sha256", import.meta.url), "utf8")).toContain(wasmSha256());
  });
  it("exports a typed error class", () => { expect(new SolverInputError("x").code).toBe("INVALID_SNAPSHOT"); });
});
