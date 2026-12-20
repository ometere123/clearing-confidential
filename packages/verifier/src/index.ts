// Independent verifier for Clearing results. Written from docs/spec/CERTIFICATE_FORMAT.md only:
// it imports no solver code, trusts no status flag and reconstructs every arc from the snapshot.
import {
  Writer, fromHex, parseSnapshot, snapshotHash, transferPlan, transfersHash, toHex, sha256, MAX_INDIVISIBLE,
  type Snapshot, type ParsedSnapshot, SchemaError,
} from "@clearing-confidential/schema";

export interface Check { name: string; ok: boolean; detail?: string }
export interface Verdict {
  /** true only when every check passed */
  verified: boolean;
  /** what the evidence actually supports, derived here, never copied from the input */
  status: "OPTIMAL" | "INFEASIBLE" | "FEASIBLE_ONLY" | "UNVERIFIED";
  checks: Check[];
  errors: string[];
  snapshotHash?: string;
  certificateHash?: string;
}

interface Arc { from: number; to: number; lo: bigint; hi: bigint; cost: bigint }
type Compiled = { ok: true; arcs: Arc[]; nNodes: number; nEdges: number } | { ok: false; emptyInterval: number };

const big = (s: unknown, what: string): bigint => {
  if (typeof s !== "string" || !/^-?(0|[1-9][0-9]*)$/.test(s)) throw new SchemaError("BAD_NUMBER", `${what}: ${String(s)}`);
  return BigInt(s);
};
const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

export function objectiveConstants(total: bigint) {
  const k2 = total + 1n; return { K1: k2 * k2, K2: k2, A: total };
}

/** §5. `take[j]` is the choice for the j-th indivisible edge in edge-id order. */
export function compile(p: ParsedSnapshot, take: number[]): Compiled {
  const { K1, K2 } = objectiveConstants(p.total);
  const n = p.parties.length; const arcs: Arc[] = []; const incomingHi = new Array<bigint>(n).fill(0n);
  let j = 0;
  for (const e of p.edges) {
    let lo = 0n, hi = e.amount;
    if (!e.partial) { const t = take[j++]; if (t === 1) lo = e.amount; else { hi = 0n; } }
    incomingHi[e.creditor]! += hi;
    arcs.push({ from: e.debtor + 1, to: e.creditor + 1, lo, hi, cost: -(K1 * BigInt(e.weight) + K2) });
  }
  for (let i = 0; i < n; i++) {
    const q = p.parties[i]!;
    let u = min(q.maxDebit, q.balance - q.reserve);
    if (q.minReceipt > 0n) u = min(u, -q.minReceipt);
    const l = -incomingHi[i]!;
    if (l > u) return { ok: false, emptyInterval: i };
    arcs.push({ from: 0, to: i + 1, lo: max(0n, l), hi: max(0n, u), cost: 1n });
    arcs.push({ from: i + 1, to: 0, lo: max(0n, -u), hi: max(0n, -l), cost: 0n });
  }
  return { ok: true, arcs, nNodes: n + 1, nEdges: p.edges.length };
}


/** True iff party i's feasible net-position interval [L_i, U_i] is empty in the branch (§5). */
export function intervalEmpty(p: ParsedSnapshot, take: number[], i: number): boolean {
  let j = 0, incomingHi = 0n;
  for (const e of p.edges) {
    let hi = e.amount;
    if (!e.partial) { if (take[j++] !== 1) hi = 0n; }
    if (e.creditor === i) incomingHi += hi;
  }
  const q = p.parties[i]!;
  let u = min(q.maxDebit, q.balance - q.reserve);
  if (q.minReceipt > 0n) u = min(u, -q.minReceipt);
  return -incomingHi > u;
}

export function hoffmanViolated(arcs: Arc[], nNodes: number, nodes: number[]): boolean {
  const inside = new Array<boolean>(nNodes).fill(false);
  for (const v of nodes) { if (!Number.isInteger(v) || v < 0 || v >= nNodes) return false; inside[v] = true; }
  let enter = 0n, leave = 0n;
  for (const a of arcs) {
    if (!inside[a.from] && inside[a.to]) enter += a.lo;
    else if (inside[a.from] && !inside[a.to]) leave += a.hi;
  }
  return enter > leave;
}

