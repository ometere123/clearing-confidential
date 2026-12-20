// Canonical types and deterministic encodings (docs/spec/CERTIFICATE_FORMAT.md §1-3, §9-10).
// Independent TypeScript implementation: money is BigInt / canonical decimal strings, never number.
import { sha256 } from "@noble/hashes/sha2";
import { StrKey } from "@stellar/stellar-sdk";

export interface Party { address: string; balance: string; reserve: string; max_debit: string; min_receipt: string; policy_version: number | string }
export interface Edge { id: string; debtor: string; creditor: string; amount: string; version: number | string; weight: number; partial_allowed: boolean }
export interface Snapshot {
  network: string; contract_id: string; token_id: string; ledger: number | string; objective_version: number;
  parties: Party[]; edges: Edge[];
}
export interface Transfer { from: string; to: string; amount: string }

export const MAX_AMOUNT_BITS = 120n;
export const MAX_TOTAL_BITS = 100n;
export const MAX_WEIGHT = 1_000_000;
export const MAX_INDIVISIBLE = 8;

export class SchemaError extends Error {
  constructor(public code: string, message: string) { super(`${code}: ${message}`); }
}

const enc = new TextEncoder();

export function parseAmount(field: string, s: unknown): bigint {
  if (typeof s !== "string" || !/^(0|[1-9][0-9]*)$/.test(s)) throw new SchemaError("INVALID_AMOUNT", `${field} must be a canonical non-negative integer string`);
  const v = BigInt(s);
  if (v >= 1n << MAX_AMOUNT_BITS) throw new SchemaError("INVALID_AMOUNT", `${field} exceeds 2^120`);
  return v;
}

export function bytesCmp(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) { const x = a[i]!, y = b[i]!; if (x !== y) return x < y ? -1 : 1; }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

export function partyKey(addr: string): { kind: number; payload: Uint8Array } {
  try {
    if (StrKey.isValidEd25519PublicKey(addr)) return { kind: 0, payload: new Uint8Array(StrKey.decodeEd25519PublicKey(addr)) };
    if (StrKey.isValidContract(addr)) return { kind: 1, payload: new Uint8Array(StrKey.decodeContract(addr)) };
  } catch { /* fall through */ }
  return { kind: 2, payload: enc.encode(addr) };
}
export function partyCmp(a: string, b: string): number {
  const x = partyKey(a), y = partyKey(b);
  return x.kind !== y.kind ? (x.kind < y.kind ? -1 : 1) : bytesCmp(x.payload, y.payload);
}
export const idCmp = (a: string, b: string) => bytesCmp(enc.encode(a), enc.encode(b));

export class Writer {
  private chunks: Uint8Array[] = [];
  u8(n: number) { this.chunks.push(Uint8Array.of(n & 0xff)); return this; }
  u32(n: number) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n >>> 0); this.chunks.push(b); return this; }
  u64(n: bigint | number | string) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n)); this.chunks.push(b); return this; }
  raw(b: Uint8Array) { this.chunks.push(b); return this; }
  str(s: string) { const e = enc.encode(s); this.u32(e.length); this.chunks.push(e); return this; }
  dec(v: bigint | string) { return this.str(v.toString()); }
  bytes(): Uint8Array {
    const n = this.chunks.reduce((a, c) => a + c.length, 0); const out = new Uint8Array(n); let o = 0;
    for (const c of this.chunks) { out.set(c, o); o += c.length; }
    return out;
  }
}

export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const fromHex = (h: string) => { if (!/^([0-9a-f]{2})*$/.test(h)) throw new SchemaError("INVALID_HEX", h); return Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16)); };

export interface ParsedSnapshot {
  parties: { address: string; balance: bigint; reserve: bigint; maxDebit: bigint; minReceipt: bigint; policyVersion: bigint }[];
  edges: { id: string; debtor: number; creditor: number; amount: bigint; version: bigint; weight: number; partial: boolean; debtorAddr: string; creditorAddr: string }[];
  total: bigint;
}

