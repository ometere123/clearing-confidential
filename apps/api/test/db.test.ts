import { env } from "cloudflare:workers";
import { describe, it, expect, beforeEach } from "vitest";
import { intentRepo, chainWriter, chainReader, guardedBatch, ConflictError, assertMoney, I128_MAX, fromBig, MoneyError } from "@clearing-confidential/db";

const DB = (env as any).DB as D1Database;
let t = 1_700_000_000;
const clock = () => t;

async function mkOrg(id: string, kind: "real" | "demo" = "real") {
  await DB.prepare("INSERT INTO orgs (id,name,kind,created_at) VALUES (?,?,?,?)").bind(id, id, kind, t).run();
  await DB.prepare("INSERT INTO members (org_id,address,role,created_at) VALUES (?,?,?,?)").bind(id, "GOWNER" + id, "owner", t).run();
}
async function mkProposal(org: string) {
  const r = intentRepo(DB, org, clock);
  const sid = await r.putSnapshot({ contract_id: "C1", ledger: 5, snapshot_hash: "h" + Math.random(), snapshot_json: "{}", created_by: "x" });
  return { r, id: await r.createProposal({ snapshot_id: sid, solve_status: "OPTIMAL", result_json: "{}", created_by: "x" }) };
}

beforeEach(async () => {
  for (const tbl of ["approvals", "execution_attempts", "proposals", "snapshots", "obligation_meta", "idempotency_keys", "audit_log", "members", "orgs", "chain_receipts", "chain_obligations", "chain_events", "write_guard"]) {
    await DB.prepare(`DELETE FROM ${tbl}`).run();
  }
});

describe("money", () => {
  it("round-trips i128 max through D1 TEXT exactly", async () => {
    const w = chainWriter(DB, clock);
    const max = I128_MAX.toString();
    await DB.batch([w.upsertObligation("C1", { id: "a".repeat(64), version: 1, debtor: "D", creditor: "E", original_amount: max, remaining: max, state: "Accepted", due: 0, partial_allowed: true, priority: 0, doc_commitment: "0".repeat(64), created_ledger: 1, updated_ledger: 1 }, 1)]);
    const row = await DB.prepare("SELECT original_amount, remaining FROM chain_obligations WHERE id = ?").bind("a".repeat(64)).first<any>();
    expect(BigInt(row.original_amount)).toBe(I128_MAX);
    expect(row.remaining).toBe("170141183460469231731687303715884105727");
  });
  it("rejects non-canonical and out-of-range money before and at SQL", async () => {
    for (const bad of ["01", "-1", "1.5", "1e3", " 1", "", "170141183460469231731687303715884105728", "٣"]) expect(() => assertMoney(bad)).toThrow(MoneyError);
    expect(() => fromBig(-1n)).toThrow();
    await expect(DB.prepare(`INSERT INTO chain_obligations (contract_id,id,version,debtor,creditor,original_amount,remaining,state,due,partial_allowed,priority,doc_commitment,created_ledger,updated_ledger,verified_ledger)
      VALUES ('C','i',1,'d','c','007','1','Accepted',0,1,0,'x',1,1,1)`).run()).rejects.toThrow(/CHECK/);
    await expect(DB.prepare(`INSERT INTO chain_obligations (contract_id,id,version,debtor,creditor,original_amount,remaining,state,due,partial_allowed,priority,doc_commitment,created_ledger,updated_ledger,verified_ledger)
      VALUES ('C','i',1,'d','c','1','-5','Accepted',0,1,0,'x',1,1,1)`).run()).rejects.toThrow(/CHECK/);
  });
});

