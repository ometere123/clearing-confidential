import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deadlineWeight, referenceDay } from "@clearing-confidential/schema";
import { solveAndVerifyCanonicalSnapshot } from "../src/canonical";
import { solveClearingRound, type ResearchRound } from "../src/index.mjs";

const snapshot = JSON.parse(readFileSync(new URL("../../../examples/flagship-snapshot.json", import.meta.url), "utf8"));
const weightedCounterexample = JSON.parse(readFileSync(new URL("../../../examples/canonical-weighted-counterexample.json", import.meta.url), "utf8"));
const weightedCounterexampleResult = JSON.parse(readFileSync(new URL("../../../examples/canonical-weighted-counterexample-result.json", import.meta.url), "utf8"));
const [partyA, partyB, partyC] = snapshot.parties.map((p: { address: string }) => p.address);

function makeSnapshot(parties: any[], edges: any[]) {
  return { ...snapshot, ledger: 1, parties, edges };
}

function makeLegacyRound(canonical: any, { periodBudget = "1000000", priorities = new Map<string, number>() } = {}): ResearchRound {
  return {
    schemaVersion: 1 as const,
    roundId: "compatibility-fixture",
    network: canonical.network,
    assetId: canonical.token_id,
    periodDischargeBudget: periodBudget,
    participants: canonical.parties.map((p: any) => ({
      id: p.address,
      balance: p.balance,
      protectedReserve: p.reserve,
      spendCap: p.max_debit,
      periodBudgetRemaining: p.max_debit,
      minimumReceipt: p.min_receipt,
      allowZeroReceipt: true,
    })),
    obligations: canonical.edges.map((e: any) => ({
      id: e.id,
      debtor: e.debtor,
      creditor: e.creditor,
      remaining: e.amount,
      step: e.partial_allowed ? "1" : e.amount,
      priority: String(priorities.get(e.id) ?? e.weight),
      accepted: true,
      authorized: true,
      live: true,
      network: canonical.network,
      assetId: canonical.token_id,
    })),
  };
}

describe("canonical Clearing adapter", () => {
  it("delegates to the inherited exact optimizer and independently verifies the result", () => {
    const checked = solveAndVerifyCanonicalSnapshot(snapshot);
    expect(checked.verification.verified).toBe(true);
    expect(checked.verification.status).toBe("OPTIMAL");
    expect(checked.result.status).toBe("OPTIMAL");
    expect(checked.verification.snapshotHash).toBe(checked.result.snapshot_hash);
  });

  it("rejects a malformed snapshot before invoking the solver", () => {
    expect(() => solveAndVerifyCanonicalSnapshot({ ...snapshot, objective_version: -1 })).toThrow();
  });

  it("keeps legacy lexicographic priority separate from canonical weighted discharge", () => {
    const canonical = solveAndVerifyCanonicalSnapshot(weightedCounterexample);
    const legacy = solveClearingRound(makeLegacyRound(weightedCounterexample));
    expect(canonical.result).toEqual(weightedCounterexampleResult.result);
    expect(canonical.verification.verified).toBe(weightedCounterexampleResult.verification.verified);
    expect(canonical.result.discharge.map((x: any) => x.amount)).toEqual(["0", "100"]);
    expect(legacy.selectedDischarges.map((x: any) => x.discharged)).toEqual(["1", "0"]);
  });

  it("keeps net receipt floors separate from the legacy gross-incoming check", () => {
    const round = makeSnapshot(
      [
        { address: partyA, balance: "100", reserve: "0", max_debit: "100", min_receipt: "0", policy_version: 1 },
        { address: partyB, balance: "0", reserve: "0", max_debit: "0", min_receipt: "0", policy_version: 1 },
        { address: partyC, balance: "0", reserve: "0", max_debit: "90", min_receipt: "20", policy_version: 1 },
      ],
      [
        { id: "in-100", debtor: partyA, creditor: partyC, amount: "100", version: 1, weight: 1, partial_allowed: false },
        { id: "out-90", debtor: partyC, creditor: partyB, amount: "90", version: 1, weight: 1, partial_allowed: false },
      ],
    );
    const canonical = solveAndVerifyCanonicalSnapshot(round);
    const legacy = solveClearingRound(makeLegacyRound(round, { periodBudget: "190" }));
    expect(canonical.result.discharge.map((x: any) => x.amount)).toEqual(["100", "0"]);
    expect(legacy.selectedDischarges.map((x: any) => x.discharged)).toEqual(["100", "90"]);
  });

  it("uses the inherited deadline-v1 weight before weighted-discharge optimization", () => {
    const refDay = referenceDay(1_800_000_000);
    const urgentWeight = deadlineWeight(2, refDay - 1, refDay);
    const routineWeight = deadlineWeight(5, refDay + 31 * 86400, refDay);
    const round = makeSnapshot(
      [
        { address: partyA, balance: "1", reserve: "0", max_debit: "1", min_receipt: "0", policy_version: 1 },
        { address: partyB, balance: "0", reserve: "0", max_debit: "0", min_receipt: "0", policy_version: 1 },
        { address: partyC, balance: "0", reserve: "0", max_debit: "0", min_receipt: "0", policy_version: 1 },
      ],
      [
        { id: "urgent", debtor: partyA, creditor: partyB, amount: "1", version: 1, weight: urgentWeight, partial_allowed: false },
        { id: "routine", debtor: partyA, creditor: partyC, amount: "1", version: 1, weight: routineWeight, partial_allowed: false },
      ],
    );
    const checked = solveAndVerifyCanonicalSnapshot(round);
    const selected = new Map(checked.result.discharge.map((entry: any) => [entry.id, entry.amount]));
    expect([urgentWeight, routineWeight]).toEqual([8, 5]);
    expect(selected).toEqual(new Map([["urgent", "1"], ["routine", "0"]]));
    expect(checked.result.W).toBe("8");
  });

  it("allows a partial discharge only when the accepted edge permits it", () => {
    const parties = [
      { address: partyA, balance: "50", reserve: "0", max_debit: "50", min_receipt: "0", policy_version: 1 },
      { address: partyB, balance: "0", reserve: "0", max_debit: "0", min_receipt: "0", policy_version: 1 },
    ];
    const partial = makeSnapshot(parties, [
      { id: "partial-100", debtor: partyA, creditor: partyB, amount: "100", version: 1, weight: 3, partial_allowed: true },
    ]);
    const indivisible = makeSnapshot(parties, [
      { id: "whole-100", debtor: partyA, creditor: partyB, amount: "100", version: 1, weight: 3, partial_allowed: false },
    ]);
    expect(solveAndVerifyCanonicalSnapshot(partial).result.discharge[0]?.amount).toBe("50");
    expect(solveAndVerifyCanonicalSnapshot(indivisible).result.discharge[0]?.amount).toBe("0");
  });
});
