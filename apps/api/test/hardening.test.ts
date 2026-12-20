// Targeted regressions for security-matrix rows I25, I33, I38, I42, I49, I50 (see docs/SECURITY_MATRIX_STATUS.md).
import { env, exports } from "cloudflare:workers";
import { describe, it, expect, beforeEach } from "vitest";
import { FakeChain } from "./fake-chain";
import { setChainOverride } from "../src/hooks";
import { indexOnce, withLease, drainProjections, reconcileObligations } from "../src/reconcile";
import { scheduledJobs } from "../src/index";

const E = env as any; const DB = E.DB as D1Database;
const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  (exports as any).default.fetch(new Request("http://x" + path, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) })) as Promise<Response>;
const id = (n: number) => n.toString(16).padStart(64, "0");

describe("I25: malformed input is rejected with a structured error, never a 500", () => {
  const snap = { network: "x" };
  const bodies: [string, unknown][] = [
    ["not JSON", "{not json"], ["JSON null", "null"], ["array", "[]"], ["empty object", {}], ["snapshot is a string", { snapshot: "x" }], ["unknown network", { snapshot: snap }],
    ["oversized body", { snapshot: { pad: "x".repeat(600 * 1024) } }],
  ];
  for (const path of ["/v1/solve", "/v1/verify", "/v1/frontier"]) for (const [name, b] of bodies) it(`${path}: ${name}`, async () => {
    const r = await call("POST", path, b); const j: any = await r.json().catch(() => null);
    expect(r.status, JSON.stringify(j)).toBeGreaterThanOrEqual(400); expect(r.status).toBeLessThan(500);
    expect(j?.error?.code).toBeTruthy();
  });
  it("non-canonical decimal amounts are rejected by the snapshot parser", async () => {
    const { SAMPLE_NETWORK } = await import("@clearing-confidential/fixtures").catch(() => ({ SAMPLE_NETWORK: "x" } as any));
    for (const amount of ["01", "-5", "1e3", "1.5", " 7", "", "0x10", "٣"]) {
      const r = await call("POST", "/v1/solve", { snapshot: { network: SAMPLE_NETWORK, contract_id: "C", token_id: "T", ledger: 1, objective_version: 1, parties: [], edges: [{ id: "e", debtor: "a", creditor: "b", amount, version: 1, weight: 1, allow_partial: true }] } });
      expect(r.status, amount).toBe(400);
    }
  });
  it("history and receipt lookups validate identifiers", async () => {
    for (const bad of ["zz", "A".repeat(64), "0".repeat(63), "0".repeat(65), "..%2f..", "%00"]) expect((await call("GET", `/v1/obligations/${bad}/history`)).status, bad).toBe(400);
  });
});

describe("I38: rate limiting", () => {
  beforeEach(async () => { await DB.prepare("DELETE FROM rate_limits").run(); });
  const ch = (ip: string) => call("POST", "/v1/session/challenge", { address: "GBIEKELX4IRFBJJ3WQZCCV465AQY3TOXIFQGBWHXXH2ZRJBQW53IWTBI" }, { "cf-connecting-ip": ip });
  it("the 31st sign-in challenge in a minute from one client is refused with RATE_LIMITED and a retry hint", async () => {
    let last: Response | null = null; for (let i = 0; i < 31; i++) last = await ch("203.0.113.7");
    expect(last!.status).toBe(429); const j: any = await last!.json(); expect(j.error.code).toBe("RATE_LIMITED"); expect(j.error.details.retry_after_s).toBeGreaterThan(0);
  });
  it("limits are per client: another address is unaffected", async () => {
    for (let i = 0; i < 31; i++) await ch("203.0.113.8");
    expect((await ch("203.0.113.9")).status).toBe(200);
  });
  it("the counter resets in the next window", async () => {
    for (let i = 0; i < 31; i++) await ch("203.0.113.10");
    expect((await ch("203.0.113.10")).status).toBe(429);
    await DB.prepare("UPDATE rate_limits SET window_start = window_start - 120").run();
    expect((await ch("203.0.113.10")).status).toBe(200);
  });
  it("buckets are separate per endpoint (sign-in verify has its own, lower, limit)", async () => {
    let last: Response | null = null; for (let i = 0; i < 21; i++) last = await call("POST", "/v1/session/verify", { address: "GBIEKELX4IRFBJJ3WQZCCV465AQY3TOXIFQGBWHXXH2ZRJBQW53IWTBI", nonce: "x", signature_b64: "AAAA" }, { "cf-connecting-ip": "203.0.113.11" });
    expect(last!.status).toBe(429); expect((await ch("203.0.113.11")).status).toBe(200);
  });
});

