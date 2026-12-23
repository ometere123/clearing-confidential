import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { performance } from "node:perf_hooks";
import { enumerateDirect, solveWithCertificate, verifyCertificate } from "./netting-certificate.mjs";

const rng = (seed) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed;
};
const pick = (random, low, high) => low + (random() % (high - low + 1));

function assertObjectives(actual, expected, message) {
  assert.ok(expected, `${message}: oracle found no feasible flow`);
  assert.equal(actual.weightedDischarge, expected.weightedDischarge, `${message}: weighted objective`);
  assert.equal(actual.totalDischarge, expected.totalDischarge, `${message}: total objective`);
  assert.equal(actual.cashMovement, expected.cashMovement, `${message}: cash objective`);
}

const fixtures = [
  {
    participants: 3,
    obligations: [
      { from: 0, to: 1, capacity: 2n, weight: 3n },
      { from: 1, to: 2, capacity: 2n, weight: 2n },
      { from: 0, to: 2, capacity: 1n, weight: 1n },
    ],
    policies: [
      { balance: 10n, reserve: 9n, spendCap: 1n, minReceipt: 0n },
      { balance: 10n, reserve: 9n, spendCap: 1n, minReceipt: 1n },
      { balance: 10n, reserve: 10n, spendCap: 0n, minReceipt: 2n },
    ],
    periodBudget: 1n,
  },
  {
    participants: 3,
    obligations: [
      { from: 0, to: 1, capacity: 2n, weight: 4n },
      { from: 1, to: 2, capacity: 2n, weight: 2n },
      { from: 2, to: 0, capacity: 2n, weight: 3n },
    ],
    policies: [
      { balance: 8n, reserve: 2n, spendCap: 2n, minReceipt: 0n },
      { balance: 8n, reserve: 2n, spendCap: 2n, minReceipt: 0n },
      { balance: 8n, reserve: 2n, spendCap: 2n, minReceipt: 0n },
    ],
    periodBudget: null,
  },
  {
    // Regression: receipt lower bounds must not be met by sending synthetic
    // cash from the same participant back into the root. The prior network
    // admitted paired debit/receipt arcs for parties 0 and 2 even though the
    // only actual cycle payer (party 1) could not fund the two net-receipt
    // floors. Canonical Clearing correctly treats this workload as infeasible.
    participants: 3,
    obligations: [
      { from: 0, to: 2, capacity: 4n, weight: 2n },
      { from: 2, to: 1, capacity: 4n, weight: 2n },
      { from: 1, to: 0, capacity: 4n, weight: 2n },
    ],
    policies: [
      { balance: 4n, reserve: 2n, spendCap: 3n, minReceipt: 2n },
      { balance: 1n, reserve: 0n, spendCap: 5n, minReceipt: 0n },
      { balance: 4n, reserve: 1n, spendCap: 1n, minReceipt: 2n },
    ],
    periodBudget: null,
  },
];

