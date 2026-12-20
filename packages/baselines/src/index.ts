// Fair baselines. Each strategy proposes a discharge vector and is then held to EXACTLY the same hard constraints as Clearing
// (spend cap, reserve, receipt floor, indivisibility) by the independent feasibility checker. If a strategy's raw proposal
// violates a constraint, it is repaired by dropping its lowest-priority discharges that touch the violating party until feasible.
// So every baseline number is something that could actually have been executed under the same policies.
import { parseSnapshot, transferPlan, type Snapshot } from "@clearing-confidential/schema";
import { verifyPlanFeasibility } from "@clearing-confidential/verifier";

export type BaselineName = "gross_prefund" | "sequential_reuse" | "bilateral_netting" | "multilateral_net" | "zero_cash_cycles" | "cap_only_blind"
  | "exact_full_multilateral" | "exact_cap_only" | "exact_unweighted";
export type SettlementModel = "sequential" | "bilateral" | "atomic_net";
export interface Payment { from: string; to: string; amount: bigint }
export interface BaselineResult {
  name: BaselineName; label: string; model: SettlementModel;
  discharged: bigint; weighted: bigint;
  /** Σ of the actual payments the strategy makes (not derived from final net positions). */
  cashTransferred: bigint;
  /** Kept as an alias of cashTransferred for older callers. */
  cashMoved: bigint;
  /** number of payment transfers actually made */
  transfers: number;
  /** minimum starting liquidity, summed over parties, needed to execute the actual payment sequence from zero balances (peak cumulative net outflow). */
  minInitialFunding: bigint;
  payments: Payment[];
  /** number of hard-constraint violations in the strategy's raw proposal before it was trimmed to the shared limits */
  rawViolations: number;
  repaired: boolean; executable: boolean; orderingsTried: number;
  discharge: { id: string; amount: string }[];
}

export const LABELS: Record<BaselineName, string> = {
  gross_prefund: "Pay each invoice in full from own cash (no reuse)",
  sequential_reuse: "Pay one by one, reusing cash as it arrives (best of several orders)",
  bilateral_netting: "Complete bilateral netting: net each pair, pay the residual",
  multilateral_net: "Complete multilateral net settlement (no optimization)",
  zero_cash_cycles: "Cancel only cycles that need no cash",
  cap_only_blind: "Cash-cap-only: net everything, shed obligations when a cap binds, blind to priority/deadlines",
  exact_full_multilateral: "EXACT full multilateral settlement: the solver with every participant limit removed (what unconstrained netting would discharge)",
  exact_cap_only: "EXACT cash-cap-only clearing: the solver knowing only each party's spend cap, all priorities equal",
  exact_unweighted: "EXACT unweighted constrained clearing: the solver with every limit, all priorities equal",
};

type P = ReturnType<typeof parseSnapshot>;
interface Installment { i: number; amount: bigint } // one payment against edge i, in the order it was made

function trim(snap: Snapshot, p: P, amounts: bigint[], priorityBlind = false) {
  let repaired = false, rawViolations = -1;
  const amt = [...amounts];
  for (let guard = 0; guard < 10_000; guard++) {
    const f = verifyPlanFeasibility(snap, p.edges.map((e, i) => ({ id: e.id, amount: amt[i]!.toString() })));
    if (rawViolations < 0) rawViolations = f.errors.length;
    if (f.ok) break;
    repaired = true;
    const bad = new Set<number>();
    f.net.forEach((v, i) => { const q = p.parties[i]!; if (v > q.maxDebit || q.balance - v < q.reserve || (q.minReceipt > 0n && v > -q.minReceipt)) bad.add(i); });
    p.edges.forEach((e, i) => { if (!e.partial && amt[i]! !== 0n && amt[i]! !== e.amount) amt[i] = 0n; });
    const cand = p.edges.map((e, i) => ({ e, i })).filter(({ e, i }) => amt[i]! > 0n && (bad.has(e.debtor) || bad.has(e.creditor)))
      .sort((a, b) => (priorityBlind ? 0 : Number(a.e.weight - b.e.weight)) || Number(a.e.amount - b.e.amount) * (priorityBlind ? 1 : 0) || a.e.id.localeCompare(b.e.id));
    if (!cand.length) { amt.fill(0n); break; }
    amt[cand[0]!.i] = 0n;
  }
  let f = verifyPlanFeasibility(snap, p.edges.map((e, i) => ({ id: e.id, amount: amt[i]!.toString() })));
  const executable = f.ok;
  if (!executable) { amt.fill(0n); f = verifyPlanFeasibility(snap, p.edges.map((e) => ({ id: e.id, amount: "0" }))); }
  return { amt, repaired, executable, net: f.net, rawViolations: Math.max(0, rawViolations) };
}

