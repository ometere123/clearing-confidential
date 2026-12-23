import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { createObligationCommitment, createParticipantSigningKeyPair, createRecipientKeyPair, hashCanonicalJson, openCommittedObligationForRecipient, sealAuthenticatedForRecipient, sealCommittedObligationForRecipient, signAcceptedSetInventory, signObligationAcceptance, signRecipientKeyBinding, signRecipientOpeningAttestation } from "@clearing-confidential/privacy-core";
import { deadlineWeight, referenceDay } from "@clearing-confidential/schema";
import { computeConfidentialInventoryRoots, computeConfidentialPolicyRoot } from "@clearing-confidential/soroban";
import { solveAndVerifyCanonicalSnapshot } from "../src/canonical";
import { solveWithCertificate as solveFlowDualCertificate, verifyCertificate as verifyFlowDualCertificate } from "../../../experiments/flow-dual/netting-certificate.mjs";
import {
  buildCanonicalClearingStatement,
  buildCanonicalStatementFromSignedAcceptedInventory,
  buildCanonicalSnapshotFromAcceptedInventory,
  confidentialPolicyCommitmentContext,
  type ConfidentialRoundBinding,
  verifySignedAcceptedInventoryAgainstSealedRound,
  solveAndVerifySignedAcceptedInventory,
  verifyCanonicalClearingStatement,
  solveAndVerifyAcceptedInventory,
} from "../src/confidential";
import { solveClearingRound, type ResearchRound } from "../src/index.mjs";

const snapshot = JSON.parse(readFileSync(new URL("../../../examples/flagship-snapshot.json", import.meta.url), "utf8"));
const weightedCounterexample = JSON.parse(readFileSync(new URL("../../../examples/canonical-weighted-counterexample.json", import.meta.url), "utf8"));
const weightedCounterexampleResult = JSON.parse(readFileSync(new URL("../../../examples/canonical-weighted-counterexample-result.json", import.meta.url), "utf8"));
const boundedCycleMpc = JSON.parse(readFileSync(new URL("../../../experiments/mp-spdz/RESULTS-2026-12-21-bounded-cycle.json", import.meta.url), "utf8"));
const [partyA, partyB, partyC] = snapshot.parties.map((p: { address: string }) => p.address);

function makeSnapshot(parties: any[], edges: any[]) {
  return { ...snapshot, ledger: 1, parties, edges };
}