let checked = 0;
let infeasible = 0;
let invalidPrimalRejected = 0;
let invalidDualRejected = 0;
let malformedFlowTypeRejected = 0;
let malformedPotentialTypeRejected = 0;
let maxCandidateAssignments = 0;
let maxCertificateEntries = 0;
for (const fixture of fixtures) {
  const solved = solveWithCertificate(fixture);
  const oracle = enumerateDirect(fixture);
  if (oracle === null) {
    infeasible++;
    assert.equal(solved.feasible, false, "infeasible fixture rejected by circulation solver");
    continue;
  }
  assert.equal(solved.feasible, true, "feasible fixture accepted by circulation solver");
  assertObjectives(solved.objective, oracle, "fixed fixture");
  assert.equal(verifyCertificate(fixture, solved.certificate).ok, true, "primal/dual witness independently verifies");
  const hasBudgetNode = Number(fixture.periodBudget !== null);
  const fixedCertificateEntries = fixture.obligations.length + 2 * fixture.participants + hasBudgetNode
    + fixture.participants + 1 + hasBudgetNode;
  maxCertificateEntries = Math.max(maxCertificateEntries, fixedCertificateEntries);
  const broken = { ...solved.certificate, flow: [...solved.certificate.flow] };
  broken.flow[0] = fixture.obligations[0].capacity + 1n;
  assert.equal(verifyCertificate(fixture, broken).ok, false, "out-of-range primal witness rejected");
  invalidPrimalRejected++;
  if (fixture === fixtures[1]) {
    const brokenPotential = { ...solved.certificate, potential: [...solved.certificate.potential] };
    brokenPotential.potential[0] += 10n ** 30n;
    assert.equal(verifyCertificate(fixture, brokenPotential).ok, false, "invalid dual potential rejected");
    invalidDualRejected++;
    const malformedPotential = { ...solved.certificate, potential: [...solved.certificate.potential] };
    malformedPotential.potential[0] = "not-an-integer";
    assert.equal(verifyCertificate(fixture, malformedPotential).ok, false, "non-BigInt dual potential rejected without throwing");
    malformedPotentialTypeRejected++;
    const malformedFlow = { ...solved.certificate, flow: [...solved.certificate.flow] };
    malformedFlow.flow[0] = "not-an-integer";
    assert.equal(verifyCertificate(fixture, malformedFlow).ok, false, "non-BigInt primal flow rejected");
    malformedFlowTypeRejected++;
  }
  checked++;
}

const random = rng(0x5c1ea2);
for (let sample = 0; sample < 80; sample++) {
  const participants = 3 + (sample % 2);
  const edgeCount = 3 + (sample % 4);
  const obligations = Array.from({ length: edgeCount }, (_, index) => {
    const from = pick(random, 0, participants - 1);
    let to = pick(random, 0, participants - 2);
    if (to >= from) to++;
    return { from, to, capacity: BigInt(pick(random, 0, 2)), weight: BigInt(pick(random, 1, 4)), id: index };
  });
  const policies = Array.from({ length: participants }, () => ({
    balance: BigInt(pick(random, 10, 20)),
    reserve: BigInt(pick(random, 0, 2)),
    spendCap: BigInt(pick(random, 2, 10)),
    minReceipt: sample % 5 === 0 ? 1n : 0n,
  }));
  const problem = { participants, obligations, policies, periodBudget: sample % 3 === 0 ? BigInt(pick(random, 0, 12)) : null };
  const oracle = enumerateDirect(problem);
  let solved;
  try { solved = solveWithCertificate(problem); }
  catch (error) { console.error(JSON.stringify({ sample, participants, obligations: obligations.map((edge) => ({ ...edge, capacity: String(edge.capacity), weight: String(edge.weight) })), policies: policies.map((policy) => Object.fromEntries(Object.entries(policy).map(([key, value]) => [key, String(value)]))), periodBudget: problem.periodBudget === null ? null : String(problem.periodBudget) })); throw error; }
  if (oracle === null) {
    infeasible++;
    assert.equal(solved.feasible, false, `sample ${sample}: infeasibility mismatch`);
  } else {
    assert.equal(solved.feasible, true, `sample ${sample}: feasibility mismatch`);
    assertObjectives(solved.objective, oracle, `sample ${sample}`);
    assert.equal(verifyCertificate(problem, solved.certificate).ok, true, `sample ${sample}: certificate`);
    const assignments = obligations.reduce((count, edge) => count * Number(edge.capacity + 1n), 1);
    maxCandidateAssignments = Math.max(maxCandidateAssignments, assignments);
    maxCertificateEntries = Math.max(maxCertificateEntries, solved.certificate.flow.length + solved.certificate.potential.length);
    checked++;
  }
}