interface BranchOk { cost: bigint; flows: bigint[]; W: bigint; D: bigint; t: bigint }

function verifyBranch(p: ParsedSnapshot, snapHash: string, take: number[], indivisibleIds: string[], cert: any, c: Extract<Compiled, { ok: true }>, errs: string[]): BranchOk | null {
  const fail = (m: string) => { errs.push(m); return null; };
  if (!cert || cert.kind !== "CIRCULATION_OPTIMAL" || cert.version !== 1) return fail("branch certificate kind/version");
  if (cert.snapshot_hash !== snapHash) return fail("branch certificate snapshot hash mismatch");
  const obj = objectiveConstants(p.total);
  if (cert.objective?.version !== 1 || cert.objective.K1 !== obj.K1.toString() || cert.objective.K2 !== obj.K2.toString() || cert.objective.A !== obj.A.toString()) return fail("objective constants mismatch");
  const br = cert.branch;
  if (!Array.isArray(br) || br.length !== indivisibleIds.length) return fail("branch list length");
  for (let i = 0; i < br.length; i++) if (br[i].edge_id !== indivisibleIds[i] || br[i].take !== take[i]) return fail(`branch entry ${i} mismatch`);
  if (!Array.isArray(cert.flows) || cert.flows.length !== c.arcs.length) return fail("flow count");
  if (!Array.isArray(cert.potentials) || cert.potentials.length !== c.nNodes) return fail("potential count");
  let flows: bigint[], pot: bigint[];
  try { flows = cert.flows.map((f: unknown) => big(f, "flow")); pot = cert.potentials.map((f: unknown) => big(f, "potential")); } catch (e) { return fail(String(e)); }
  const bal = new Array<bigint>(c.nNodes).fill(0n);
  for (let i = 0; i < c.arcs.length; i++) {
    const a = c.arcs[i]!, f = flows[i]!;
    if (f < a.lo || f > a.hi) return fail(`arc ${i} flow outside bounds`);
    bal[a.to]! += f; bal[a.from]! -= f;
    const pu = pot[a.from]!, pv = pot[a.to]!;
    if (f < a.hi && a.cost + pu - pv < 0n) return fail(`arc ${i} forward reduced cost negative`);
    if (f > a.lo && -a.cost + pv - pu < 0n) return fail(`arc ${i} reverse reduced cost negative`);
  }
  if (bal.some((b) => b !== 0n)) return fail("conservation violated");
  const n = c.nNodes - 1;
  for (let i = 0; i < n; i++) if (flows[c.nEdges + 2 * i]! > 0n && flows[c.nEdges + 2 * i + 1]! > 0n) return fail(`party ${i} has simultaneous payment and receipt flow`);
  let W = 0n, D = 0n, t = 0n, cost = 0n;
  for (let i = 0; i < c.nEdges; i++) { W += flows[i]! * BigInt(p.edges[i]!.weight); D += flows[i]!; }
  for (let i = 0; i < c.arcs.length; i++) cost += c.arcs[i]!.cost * flows[i]!;
  for (let i = 0; i < n; i++) t += flows[c.nEdges + 2 * i]!;
  const cl = cert.claimed ?? {};
  if (cl.W !== W.toString() || cl.D !== D.toString() || cl.t !== t.toString() || cl.cost !== cost.toString()) return fail("claimed totals do not match recomputation");
  return { cost, flows, W, D, t };
}

export function certHash(res: any): string {
  const w = new Writer().str("CLEARING-CERT-V1").raw(fromHex(res.snapshot_hash)).u32(res.branches.length);
  res.branches.forEach((b: any, i: number) => {
    w.u32(i);
    if (b.status === "FEASIBLE" && b.certificate) {
      w.u8(1).str(b.certificate.claimed.cost).u32(b.certificate.flows.length);
      for (const f of b.certificate.flows) w.str(f);
      w.u32(b.certificate.potentials.length);
      for (const q of b.certificate.potentials) w.str(q);
    } else w.u8(0);
  });
  w.u32(res.best === null || res.best === undefined ? 0xffffffff : res.best);
  return toHex(sha256(w.bytes()));
}

