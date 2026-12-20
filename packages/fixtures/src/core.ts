import type { Snapshot } from "@clearing-confidential/schema";

export interface FixtureCase { name: string; edges: any[]; policies: Record<string, any>; expected: any; notes: string }

export const SAMPLE_NETWORK = "Test SDF Network ; September 2015";

/** Planning fixture (`policies` map) -> eligible Snapshot. Whole illustrative units. */
export function fixtureToSnapshot(c: FixtureCase, over: Partial<Snapshot> = {}): Snapshot {
  return {
    network: SAMPLE_NETWORK, contract_id: "SAMPLE", token_id: "SAMPLE", ledger: 1, objective_version: 1,
    parties: Object.entries(c.policies).map(([address, v]: [string, any]) => ({
      address, balance: v.balance, reserve: v.reserve, max_debit: v.max_debit, min_receipt: v.min_receipt, policy_version: 1,
    })),
    edges: c.edges.map((e: any) => ({ id: e.id, debtor: e.debtor, creditor: e.creditor, amount: e.amount, version: 1, weight: e.weight, partial_allowed: e.partial_allowed })),
    ...over,
  };
}

/** Deterministic PRNG (splitmix64 over BigInt) so every generated network is reproducible from its seed. */
export class Rng {
  private s: bigint;
  constructor(seed: number | bigint) { this.s = BigInt.asUintN(64, BigInt(seed)); }
  next(): bigint {
    this.s = BigInt.asUintN(64, this.s + 0x9e3779b97f4a7c15n);
    let z = this.s;
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
    return z ^ (z >> 31n);
  }
  range(lo: number, hi: number): number { return lo + Number(this.next() % BigInt(hi - lo + 1)); }
  chance(pct: number): boolean { return Number(this.next() % 100n) < pct; }
}

export function randomSnapshot(seed: number, maxParties = 5, maxEdges = 5, maxAmt = 6): Snapshot {
  const r = new Rng(seed);
  const np = r.range(2, maxParties), ne = r.range(1, maxEdges);
  const names = Array.from({ length: np }, (_, i) => `P${i}`);
  const parties = names.map((address) => ({
    address, balance: String(r.range(0, 14)), reserve: String(r.chance(30) ? r.range(0, 5) : 0),
    max_debit: String(r.chance(25) ? 0 : r.range(0, 12)), min_receipt: String(r.chance(25) ? r.range(1, 4) : 0), policy_version: 1,
  }));
  const edges = Array.from({ length: ne }, (_, i) => {
    const d = r.range(0, np - 1); let c = r.range(0, np - 1); if (c === d) c = (c + 1) % np;
    return { id: `e${String(i).padStart(2, "0")}`, debtor: names[d]!, creditor: names[c]!, amount: String(r.range(1, maxAmt)), version: 1, weight: r.range(0, 3), partial_allowed: !r.chance(20) };
  });
  return { network: SAMPLE_NETWORK, contract_id: "SAMPLE", token_id: "SAMPLE", ledger: 1, objective_version: 1, parties, edges };
}