const tieProblem = {
  participants: 3,
  obligations: [
    { from: 0, to: 1, capacity: 1n, weight: 2n },
    { from: 0, to: 1, capacity: 1n, weight: 2n },
  ],
  policies: [
    { balance: 10n, reserve: 9n, spendCap: 1n, minReceipt: 0n },
    { balance: 10n, reserve: 0n, spendCap: 10n, minReceipt: 0n },
    { balance: 10n, reserve: 0n, spendCap: 10n, minReceipt: 0n },
  ],
};
const tieSolved = solveWithCertificate(tieProblem);
const tieOracle = enumerateDirect(tieProblem);
assert.equal(tieSolved.feasible, true, "equal-cost parallel obligations are feasible");
assertObjectives(tieSolved.objective, tieOracle, "parallel obligation tie");
assert.equal(verifyCertificate(tieProblem, tieSolved.certificate).ok, true, "tied objective certificate verifies");
const tiedDischargeVectors = [[1n, 0n], [0n, 1n]];
assert.equal(tiedDischargeVectors.length, 2, "two distinct exact discharge vectors attain the same optimum");
const alternativeTieCertificate = {
  ...tieSolved.certificate,
  flow: [0n, 1n, 1n, 0n, 0n, 0n, 1n, 0n],
};
const alternativeTieVerified = verifyCertificate(tieProblem, alternativeTieCertificate);
assert.equal(alternativeTieVerified.ok, true, "the alternative tied discharge vector also has a valid primal/dual certificate");
assertObjectives(alternativeTieVerified, tieOracle, "alternative parallel obligation tie");
for (const discharge of tiedDischargeVectors) {
  assert.equal(discharge[0] + discharge[1], 1n, "tied vector obeys payer spend cap");
  assert.equal(2n * discharge[0] + 2n * discharge[1], tieOracle.weightedDischarge, "tied vector has canonical weighted objective");
  assert.equal(discharge[0] + discharge[1], tieOracle.totalDischarge, "tied vector has canonical total objective");
  assert.equal(1n, tieOracle.cashMovement, "tied vector has the same cash movement");
}

const largeUnit = 10n ** 15n;
const arithmeticBoundProblem = {
  participants: 3,
  obligations: [
    { from: 0, to: 1, capacity: largeUnit, weight: 3n },
    { from: 1, to: 2, capacity: largeUnit, weight: 2n },
    { from: 2, to: 0, capacity: largeUnit, weight: 4n },
  ],
  policies: Array.from({ length: 3 }, () => ({ balance: largeUnit, reserve: 0n, spendCap: largeUnit, minReceipt: 0n })),
};
const arithmeticBoundSolved = solveWithCertificate(arithmeticBoundProblem);
assert.equal(arithmeticBoundSolved.feasible, true, "large exact integer network is feasible");
assert.equal(verifyCertificate(arithmeticBoundProblem, arithmeticBoundSolved.certificate).ok, true, "large exact integer certificate verifies");
assert.equal(arithmeticBoundSolved.objective.weightedDischarge, 9n * largeUnit, "large weighted objective remains exact");
assert.equal(arithmeticBoundSolved.objective.totalDischarge, 3n * largeUnit, "large total objective remains exact");
assert.equal(arithmeticBoundSolved.objective.cashMovement, 0n, "large cycle needs no cash movement");

const indivisibleUnsupported = { ...fixtures[0], obligations: fixtures[0].obligations.map((edge, index) => ({ ...edge, partialAllowed: index !== 0 })) };
assert.throws(() => solveWithCertificate(indivisibleUnsupported), /indivisible obligation 0 is unsupported/, "an explicitly indivisible obligation must not enter the divisible-flow model");

