// Research-only primal/dual certificate for the divisible-obligation netting
// subproblem. It is not the production optimizer and does not prove identity,
// accepted-set completeness, private inputs, or chain state.

function assertInteger(value, label) {
  if (typeof value !== "bigint" || value < 0n) throw new TypeError(`${label} must be a nonnegative bigint`);
}

function makeNetwork({ participants, obligations, policies, periodBudget = null }) {
  if (!Number.isInteger(participants) || participants < 1) throw new RangeError("participants must be positive");
  if (periodBudget !== null) assertInteger(periodBudget, "periodBudget");
  if (obligations.length === 0) throw new RangeError("at least one obligation is required");
  if (policies.length !== participants) throw new RangeError("policy count mismatch");
  const root = participants;
  const budgetNode = periodBudget === null ? null : participants + 1;
  const nodeCount = participants + 1 + (budgetNode === null ? 0 : 1);
  let totalCapacity = 0n;
  let cashBound = 0n;
  for (const [index, edge] of obligations.entries()) {
    if (!Number.isInteger(edge.from) || !Number.isInteger(edge.to) || edge.from < 0 || edge.from >= participants || edge.to < 0 || edge.to >= participants || edge.from === edge.to) {
      throw new RangeError(`invalid endpoints for obligation ${index}`);
    }
    if (edge.partialAllowed === false || edge.partial_allowed === false) {
      throw new RangeError(`indivisible obligation ${index} is unsupported by the divisible-flow certificate`);
    }
    assertInteger(edge.capacity, `obligation ${index} capacity`);
    if (typeof edge.weight !== "bigint" || edge.weight <= 0n) throw new RangeError(`obligation ${index} weight must be positive`);
    totalCapacity += edge.capacity;
  }
  const debitCaps = [];
  const creditFloors = [];
  const creditCaps = Array(participants).fill(0n);
  for (let i = 0; i < participants; i++) {
    const policy = policies[i];
    for (const field of ["balance", "reserve", "spendCap", "minReceipt"]) assertInteger(policy[field], `policy ${i}.${field}`);
    if (policy.reserve > policy.balance) throw new RangeError(`policy ${i} reserve exceeds balance`);
    // A positive minimum receipt requires this participant's signed net
    // position to be negative. Do not let a root-to-participant debit arc
    // cancel against the participant-to-root receipt arc: that would create
    // an artificial self-funded receipt and admit a flow that is not a
    // canonical Clearing net position. For zero-floor participants, the
    // minimum-cost dual excludes simultaneous positive debit and receipt
    // flows because the debit arc has strictly positive unit cost.
    const debitCap = policy.minReceipt > 0n
      ? 0n
      : policy.spendCap < policy.balance - policy.reserve ? policy.spendCap : policy.balance - policy.reserve;
    debitCaps.push(debitCap);
    creditFloors.push(policy.minReceipt);
    cashBound += debitCap;
  }
  for (const edge of obligations) creditCaps[edge.to] += edge.capacity;
  if (creditFloors.some((floor, index) => floor > creditCaps[index])) {
    return { nodeCount, arcs: [], totalScale: 0n, weightScale: 0n, totalCapacity, totalCashBound: 0n, inherentlyInfeasible: true };
  }

  const totalCashBound = periodBudget === null || periodBudget > cashBound ? cashBound : periodBudget;
  const totalScale = totalCashBound + 1n;
  const weightScale = totalCapacity * totalScale + totalCashBound + 1n;
  const arcs = [];
  const pushArc = (id, from, to, lower, capacity, cost, kind, index = null) => {
    if (lower < 0n || capacity < lower) throw new RangeError(`${id} has invalid lower/upper bounds`);
    arcs.push({ id, from, to, lower, capacity, cost, kind, index });
  };
  obligations.forEach((edge, index) => {
    pushArc(`obligation-${index}`, edge.from, edge.to, 0n, edge.capacity,
      -(edge.weight * weightScale + totalScale), "obligation", index);
  });
  if (budgetNode === null) {
    debitCaps.forEach((capacity, index) => pushArc(`debit-${index}`, root, index, 0n, capacity, 1n, "debit", index));
  } else {
    pushArc("period-budget", root, budgetNode, 0n, periodBudget, 0n, "budget");
    debitCaps.forEach((capacity, index) => pushArc(`debit-${index}`, budgetNode, index, 0n, capacity, 1n, "debit", index));
  }
  creditFloors.forEach((lower, index) => pushArc(`receipt-${index}`, index, root, lower, creditCaps[index], 0n, "receipt", index));

  return { nodeCount, arcs, totalScale, weightScale, totalCapacity, totalCashBound };
}