describe("I49: concurrent lease acquisition", () => {
  beforeEach(async () => { await DB.prepare("DELETE FROM job_leases").run(); await DB.prepare("DELETE FROM scheduler_cursors").run(); });
  it("of 12 simultaneous claimants exactly one runs", async () => {
    let running = 0, maxRunning = 0, ran = 0;
    const res = await Promise.all(Array.from({ length: 12 }, () => withLease(E, "relayer", 60, 1000, async () => { running++; maxRunning = Math.max(maxRunning, running); ran++; await new Promise((r) => setTimeout(r, 30)); running--; return "ran"; })));
    expect(res.filter((x) => x === "ran")).toHaveLength(1); expect(res.filter((x) => x === "LEASE_HELD")).toHaveLength(11); expect(ran).toBe(1); expect(maxRunning).toBe(1);
  });
  it("an expired lease (crashed holder) can be taken over, a live one cannot", async () => {
    await DB.prepare("INSERT INTO job_leases (name,holder,expires_at) VALUES ('crash','dead',1500)").run();
    expect(await withLease(E, "crash", 60, 1400, async () => "x")).toBe("LEASE_HELD");
    expect(await withLease(E, "crash", 60, 1501, async () => "took over")).toBe("took over");
  });
  it("the lease is released when the work throws, so the next run is not blocked", async () => {
    await expect(withLease(E, "boom", 60, 1000, async () => { throw new Error("x"); })).rejects.toThrow();
    expect(await withLease(E, "boom", 60, 1001, async () => "ok")).toBe("ok");
  });
});

describe("scheduled worker dispatch", () => {
  const at = (iso: string) => new Date(iso);
  it("keeps indexing and pending resolution each minute while deferring heavier work", () => {
    expect(scheduledJobs("* * * * *", at("2026-12-19T12:01:00Z"))).toEqual({ indexer: true, reconcile: false, housekeeping: false });
    expect(scheduledJobs("* * * * *", at("2026-12-19T12:10:00Z"))).toEqual({ indexer: true, reconcile: true, housekeeping: false });
    expect(scheduledJobs("* * * * *", at("2026-12-19T12:17:00Z"))).toEqual({ indexer: true, reconcile: false, housekeeping: true });
  });
  it("also supports dedicated reconciliation and housekeeping expressions", () => {
    expect(scheduledJobs("*/10 * * * *", at("2026-12-19T12:10:00Z"))).toEqual({ indexer: false, reconcile: true, housekeeping: false });
    expect(scheduledJobs("17 * * * *", at("2026-12-19T12:17:00Z"))).toEqual({ indexer: false, reconcile: false, housekeeping: true });
  });
  it("supports the former five-minute schedule and ignores unknown expressions", () => {
    expect(scheduledJobs("*/5 * * * *", at("2026-12-19T12:05:00Z"))).toEqual({ indexer: true, reconcile: false, housekeeping: false });
    expect(scheduledJobs("*/5 * * * *", at("2026-12-19T12:10:00Z"))).toEqual({ indexer: true, reconcile: true, housekeeping: false });
    expect(scheduledJobs("*/5 * * * *", at("2026-12-19T13:00:00Z"))).toEqual({ indexer: true, reconcile: true, housekeeping: true });
    expect(scheduledJobs("0 * * * *", at("2026-12-19T13:00:00Z"))).toEqual({ indexer: false, reconcile: false, housekeeping: false });
  });
});