/** Validate (never repair) and return canonical order views. */
export function parseSnapshot(s: Snapshot): ParsedSnapshot {
  const parties = [...s.parties].sort((a, b) => partyCmp(a.address, b.address));
  for (let i = 1; i < parties.length; i++) if (parties[i]!.address === parties[i - 1]!.address) throw new SchemaError("DUPLICATE_PARTY", parties[i]!.address);
  const pp = parties.map((p) => ({
    address: p.address, balance: parseAmount("balance", p.balance), reserve: parseAmount("reserve", p.reserve),
    maxDebit: parseAmount("max_debit", p.max_debit), minReceipt: parseAmount("min_receipt", p.min_receipt), policyVersion: BigInt(p.policy_version),
  }));
  const idx = new Map(parties.map((p, i) => [p.address, i] as const));
  const edges = [...s.edges].sort((a, b) => idCmp(a.id, b.id));
  const seen = new Set<string>(); let total = 0n;
  const pe = edges.map((e) => {
    if (seen.has(e.id)) throw new SchemaError("DUPLICATE_EDGE", e.id); seen.add(e.id);
    if (e.debtor === e.creditor) throw new SchemaError("SELF_OBLIGATION", e.id);
    if (!Number.isInteger(e.weight) || e.weight < 0 || e.weight > MAX_WEIGHT) throw new SchemaError("INVALID_WEIGHT", e.id);
    const amount = parseAmount("amount", e.amount);
    if (amount <= 0n) throw new SchemaError("INVALID_AMOUNT", `${e.id} must be positive`);
    const d = idx.get(e.debtor), c = idx.get(e.creditor);
    if (d === undefined || c === undefined) throw new SchemaError("MISSING_POLICY", `${e.id} references a party with no policy`);
    total += amount;
    return { id: e.id, debtor: d, creditor: c, amount, version: BigInt(e.version), weight: e.weight, partial: e.partial_allowed, debtorAddr: e.debtor, creditorAddr: e.creditor };
  });
  if (total >= 1n << MAX_TOTAL_BITS) throw new SchemaError("TOTAL_TOO_LARGE", "sum of obligations exceeds 2^100");
  return { parties: pp, edges: pe, total };
}

export function snapshotBytes(s: Snapshot): Uint8Array {
  const p = parseSnapshot(s);
  const w = new Writer().str("CLEARING-SNAPSHOT-V1").str(s.network).str(s.contract_id).str(s.token_id).u64(s.ledger).u32(s.objective_version).u32(p.parties.length);
  for (const x of p.parties) w.str(x.address).dec(x.balance).dec(x.reserve).dec(x.maxDebit).dec(x.minReceipt).u64(x.policyVersion);
  w.u32(p.edges.length);
  for (const e of p.edges) w.str(e.id).str(e.debtorAddr).str(e.creditorAddr).dec(e.amount).u64(e.version).u64(e.weight).u8(e.partial ? 1 : 0);
  return w.bytes();
}
export const snapshotHash = (s: Snapshot): string => toHex(sha256(snapshotBytes(s)));

/** §9 two-pointer matching. `net` is in canonical party order. */
export function transferPlan(addrs: string[], net: bigint[]): Transfer[] {
  const payers = net.map((v, i) => ({ i, v })).filter((x) => x.v > 0n);
  const receivers = net.map((v, i) => ({ i, v: -v })).filter((x) => x.v > 0n);
  const out: Transfer[] = []; let a = 0, b = 0;
  while (a < payers.length && b < receivers.length) {
    const p = payers[a]!, r = receivers[b]!;
    const m = p.v < r.v ? p.v : r.v;
    out.push({ from: addrs[p.i]!, to: addrs[r.i]!, amount: m.toString() });
    p.v -= m; r.v -= m;
    if (p.v === 0n) a++;
    if (r.v === 0n) b++;
  }
  return out;
}
export function transfersHash(t: Transfer[]): string {
  const w = new Writer().str("CLEARING-TRANSFERS-V1").u32(t.length);
  for (const x of t) w.str(x.from).str(x.to).str(x.amount);
  return toHex(sha256(w.bytes()));
}

export const sha256Hex = (b: Uint8Array) => toHex(sha256(b));
export { sha256 };

// ---------------------------------------------------------------------------------------------------------------------
// Deadline-aware priority weights ("deadline-v1"). The OPTIMIZER is unchanged (it maximises priority-weighted discharge);
// urgency enters only through the weight in each snapshot edge, which is part of the snapshot hash and therefore of the
// certificate. A verifier can recompute every weight from (on-chain priority, on-chain due date, a reference day).
export const URGENCY_POLICY = "deadline-v1" as const;
const DAY = 86400;
/** Multiplier by how close `due` (unix seconds; 0 = none) is to `now`: overdue ×4, ≤7 days ×3, ≤30 days ×2, else ×1. */
export function urgencyMultiplier(due: number | bigint, now: number): number {
  const d = Number(due);
  if (!d) return 1;
  if (d <= now) return 4;
  if (d - now <= 7 * DAY) return 3;
  if (d - now <= 30 * DAY) return 2;
  return 1;
}
export function deadlineWeight(basePriority: number, due: number | bigint, now: number): number {
  return Math.min(MAX_WEIGHT, basePriority * urgencyMultiplier(due, now));
}
/** Reference time is the start of the UTC day, so every party computing on the same day gets identical weights. */
export const referenceDay = (nowUnix: number) => Math.floor(nowUnix / DAY) * DAY;