function exhaustiveCanonicalOracle(round: any) {
  let best: { w: bigint; d: bigint; cash: bigint } | undefined;
  const flows = new Array<bigint>(round.edges.length).fill(0n);
  const net = new Map<string, bigint>(round.parties.map((party: any) => [party.address, 0n]));

  const visit = (edgeIndex: number) => {
    if (edgeIndex < round.edges.length) {
      const edge = round.edges[edgeIndex];
      const amount = BigInt(edge.amount);
      const choices = edge.partial_allowed
        ? Array.from({ length: Number(amount) + 1 }, (_, value) => BigInt(value))
        : [0n, amount];
      for (const value of choices) {
        flows[edgeIndex] = value;
        net.set(edge.debtor, net.get(edge.debtor)! + value);
        net.set(edge.creditor, net.get(edge.creditor)! - value);
        visit(edgeIndex + 1);
        net.set(edge.debtor, net.get(edge.debtor)! - value);
        net.set(edge.creditor, net.get(edge.creditor)! + value);
      }
      return;
    }

    for (const party of round.parties) {
      const position = net.get(party.address)!;
      if (position > BigInt(party.max_debit)
        || BigInt(party.balance) - position < BigInt(party.reserve)
        || (BigInt(party.min_receipt) > 0n && position > -BigInt(party.min_receipt))) return;
    }

    const candidate = {
      w: round.edges.reduce((sum: bigint, edge: any, index: number) => sum + BigInt(edge.weight) * flows[index]!, 0n),
      d: flows.reduce((sum, value) => sum + value, 0n),
      cash: [...net.values()].reduce((sum, position) => sum + (position > 0n ? position : 0n), 0n),
    };
    if (!best || candidate.w > best.w
      || (candidate.w === best.w && candidate.d > best.d)
      || (candidate.w === best.w && candidate.d === best.d && candidate.cash < best.cash)) best = candidate;
  };

  visit(0);
  return best;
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

  it("matches canonical Clearing on a divisible offsetting cycle with a compact primal/dual witness", () => {
    const parties = [partyA, partyB, partyC].map((address) => ({
      address, balance: "8", reserve: "2", max_debit: "2", min_receipt: "0", policy_version: 1,
    }));
    const edges = [[partyA, partyB, 4], [partyB, partyC, 2], [partyC, partyA, 3]].map(([debtor, creditor, weight], index) => ({
      id: String(index + 1).padStart(64, "0"), debtor, creditor, amount: "2", version: 1, weight, partial_allowed: true,
    }));
    const round = makeSnapshot(parties, edges);
    const canonical = solveAndVerifyCanonicalSnapshot(round);
    const indexOf = new Map(parties.map((party, index) => [party.address, index]));
    const problem = {
      participants: parties.length,
      obligations: edges.map((edge) => ({
        from: indexOf.get(edge.debtor)!, to: indexOf.get(edge.creditor)!,
        capacity: BigInt(edge.amount), weight: BigInt(edge.weight),
      })),
      policies: parties.map((party) => ({
        balance: BigInt(party.balance), reserve: BigInt(party.reserve),
        spendCap: BigInt(party.max_debit), minReceipt: BigInt(party.min_receipt),
      })),
      periodBudget: null,
    };
    const dual = solveFlowDualCertificate(problem);
    expect(canonical.verification.verified).toBe(true);
    expect(dual.feasible).toBe(true);
    if (!dual.feasible) throw new Error("restricted flow certificate fixture unexpectedly infeasible");
    expect(verifyFlowDualCertificate(problem, dual.certificate).ok).toBe(true);
    expect([dual.objective.weightedDischarge, dual.objective.totalDischarge, dual.objective.cashMovement])
      .toEqual([BigInt(canonical.result.W), BigInt(canonical.result.D), BigInt(canonical.result.cash_moved)]);
  });

  it("rejects a receipt floor that cannot be satisfied by true net receipts", () => {
    const parties = [
      { address: partyA, balance: "4", reserve: "2", max_debit: "3", min_receipt: "2", policy_version: 1 },
      { address: partyB, balance: "1", reserve: "0", max_debit: "5", min_receipt: "0", policy_version: 1 },
      { address: partyC, balance: "4", reserve: "1", max_debit: "1", min_receipt: "2", policy_version: 1 },
    ];
    const edges = [
      { id: "0000000000000000000000000000000000000000000000000000000000000101", debtor: partyA, creditor: partyC, amount: "4", version: 1, weight: 2, partial_allowed: true },
      { id: "0000000000000000000000000000000000000000000000000000000000000102", debtor: partyC, creditor: partyB, amount: "4", version: 1, weight: 2, partial_allowed: true },
      { id: "0000000000000000000000000000000000000000000000000000000000000103", debtor: partyB, creditor: partyA, amount: "4", version: 1, weight: 2, partial_allowed: true },
    ];
    const round = makeSnapshot(parties, edges);
    const canonical = solveAndVerifyCanonicalSnapshot(round);
    const problem = {
      participants: parties.length,
      obligations: [{ from: 0, to: 2, capacity: 4n, weight: 2n }, { from: 2, to: 1, capacity: 4n, weight: 2n }, { from: 1, to: 0, capacity: 4n, weight: 2n }],
      policies: [
        { balance: 4n, reserve: 2n, spendCap: 3n, minReceipt: 2n },
        { balance: 1n, reserve: 0n, spendCap: 5n, minReceipt: 0n },
        { balance: 4n, reserve: 1n, spendCap: 1n, minReceipt: 2n },
      ],
      periodBudget: null,
    };
    const dual = solveFlowDualCertificate(problem);

    expect(canonical.result.status).toBe("INFEASIBLE");
    expect(canonical.verification.verified).toBe(true);
    expect(dual.feasible).toBe(false);
  });

  it("differentially checks the restricted primal/dual flow model against Clearing on generated divisible networks", () => {
    let state = 0x5c1ea2;
    const next = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state;
    };
    const pick = (low: number, high: number) => low + (next() % (high - low + 1));

    for (let caseIndex = 0; caseIndex < 48; caseIndex++) {
      const participants = [partyA, partyB, partyC].map((address) => {
        const balance = pick(0, 12);
        return {
          address,
          balance: String(balance),
          reserve: String(pick(0, balance)),
          max_debit: String(pick(0, 8)),
          min_receipt: String(pick(0, 5)),
          policy_version: 1,
        };
      });
      const edgeCount = pick(2, 5);
      const edges = Array.from({ length: edgeCount }, (_, edgeIndex) => {
        const debtorIndex = pick(0, participants.length - 1);
        const creditorIndex = (debtorIndex + pick(1, participants.length - 1)) % participants.length;
        return {
          id: (0x5c1ea200 + caseIndex * 5 + edgeIndex).toString(16).padStart(64, "0"),
          debtor: participants[debtorIndex]!.address,
          creditor: participants[creditorIndex]!.address,
          amount: String(pick(1, 5)),
          version: 1,
          weight: pick(1, 4),
          partial_allowed: true,
        };
      });
      const round = makeSnapshot(participants, edges);
      const canonical = solveAndVerifyCanonicalSnapshot(round);
      const participantIndex = new Map(participants.map((participant, index) => [participant.address, index]));
      const problem = {
        participants: participants.length,
        obligations: edges.map((edge) => ({
          from: participantIndex.get(edge.debtor)!,
          to: participantIndex.get(edge.creditor)!,
          capacity: BigInt(edge.amount),
          weight: BigInt(edge.weight),
        })),
        policies: participants.map((participant) => ({
          balance: BigInt(participant.balance),
          reserve: BigInt(participant.reserve),
          spendCap: BigInt(participant.max_debit),
          minReceipt: BigInt(participant.min_receipt),
        })),
        periodBudget: null,
      };
      const dual = solveFlowDualCertificate(problem);
      const caseDescription = JSON.stringify({
        parties: participants,
        edges,
        dualFeasible: dual.feasible,
        canonicalStatus: canonical.result.status,
      });

      if (canonical.result.status === "INFEASIBLE") {
        expect(dual.feasible, `dual feasibility case ${caseIndex}: ${caseDescription}`).toBe(false);
        continue;
      }
      expect(canonical.result.status, `canonical result case ${caseIndex}: ${caseDescription}`).toBe("OPTIMAL");
      expect(dual.feasible, `dual feasibility case ${caseIndex}: ${caseDescription}`).toBe(true);
      if (!dual.feasible) throw new Error(`dual certificate case ${caseIndex} unexpectedly infeasible`);
      expect(verifyFlowDualCertificate(problem, dual.certificate).ok, `dual certificate case ${caseIndex}`).toBe(true);
      expect([
        dual.objective.weightedDischarge.toString(),
        dual.objective.totalDischarge.toString(),
        dual.objective.cashMovement.toString(),
      ], `canonical objective parity case ${caseIndex}`).toEqual([
        canonical.result.W,
        canonical.result.D,
        canonical.result.cash_moved,
      ]);
    }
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

  it("matches the partial-star MPC fixture under canonical weighted optimization", () => {
    const parties = [partyA, partyB, partyC].map((address) => ({
      address, balance: "199", reserve: "0", max_debit: "199", min_receipt: "0", policy_version: 1,
    }));
    const round = makeSnapshot(parties, [
      { id: "partial-star-high", debtor: partyA, creditor: partyB, amount: "170", version: 1, weight: 2, partial_allowed: true },
      { id: "partial-star-low", debtor: partyA, creditor: partyC, amount: "180", version: 1, weight: 1, partial_allowed: true },
    ]);
    const checked = solveAndVerifyCanonicalSnapshot(round);
    expect(checked.verification.verified).toBe(true);
    expect(checked.result.discharge.map((entry: any) => entry.amount)).toEqual(["170", "29"]);
    expect([checked.result.W, checked.result.D, checked.result.cash_moved]).toEqual(["369", "199", "199"]);
    expect(checked.result.net_positions.map((entry: any) => entry.net)).toEqual(["199", "-170", "-29"]);

    const cappedParties = parties.map((party, index) => index === 0 ? { ...party, max_debit: "150" } : party);
    const cappedRound = makeSnapshot(cappedParties, round.edges);
    const capped = solveAndVerifyCanonicalSnapshot(cappedRound);
    expect(capped.verification.verified).toBe(true);
    expect(capped.result.discharge.map((entry: any) => entry.amount)).toEqual(["150", "0"]);
    expect([capped.result.W, capped.result.D, capped.result.cash_moved]).toEqual(["300", "150", "150"]);
  });

  it("matches the bounded-cycle MPC fixture against the inherited optimizer and verifier", () => {
    const parties = [
      { address: partyA, balance: "6", reserve: "1", max_debit: "3", min_receipt: "0", policy_version: 1 },
      { address: partyB, balance: "5", reserve: "1", max_debit: "2", min_receipt: "1", policy_version: 1 },
      { address: partyC, balance: "4", reserve: "0", max_debit: "3", min_receipt: "0", policy_version: 1 },
    ];
    const edges = [
      { id: "1".padStart(64, "0"), debtor: partyA, creditor: partyB, amount: "4", version: 1, weight: 2, partial_allowed: true },
      { id: "2".padStart(64, "0"), debtor: partyB, creditor: partyC, amount: "3", version: 1, weight: 1, partial_allowed: true },
      { id: "3".padStart(64, "0"), debtor: partyC, creditor: partyA, amount: "2", version: 1, weight: 3, partial_allowed: true },
    ];
    const checked = solveAndVerifyCanonicalSnapshot(makeSnapshot(parties, edges));
    const expected = boundedCycleMpc.synthetic_scenarios.valid[0].bounded_cycle_outputs;
    expect(checked.verification.verified).toBe(true);
    expect(checked.result.discharge.map((item: any) => item.amount)).toEqual(["4", "3", "2"]);
    expect([checked.result.W, checked.result.D, checked.result.cash_moved]).toEqual(["17", "9", "2"]);
    expect(checked.result.net_positions.map((item: any) => item.net)).toEqual(expected.owner_scoped_net_positions.map(String));
  });

  it("matches the four-record MPC candidate against the inherited weighted optimizer", () => {
    const parties = [
      { address: partyA, balance: "16", reserve: "1", max_debit: "13", min_receipt: "0", policy_version: 1 },
      { address: partyB, balance: "15", reserve: "1", max_debit: "12", min_receipt: "1", policy_version: 1 },
      { address: partyC, balance: "14", reserve: "0", max_debit: "13", min_receipt: "0", policy_version: 1 },
    ];
    const edges = [
      { id: "1".padStart(64, "0"), debtor: partyA, creditor: partyB, amount: "4", version: 1, weight: 2, partial_allowed: true },
      { id: "2".padStart(64, "0"), debtor: partyB, creditor: partyC, amount: "3", version: 1, weight: 1, partial_allowed: true },
      { id: "3".padStart(64, "0"), debtor: partyC, creditor: partyA, amount: "2", version: 1, weight: 3, partial_allowed: true },
      { id: "4".padStart(64, "0"), debtor: partyA, creditor: partyB, amount: "1", version: 1, weight: 2, partial_allowed: true },
    ];
    const checked = solveAndVerifyCanonicalSnapshot(makeSnapshot(parties, edges));
    expect(checked.verification.verified).toBe(true);
    expect(checked.result.discharge.map((entry: any) => entry.amount)).toEqual(["4", "3", "2", "1"]);
    expect([checked.result.W, checked.result.D, checked.result.cash_moved]).toEqual(["19", "10", "3"]);
    expect(checked.result.net_positions.map((entry: any) => entry.net)).toEqual(["3", "-2", "-1"]);
  });

  it("enforces receipt floors on net position rather than gross credit", () => {
    const parties = [
      { address: partyA, balance: "10", reserve: "0", max_debit: "4", min_receipt: "1", policy_version: 1 },
      { address: partyB, balance: "10", reserve: "0", max_debit: "4", min_receipt: "0", policy_version: 1 },
      { address: partyC, balance: "10", reserve: "0", max_debit: "4", min_receipt: "0", policy_version: 1 },
    ];
    const edges = [
      { id: "1".padStart(64, "0"), debtor: partyA, creditor: partyB, amount: "4", version: 1, weight: 2, partial_allowed: true },
      { id: "2".padStart(64, "0"), debtor: partyB, creditor: partyC, amount: "3", version: 1, weight: 1, partial_allowed: true },
      { id: "3".padStart(64, "0"), debtor: partyC, creditor: partyA, amount: "2", version: 1, weight: 3, partial_allowed: true },
      { id: "4".padStart(64, "0"), debtor: partyA, creditor: partyB, amount: "1", version: 1, weight: 2, partial_allowed: true },
    ];
    const round = makeSnapshot(parties, edges);
    const checked = solveAndVerifyCanonicalSnapshot(round);
    const oracle = exhaustiveCanonicalOracle(round);
    expect(checked.verification.verified).toBe(true);
    expect(oracle).toBeDefined();
    expect(BigInt(checked.result.net_positions[0].net)).toBeLessThanOrEqual(-1n);
    expect(checked.result.net_positions[0].net).not.toBe("3");
    expect([checked.result.W, checked.result.D, checked.result.cash_moved]).toEqual([
      oracle!.w.toString(), oracle!.d.toString(), oracle!.cash.toString(),
    ]);
  });

  it("differentially verifies MPC results for rejected-edge subsets against canonical Clearing", () => {
    const parties = [
      { address: partyA, balance: "6", reserve: "1", max_debit: "3", min_receipt: "0", policy_version: 1 },
      { address: partyB, balance: "5", reserve: "1", max_debit: "2", min_receipt: "0", policy_version: 1 },
      { address: partyC, balance: "4", reserve: "0", max_debit: "3", min_receipt: "0", policy_version: 1 },
    ];
    const edges = [
      { id: "1".padStart(64, "0"), debtor: partyA, creditor: partyB, amount: "4", version: 1, weight: 2, partial_allowed: true },
      { id: "2".padStart(64, "0"), debtor: partyB, creditor: partyC, amount: "3", version: 1, weight: 1, partial_allowed: true },
      { id: "3".padStart(64, "0"), debtor: partyC, creditor: partyA, amount: "2", version: 1, weight: 3, partial_allowed: true },
    ];
    const cases = [
      { name: "accepted-subset-one-edge", mask: 0b100 },
      { name: "accepted-subset-two-edges", mask: 0b101 },
      { name: "accepted-subset-empty", mask: 0b000 },
    ] as const;

    for (const { name, mask } of cases) {
      const round = makeSnapshot(parties, edges.filter((_, index) => (mask & (1 << index)) !== 0));
      const canonical = solveAndVerifyCanonicalSnapshot(round);
      const independent = exhaustiveCanonicalOracle(round);
      const expected = boundedCycleMpc.accepted_subset_experiments[name].oracle_expected;
      const observed = boundedCycleMpc.accepted_subset_experiments[name].mpc_observed;
      expect(canonical.verification.verified, name).toBe(true);
      expect(observed.feasible, `${name} MPC feasibility output`).toBe(true);
      expect(independent, `${name} exhaustive objective`).toEqual({
        w: BigInt(expected.weighted), d: BigInt(expected.total), cash: BigInt(expected.cash),
      });
      expect([canonical.result.W, canonical.result.D, canonical.result.cash_moved], `${name} objective`)
        .toEqual([String(expected.weighted), String(expected.total), String(expected.cash)]);
      expect(canonical.result.net_positions.map((item: any) => item.net), `${name} participant nets`)
        .toEqual(expected.owner_scoped_net_positions.map(String));
      expect(canonical.result.net_positions.map((item: any) => item.net), `${name} MPC output parity`)
        .toEqual(observed.owner_scoped_net_positions.map(String));
    }
  });

  it("settles a zero-liquidity offsetting cycle without requiring gross funding", () => {
    const parties = [partyA, partyB, partyC].map((address) => ({ address, balance: "0", reserve: "0", max_debit: "0", min_receipt: "0", policy_version: 1 }));
    const edges = [[partyA, partyB], [partyB, partyC], [partyC, partyA]].map(([debtor, creditor], i) => ({
      id: (i + 1).toString(16).padStart(64, "0"), debtor, creditor, amount: "2", version: 1, weight: 1, partial_allowed: false,
    }));
    const round = makeSnapshot(parties, edges);
    const checked = solveAndVerifyCanonicalSnapshot(round);
    expect(exhaustiveCanonicalOracle(round)).toEqual({ w: 6n, d: 6n, cash: 0n });
    expect(checked.verification.verified).toBe(true);
    expect([checked.result.W, checked.result.D, checked.result.cash_moved]).toEqual(["6", "6", "0"]);
  });

  it("uses total discharge then cash movement to break weighted-objective ties", () => {
    const party = (address: string, balance: number, cap: number) => ({
      address, balance: String(balance), reserve: "0", max_debit: String(cap), min_receipt: "0", policy_version: 1,
    });
    const edge = (id: number, debtor: string, creditor: string, amount: number, weight: number) => ({
      id: id.toString(16).padStart(64, "0"), debtor, creditor, amount: String(amount), version: 1, weight, partial_allowed: false,
    });
    const dischargeTie = makeSnapshot(
      [party(partyA, 4, 4), party(partyB, 0, 0), party(partyC, 0, 0)],
      [edge(1, partyA, partyB, 4, 1), edge(2, partyA, partyC, 2, 2)],
    );
    const first = solveAndVerifyCanonicalSnapshot(dischargeTie);
    expect(exhaustiveCanonicalOracle(dischargeTie)).toEqual({ w: 4n, d: 4n, cash: 4n });
    expect(first.verification.verified).toBe(true);
    expect([first.result.W, first.result.D, first.result.cash_moved]).toEqual(["4", "4", "4"]);

    const cashTie = makeSnapshot(
      [party(partyA, 0, 0), party(partyB, 2, 3), party(partyC, 4, 4)],
      [edge(1, partyA, partyB, 2, 3), edge(2, partyA, partyC, 1, 2), edge(3, partyB, partyC, 1, 1),
        edge(4, partyC, partyA, 1, 1), edge(5, partyA, partyB, 1, 2)],
    );
    const second = solveAndVerifyCanonicalSnapshot(cashTie);
    expect(exhaustiveCanonicalOracle(cashTie)).toEqual({ w: 4n, d: 3n, cash: 0n });
    expect(second.verification.verified).toBe(true);
    expect([second.result.W, second.result.D, second.result.cash_moved]).toEqual(["4", "3", "0"]);
  });

  it("reproduces the inherited optimizer's deterministic output for equal canonical objectives", () => {
    const [cycleA, cycleB, cycleC] = [partyA, partyB, partyC].sort((left, right) =>
      Buffer.compare(StrKey.decodeEd25519PublicKey(left), StrKey.decodeEd25519PublicKey(right)));
    const parties = [cycleA!, cycleB!, cycleC!].map((address) => ({
      address,
      balance: "10",
      reserve: "9",
      max_debit: "10",
      min_receipt: address === partyB ? "1" : "0",
      policy_version: 1,
    }));
    const ids = [
      "89c2b53fbae1d32ccb3f905cec00447bd7777ef19e005bc99002f3a79f1cae21",
      "5f42b1fe3b1d86c526509b16ded4109f92f36fc23268b533151df4877ecb0485",
      "55dd9b1bdbed599c9e95981baec346a5d49acd67ea083672ec6ae16e9a113cb7",
      "ae1f0eaf4ad9ccf7a8bead932e3649f47c05c3812296f8aa9d778c9be97e1714",
    ];
    const edges = [
      { id: ids[0], debtor: cycleA, creditor: cycleB, amount: "1", version: 1, weight: 2, partial_allowed: true },
      { id: ids[1], debtor: cycleB, creditor: cycleC, amount: "4", version: 1, weight: 1, partial_allowed: false },
      { id: ids[2], debtor: cycleC, creditor: cycleA, amount: "4", version: 1, weight: 3, partial_allowed: false },
      { id: ids[3], debtor: cycleA, creditor: cycleB, amount: "1", version: 1, weight: 2, partial_allowed: true },
    ];
    const round = makeSnapshot(parties, edges);
    const first = solveAndVerifyCanonicalSnapshot(round);
    const shuffled = solveAndVerifyCanonicalSnapshot(makeSnapshot([...parties].reverse(), [...edges].reverse()));
    const selected = new Map(first.result.discharge.map((entry: any) => [entry.id, entry.amount]));
    const shuffledSelected = new Map(shuffled.result.discharge.map((entry: any) => [entry.id, entry.amount]));
    expect(first.verification.verified).toBe(true);
    expect([first.result.W, first.result.D, first.result.cash_moved]).toEqual(["2", "1", "1"]);
    expect(selected).toEqual(new Map([[ids[0], "0"], [ids[1], "0"], [ids[2], "0"], [ids[3], "1"]]));
    expect(ids[3]! > ids[0]!).toBe(true);
    expect(selected.get(ids[3]!)).toBe("1");
    expect(shuffledSelected).toEqual(selected);
  });

  it("preserves canonical objective parity across every four-record ID assignment in an offsetting-cycle tie", () => {
    const [cycleA, cycleB, cycleC] = [partyA, partyB, partyC].sort((left, right) =>
      Buffer.compare(StrKey.decodeEd25519PublicKey(left), StrKey.decodeEd25519PublicKey(right)));
    const parties = [cycleA!, cycleB!, cycleC!].map((address) => ({
      address,
      balance: "10",
      reserve: "9",
      max_debit: "10",
      min_receipt: "0",
      policy_version: 1,
    }));
    const ids = [1, 2, 3, 4].map((value) => value.toString(16).padStart(64, "0"));
    const templates = [
      { debtor: cycleA, creditor: cycleB, amount: "1", weight: 2, partial_allowed: true },
      { debtor: cycleB, creditor: cycleC, amount: "4", weight: 1, partial_allowed: false },
      { debtor: cycleC, creditor: cycleA, amount: "4", weight: 3, partial_allowed: false },
      { debtor: cycleA, creditor: cycleB, amount: "1", weight: 2, partial_allowed: true },
    ];
    const permute = (values: number[]): number[][] => values.length === 0
      ? [[]]
      : values.flatMap((value, index) => permute(values.filter((_, other) => other !== index)).map((tail) => [value, ...tail]));

    for (const [caseIndex, assignment] of permute([0, 1, 2, 3]).entries()) {
      const edges = templates.map((edge, index) => ({ ...edge, id: ids[assignment[index]!]!, version: 1 }));
      const round = makeSnapshot(parties, edges);
      const canonical = solveAndVerifyCanonicalSnapshot(round);
      const oracle = exhaustiveCanonicalOracle(round);
      const reversed = solveAndVerifyCanonicalSnapshot(makeSnapshot([...parties].reverse(), [...edges].reverse()));

      expect(canonical.verification.verified, `tie assignment ${caseIndex}`).toBe(true);
      expect(oracle, `feasible tie assignment ${caseIndex}`).toBeDefined();
      expect([canonical.result.W, canonical.result.D, canonical.result.cash_moved], `objective parity ${caseIndex}`)
        .toEqual([oracle!.w.toString(), oracle!.d.toString(), oracle!.cash.toString()]);
      const selectedById = new Map(canonical.result.discharge.map((entry: any) => [entry.id, entry.amount]));
      const tiedParallelIds = [edges[0]!.id, edges[3]!.id].sort();
      expect(selectedById.get(tiedParallelIds[0]!) ?? "0", `lower-ID parallel edge ${caseIndex}`).toBe("0");
      expect(selectedById.get(tiedParallelIds[1]!) ?? "0", `greater-ID parallel edge ${caseIndex}`).toBe("1");
      expect(reversed.result, `input-order invariance ${caseIndex}`).toEqual(canonical.result);
    }
  });

  it("differentially matches generated one-edge workloads where both objectives are equivalent", () => {
    let state = 0x6d2b79f5;
    const next = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state;
    };

    for (let caseIndex = 0; caseIndex < 64; caseIndex++) {
      const amount = 1 + (next() % 9);
      const partial = caseIndex % 2 === 0;
      const balance = amount + (next() % 5);
      const reserve = next() % (balance + 1);
      const maxDebit = next() % (amount + 1);
      const minReceipt = next() % (amount + 2);
      const weight = next() % 6;
      const id = caseIndex.toString(16).padStart(64, "0");
      const round = makeSnapshot(
        [
          { address: partyA, balance: String(balance), reserve: String(reserve), max_debit: String(maxDebit), min_receipt: "0", policy_version: 1 },
          { address: partyB, balance: "0", reserve: "0", max_debit: String(amount), min_receipt: String(minReceipt), policy_version: 1 },
        ],
        [{ id, debtor: partyA, creditor: partyB, amount: String(amount), version: 1, weight, partial_allowed: partial }],
      );
      const canonical = solveAndVerifyCanonicalSnapshot(round);
      const reference = solveClearingRound(makeLegacyRound(round, { periodBudget: String(amount) }));

      expect(canonical.verification.verified, `canonical certificate case ${caseIndex}`).toBe(true);
      const canonicalAmount = canonical.result.discharge.find((entry: any) => entry.id === id)?.amount ?? "0";
      const referenceAmount = reference.selectedDischarges.find((entry: any) => entry.obligationId === id)?.discharged ?? "0";
      expect(canonicalAmount, `canonical case ${caseIndex}`).toBe(referenceAmount);
    }
  });

  it("matches an independent exact oracle on generated tiny multi-edge networks", () => {
    let state = 0x1badf00d;
    const next = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state;
    };

    for (let caseIndex = 0; caseIndex < 96; caseIndex++) {
      const parties = [partyA, partyB, partyC].map((address) => {
        const balance = next() % 9;
        return {
          address,
          balance: String(balance),
          reserve: String(next() % (balance + 1)),
          max_debit: String(next() % 10),
          min_receipt: String(next() % 5),
          policy_version: 1,
        };
      });
      const edgeCount = 2 + (next() % 3);
      const edges = Array.from({ length: edgeCount }, (_, edgeIndex) => {
        const debtorIndex = next() % parties.length;
        const creditorOffset = 1 + (next() % (parties.length - 1));
        return {
          id: (0x1000 + caseIndex * 4 + edgeIndex).toString(16).padStart(64, "0"),
          debtor: parties[debtorIndex]!.address,
          creditor: parties[(debtorIndex + creditorOffset) % parties.length]!.address,
          amount: String(1 + (next() % 4)),
          version: 1,
          weight: next() % 5,
          partial_allowed: next() % 3 !== 0,
        };
      });
      const round = makeSnapshot(parties, edges);
      const oracle = exhaustiveCanonicalOracle(round);
      const canonical = solveAndVerifyCanonicalSnapshot(round);

      expect(canonical.verification.verified, `canonical certificate case ${caseIndex}`).toBe(true);
      if (!oracle) {
        expect(canonical.result.status, `infeasible case ${caseIndex}`).toBe("INFEASIBLE");
      } else {
        expect(canonical.result.status, `optimal case ${caseIndex}`).toBe("OPTIMAL");
        expect(canonical.result.W, `weighted discharge case ${caseIndex}`).toBe(oracle.w.toString());
        expect(canonical.result.D, `total discharge case ${caseIndex}`).toBe(oracle.d.toString());
        expect(canonical.result.cash_moved, `cash movement case ${caseIndex}`).toBe(oracle.cash.toString());
      }

      const shuffled = makeSnapshot([...parties].reverse(), [...edges].reverse());
      expect(solveAndVerifyCanonicalSnapshot(shuffled).result, `input-order invariance case ${caseIndex}`).toEqual(canonical.result);
    }
  });

  it("verifies exact canonical circulation certificates on larger deterministic networks", () => {
    // This extends operational math coverage beyond the tiny exhaustive oracle.
    // It does not claim proof-system scalability: each result is the inherited
    // optimizer's certificate checked by its separate TypeScript verifier.
    for (const participantCount of [3, 6, 12, 25, 50, 100]) {
      let state = (0x7f4a7c15 ^ participantCount) >>> 0;
      const next = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state;
      };
      const addresses = Array.from({ length: participantCount }, (_, index) => `benchmark-party-${String(index).padStart(3, "0")}`);
      const parties = addresses.map((address) => {
        const balance = 500 + (next() % 1000);
        const reserve = next() % 100;
        return {
          address,
          balance: String(balance),
          reserve: String(reserve),
          max_debit: String(50 + (next() % 300)),
          min_receipt: "0",
          policy_version: 1,
        };
      });
      const edges = Array.from({ length: participantCount * 2 }, (_, index) => {
        const debtorIndex = index % participantCount;
        const hop = 1 + Math.floor(index / participantCount);
        return {
          id: (0x700000 + participantCount * 1000 + index).toString(16).padStart(64, "0"),
          debtor: addresses[debtorIndex]!,
          creditor: addresses[(debtorIndex + hop) % participantCount]!,
          amount: String(25 + (next() % 500)),
          version: 1,
          weight: next() % 10_001,
          partial_allowed: true,
        };
      });
      const round = makeSnapshot(parties, edges);
      const checked = solveAndVerifyCanonicalSnapshot(round);

      expect(checked.result.status, `${participantCount} participants`).toBe("OPTIMAL");
      expect(checked.verification.verified, `${participantCount} participants`).toBe(true);
      expect(checked.verification.status, `${participantCount} participants`).toBe("OPTIMAL");
      expect(checked.result.discharge).toHaveLength(edges.length);
      expect(checked.result.net_positions.reduce((sum: bigint, entry: any) => sum + BigInt(entry.net), 0n)).toBe(0n);
      expect(checked.result.transfers.length).toBeLessThanOrEqual(participantCount - 1);

      const shuffled = makeSnapshot([...parties].reverse(), [...edges].reverse());
      expect(solveAndVerifyCanonicalSnapshot(shuffled).result, `${participantCount} input-order invariance`).toEqual(checked.result);
    }
  });

  it("opens a complete sealed inventory into canonical Clearing semantics and verifies the result", () => {
    const fixture = makeAcceptedInventoryFixture();
    const checked = solveAndVerifyAcceptedInventory(fixture);
    expect(checked.privacy_mode).toBe("trusted-openings");
    expect(checked.snapshot.edges).toEqual([{
      id: fixture.obligationId,
      debtor: fixture.parties[0]!.address,
      creditor: fixture.parties[1]!.address,
      amount: "60",
      version: 3,
      weight: 2,
      partial_allowed: true,
    }]);
    expect(checked.result.status).toBe("OPTIMAL");
    expect(checked.verification.verified).toBe(true);
  });

  it("requires participant-signed sealed inventories before canonical solving", () => {
    const fixture = makeAcceptedInventoryFixture();
    const binding = {
      networkPassphrase: fixture.binding.networkPassphrase,
      contractId: fixture.binding.contractId,
      assetId: fixture.binding.assetId,
      roundId: fixture.roundId,
      roundEpoch: fixture.binding.roundEpoch,
      obligationVersion: fixture.openings.obligations[0]!.value.obligation_version,
      policyVersion: 1,
      validUntilLedger: fixture.expiresLedger,
    };
    const debtorAcceptance = signObligationAcceptance({
      commitment: fixture.obligationCommitment,
      binding,
      participantKey: fixture.signers.debtor.publicKey,
      counterpartyKey: fixture.signers.creditor.publicKey,
      role: "debtor",
      privateSeed: fixture.signers.debtor.privateSeed,
    });
    const creditorAcceptance = signObligationAcceptance({
      commitment: fixture.obligationCommitment,
      binding,
      participantKey: fixture.signers.creditor.publicKey,
      counterpartyKey: fixture.signers.debtor.publicKey,
      role: "creditor",
      privateSeed: fixture.signers.creditor.privateSeed,
    });
    const inventories = [fixture.signers.debtor, fixture.signers.creditor].map((signer) => signAcceptedSetInventory({
      binding,
      participantKey: signer.publicKey,
      obligationCommitmentDigests: [fixture.obligationCommitment.digest],
      privateSeed: signer.privateSeed,
    }));
    const input = {
      binding: fixture.binding,
      inventory: fixture.inventory,
      openings: fixture.openings,
      obligationVersion: 3,
      policyVersion: 1,
      acceptances: [{ debtor: debtorAcceptance, creditor: creditorAcceptance }],
      inventories,
    };

    const checked = solveAndVerifySignedAcceptedInventory(input);
    expect(checked.participant_inventory_status).toBe("VERIFIED");
    expect(checked.privacy_mode).toBe("trusted-openings");
    expect(checked.result.status).toBe("OPTIMAL");
    expect(checked.verification.verified).toBe(true);
    const statement = buildCanonicalStatementFromSignedAcceptedInventory(input);
    expect(statement.proof_status).toBe("NOT_PROVEN");
    expect(statement.settlement_status).toBe("NOT_SUBMITTED");
    expect(statement.public_settlement.transfers).toHaveLength(1);
    expect(verifyCanonicalClearingStatement({ ...fixture, statement })).toMatchObject({ verified: true });
    expect(() => solveAndVerifySignedAcceptedInventory({ ...input, inventories: inventories.slice(0, 1) })).toThrow(/signed inventories do not match/);
    expect(() => buildCanonicalStatementFromSignedAcceptedInventory({ ...input, inventories: inventories.slice(0, 1) })).toThrow(/signed inventories do not match/);
  });

  it("binds signed participant inventories and bilateral acceptance to exact sealed Soroban roots", () => {
    const networkPassphrase = "Test SDF Network ; September 2015";
    const contractId = "CCHP6REGWBV3X2OJ26PBCLKRZTW2GWFGJU6NTAHJARZWBRNMIYKD6O4J";
    const assetId = "native:XLM:stellar-testnet";
    const roundId = "92".repeat(32);
    const roundEpoch = "8";
    const expiresLedger = 1_000;
    const alice = createParticipantSigningKeyPair();
    const bob = createParticipantSigningKeyPair();
    const participantRows = [alice, bob].map((signer) => ({
      signer,
      address: StrKey.encodeEd25519PublicKey(Buffer.from(signer.publicKey, "base64url")),
    })).sort((left, right) => Buffer.compare(
      StrKey.decodeEd25519PublicKey(left.address), StrKey.decodeEd25519PublicKey(right.address),
    ));
    const participants = participantRows.map(({ address }, index) => ({
      address,
      version: 1,
      commitment: new Uint8Array(32).fill(index + 1),
    }));
    const policyRoot = computeConfidentialPolicyRoot({ contractId, networkPassphrase, roundId, participants });
    const obligationValue = {
      schema_version: 1 as const,
      obligation_id: "b2".repeat(32),
      debtor: participantRows[0]!.address,
      creditor: participantRows[1]!.address,
      asset_id: assetId,
      amount: "19",
      obligation_version: 3,
      inventory_record_version: 2,
      weight: 5,
      partial_allowed: true,
    };
    const binding: ConfidentialRoundBinding = {
      networkPassphrase, contractId, assetId, roundEpoch, ledger: 10, objectiveVersion: 1,
    };
    const signedBinding = {
      networkPassphrase, contractId, assetId, roundId, roundEpoch,
      obligationVersion: obligationValue.obligation_version,
      policyVersion: 1,
      validUntilLedger: expiresLedger,
    };
    const commitment = createObligationCommitment(obligationValue, `${networkPassphrase}/${contractId}/${roundId}/${roundEpoch}`);
    const debtorAcceptance = signObligationAcceptance({
      commitment, binding: signedBinding,
      participantKey: participantRows[0]!.signer.publicKey,
      counterpartyKey: participantRows[1]!.signer.publicKey,
      role: "debtor", privateSeed: participantRows[0]!.signer.privateSeed,
    });
    const creditorAcceptance = signObligationAcceptance({
      commitment, binding: signedBinding,
      participantKey: participantRows[1]!.signer.publicKey,
      counterpartyKey: participantRows[0]!.signer.publicKey,
      role: "creditor", privateSeed: participantRows[1]!.signer.privateSeed,
    });
    const acceptances = [{ debtor: debtorAcceptance, creditor: creditorAcceptance }];
    const inventories = participantRows.map(({ signer }) => signAcceptedSetInventory({
      binding: signedBinding,
      participantKey: signer.publicKey,
      obligationCommitmentDigests: [commitment.digest],
      privateSeed: signer.privateSeed,
    }));
    const record = {
      id: new Uint8Array(Buffer.from(obligationValue.obligation_id, "hex")),
      debtor: obligationValue.debtor,
      creditor: obligationValue.creditor,
      commitment: new Uint8Array(Buffer.from(commitment.digest, "hex")),
      ciphertext_hash: new Uint8Array(32).fill(9),
      version: 2,
      state: 1,
    };
    const rejectedRecord = {
      id: new Uint8Array(Buffer.from("c3".repeat(32), "hex")),
      debtor: obligationValue.creditor,
      creditor: obligationValue.debtor,
      commitment: new Uint8Array(32).fill(7),
      ciphertext_hash: new Uint8Array(32).fill(8),
      version: 2,
      state: 2,
    };
    const roots = computeConfidentialInventoryRoots({
      contractId, networkPassphrase, roundId, policyRoot, expiresLedger, records: [record, rejectedRecord],
    });
    const inventory = {
      round: {
        id: new Uint8Array(Buffer.from(roundId, "hex")), state: "Sealed" as const, participants,
        policy_root: new Uint8Array(Buffer.from(policyRoot, "hex")), expires_ledger: expiresLedger,
        inventory_root: new Uint8Array(Buffer.from(roots.inventoryRoot, "hex")),
        accepted_root: new Uint8Array(Buffer.from(roots.acceptedRoot, "hex")),
        declared_count: 2, accepted_count: 1,
      },
      records: [record, rejectedRecord], computed_accepted_count: 1,
      preview: {
        inventory_root: new Uint8Array(Buffer.from(roots.inventoryRoot, "hex")),
        accepted_root: new Uint8Array(Buffer.from(roots.acceptedRoot, "hex")),
        declared_count: 2, accepted_count: 1, unresolved_count: 0,
      },
    };
    const input = { binding, inventory, obligationVersion: 3, policyVersion: 1, acceptances, inventories };

    expect(verifySignedAcceptedInventoryAgainstSealedRound(input)).toBe(true);
    expect(verifySignedAcceptedInventoryAgainstSealedRound({ ...input, acceptances: [] })).toBe(false);
    expect(verifySignedAcceptedInventoryAgainstSealedRound({ ...input, inventories: inventories.slice(0, 1) })).toBe(false);
    expect(verifySignedAcceptedInventoryAgainstSealedRound({
      ...input,
      inventory: { ...inventory, records: [record, { ...rejectedRecord, state: "Pending" }] },
    })).toBe(false);
    expect(verifySignedAcceptedInventoryAgainstSealedRound({
      ...input,
      inventory: { ...inventory, round: { ...inventory.round, accepted_root: new Uint8Array(32) } },
    })).toBe(false);
    expect(verifySignedAcceptedInventoryAgainstSealedRound({ ...input, obligationVersion: 4 })).toBe(false);
    const endpointSubstitution = { ...record, debtor: record.creditor, creditor: record.debtor };
    const substitutedRoots = computeConfidentialInventoryRoots({
      contractId, networkPassphrase, roundId, policyRoot, expiresLedger,
      records: [endpointSubstitution, rejectedRecord],
    });
    const substitutedInventory = {
      ...inventory,
      records: [endpointSubstitution, rejectedRecord],
      round: {
        ...inventory.round,
        inventory_root: new Uint8Array(Buffer.from(substitutedRoots.inventoryRoot, "hex")),
        accepted_root: new Uint8Array(Buffer.from(substitutedRoots.acceptedRoot, "hex")),
      },
      preview: {
        ...inventory.preview,
        inventory_root: new Uint8Array(Buffer.from(substitutedRoots.inventoryRoot, "hex")),
        accepted_root: new Uint8Array(Buffer.from(substitutedRoots.acceptedRoot, "hex")),
      },
    };
    expect(verifySignedAcceptedInventoryAgainstSealedRound({ ...input, inventory: substitutedInventory })).toBe(false);
  });

  it("builds and independently rechecks a versioned statement bound to sealed roots and canonical outputs", () => {
    const fixture = makeAcceptedInventoryFixture();
    const statement = buildCanonicalClearingStatement(fixture);
    expect(statement.statement_type).toBe("CC-CANONICAL-CLEARING-STATEMENT-V2");
    expect(statement.privacy_mode).toBe("trusted-openings");
    expect(statement.binding.round_id).toBe(Buffer.from(fixture.inventory.round.id).toString("hex"));
    expect(statement.inventory.accepted_root).toBe(Buffer.from(fixture.inventory.round.accepted_root).toString("hex"));
    expect(statement.local_verification.status).toBe("OPTIMAL");
    expect(statement.local_verification.optimality_claimed_locally).toBe(true);
    expect(statement.public_settlement.transfers).toHaveLength(1);
    expect(statement.public_settlement.transfers_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(statement.proof_status).toBe("NOT_PROVEN");
    expect(statement.settlement_status).toBe("NOT_SUBMITTED");
    const publicStatement = JSON.stringify(statement);
    for (const privateField of ["obligation_id", "residual_liability", "snapshot_hash", "certificate_hash", "weighted_discharge", "total_discharged", "max_debit", "min_receipt"]) {
      expect(publicStatement).not.toContain(privateField);
    }
    expect(verifyCanonicalClearingStatement({ ...fixture, statement })).toEqual({
      verified: true,
      statement_hash: statement.statement_hash,
      privacy_mode: "trusted-openings",
    });
  });

  it("rejects tampered context, accepted roots and public settlement outputs in a statement", () => {
    const fixture = makeAcceptedInventoryFixture();
    const statement = buildCanonicalClearingStatement(fixture);
    const mutations = [
      { ...statement, binding: { ...statement.binding, asset_id: "native:OTHER:stellar-testnet" } },
      { ...statement, inventory: { ...statement.inventory, accepted_root: "00".repeat(32) } },
      { ...statement, local_verification: { ...statement.local_verification, status: "FEASIBLE_ONLY" as const } },
      { ...statement, public_settlement: { ...statement.public_settlement, transfers: [] } },
      { ...statement, public_settlement: { ...statement.public_settlement, transfers_hash: "00".repeat(32) } },
      { ...statement, proof_status: "PROVEN" as const },
      { ...statement, settlement_status: "SUBMITTED" as const },
    ];
    for (const mutated of mutations) {
      expect(() => verifyCanonicalClearingStatement({ ...fixture, statement: mutated as typeof statement })).toThrow(/hash does not match/);
    }
    const forgedHash = { ...statement, public_settlement: { ...statement.public_settlement, transfers: [] }, statement_hash: statement.statement_hash };
    expect(() => verifyCanonicalClearingStatement({ ...fixture, statement: forgedHash })).toThrow(/hash does not match/);
  });

  it("rejects missing or altered accepted obligation openings and root-mismatched records", () => {
    const fixture = makeAcceptedInventoryFixture();
    expect(() => buildCanonicalSnapshotFromAcceptedInventory({
      ...fixture,
      openings: { ...fixture.openings, obligations: [] },
    })).toThrow(/cover exactly/);
    const opening = fixture.openings.obligations[0]!;
    const altered = { ...opening, value: { ...opening.value, amount: "61" } };
    expect(() => buildCanonicalSnapshotFromAcceptedInventory({
      ...fixture,
      openings: { ...fixture.openings, obligations: [altered] },
    })).toThrow(/commitment opening failed/);
    const alteredCiphertext = {
      ...opening,
      ciphertextEnvelope: {
        ...opening.ciphertextEnvelope,
        envelope: { ...opening.ciphertextEnvelope.envelope, ciphertext: Buffer.alloc(4, 0).toString("base64") },
      },
    };
    expect(() => buildCanonicalSnapshotFromAcceptedInventory({
      ...fixture,
      openings: { ...fixture.openings, obligations: [alteredCiphertext] },
    })).toThrow(/ciphertext is not authenticated or does not match its sealed hash/);
    const substitutedRecipientKey = {
      ...opening,
      recipientEncryptionPublicKey: createRecipientKeyPair().publicKeyPem,
    };
    expect(() => buildCanonicalSnapshotFromAcceptedInventory({
      ...fixture,
      openings: { ...fixture.openings, obligations: [substitutedRecipientKey] },
    })).toThrow(/recipient key is not bound by its creditor to this round/);
    const substitutedOpeningAttestation = {
      ...opening,
      recipientOpeningAttestation: {
        ...opening.recipientOpeningAttestation,
        statement: { ...opening.recipientOpeningAttestation.statement, ciphertextHash: "00".repeat(32) },
      },
    };
    expect(() => buildCanonicalSnapshotFromAcceptedInventory({
      ...fixture,
      openings: { ...fixture.openings, obligations: [substitutedOpeningAttestation] },
    })).toThrow(/lacks a creditor-authenticated ciphertext opening/);
    const record = fixture.inventory.records[0]!;
    const manipulated = { ...fixture.inventory, records: [{ ...record, debtor: Keypair.random().publicKey() }] };
    expect(() => buildCanonicalSnapshotFromAcceptedInventory({ ...fixture, inventory: manipulated })).toThrow(/reconstruct the sealed roots/);
    const badPreview = { ...fixture.inventory, preview: { ...fixture.inventory.preview, accepted_root: new Uint8Array(32).fill(0) } };
    expect(() => buildCanonicalSnapshotFromAcceptedInventory({ ...fixture, inventory: badPreview })).toThrow(/contract preview roots/);
    const policy = fixture.openings.policies[0]!;
    const changedPolicy = { ...policy, value: { ...policy.value, max_debit: "99" } };
    expect(() => buildCanonicalSnapshotFromAcceptedInventory({
      ...fixture,
      openings: { ...fixture.openings, policies: [changedPolicy, fixture.openings.policies[1]!] },
    })).toThrow(/policy commitment opening failed/);
  });

  it("rejects a stale obligation version and an expired sealed round", () => {
    const fixture = makeAcceptedInventoryFixture();
    const record = fixture.inventory.records[0]!;
    const staleRecord = { ...record, version: 3 };
    const roots = computeConfidentialInventoryRoots({
      contractId: fixture.binding.contractId,
      networkPassphrase: fixture.binding.networkPassphrase,
      roundId: Buffer.from(fixture.inventory.round.id).toString("hex"),
      policyRoot: Buffer.from(fixture.inventory.round.policy_root).toString("hex"),
      expiresLedger: fixture.inventory.round.expires_ledger,
      records: [staleRecord],
    });
    const staleInventory = {
      ...fixture.inventory,
      records: [staleRecord],
      round: {
        ...fixture.inventory.round,
        inventory_root: new Uint8Array(Buffer.from(roots.inventoryRoot, "hex")),
        accepted_root: new Uint8Array(Buffer.from(roots.acceptedRoot, "hex")),
      },
      preview: {
        ...fixture.inventory.preview,
        inventory_root: new Uint8Array(Buffer.from(roots.inventoryRoot, "hex")),
        accepted_root: new Uint8Array(Buffer.from(roots.acceptedRoot, "hex")),
      },
    };
    expect(() => buildCanonicalSnapshotFromAcceptedInventory({ ...fixture, inventory: staleInventory })).toThrow(/record version/);

    const expiredInventory = {
      ...fixture.inventory,
      round: { ...fixture.inventory.round, expires_ledger: fixture.binding.ledger - 1 },
    };
    expect(() => buildCanonicalSnapshotFromAcceptedInventory({ ...fixture, inventory: expiredInventory })).toThrow(/expired/);
  });
});

