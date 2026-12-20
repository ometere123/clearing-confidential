import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { buildPlan } from "../src/build-plan";
import { loadReferenceCases, fixtureToSnapshot } from "@clearing-confidential/fixtures";
import { Keypair, StrKey } from "@stellar/stellar-sdk";

const BIN = new URL("../../../target/release/clearing-solve", import.meta.url).pathname;
const solve = (s: unknown) => JSON.parse(spawnSync(BIN, { input: JSON.stringify(s), encoding: "utf8", maxBuffer: 1 << 28 }).stdout);
const contract = StrKey.encodeContract(Buffer.alloc(32, 1)), token = StrKey.encodeContract(Buffer.alloc(32, 2));
const withRealAddresses = (c: ReturnType<typeof loadReferenceCases>[number]) => {
  const snap = fixtureToSnapshot(c); const map = new Map<string, string>();
  const a = (x: string) => map.get(x) ?? (map.set(x, Keypair.random().publicKey()), map.get(x)!);
  return { ...snap, contract_id: contract, token_id: token, parties: snap.parties.map((p) => ({ ...p, address: a(p.address) })), edges: snap.edges.map((e) => ({ ...e, debtor: a(e.debtor), creditor: a(e.creditor) })) };
};

describe("buildPlan only turns independently verified results into a contract plan", () => {
  const optimal = loadReferenceCases().filter((c) => c.expected.status === "OPTIMAL");
  it("builds plans whose transfers net to the solver's cash moved", () => {
    expect(optimal.length).toBeGreaterThan(3);
    for (const c of optimal) {
      const snap = withRealAddresses(c), res = solve(snap);
      if (res.status !== "OPTIMAL") continue;
      const b = buildPlan({ snapshot: snap, result: res, contractId: contract, token, expiresLedger: 1000 });
      expect(b.cashMoved.toString()).toBe(res.cash_moved);
      expect(b.transfers.reduce((s, t) => s + BigInt(t.amount), 0n)).toBe(b.cashMoved);
    }
  });
  it("refuses a tampered discharge vector and a tampered certificate", () => {
    const c = optimal.find((x) => x.expected.status === "OPTIMAL" && Number(x.expected.D ?? 1) > 0) ?? optimal[0]!;
    const snap = withRealAddresses(c), res = solve(snap);
    const bad = JSON.parse(JSON.stringify(res)); bad.discharge[0].amount = (BigInt(bad.discharge[0].amount) + 1n).toString();
    expect(() => buildPlan({ snapshot: snap, result: bad, contractId: contract, token, expiresLedger: 1000 })).toThrow();
    const bad2 = JSON.parse(JSON.stringify(res)); bad2.certificate.branches[0].certificate.claimed.W = "999999999";
    expect(() => buildPlan({ snapshot: snap, result: bad2, contractId: contract, token, expiresLedger: 1000 })).toThrow();
  });
  it("never builds a plan from FEASIBLE_ONLY, and builds no empty batch for a zero-discharge optimum", () => {
    const snap = withRealAddresses(optimal[0]!), res = solve(snap);
    const fo = { ...JSON.parse(JSON.stringify(res)), status: "FEASIBLE_ONLY" };
    expect(() => buildPlan({ snapshot: snap, result: fo, contractId: contract, token, expiresLedger: 1000 })).toThrow(/FEASIBLE_ONLY/);
    const zero = JSON.parse(JSON.stringify(res)); zero.discharge.forEach((d: any) => (d.amount = "0"));
    expect(() => buildPlan({ snapshot: snap, result: zero, contractId: contract, token, expiresLedger: 1000 })).toThrow();
  });
});