/** Plan-only check (used for FEASIBLE_ONLY and for the contract-level preview): constraints, not optimality. */
export function verifyPlanFeasibility(snapshot: Snapshot, discharge: { id: string; amount: string }[]): { ok: boolean; errors: string[]; net: bigint[] } {
  const errors: string[] = []; const p = parseSnapshot(snapshot);
  const net = new Array<bigint>(p.parties.length).fill(0n);
  if (discharge.length !== p.edges.length) errors.push("discharge length");
  p.edges.forEach((e, i) => {
    const d = discharge[i];
    if (!d || d.id !== e.id) { errors.push(`discharge[${i}] id`); return; }
    let x: bigint; try { x = big(d.amount, "amount"); } catch { errors.push(`discharge[${i}] amount`); return; }
    if (x < 0n || x > e.amount) errors.push(`${e.id}: outside [0, amount]`);
    if (!e.partial && x !== 0n && x !== e.amount) errors.push(`${e.id}: indivisible partially discharged`);
    net[e.debtor]! += x; net[e.creditor]! -= x;
  });
  p.parties.forEach((q, i) => {
    const v = net[i]!;
    if (v > q.maxDebit) errors.push(`${q.address}: net spend cap exceeded`);
    if (q.balance - v < q.reserve) errors.push(`${q.address}: reserve violated`);
    if (q.minReceipt > 0n && v > -q.minReceipt) errors.push(`${q.address}: minimum receipt missed`);
  });
  return { ok: errors.length === 0, errors, net };
}