function makeAcceptedInventoryFixture() {
  const networkPassphrase = "Test SDF Network ; September 2015";
  const contractId = "CCHP6REGWBV3X2OJ26PBCLKRZTW2GWFGJU6NTAHJARZWBRNMIYKD6O4J";
  const assetId = "native:XLM:stellar-testnet";
  const roundId = "91".repeat(32);
  const roundEpoch = "7";
  const sender = createParticipantSigningKeyPair();
  const creditorSigner = createParticipantSigningKeyPair();
  const recipient = createRecipientKeyPair();
  const parties = [
    { address: StrKey.encodeEd25519PublicKey(Buffer.from(sender.publicKey, "base64url")), balance: "100", reserve: "0", max_debit: "100", min_receipt: "0", policy_version: 1 },
    { address: StrKey.encodeEd25519PublicKey(Buffer.from(creditorSigner.publicKey, "base64url")), balance: "0", reserve: "0", max_debit: "0", min_receipt: "50", policy_version: 1 },
  ];
  const binding = { networkPassphrase, contractId, assetId, roundEpoch, ledger: 10, objectiveVersion: 1 };
  const policyOpenings = parties.map((value) => ({
    value,
    commitment: createObligationCommitment(value, confidentialPolicyCommitmentContext(binding, roundId, value.address, 1)),
  }));
  const participants = parties.map((party) => ({
    address: party.address,
    version: 1,
    commitment: new Uint8Array(Buffer.from(policyOpenings.find((opening) => opening.value.address === party.address)!.commitment.digest, "hex")),
  }));
  const debtor = parties[0]!.address;
  const creditor = parties[1]!.address;
  const obligationId = "a1".repeat(32);
  const obligationValue = {
    schema_version: 1 as const,
    obligation_id: obligationId,
    debtor,
    creditor,
    asset_id: assetId,
    amount: "60",
    obligation_version: 3,
    inventory_record_version: 2,
    weight: 2,
    partial_allowed: true,
  };
  const obligationContext = `${networkPassphrase}/${contractId}/${roundId}/${roundEpoch}`;
  const sealedObligation = sealCommittedObligationForRecipient({
    value: obligationValue,
    recipientPublicKey: recipient.publicKeyPem,
    context: obligationContext,
    senderPrivateSeed: sender.privateSeed,
  });
  const ciphertextEnvelope = sealedObligation.envelope;
  const openedObligation = openCommittedObligationForRecipient({
    envelope: ciphertextEnvelope,
    recipientPrivateKey: recipient.privateKeyPem,
    expectedSenderPublicKey: sender.publicKey,
    expectedContext: obligationContext,
    expectedCommitmentDigest: sealedObligation.commitment.digest,
    expectedCiphertextHash: sealedObligation.ciphertextHash,
  });
  const obligationCommitment = openedObligation.commitment;
  const record = {
    id: new Uint8Array(Buffer.from(obligationId, "hex")),
    debtor,
    creditor,
    commitment: new Uint8Array(Buffer.from(obligationCommitment.digest, "hex")),
    ciphertext_hash: new Uint8Array(Buffer.from(hashCanonicalJson(ciphertextEnvelope), "hex")),
    version: 2,
    state: 1,
  };
  const policyRoot = computeConfidentialPolicyRoot({ contractId, networkPassphrase, roundId, participants });
  const expiresLedger = 1_000;
  const recipientKeyBinding = signRecipientKeyBinding({
    binding: {
      networkPassphrase, contractId, assetId, roundId, roundEpoch,
      obligationVersion: obligationValue.obligation_version, policyVersion: 1, validUntilLedger: expiresLedger,
    },
    participantKey: creditorSigner.publicKey,
    encryptionPublicKey: recipient.publicKeyPem,
    privateSeed: creditorSigner.privateSeed,
  });
  const recipientOpeningAttestation = signRecipientOpeningAttestation({
    binding: {
      networkPassphrase, contractId, assetId, roundId, roundEpoch,
      obligationVersion: obligationValue.obligation_version, policyVersion: 1, validUntilLedger: expiresLedger,
    },
    participantKey: creditorSigner.publicKey,
    encryptionPublicKey: recipient.publicKeyPem,
    privateSeed: creditorSigner.privateSeed,
    envelope: ciphertextEnvelope,
    expectedSenderPublicKey: sender.publicKey,
    obligationId,
    commitmentDigest: obligationCommitment.digest,
    ciphertextHash: hashCanonicalJson(ciphertextEnvelope),
    recipientPrivateKey: recipient.privateKeyPem,
    inventoryRecordVersion: obligationValue.inventory_record_version,
  });
  const roots = computeConfidentialInventoryRoots({ contractId, networkPassphrase, roundId, policyRoot, expiresLedger, records: [record] });
  const inventory = {
    round: {
      id: new Uint8Array(Buffer.from(roundId, "hex")), state: "Sealed" as const,
      participants,
      policy_root: new Uint8Array(Buffer.from(policyRoot, "hex")),
      expires_ledger: expiresLedger,
      inventory_root: new Uint8Array(Buffer.from(roots.inventoryRoot, "hex")),
      accepted_root: new Uint8Array(Buffer.from(roots.acceptedRoot, "hex")),
      declared_count: 1,
      accepted_count: 1,
    },
    records: [record],
    computed_accepted_count: 1,
    preview: {
      inventory_root: new Uint8Array(Buffer.from(roots.inventoryRoot, "hex")),
      accepted_root: new Uint8Array(Buffer.from(roots.acceptedRoot, "hex")),
      declared_count: 1,
      accepted_count: 1,
      unresolved_count: 0,
    },
  };
  return {
    binding,
    inventory,
    openings: { policies: policyOpenings, obligations: [{
      commitment: obligationCommitment,
      value: obligationValue,
      ciphertextEnvelope,
      recipientEncryptionPublicKey: recipient.publicKeyPem,
      recipientKeyBinding,
      recipientOpeningAttestation,
    }] },
    obligationId,
    parties,
    signers: { debtor: sender, creditor: creditorSigner },
    obligationCommitment,
    roundId,
    expiresLedger,
  };
}