/** Build the strategy's ACTUAL payments from its final discharge and model; cash is the sum of those payments. */
function finish(name: BaselineName, snap: Snapshot, p: P, amounts: bigint[], model: SettlementModel, inst?: Installment[], orderingsTried = 1, blind = false): BaselineResult {
  const { amt, repaired, executable: feasible, net, rawViolations } = trim(snap, p, amounts, blind);
  let executable = feasible;
  const names = p.parties.map((q) => q.address);
  let payments: Payment[] = [];
  let funding = 0n;
  if (model === "sequential") {
    // every installment is persisted in the order it happened; if the shared-limit repair trimmed an invoice, later installments of it are
    // clipped so the cumulative amount never exceeds what survived. Funding is the peak cumulative net outflow along that exact timeline.
    const left = amt.map((x) => x);
    const run = names.map(() => 0n), peak = names.map(() => 0n);
    for (const it of inst ?? p.edges.map((_, i) => ({ i, amount: amt[i]! }))) {
      const x = it.amount < left[it.i]! ? it.amount : left[it.i]!; if (x <= 0n) continue;
      left[it.i]! -= x;
      const e = p.edges[it.i]!;
      payments.push({ from: names[e.debtor]!, to: names[e.creditor]!, amount: x });
      run[e.debtor]! += x; run[e.creditor]! -= x;
      if (run[e.debtor]! > peak[e.debtor]!) peak[e.debtor] = run[e.debtor]!;
    }
    funding = peak.reduce((s, v) => s + v, 0n);
    // the persisted timeline itself must replay under the limits; a plan whose timeline does not is not executable
    if (!replaySequential(snap, payments).ok) { executable = false; amt.fill(0n); payments = []; funding = 0n; }
  } else if (model === "bilateral") {
    const res = new Map<string, bigint>();
    p.edges.forEach((e, i) => { if (amt[i]! > 0n) { const k = e.debtor < e.creditor ? `${e.debtor}|${e.creditor}` : `${e.creditor}|${e.debtor}`; res.set(k, (res.get(k) ?? 0n) + (e.debtor < e.creditor ? amt[i]! : -amt[i]!)); } });
    const out = names.map(() => 0n);
    for (const [k, v] of [...res.entries()].sort()) {
      if (v === 0n) continue;
      const [lo, hi] = k.split("|").map(Number) as [number, number];
      const from = v > 0n ? lo : hi, to = v > 0n ? hi : lo, m = v > 0n ? v : -v;
      payments.push({ from: names[from]!, to: names[to]!, amount: m }); out[from]! += m;
    }
    funding = out.reduce((s, v) => s + v, 0n);
  } else {
    payments = transferPlan(names, net).map((t) => ({ from: t.from, to: t.to, amount: BigInt(t.amount) }));
    funding = net.reduce((s, v) => (v > 0n ? s + v : s), 0n);
  }
  const discharged = amt.reduce((s, x) => s + x, 0n);
  const weighted = p.edges.reduce((s, e, i) => s + BigInt(e.weight) * amt[i]!, 0n);
  const cash = payments.reduce((s, t) => s + t.amount, 0n);
  return { name, label: LABELS[name], model, discharged, weighted, cashTransferred: cash, cashMoved: cash, transfers: payments.length, minInitialFunding: funding, payments,
    rawViolations, repaired, executable, orderingsTried, discharge: p.edges.map((e, i) => ({ id: e.id, amount: amt[i]!.toString() })) };
}

type Ord = (p: P) => { e: P["edges"][number]; i: number }[];
const byWeight: Ord = (p) => p.edges.map((e, i) => ({ e, i })).sort((a, b) => Number(b.e.weight - a.e.weight) || a.e.id.localeCompare(b.e.id));
const byAmountAsc: Ord = (p) => p.edges.map((e, i) => ({ e, i })).sort((a, b) => Number(a.e.amount - b.e.amount) || a.e.id.localeCompare(b.e.id));
const byAmountDesc: Ord = (p) => p.edges.map((e, i) => ({ e, i })).sort((a, b) => Number(b.e.amount - a.e.amount) || a.e.id.localeCompare(b.e.id));
const byId: Ord = (p) => p.edges.map((e, i) => ({ e, i })).sort((a, b) => a.e.id.localeCompare(b.e.id));
const order = byWeight;