function maxFlow(nodeCount, adjacency, source, sink) {
  let flow = 0n;
  while (true) {
    const level = Array(nodeCount).fill(-1);
    const queue = [source];
    level[source] = 0;
    for (let head = 0; head < queue.length; head++) {
      const u = queue[head];
      for (const edge of adjacency[u]) if (edge.cap > 0n && level[edge.to] < 0) {
        level[edge.to] = level[u] + 1;
        queue.push(edge.to);
      }
    }
    if (level[sink] < 0) return flow;
    const next = Array(nodeCount).fill(0);
    function send(u, limit) {
      if (u === sink) return limit;
      for (; next[u] < adjacency[u].length; next[u]++) {
        const edge = adjacency[u][next[u]];
        if (edge.cap === 0n || level[edge.to] !== level[u] + 1) continue;
        const amount = send(edge.to, limit < edge.cap ? limit : edge.cap);
        if (amount > 0n) {
          edge.cap -= amount;
          adjacency[edge.to][edge.rev].cap += amount;
          return amount;
        }
      }
      return 0n;
    }
    while (true) {
      const sent = send(source, 1n << 120n);
      if (sent === 0n) break;
      flow += sent;
    }
  }
}

function feasibleInitialFlow(nodeCount, arcs) {
  const source = nodeCount;
  const sink = nodeCount + 1;
  const adjacency = Array.from({ length: nodeCount + 2 }, () => []);
  const balance = Array(nodeCount).fill(0n);
  const flow = arcs.map((arc) => arc.lower);
  const add = (from, to, cap, arcIndex = null, sign = 0) => {
    const forward = { to, rev: adjacency[to].length, cap, arcIndex, sign };
    const reverse = { to: from, rev: adjacency[from].length, cap: 0n, arcIndex, sign: -sign };
    adjacency[from].push(forward);
    adjacency[to].push(reverse);
    return forward;
  };
  const refs = [];
  arcs.forEach((arc, index) => {
    balance[arc.from] -= arc.lower;
    balance[arc.to] += arc.lower;
    refs[index] = add(arc.from, arc.to, arc.capacity - arc.lower, index, 1);
  });
  let required = 0n;
  for (let node = 0; node < nodeCount; node++) {
    // balance is lower-bound inflow minus outflow. Positive balance needs
    // additional outflow, so the auxiliary path starts here; negative balance
    // needs additional inflow and terminates here.
    if (balance[node] > 0n) {
      add(source, node, balance[node]);
      required += balance[node];
    } else if (balance[node] < 0n) add(node, sink, -balance[node]);
  }
  if (maxFlow(nodeCount + 2, adjacency, source, sink) !== required) return null;
  for (let index = 0; index < arcs.length; index++) {
    const used = arcs[index].capacity - arcs[index].lower - refs[index].cap;
    flow[index] += used;
  }
  return flow;
}

function residualArcs(arcs, flow) {
  const residual = [];
  for (let i = 0; i < arcs.length; i++) {
    const arc = arcs[i];
    if (flow[i] < arc.capacity) residual.push({ from: arc.from, to: arc.to, cost: arc.cost, cap: arc.capacity - flow[i], source: i, sign: 1 });
    if (flow[i] > arc.lower) residual.push({ from: arc.to, to: arc.from, cost: -arc.cost, cap: flow[i] - arc.lower, source: i, sign: -1 });
  }
  return residual;
}

function findNegativeCycle(nodeCount, residual) {
  const distance = Array(nodeCount).fill(0n);
  const predecessor = Array(nodeCount).fill(null);
  let updated = -1;
  for (let pass = 0; pass < nodeCount; pass++) {
    updated = -1;
    for (const edge of residual) {
      const candidate = distance[edge.from] + edge.cost;
      if (candidate < distance[edge.to]) {
        distance[edge.to] = candidate;
        predecessor[edge.to] = edge;
        updated = edge.to;
      }
    }
    if (updated < 0) return null;
  }
  let node = updated;
  for (let i = 0; i < nodeCount; i++) {
    const edge = predecessor[node];
    if (!edge) throw new Error("negative cycle predecessor chain is incomplete");
    node = edge.from;
  }
  const start = node;
  const cycle = [];
  do {
    const edge = predecessor[node];
    if (!edge) throw new Error("negative cycle is incomplete");
    cycle.push(edge);
    node = edge.from;
    if (cycle.length > nodeCount + 1) throw new Error("negative cycle reconstruction exceeded node bound");
  } while (node !== start);
  return cycle;
}

function potentialsWithoutNegativeCycle(nodeCount, residual) {
  const potential = Array(nodeCount).fill(0n);
  for (let pass = 0; pass < nodeCount; pass++) {
    let changed = false;
    for (const edge of residual) {
      const candidate = potential[edge.from] + edge.cost;
      if (candidate < potential[edge.to]) {
        potential[edge.to] = candidate;
        changed = true;
      }
    }
    if (!changed) return potential;
    if (pass === nodeCount - 1) return null;
  }
  return potential;
}