describe("I42: cross-organisation reference integrity", () => {
  beforeEach(async () => { for (const t of ["approvals", "execution_attempts", "proposals", "snapshots", "members", "orgs"]) await DB.prepare(`DELETE FROM ${t}`).run(); });
  const org = (o: string) => DB.prepare("INSERT INTO orgs (id,name,kind,created_at) VALUES (?,?,?,1)").bind(o, o, "real").run();
  it("a proposal cannot reference another organisation's snapshot; an approval or attempt cannot reference another organisation's proposal", async () => {
    await org("org_a"); await org("org_b");
    await DB.prepare("INSERT INTO snapshots (org_id,id,contract_id,ledger,snapshot_hash,snapshot_json,created_by,created_at) VALUES ('org_a','s1','C',1,'h','{}','x',1)").run();
    await expect(DB.prepare("INSERT INTO proposals (org_id,id,snapshot_id,solve_status,result_json,status,created_by,created_at,updated_at) VALUES ('org_b','p1','s1','OPTIMAL','{}','DRAFT','x',1,1)").run()).rejects.toThrow(/FOREIGN KEY/i);
    await DB.prepare("INSERT INTO proposals (org_id,id,snapshot_id,solve_status,result_json,status,created_by,created_at,updated_at) VALUES ('org_a','p1','s1','OPTIMAL','{}','DRAFT','x',1,1)").run();
    await expect(DB.prepare("INSERT INTO approvals (org_id,proposal_id,address,auth_entry_enc,expires_at,created_at) VALUES ('org_b','p1','G','e',9,1)").run()).rejects.toThrow(/FOREIGN KEY/i);
    await expect(DB.prepare("INSERT INTO execution_attempts (org_id,id,proposal_id,idempotency_key,tx_hash,status) VALUES ('org_b','a1','p1','k','" + "a".repeat(64) + "','SUBMITTING')").run()).rejects.toThrow(/FOREIGN KEY/i);
  });
  it("CONFIRMED is terminal and a plan is immutable (database triggers)", async () => {
    await org("org_a");
    await DB.prepare("INSERT INTO snapshots (org_id,id,contract_id,ledger,snapshot_hash,snapshot_json,created_by,created_at) VALUES ('org_a','s1','C',1,'h','{}','x',1)").run();
    await DB.prepare("INSERT INTO proposals (org_id,id,snapshot_id,solve_status,result_json,status,created_by,created_at,updated_at,plan_json,batch_id) VALUES ('org_a','p1','s1','OPTIMAL','{}','DRAFT','x',1,1,'{\"a\":1}','b1')").run();
    await expect(DB.prepare("UPDATE proposals SET plan_json='{\"a\":2}' WHERE id='p1'").run()).rejects.toThrow(/immutable/i);
    await expect(DB.prepare("UPDATE proposals SET status='CONFIRMED' WHERE id='p1'").run()).rejects.toThrow();   // a CONFIRMED row needs a tx hash, ledger and verified_at
  });
});