function grossPrefund(snap: Snapshot, p: P): BaselineResult {
  const free = p.parties.map((q) => { const f = q.balance - q.reserve; const c = f < q.maxDebit ? f : q.maxDebit; return c < 0n ? 0n : c; });
  const amt = p.edges.map(() => 0n), seq: Installment[] = [];
  for (const { e, i } of order(p)) {
    let pay = e.amount < free[e.debtor]! ? e.amount : free[e.debtor]!;
    if (!e.partial && pay !== e.amount) pay = 0n;
    if (pay > 0n) { amt[i] = pay; free[e.debtor]! -= pay; seq.push({ i, amount: pay }); }
  }
  const r = finish("gross_prefund", snap, p, amt, "sequential", seq);
  r.minInitialFunding = r.cashTransferred; // every payment is funded by its payer up front; nothing is reused
  return r;
}

/** One sequential run: invoices are paid in the given priority order, repeatedly, reusing cash as it arrives.
 *  The spend cap is on the NET position (paid minus received), exactly as the contract enforces it. */
function sequentialRun(p: P, ord: Ord) {
  const bal = p.parties.map((q) => q.balance), spent = p.parties.map(() => 0n);
  const amt = p.edges.map(() => 0n), seq: Installment[] = [];
  for (let round = 0; round < 20000; round++) {
    let progress = false;
    for (const { e, i } of ord(p)) {
      const rem = e.amount - amt[i]!;
      if (rem === 0n) continue;
      const d = p.parties[e.debtor]!;
      const room = [bal[e.debtor]! - d.reserve, d.maxDebit - spent[e.debtor]!, rem].reduce((m, x) => (x < m ? x : m));
      let pay = room > 0n ? room : 0n;
      if (!e.partial && pay !== rem) pay = 0n;
      if (pay > 0n) { seq.push({ i, amount: pay }); amt[i]! += pay; bal[e.debtor]! -= pay; bal[e.creditor]! += pay; spent[e.debtor]! += pay; spent[e.creditor]! -= pay; progress = true; }
    }
    if (!progress) break;
  }
  return { amt, seq };
}

function sequentialReuse(snap: Snapshot, p: P): BaselineResult {
  // several execution orders are tried and the best executable outcome (weighted, then total, then least funding) is reported
  const ords = [byWeight, byAmountAsc, byAmountDesc, byId];
  let best: BaselineResult | null = null;
  for (const o of ords) {
    const { amt, seq } = sequentialRun(p, o);
    const r = finish("sequential_reuse", snap, p, amt, "sequential", seq, ords.length);
    if (!best || r.weighted > best.weighted || (r.weighted === best.weighted && (r.discharged > best.discharged || (r.discharged === best.discharged && r.minInitialFunding < best.minInitialFunding)))) best = r;
  }
  return best!;
}

/** Complete bilateral settlement: every invoice is discharged (subject to the shared limits); each pair of parties
 *  nets its two directions and pays only the residual to each other. No netting across different pairs. */
function bilateral(snap: Snapshot, p: P): BaselineResult {
  return finish("bilateral_netting", snap, p, p.edges.map((e) => e.amount), "bilateral");
}

/** Complete multilateral net settlement without optimization: discharge every invoice (subject to the shared limits) and pay the net positions. */
function multilateral(snap: Snapshot, p: P): BaselineResult {
  return finish("multilateral_net", snap, p, p.edges.map((e) => e.amount), "atomic_net");
}

function zeroCashCycles(snap: Snapshot, p: P): BaselineResult {
  const rem = p.edges.map((e) => e.amount), amt = p.edges.map(() => 0n);
  const out = p.parties.map((_, n) => p.edges.map((e, i) => ({ e, i })).filter(({ e }) => e.debtor === n));
  for (let iter = 0; iter < 1000; iter++) {
    // DFS for any cycle over edges with remaining > 0
    let found: number[] | null = null;
    const state = new Map<number, number>(), stack: number[] = [];
    const dfs = (n: number): boolean => {
      state.set(n, 1);
      for (const { e, i } of out[n]!) {
        if (rem[i]! <= 0n) continue;
        stack.push(i);
        const s = state.get(e.creditor) ?? 0;
        if (s === 1) { const start = stack.findIndex((j) => p.edges[j]!.debtor === e.creditor); found = stack.slice(start); return true; }
        if (s === 0 && dfs(e.creditor)) return true;
        stack.pop();
      }
      state.set(n, 2); return false;
    };
    for (let n = 0; n < p.parties.length && !found; n++) if ((state.get(n) ?? 0) === 0) { stack.length = 0; dfs(n); }
    if (!found) break;
    const cyc: number[] = found;
    let b = cyc.map((i) => rem[i]!).reduce((m, x) => (x < m ? x : m));
    // indivisible edges can only move in full
    for (const i of cyc) if (!p.edges[i]!.partial && rem[i]! > b) { b = 0n; }
    if (b === 0n) { // cannot cancel this cycle: block its smallest edge and continue searching
      const blk = cyc.reduce((m, i) => (rem[i]! < rem[m]! ? i : m)); rem[blk] = 0n; continue;
    }
    for (const i of cyc) { rem[i]! -= b; amt[i]! += b; }
  }
  return finish("zero_cash_cycles", snap, p, amt, "atomic_net");
}

