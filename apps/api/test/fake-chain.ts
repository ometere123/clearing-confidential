import { Keypair } from "@stellar/stellar-sdk";
import { sha256Hex } from "@clearing-confidential/schema";
import type { ChainClient, ChainObligationRead, ChainPolicyRead, ChainReceiptRead, ChainEventRead } from "../src/chain";
import type { Plan, AuthRequest } from "@clearing-confidential/soroban";

const enc = (s: string) => new TextEncoder().encode(s);
/** Deterministic in-memory Soroban stand-in for API tests. Signatures are REAL Ed25519 (so forged approvals fail for real);
 *  only chain state transitions are simulated, and only when the test explicitly "lands" a transaction. */
export class FakeChain implements ChainClient {
  ledger = 1000;
  obligations = new Map<string, ChainObligationRead>();
  policies = new Map<string, ChainPolicyRead>();
  balances = new Map<string, bigint>();
  receipts = new Map<string, ChainReceiptRead>();
  txs = new Map<string, { plan: Plan; landed: boolean; failed: boolean; ledger?: number }>();
  events: ChainEventRead[] = [];
  sent: string[] = [];
  down = false;
  sendBehaviour: "pending" | "throw" | "error" = "pending";
  private eventSeq = 0;

  async health() { return this.down ? { ok: false, error: "down" } : { ok: true, latestLedger: this.ledger, oldestLedger: 1 }; }
  async latestLedger() { if (this.down) throw new Error("rpc down"); return this.ledger; }
  async getObligation(_c: string, id: string) { return this.obligations.get(id) ?? null; }
  async getPolicy(_c: string, o: string) { return this.policies.get(o) ?? null; }
  async tokenBalance(_t: string, h: string) { return (this.balances.get(h) ?? 0n).toString(); }
  async getReceipt(_c: string, b: string) { return this.receipts.get(b) ?? null; }
  oldest = 1;
  eventsFailing = false;
  /** Models the RPC's bounded scan window: a call returns at most this many ledgers' worth; an empty page carries a cursor at the end of what was scanned. */
  scanWindow: number | null = null;
  async getEvents(_c: string, from: { ledger: number } | { cursor: string }, limit: number) {
    if (this.eventsFailing) throw new Error("rpc events unavailable");
    let list = this.events;
    if (this.scanWindow !== null) {
      const startLedger = "cursor" in from ? (this.events.find((e) => e.id === from.cursor)?.ledger ?? Number(from.cursor.split(":")[1] ?? 0)) : from.ledger;
      const end = startLedger + this.scanWindow;
      const inWindow = this.events.filter((e) => e.ledger > startLedger && e.ledger <= end && !("cursor" in from && e.id === from.cursor));
      if (!inWindow.length) return { events: [], latestLedger: this.ledger, oldestLedger: this.oldest, cursor: `scan:${Math.min(end, this.ledger)}` };
      list = inWindow;
    } else if ("cursor" in from) { const at = list.findIndex((e) => e.id === from.cursor); if (at < 0) throw new Error("cursor outside retention window"); list = list.slice(at + 1); }
    else list = list.filter((e) => e.ledger >= from.ledger);
    return { events: list.slice(0, limit), latestLedger: this.ledger, oldestLedger: this.oldest };
  }