export function verifyResult(snapshot: Snapshot, result: any): Verdict {
  const checks: Check[] = []; const errors: string[] = [];
  const add = (name: string, ok: boolean, detail?: string) => { checks.push({ name, ok, detail }); if (!ok) errors.push(detail ? `${name}: ${detail}` : name); return ok; };
  const out = (status: Verdict["status"], extra: Partial<Verdict> = {}): Verdict => ({ verified: errors.length === 0 && status !== "UNVERIFIED", status: errors.length === 0 ? status : "UNVERIFIED", checks, errors, ...extra });
  let p: ParsedSnapshot, snapHash: string;
  try { p = parseSnapshot(snapshot); snapHash = snapshotHash(snapshot); } catch (e) { add("snapshot valid", false, String(e)); return out("UNVERIFIED"); }
  add("snapshot hash matches", result?.snapshot_hash === snapHash, result?.snapshot_hash);
  const cert = result?.certificate;
  if (!cert) {
    if (result?.status === "FEASIBLE_ONLY") {
      const f = verifyPlanFeasibility(snapshot, result.discharge ?? []);
      add("plan satisfies all hard constraints", f.ok, f.errors.join("; "));
      add("no optimality claimed", result.certificate == null);
      return out("FEASIBLE_ONLY", { snapshotHash: snapHash });
    }
    add("certificate present", false, `status ${String(result?.status)} carries no certificate`);
    return out("UNVERIFIED", { snapshotHash: snapHash });
  }
  const obj = objectiveConstants(p.total);
  add("result certificate kind", cert.kind === "CLEARING_RESULT" && cert.version === 1);
  add("certificate snapshot hash", cert.snapshot_hash === snapHash);
  add("objective constants", cert.objective?.version === 1 && cert.objective.K1 === obj.K1.toString() && cert.objective.K2 === obj.K2.toString() && cert.objective.A === obj.A.toString());
  const indivisible = p.edges.filter((e) => !e.partial).map((e) => e.id);
  const k = indivisible.length;
  if (!add("indivisible edges within exact-enumeration limit", k <= MAX_INDIVISIBLE, `${k} > ${MAX_INDIVISIBLE}`)) return out("UNVERIFIED", { snapshotHash: snapHash });
  if (!add("branch coverage 2^k", Array.isArray(cert.branches) && cert.branches.length === 1 << k, `${cert.branches?.length} vs ${1 << k}`)) return out("UNVERIFIED", { snapshotHash: snapHash });

  let bestIdx = -1; let bestCost: bigint | null = null; let bestOk: BranchOk | null = null;
  for (let idx = 0; idx < cert.branches.length; idx++) {
    const b = cert.branches[idx];
    const take = Array.from({ length: k }, (_, j) => (idx >> (k - 1 - j)) & 1);
    const label = `branch ${idx}`;
    if (!add(`${label} assignment`, Array.isArray(b?.assignment) && b.assignment.length === k && b.assignment.every((x: number, j: number) => x === take[j]))) continue;
    const c = compile(p, take);
    if (b.status === "FEASIBLE") {
      if (!c.ok) { add(`${label} feasible claim`, false, `party ${c.emptyInterval} has an empty interval`); continue; }
      const errs: string[] = [];
      const r = verifyBranch(p, snapHash, take, indivisible, b.certificate, c, errs);
      if (!add(`${label} optimality certificate`, r !== null, errs.join("; "))) continue;
      if (bestCost === null || r!.cost < bestCost) { bestCost = r!.cost; bestIdx = idx; bestOk = r; }
    } else if (b.status === "INFEASIBLE") {
      const w = b.witness;
      if (w?.kind === "EMPTY_INTERVAL") {
        const pi = p.parties.findIndex((q) => q.address === w.party);
        add(`${label} infeasibility witness`, pi >= 0 && intervalEmpty(p, take, pi), "named party's interval is not empty in this branch");
      } else if (w?.kind === "HOFFMAN_CUT") {
        if (!c.ok) add(`${label} infeasibility witness`, false, "branch has an empty-interval party; a cut witness is not the expected evidence");
        else add(`${label} infeasibility witness`, Array.isArray(w.nodes) && hoffmanViolated(c.arcs, c.nNodes, w.nodes), "Hoffman condition not violated by the cut");
      } else add(`${label} infeasibility witness`, false, "missing or unknown witness");
    } else add(`${label} status`, false, String(b?.status));
  }
  const expectBest = bestIdx >= 0 ? bestIdx : null;
  add("best branch is the minimum-cost feasible branch", (cert.best ?? null) === expectBest, `claimed ${cert.best}, recomputed ${expectBest}`);
  add("status derived from evidence", cert.status === (expectBest === null ? "INFEASIBLE" : "OPTIMAL") && result.status === cert.status);
  add("certificate hash", result.certificate_hash === certHash(cert), result.certificate_hash);

  if (bestOk) {
    const net = new Array<bigint>(p.parties.length).fill(0n);
    p.edges.forEach((e, i) => { net[e.debtor]! += bestOk!.flows[i]!; net[e.creditor]! -= bestOk!.flows[i]!; });
    const addrs = p.parties.map((q) => q.address);
    add("discharge matches best branch", Array.isArray(result.discharge) && result.discharge.length === p.edges.length && p.edges.every((e, i) => result.discharge[i].id === e.id && result.discharge[i].amount === bestOk!.flows[i]!.toString()));
    add("net positions match", Array.isArray(result.net_positions) && result.net_positions.length === addrs.length && addrs.every((a, i) => result.net_positions[i].address === a && result.net_positions[i].net === net[i]!.toString()));
    const tr = transferPlan(addrs, net);
    add("transfer plan matches deterministic matching", Array.isArray(result.transfers) && result.transfers.length === tr.length && tr.every((x, i) => result.transfers[i].from === x.from && result.transfers[i].to === x.to && result.transfers[i].amount === x.amount));
    add("transfers hash", result.transfers_hash === transfersHash(tr));
    add("totals", result.W === bestOk.W.toString() && result.D === bestOk.D.toString() && result.cash_moved === bestOk.t.toString() && result.residual === (p.total - bestOk.D).toString());
    // independent re-check of hard constraints on the plan itself
    const f = verifyPlanFeasibility(snapshot, result.discharge);
    add("plan satisfies all hard constraints", f.ok, f.errors.join("; "));
  } else {
    add("infeasible result carries no plan", (result.discharge ?? []).length === 0 && (result.transfers ?? []).length === 0);
  }
  return out(expectBest === null ? "INFEASIBLE" : "OPTIMAL", { snapshotHash: snapHash, certificateHash: certHash(cert) });
}