const hostBenchmarks = [];
for (const participants of [3, 6, 12, 25, 50, 100]) {
  const obligations = [];
  for (let i = 0; i < participants; i++) {
    obligations.push({ from: i, to: (i + 1) % participants, capacity: BigInt(1 + (i * 17 + 3) % 5), weight: BigInt(1 + (i * 7 + 2) % 8) });
    obligations.push({ from: i, to: (i + 2) % participants, capacity: BigInt(1 + (i * 11 + 1) % 5), weight: BigInt(1 + (i * 5 + 3) % 8) });
  }
  const problem = {
    participants,
    obligations,
    policies: Array.from({ length: participants }, () => ({ balance: 100n, reserve: 10n, spendCap: 20n, minReceipt: 0n })),
    periodBudget: null,
  };
  const timesMs = [];
  let entryCount = 0;
  for (let repeat = 0; repeat < 3; repeat++) {
    const start = performance.now();
    const solved = solveWithCertificate(problem);
    const elapsed = performance.now() - start;
    assert.equal(solved.feasible, true, `host benchmark ${participants}: feasible`);
    assert.equal(verifyCertificate(problem, solved.certificate).ok, true, `host benchmark ${participants}: certificate`);
    timesMs.push(Number(elapsed.toFixed(3)));
    entryCount = solved.certificate.flow.length + solved.certificate.potential.length;
  }
  const sorted = [...timesMs].sort((a, b) => a - b);
  hostBenchmarks.push({ participants, obligations: obligations.length, repeats: timesMs.length, solver_and_certificate_verifier_ms: timesMs, median_ms: sorted[1], p95_ms: sorted[2], flow_plus_potential_entries: entryCount });
}

const source = readFileSync(new URL("./netting-certificate.mjs", import.meta.url));
const firstCpu = cpus()[0];
const summary = {
  schema_version: "cc-flow-dual-netting-v1",
  status: "research_subproblem_only; integer_primal_dual_certificate_checked; not_canonical_or_zk",
  seed: "0x5c1ea2",
  fixed_fixtures: fixtures.length,
  random_samples: 80,
  feasible_cases_checked: checked,
  infeasible_cases_checked: infeasible,
  malformed_primal_certificates_rejected: invalidPrimalRejected,
  malformed_dual_certificates_rejected: invalidDualRejected,
  malformed_non_bigint_flow_rejected: malformedFlowTypeRejected,
  malformed_non_bigint_potential_rejected: malformedPotentialTypeRejected,
  unsupported_indivisible_obligation_rejected: 1,
  parallel_obligation_tied_discharge_vectors: tiedDischargeVectors.map((vector) => vector.map(String)),
  tied_objective_primal_dual_witness_discharge: tieSolved.objective.discharge.map(String),
  alternate_tied_objective_primal_dual_witness_discharge: alternativeTieVerified.discharge.map(String),
  large_exact_integer_unit: String(largeUnit),
  large_exact_integer_objective: {
    weighted: arithmeticBoundSolved.objective.weightedDischarge.toString(),
    total: arithmeticBoundSolved.objective.totalDischarge.toString(),
    cash: arithmeticBoundSolved.objective.cashMovement.toString(),
  },
  maximum_enumerated_direct_candidates: maxCandidateAssignments,
  maximum_small_oracle_certificate_flow_plus_potential_entries: maxCertificateEntries,
  host_benchmarks: hostBenchmarks,
  benchmark_environment: { platform: process.platform, arch: process.arch, node: process.version, cpu: firstCpu?.model ?? "unknown", visible_logical_cpus: cpus().length, host_memory_bytes: totalmem() },
  source_sha256: createHash("sha256").update(source).digest("hex"),
  limitations: [
    "Restricted to integer divisible obligation arcs, participant debit caps/reserves, minimum receipt floors, and an optional aggregate cash budget.",
    "Does not model indivisible obligations (explicitly rejected), deadline-derived weights, all production tie behavior, or every canonical Clearing policy/state field.",
    "The certificate is a host-side exact arithmetic witness; no ZK circuit, MPC protocol, Soroban verification, authenticated inventory, or settlement is included.",
    "Finite randomized differential samples are not a general proof that this model is equivalent to the canonical optimizer.",
  ],
};
writeFileSync(new URL("./results-certificate.json", import.meta.url), `${JSON.stringify(summary, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