  async prepareSettleAuth(_c: string, plan: Plan): Promise<AuthRequest[]> {
    return plan.participants.map((p, i) => {
      const entry = JSON.stringify({ batch: plan.batch_id, address: p.address, nonce: i + 1 });
      return { address: p.address, entry_xdr: entry, valid_until: this.ledger + 720, preimage_xdr: "x", payload_sha256: this.payloadHex(entry) };
    });
  }
  async prepareJointAuth(_c: string, call: { method: string; id: string; version: number }): Promise<AuthRequest[]> {
    const o = this.obligations.get(call.id); if (!o) throw new Error("unknown obligation");
    return [o.creditor, o.debtor].map((a) => { const entry = JSON.stringify({ joint: call, address: a }); return { address: a, entry_xdr: entry, valid_until: this.ledger + 720, preimage_xdr: "x", payload_sha256: this.payloadHex(entry) }; });
  }
  async completeJointEntry(_c: string, call: { method: string; id: string; version: number }, req: { address: string; entry_xdr: string; valid_until: number; signature: Uint8Array }) {
    const e = JSON.parse(req.entry_xdr); if (e.joint?.id !== call.id || e.joint?.method !== call.method || e.address !== req.address) throw new Error("entry authorises a different action");
    if (!Keypair.fromPublicKey(req.address).verify(Buffer.from(this.payloadHex(req.entry_xdr), "hex"), Buffer.from(req.signature))) throw new Error("signature does not verify");
    return "signed:" + req.entry_xdr;
  }
  async buildJointTx(_c: string, call: { method: string; id: string; version: number }, entries: string[]) {
    if (entries.length !== 2) throw new Error("missing signed entries");
    const hash = sha256Hex(enc("joint" + call.method + call.id + entries.join("|")));
    this.jointSent = this.jointSent ?? []; this.jointSent.push({ hash, call }); return { xdr: "joint:" + hash, hash };
  }
  jointSent?: { hash: string; call: { method: string; id: string; version: number } }[];
  payloadHex(entry: string) { return sha256Hex(enc("auth:" + entry)); }
  async completeAuthEntry(_c: string, plan: Plan, req: { address: string; entry_xdr: string; valid_until: number; signature: Uint8Array }) {
    const e = JSON.parse(req.entry_xdr);
    if (e.batch !== plan.batch_id || e.address !== req.address) throw new Error("entry authorises a different plan");
    const ok = Keypair.fromPublicKey(req.address).verify(Buffer.from(this.payloadHex(req.entry_xdr), "hex"), Buffer.from(req.signature));
    if (!ok) throw new Error("signature does not verify");
    return "signed:" + req.entry_xdr;
  }
  /** Models Stellar: a tx must use exactly (last INCLUDED sequence)+1 or a later one that is not yet used; reuse is tx_bad_seq. */
  chainSeq = 100n; usedSeqs = new Set<string>(); landedSeq = 100n;
  async buildSettleTx(_c: string, plan: Plan, entries: string[], minNext?: string) {
    if (entries.length !== plan.participants.length) throw new Error("missing signed entries");
    await new Promise((r) => setTimeout(r, 5));   // widen the race window
    let next = this.landedSeq + 1n; if (minNext && BigInt(minNext) > next) next = BigInt(minNext);
    const hash = sha256Hex(enc(plan.batch_id + entries.join("|") + this.sent.length));
    this.txs.set(hash, { plan, landed: false, failed: false });
    this.seqOf.set(hash, next.toString());
    return { xdr: hash, hash, sequence: next.toString() };
  }
  /** Models execution-binding: by default the "transaction" is the execution of its plan; tests flip this to model forged/unrelated txs. */
  execBinding: "ok" | "mismatch" | "unavailable" = "ok";
  async verifyExecution(_c: string, _t: string, _h: string, _p: Plan, _l: number) {
    if (this.execBinding === "unavailable") return { ok: false, unavailable: true, checks: [] };
    return this.execBinding === "ok" ? { ok: true, checks: [] } : { ok: false, checks: [{ name: "settle argument is exactly the expected plan", ok: false }] };
  }
  seqOf = new Map<string, string>(); seqCollisions = 0;
  async sendTransaction(x: string) {
    const sq = this.seqOf.get(x);
    if (sq) { if (this.usedSeqs.has(sq)) { this.seqCollisions++; return { status: "ERROR" as const, hash: x, error: "tx_bad_seq" }; } this.usedSeqs.add(sq); }
    if (this.sendBehaviour === "throw") throw new Error("network blip");
    this.sent.push(x);
    if (this.sendBehaviour === "error") return { status: "ERROR" as const, hash: x, error: "bad" };
    return { status: "PENDING" as const, hash: x };
  }
  async txStatus(h: string) {
    const t = this.txs.get(h);
    if (!t) return { status: "NOT_FOUND" as const };
    if (t.failed) return { status: "FAILED" as const, ledger: t.ledger };
    return t.landed ? { status: "SUCCESS" as const, ledger: t.ledger } : { status: "NOT_FOUND" as const };
  }

  // ---- test controls
  /** Apply the plan to chain state exactly as the real contract would (conservation included) and emit events. */
  land(hash: string, opts: { skipReceipt?: boolean } = {}) {
    const t = this.txs.get(hash)!; this.ledger += 3; t.landed = true; t.ledger = this.ledger; { const q = BigInt(this.seqOf.get(hash) ?? "0"); if (q > this.landedSeq) this.landedSeq = q; }
    const plan = t.plan;
    for (const c of plan.clearings) {
      const o = this.obligations.get(c.id)!;
      const rem = BigInt(o.remaining) - c.amount;
      this.obligations.set(c.id, { ...o, remaining: rem.toString(), version: o.version + 1, state: rem === 0n ? "Settled" : o.state, updated_ledger: this.ledger });
      this.events.push({ id: `${String(this.ledger).padStart(10, "0")}-${++this.eventSeq}`, ledger: this.ledger, tx_hash: hash, topic: "discharged", payload: { id: c.id, amount: c.amount.toString() } });
    }
    plan.participants.forEach((p, i) => this.balances.set(p.address, (this.balances.get(p.address) ?? 0n) - plan.expected_net[i]!));
    if (!opts.skipReceipt) {
      this.receipts.set(plan.batch_id, { batch_id: plan.batch_id, gross_discharge: plan.clearings.reduce((s, c) => s + c.amount, 0n).toString(), cash_moved: "0", snapshot_hash: plan.snapshot_hash, cert_hash: plan.cert_hash, transfers_hash: plan.expected_transfers_hash, ledger: this.ledger, raw: { fake: true } });
      this.events.push({ id: `${String(this.ledger).padStart(10, "0")}-${++this.eventSeq}`, ledger: this.ledger, tx_hash: hash, topic: "batch_settled", payload: { batch_id: plan.batch_id } });
    }
  }
  fail(hash: string) { const t = this.txs.get(hash)!; t.failed = true; t.ledger = this.ledger; }
  addObligation(o: Partial<ChainObligationRead> & { id: string; debtor: string; creditor: string; amount: string }) {
    this.obligations.set(o.id, { version: 2, original_amount: o.amount, remaining: o.amount, state: "Accepted", due: 0, partial_allowed: true, priority: 1, doc_commitment: "0".repeat(64), created_ledger: 1, updated_ledger: 1, ...o } as ChainObligationRead);
  }
  addParty(address: string, balance: bigint, policy: Partial<ChainPolicyRead> = {}) {
    this.balances.set(address, balance);
    this.policies.set(address, { owner: address, version: 1, max_debit: "1000000", min_balance: "0", min_receipt: "0", valid_until_ledger: this.ledger + 100000, enabled: true, period_budget: "0", period_ledgers: 0, budget_remaining: null, ...policy });
  }
}