/** Cash-cap-only: the strategy of a netting engine that only knows "my cash/spend cap is binding". It nets every invoice and, when a cap
 *  binds, sheds the smallest obligations touching the violating party. It is blind to priority and deadlines, so it can shed an urgent
 *  obligation to keep a trivial one. Held to exactly the same hard constraints as every other strategy. */
function capOnlyBlind(snap: Snapshot, p: P): BaselineResult {
  return finish("cap_only_blind", snap, p, p.edges.map((e) => e.amount), "atomic_net", undefined, 1, true);
}

export function runBaselines(snap: Snapshot): BaselineResult[] {
  const p = parseSnapshot(snap);
  return [grossPrefund(snap, p), sequentialReuse(snap, p), bilateral(snap, p), multilateral(snap, p), zeroCashCycles(snap, p), capOnlyBlind(snap, p)];
}

/** Exact comparators. Each is the SAME exact solver run on a relaxed copy of the snapshot (an optimum, not a heuristic), and its
 *  discharge is then held to the real snapshot's limits by the independent feasibility checker exactly like every other strategy.
 *  `executable === false` with `repaired === true` means the relaxed optimum would have broken a real limit and was trimmed. */
export type ExactName = "exact_full_multilateral" | "exact_cap_only" | "exact_unweighted";
export function exactComparatorSnapshots(snap: Snapshot): Record<ExactName, Snapshot> {
  const total = snap.edges.reduce((a, e) => a + BigInt(e.amount), 0n);
  const huge = String(total * 4n + 1n);
  const flat = (e: Snapshot["edges"][number]) => ({ ...e, weight: 1 });
  return {
    exact_full_multilateral: { ...snap, edges: snap.edges.map(flat), parties: snap.parties.map((q) => ({ ...q, balance: huge, reserve: "0", max_debit: huge, min_receipt: "0" })) },
    exact_cap_only: { ...snap, edges: snap.edges.map(flat), parties: snap.parties.map((q) => ({ ...q, balance: huge, reserve: "0", min_receipt: "0" })) },
    exact_unweighted: { ...snap, edges: snap.edges.map(flat) },
  };
}
export function evaluateDischarge(name: ExactName, snap: Snapshot, discharge: { id: string; amount: string }[]): BaselineResult {
  const p = parseSnapshot(snap);
  const by = new Map(discharge.map((d) => [d.id, BigInt(d.amount)]));
  return finish(name, snap, p, p.edges.map((e) => by.get(e.id) ?? 0n), "atomic_net", undefined, 1, true);
}

/** Replay a sequential payment timeline against the snapshot's limits, one installment at a time, and report the first violation.
 *  Balances may be reused as funds arrive, but must never fall below the reserve, and a party's net spend may never exceed its cap. */
export function replaySequential(snap: Snapshot, payments: Payment[]): { ok: boolean; step?: number; why?: string } {
  const bal = new Map(snap.parties.map((q) => [q.address, BigInt(q.balance)]));
  const spent = new Map(snap.parties.map((q) => [q.address, 0n]));
  const q = new Map(snap.parties.map((x) => [x.address, x]));
  for (let k = 0; k < payments.length; k++) {
    const t = payments[k]!;
    bal.set(t.from, (bal.get(t.from) ?? 0n) - t.amount); bal.set(t.to, (bal.get(t.to) ?? 0n) + t.amount);
    spent.set(t.from, (spent.get(t.from) ?? 0n) + t.amount); spent.set(t.to, (spent.get(t.to) ?? 0n) - t.amount);
    const f = q.get(t.from)!;
    if (bal.get(t.from)! < BigInt(f.reserve)) return { ok: false, step: k, why: "balance below reserve" };
    if (spent.get(t.from)! > BigInt(f.max_debit)) return { ok: false, step: k, why: "spend cap exceeded" };
  }
  return { ok: true };
}