describe("I33: reordered and repeated event delivery cannot regress projections", () => {
  let chain: FakeChain;
  beforeEach(async () => {
    for (const t of ["chain_events", "chain_obligations", "chain_policies", "chain_receipts", "indexer_cursor", "pending_projection", "reconcile_discrepancies", "scheduler_cursors"]) await DB.prepare(`DELETE FROM ${t}`).run();
    chain = new FakeChain(); setChainOverride(chain as any);
  });
  const ev = (n: number, topic: string, oid: string) => ({ id: `0000000100-${String(n).padStart(6, "0")}`, ledger: 100 + n, tx_hash: "ab".repeat(32), topic, payload: { id: oid } });
  it("events delivered newest-first, then replayed in order, converge on the on-chain state and never lower a version", async () => {
    chain.addObligation({ id: id(1), debtor: "GD", creditor: "GC", amount: "100", remaining: "40", state: "Accepted", version: 3 } as any);
    const events = [ev(3, "discharged", id(1)), ev(2, "accepted", id(1)), ev(1, "registered", id(1))];
    chain.events = events; chain.ledger = 200;
    await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 5000);
    const a = await DB.prepare("SELECT version, remaining, state FROM chain_obligations WHERE id = ?").bind(id(1)).first<any>();
    expect(a).toMatchObject({ version: 3, remaining: "40", state: "Accepted" });
    // a stale replay (older ids again) must not move the projection backwards
    chain.events = [...events].reverse(); await DB.prepare("DELETE FROM indexer_cursor").run();
    await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 5001);
    const b = await DB.prepare("SELECT version, remaining, state FROM chain_obligations WHERE id = ?").bind(id(1)).first<any>();
    expect(b).toEqual(a);
    expect((await DB.prepare("SELECT COUNT(*) c FROM chain_events").first<any>()).c).toBe(3);   // event ids are idempotent
  });
  it("an interrupted projection (events recorded, projection queued) is finished by the next run before new events are read", async () => {
    chain.addObligation({ id: id(2), debtor: "GD", creditor: "GC", amount: "10", remaining: "10", state: "Proposed", version: 1 } as any);
    await DB.prepare("INSERT INTO pending_projection (contract_id, kind, subject, enqueued_at) VALUES (?,?,?,1)").bind(E.CLEARING_CONTRACT_ID, "obligation", id(2)).run();
    const r = await drainProjections(E, chain, E.CLEARING_CONTRACT_ID, 5000);
    expect(r.pending, JSON.stringify(await DB.prepare('SELECT last_error FROM pending_projection').all())).toBe(0);
    expect(await DB.prepare("SELECT version FROM chain_obligations WHERE id = ?").bind(id(2)).first<any>()).toMatchObject({ version: 1 });
  });
  it("bounds each index invocation and resumes the durable event cursor on the next invocation", async () => {
    chain.events = Array.from({ length: 125 }, (_, i) => ({
      id: `0000000100-${String(i + 1).padStart(6, "0")}`, ledger: 100 + i, tx_hash: "cd".repeat(32), topic: "unrelated", payload: { sequence: i + 1 },
    }));
    chain.ledger = 1000;
    const first = await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 5000);
    expect(first.events).toBe(100); // 50 events per page, at most two pages per invocation
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM chain_events").first<any>()).n).toBe(100);
    const second = await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 5001);
    expect(second.events).toBe(25);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM chain_events").first<any>()).n).toBe(125);
  });
  it("drains pending projections in bounded, restartable batches", async () => {
    for (let i = 1; i <= 25; i++) {
      const oid = id(100 + i);
      chain.addObligation({ id: oid, debtor: "GD", creditor: "GC", amount: "1", remaining: "1" } as any);
      await DB.prepare("INSERT INTO pending_projection (contract_id,kind,subject,enqueued_at) VALUES (?,?,?,?)").bind(E.CLEARING_CONTRACT_ID, "obligation", oid, i).run();
    }
    const a = await drainProjections(E, chain, E.CLEARING_CONTRACT_ID, 5000);
    expect(a).toMatchObject({ done: 10, pending: 15 });
    const b = await drainProjections(E, chain, E.CLEARING_CONTRACT_ID, 5001);
    expect(b).toMatchObject({ done: 10, pending: 5 });
    const c = await drainProjections(E, chain, E.CLEARING_CONTRACT_ID, 5002);
    expect(c).toMatchObject({ done: 5, pending: 0 });
  });
  it("round-robins READY proposals with a durable cursor", async () => {
    await DB.prepare("INSERT INTO orgs (id,name,kind,created_at) VALUES ('org_cursor','Cursor org','real',1)").run();
    await DB.prepare("INSERT INTO snapshots (org_id,id,contract_id,ledger,snapshot_hash,snapshot_json,created_by,created_at) VALUES ('org_cursor','snap_cursor','C',1,'h','{}','x',1)").run();
    for (const pid of ["p1", "p2", "p3"]) {
      await DB.prepare("INSERT INTO proposals (org_id,id,snapshot_id,solve_status,result_json,status,created_by,created_at,updated_at,batch_id) VALUES ('org_cursor',?,'snap_cursor','OPTIMAL','{}','READY','x',1,1,?)").bind(pid, `batch-${pid}`).run();
    }
    const { resolveInFlight } = await import("../src/reconcile");
    await resolveInFlight(E, chain, 5000, 0, 2);
    expect(JSON.parse((await DB.prepare("SELECT cursor FROM scheduler_cursors WHERE name='ready_external_settlement'").first<any>()).cursor)).toEqual({ org_id: "org_cursor", id: "p2" });
    await resolveInFlight(E, chain, 5001, 0, 2);
    expect(JSON.parse((await DB.prepare("SELECT cursor FROM scheduler_cursors WHERE name='ready_external_settlement'").first<any>()).cursor)).toEqual({ org_id: "org_cursor", id: "p1" });
  });
  it("round-robins obligation reconciliation past a chain-missing projection", async () => {
    for (let i = 1; i <= 3; i++) {
      const oid = id(i);
      await DB.prepare(`INSERT INTO chain_obligations (contract_id,id,version,debtor,creditor,original_amount,remaining,state,due,partial_allowed,priority,doc_commitment,created_ledger,updated_ledger,verified_ledger)
        VALUES (?, ?, 1, 'GD', 'GC', '1', '1', 'Accepted', 0, 1, 1, ?, 1, 1, 1)`).bind(E.CLEARING_CONTRACT_ID, oid, "0".repeat(64)).run();
      if (i > 1) chain.addObligation({ id: oid, debtor: "GD", creditor: "GC", amount: "1", remaining: "1" } as any);
    }
    await reconcileObligations(E, chain, E.CLEARING_CONTRACT_ID, 1, 5000);
    expect((await DB.prepare("SELECT cursor FROM scheduler_cursors WHERE name = ?").bind(`obligation_reconcile:${E.CLEARING_CONTRACT_ID}`).first<any>()).cursor).toBe(id(1));
    await reconcileObligations(E, chain, E.CLEARING_CONTRACT_ID, 1, 5001);
    expect((await DB.prepare("SELECT cursor FROM scheduler_cursors WHERE name = ?").bind(`obligation_reconcile:${E.CLEARING_CONTRACT_ID}`).first<any>()).cursor).toBe(id(2));
    await reconcileObligations(E, chain, E.CLEARING_CONTRACT_ID, 1, 5002);
    expect((await DB.prepare("SELECT cursor FROM scheduler_cursors WHERE name = ?").bind(`obligation_reconcile:${E.CLEARING_CONTRACT_ID}`).first<any>()).cursor).toBe(id(3));
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM reconcile_discrepancies WHERE kind='OBLIGATION_MISSING_ON_CHAIN'").first<any>()).n).toBe(1);
  });
});