export function verifyCertificate(problem, certificate) {
  let network;
  try { network = makeNetwork(problem); } catch (error) { return { ok: false, reason: `input:${error.message}` }; }
  if (network.inherentlyInfeasible) return { ok: false, reason: "infeasible" };
  const { arcs, nodeCount } = network;
  if (!Array.isArray(certificate?.flow) || certificate.flow.length !== arcs.length || !Array.isArray(certificate?.potential) || certificate.potential.length !== nodeCount) return { ok: false, reason: "shape" };
  if (certificate.potential.some((value) => typeof value !== "bigint")) return { ok: false, reason: "potential_type" };
  const balance = Array(nodeCount).fill(0n);
  let cost = 0n;
  for (let i = 0; i < arcs.length; i++) {
    const value = certificate.flow[i];
    if (typeof value !== "bigint" || value < arcs[i].lower || value > arcs[i].capacity) return { ok: false, reason: "capacity", arc: arcs[i].id };
    balance[arcs[i].from] -= value;
    balance[arcs[i].to] += value;
    cost += value * arcs[i].cost;
  }
  if (balance.some((value) => value !== 0n)) return { ok: false, reason: "conservation" };
  for (const edge of residualArcs(arcs, certificate.flow)) {
    if (edge.cost + certificate.potential[edge.from] - certificate.potential[edge.to] < 0n) return { ok: false, reason: "negative_reduced_cost", arc: arcs[edge.source].id, reverse: edge.sign < 0 };
  }
  const discharge = obligationsOf(arcs, certificate.flow, "obligation");
  const debit = obligationsOf(arcs, certificate.flow, "debit");
  const weighted = problem.obligations.reduce((sum, edge, index) => sum + edge.weight * discharge[index], 0n);
  const total = discharge.reduce((sum, value) => sum + value, 0n);
  const cash = debit.reduce((sum, value) => sum + value, 0n);
  return { ok: true, cost, weightedDischarge: weighted, totalDischarge: total, cashMovement: cash, discharge };
}

function obligationsOf(arcs, flow, kind) {
  const selected = arcs.map((arc, index) => ({ arc, index })).filter(({ arc }) => arc.kind === kind).sort((a, b) => a.arc.index - b.arc.index);
  return selected.map(({ index }) => flow[index]);
}

export function solveWithCertificate(problem) {
  const network = makeNetwork(problem);
  if (network.inherentlyInfeasible) return { feasible: false, certificate: null };
  let flow = feasibleInitialFlow(network.nodeCount, network.arcs);
  if (!flow) return { feasible: false, certificate: null };
  let augmentations = 0;
  const maxAugmentations = 100_000;
  while (true) {
    const cycle = findNegativeCycle(network.nodeCount, residualArcs(network.arcs, flow));
    if (!cycle) break;
    let amount = cycle[0].cap;
    for (const edge of cycle) if (edge.cap < amount) amount = edge.cap;
    if (amount <= 0n) throw new Error("negative cycle has no residual capacity");
    for (const edge of cycle) flow[edge.source] += BigInt(edge.sign) * amount;
    if (++augmentations > maxAugmentations) throw new Error("cycle cancellation exceeded research iteration bound");
  }
  const potential = potentialsWithoutNegativeCycle(network.nodeCount, residualArcs(network.arcs, flow));
  if (!potential) throw new Error("optimizer ended with a negative residual cycle");
  const certificate = { flow, potential, augmentations };
  const verified = verifyCertificate(problem, certificate);
  if (!verified.ok) throw new Error(`internal primal/dual certificate rejected: ${verified.reason}`);
  return { feasible: true, certificate, objective: verified };
}

export function enumerateDirect(problem) {
  const { participants, obligations, policies, periodBudget = null } = problem;
  let best = null;
  const flow = Array(obligations.length).fill(0n);
  function visit(index) {
    if (index < obligations.length) {
      for (let value = 0n; value <= obligations[index].capacity; value++) {
        flow[index] = value;
        visit(index + 1);
      }
      return;
    }
    const net = Array(participants).fill(0n);
    let weighted = 0n;
    let total = 0n;
    for (let i = 0; i < obligations.length; i++) {
      const edge = obligations[i];
      net[edge.from] += flow[i];
      net[edge.to] -= flow[i];
      weighted += edge.weight * flow[i];
      total += flow[i];
    }
    let cash = 0n;
    for (let i = 0; i < participants; i++) {
      const policy = policies[i];
      if (net[i] > policy.spendCap || policy.balance - net[i] < policy.reserve || (policy.minReceipt > 0n && net[i] > -policy.minReceipt)) return;
      if (net[i] > 0n) cash += net[i];
    }
    if (periodBudget !== null && cash > periodBudget) return;
    const candidate = { weightedDischarge: weighted, totalDischarge: total, cashMovement: cash, discharge: [...flow] };
    if (!best || weighted > best.weightedDischarge
      || (weighted === best.weightedDischarge && total > best.totalDischarge)
      || (weighted === best.weightedDischarge && total === best.totalDischarge && cash < best.cashMovement)) best = candidate;
  }
  visit(0);
  return best;
}

