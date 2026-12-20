// Exhaustive research check for a tiny partial-obligation circulation.
// This is not the production optimizer or a cryptographic proof.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";

function residualArcs(arcs, flow) {
  const residual = [];
  for (let i = 0; i < arcs.length; i++) {
    const a = arcs[i];
    const f = flow[i];
    if (f < a.capacity) residual.push({ from: a.from, to: a.to, cost: a.cost, source: i, reverse: false });
    if (f > 0n) residual.push({ from: a.to, to: a.from, cost: -a.cost, source: i, reverse: true });
  }
  return residual;
}

function verifyPrimalDual(nodeCount, arcs, flow, potential) {
  if (flow.length !== arcs.length || potential.length !== nodeCount) return { ok: false, reason: "shape" };
  const balance = Array(nodeCount).fill(0n);
  let objective = 0n;
  for (let i = 0; i < arcs.length; i++) {
    const a = arcs[i];
    const f = flow[i];
    if (f < 0n || f > a.capacity) return { ok: false, reason: "capacity", arc: a.id };
    balance[a.from] -= f;
    balance[a.to] += f;
    objective += a.cost * f;
  }
  if (balance.some((x) => x !== 0n)) return { ok: false, reason: "conservation" };
  for (const a of residualArcs(arcs, flow)) {
    const reduced = a.cost + potential[a.from] - potential[a.to];
    if (reduced < 0n) return { ok: false, reason: "negative_reduced_cost", arc: arcs[a.source].id, reverse: a.reverse };
  }
  return { ok: true, objective };
}

function shortestPathPotentials(nodeCount, arcs, flow) {
  const residual = residualArcs(arcs, flow);
  const distance = Array(nodeCount).fill(0n); // implicit zero-cost super-source
  for (let pass = 0; pass < nodeCount; pass++) {
    let changed = false;
    for (const a of residual) {
      const candidate = distance[a.from] + a.cost;
      if (candidate < distance[a.to]) {
        distance[a.to] = candidate;
        changed = true;
      }
    }
    if (!changed) return distance;
    if (pass === nodeCount - 1) return null; // a negative residual cycle remains
  }
  return distance;
}

function enumerateCirculations(nodeCount, arcs) {
  const flow = Array(arcs.length).fill(0n);
  let best = null;
  let assignments = 0;
  function visit(i) {
    if (i === arcs.length) {
      assignments++;
      const balance = Array(nodeCount).fill(0n);
      for (let j = 0; j < arcs.length; j++) {
        balance[arcs[j].from] -= flow[j];
        balance[arcs[j].to] += flow[j];
      }
      if (balance.some((x) => x !== 0n)) return;
      const cost = flow.reduce((sum, f, j) => sum + f * arcs[j].cost, 0n);
      if (!best || cost < best.cost) best = { cost, flow: [...flow] };
      return;
    }
    for (let f = 0n; f <= arcs[i].capacity; f++) {
      flow[i] = f;
      visit(i + 1);
    }
  }
  visit(0);
  return { best, assignments };
}

function enumerateDirect(nodeCount, obligations, debitCaps) {
  const x = Array(obligations.length).fill(0n);
  let best = null;
  let assignments = 0;
  function visit(i) {
    if (i === obligations.length) {
      assignments++;
      const netDebit = Array(nodeCount).fill(0n);
      let objective = 0n;
      for (let j = 0; j < obligations.length; j++) {
        const e = obligations[j];
        netDebit[e.from] += x[j];
        netDebit[e.to] -= x[j];
        objective += -e.cost * x[j];
      }
      if (netDebit.some((p, v) => p > debitCaps[v])) return;
      if (!best || objective > best.objective) best = { objective, discharge: [...x] };
      return;
    }
    for (let f = 0n; f <= obligations[i].capacity; f++) {
      x[i] = f;
      visit(i + 1);
    }
  }
  visit(0);
  return { best, assignments };
}

function main() {
  const names = ["A", "B", "C", "root"];
  const A = 0, B = 1, C = 2, ROOT = 3;
  const obligations = [
    { id: "A-B", from: A, to: B, capacity: 2n, cost: -3n },
    { id: "B-C", from: B, to: C, capacity: 2n, cost: -2n },
    { id: "A-C", from: A, to: C, capacity: 1n, cost: -1n },
  ];
  const debitCaps = [1n, 1n, 0n];
  const creditCaps = [0n, 2n, 3n];
  const arcs = [
    ...obligations,
    { id: "debit-A", from: ROOT, to: A, capacity: debitCaps[A], cost: 0n },
    { id: "debit-B", from: ROOT, to: B, capacity: debitCaps[B], cost: 0n },
    { id: "debit-C", from: ROOT, to: C, capacity: debitCaps[C], cost: 0n },
    { id: "credit-A", from: A, to: ROOT, capacity: creditCaps[A], cost: 0n },
    { id: "credit-B", from: B, to: ROOT, capacity: creditCaps[B], cost: 0n },
    { id: "credit-C", from: C, to: ROOT, capacity: creditCaps[C], cost: 0n },
  ];

  const circulation = enumerateCirculations(names.length, arcs);
  const direct = enumerateDirect(names.length - 1, obligations, debitCaps);
  assert.ok(circulation.best && direct.best);
  assert.equal(-circulation.best.cost, direct.best.objective, "root-arc circulation must match direct net-debit feasibility");

  const potential = shortestPathPotentials(names.length, arcs, circulation.best.flow);
  assert.ok(potential, "optimal residual graph must have no negative cycle");
  assert.deepEqual(verifyPrimalDual(names.length, arcs, circulation.best.flow, potential), { ok: true, objective: circulation.best.cost });

  const zeroFlow = Array(arcs.length).fill(0n);
  assert.equal(shortestPathPotentials(names.length, arcs, zeroFlow), null, "zero flow has a negative residual cycle and is not optimal");
  assert.notEqual(verifyPrimalDual(names.length, arcs, zeroFlow, Array(names.length).fill(0n)).ok, true);

  const result = {
    experiment: "tiny continuous single-asset root-arc circulation",
    participants: names.length - 1,
    obligations: obligations.length,
    direct_assignments: direct.assignments,
    circulation_assignments: circulation.assignments,
    optimal_weighted_discharge: String(direct.best.objective),
    optimal_cost: String(circulation.best.cost),
    optimal_discharge: circulation.best.flow.slice(0, obligations.length).map(String),
    residual_potential_certificate: "verified",
    zero_flow_countercheck: "rejected as nonoptimal",
    scope: "exhaustive research prototype only; not production optimization, ZK, privacy, or settlement",
    node: process.version,
  };
  const json = `${JSON.stringify(result, null, 2)}\n`;
  writeFileSync(new URL("./result.json", import.meta.url), json);
  process.stdout.write(json);
}

main();