describe("optimistic concurrency", () => {
  it("one of two concurrent transitions wins; the loser's whole batch (incl. audit row) rolls back", async () => {
    await mkOrg("o1");
    const { r, id } = await mkProposal("o1");
    const results = await Promise.allSettled([
      r.transition(id, 1, "SOLVED", "VERIFIED", { verified_ok: true }),
      r.transition(id, 1, "SOLVED", "REJECTED"),
    ]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const rej = results.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(rej.reason).toBeInstanceOf(ConflictError);
    expect((await r.getProposal(id))!.version).toBe(2);
    expect((await r.auditTail()).filter((a: any) => a.action === "proposal.transition")).toHaveLength(1);
    expect((await DB.prepare("SELECT COUNT(*) c FROM write_guard").first<any>()).c).toBe(0);
  });
  it("stale version and illegal transitions are refused and change nothing", async () => {
    await mkOrg("o1");
    const { r, id } = await mkProposal("o1");
    await expect(r.transition(id, 7, "SOLVED", "VERIFIED")).rejects.toBeInstanceOf(ConflictError);
    await expect(r.transition(id, 1, "SOLVED", "READY")).rejects.toThrow(/illegal/);
    expect((await r.getProposal(id))!.status).toBe("SOLVED");
  });
});

describe("idempotency", () => {
  it("fresh → in-flight → replay → mismatch protocol, scoped per org", async () => {
    await mkOrg("o1");
    const r = intentRepo(DB, "o1", clock);
    expect(await r.beginIdempotent("k1", "aaa")).toEqual({ kind: "fresh" });
    expect(await r.beginIdempotent("k1", "aaa")).toEqual({ kind: "in_flight" });
    await r.finishIdempotent("k1", 201, '{"ok":true}');
    expect(await r.beginIdempotent("k1", "aaa")).toEqual({ kind: "replay", status: 201, body: '{"ok":true}' });
    expect(await r.beginIdempotent("k1", "bbb")).toEqual({ kind: "mismatch" });
    await mkOrg("o2");
    expect(await intentRepo(DB, "o2", clock).beginIdempotent("k1", "bbb")).toEqual({ kind: "fresh" });
  });
});

describe("tenant isolation", () => {
  it("org B can never read or mutate org A's rows, even knowing ids", async () => {
    await mkOrg("A"); await mkOrg("B");
    const a = await mkProposal("A");
    const b = intentRepo(DB, "B", clock);
    expect(await b.getProposal(a.id)).toBeNull();
    expect(await b.listProposals()).toHaveLength(0);
    await expect(b.transition(a.id, 1, "SOLVED", "REJECTED")).rejects.toBeInstanceOf(ConflictError);
    expect((await a.r.getProposal(a.id))!.status).toBe("SOLVED");
    expect(await b.role("GOWNERA")).toBeNull();
    expect(await b.getSnapshot("anything")).toBeNull();
    const snapA = (await DB.prepare("SELECT id FROM snapshots WHERE org_id='A'").first<any>()).id;
    await expect(b.createProposal({ snapshot_id: snapA, solve_status: "OPTIMAL", result_json: "{}", created_by: "x" })).rejects.toThrow(/FOREIGN KEY/);
  });
  it("every org-scoped table's primary key leads with org_id", async () => {
    for (const t of ["members", "obligation_meta", "imports", "snapshots", "proposals", "approvals", "execution_attempts", "idempotency_keys"]) {
      const cols = (await DB.prepare(`PRAGMA table_info(${t})`).all<any>()).results.filter((c: any) => c.pk > 0).sort((x: any, y: any) => x.pk - y.pk);
      expect(cols[0].name, t).toBe("org_id");
    }
  });
});

describe("authority: D1 cannot declare settlement confirmed", () => {
  async function ready(org: string) {
    await mkOrg(org);
    const p = await mkProposal(org);
    await p.r.transition(p.id, 1, "SOLVED", "VERIFIED", { verified_ok: true });
    await p.r.transition(p.id, 2, "VERIFIED", "COLLECTING_APPROVALS", { plan_json: "{}", batch_id: "b".repeat(64), cert_hash: "c".repeat(64) });
    await p.r.transition(p.id, 3, "COLLECTING_APPROVALS", "READY");
    await p.r.transition(p.id, 4, "READY", "SUBMITTING");
    return p;
  }
  const receipt = (tx = "a".repeat(64)) => ({ batch_id: "b".repeat(64), tx_hash: tx, ledger: 77, gross_discharge: "300", cash_moved: "0", snapshot_hash: "s", cert_hash: "c".repeat(64), transfers_hash: "t", receipt_json: "{}" });
  it("raw SQL cannot set CONFIRMED without evidence", async () => {
    const p = await ready("o1");
    await expect(DB.prepare("UPDATE proposals SET status='CONFIRMED' WHERE org_id='o1' AND id=?").bind(p.id).run()).rejects.toThrow(/CHECK/);
    await expect(DB.prepare("UPDATE proposals SET status='CONFIRMED', tx_hash=?, evidence_ledger=0, verified_at=1 WHERE org_id='o1' AND id=?").bind("f".repeat(64), p.id).run()).rejects.toThrow(/CHECK/);
    await expect(DB.prepare("UPDATE proposals SET status='CONFIRMED', tx_hash='short', evidence_ledger=9, verified_at=1 WHERE org_id='o1' AND id=?").bind(p.id).run()).rejects.toThrow(/CHECK/);
  });
  it("confirmProposal refuses without a matching chain receipt or with a wrong tx hash", async () => {
    const p = await ready("o1");
    const w = chainWriter(DB, clock);
    await expect(w.confirmProposal("o1", p.id, 5, "C1", "a".repeat(64))).rejects.toBeInstanceOf(ConflictError);
    await DB.batch([w.upsertReceipt("C1", receipt())]);
    await expect(w.confirmProposal("o1", p.id, 5, "C1", "e".repeat(64))).rejects.toBeInstanceOf(ConflictError);
    expect((await p.r.getProposal(p.id))!.status).toBe("SUBMITTING");
    await w.confirmProposal("o1", p.id, 5, "C1", "a".repeat(64));
    expect(await p.r.getProposal(p.id)).toMatchObject({ status: "CONFIRMED", tx_hash: "a".repeat(64), evidence_ledger: 77 });
  });
  it("CONFIRMED is terminal and the plan is immutable", async () => {
    const p = await ready("o1");
    const w = chainWriter(DB, clock);
    await DB.batch([w.upsertReceipt("C1", receipt())]);
    await expect(DB.prepare("UPDATE proposals SET plan_json='{\"evil\":1}' WHERE org_id='o1' AND id=?").bind(p.id).run()).rejects.toThrow(/immutable/);
    await w.confirmProposal("o1", p.id, 5, "C1", "a".repeat(64));
    await expect(DB.prepare("UPDATE proposals SET status='REJECTED' WHERE org_id='o1' AND id=?").bind(p.id).run()).rejects.toThrow(/terminal/);
  });
  it("a chain receipt row cannot exist without tx hash / ledger", async () => {
    await expect(DB.prepare("INSERT INTO chain_receipts VALUES ('C','b','short',5,'1','1','s','c','t','{}',1)").run()).rejects.toThrow(/CHECK/);
    await expect(DB.prepare("INSERT INTO chain_receipts VALUES ('C','b',?,0,'1','1','s','c','t','{}',1)").bind("a".repeat(64)).run()).rejects.toThrow(/CHECK/);
  });
  it("handler-facing repo exposes no way to confirm", () => {
    expect(Object.keys(intentRepo(DB, "o1", clock)).some((k) => /confirm/i.test(k))).toBe(false);
  });
});

describe("chain projections", () => {
  it("event ingestion is idempotent and obligation upsert never regresses to an older version", async () => {
    const w = chainWriter(DB, clock);
    const ev = { event_id: "0000000001-1", contract_id: "C1", ledger: 1, tx_hash: "a".repeat(64), topic: "settled", payload_json: "{}" };
    await DB.batch([w.insertEvent(ev), w.insertEvent(ev), w.insertEvent(ev)]);
    expect((await DB.prepare("SELECT COUNT(*) c FROM chain_events").first<any>()).c).toBe(1);
    const o = (version: number, remaining: string) => ({ id: "9".repeat(64), version, debtor: "D", creditor: "E", original_amount: "100", remaining, state: "Accepted" as const, due: 0, partial_allowed: true, priority: 0, doc_commitment: "0".repeat(64), created_ledger: 1, updated_ledger: version });
    await DB.batch([w.upsertObligation("C1", o(3, "40"), 9)]);
    await DB.batch([w.upsertObligation("C1", o(2, "90"), 9)]);
    expect((await chainReader(DB).obligationsFor("C1", "D"))[0]).toMatchObject({ version: 3, remaining: "40" });
  });
});

describe("query plans use indexes", () => {
  const plan = async (sql: string, ...b: unknown[]) => (await DB.prepare("EXPLAIN QUERY PLAN " + sql).bind(...b).all<any>()).results.map((r: any) => r.detail).join(" | ");
  it("hot queries are index-driven", async () => {
    expect(await plan("SELECT * FROM proposals WHERE org_id=? ORDER BY created_at DESC LIMIT 10", "o")).not.toMatch(/SCAN proposals(?! USING)/);
    expect(await plan("SELECT * FROM chain_obligations WHERE contract_id=? AND debtor=?", "c", "d")).toMatch(/idx_chain_obl|PRIMARY KEY/);
    expect(await plan("SELECT * FROM chain_events WHERE contract_id=? AND ledger>?", "c", 5)).toMatch(/idx_chain_events_contract_ledger/);
    expect(await plan("SELECT * FROM audit_log WHERE org_id=? ORDER BY id DESC LIMIT 5", "o")).toMatch(/idx_audit_org/);
    expect(await plan("SELECT * FROM members WHERE address=?", "g")).toMatch(/idx_members_address/);
  });
});

describe("guardedBatch", () => {
  it("rolls back follow-up writes when the guarded write touched zero rows", async () => {
    await expect(guardedBatch(DB, DB.prepare("UPDATE orgs SET name='x' WHERE id='nope'"), [DB.prepare("INSERT INTO schema_meta(key,value) VALUES ('leak','1')")])).rejects.toBeInstanceOf(ConflictError);
    expect(await DB.prepare("SELECT 1 FROM schema_meta WHERE key='leak'").first()).toBeNull();
  });
});
