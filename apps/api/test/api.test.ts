import { env, exports } from "cloudflare:workers";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { sha256Hex } from "@clearing-confidential/schema";
import { FakeChain } from "./fake-chain";
import { setChainOverride } from "../src/hooks";
import { indexOnce, withLease, reconcileProposal, resolveInFlight } from "../src/reconcile";
import { planFromJson } from "../src/plan-json";

const E = env as any;
const ORIGIN = E.APP_ORIGIN as string;
const enc = (s: string) => new TextEncoder().encode(s);
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");

class Client {
  cookie = ""; csrf = ""; address = "";
  constructor(readonly kp: Keypair) { this.address = kp.publicKey(); }
  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { "content-type": "application/json", ...headers };
    if (this.cookie) h.cookie = this.cookie;
    if (this.csrf && method !== "GET") h["x-csrf-token"] = this.csrf;
    if (method !== "GET" && h["idempotency-key"] === undefined && !path.startsWith("/v1/session") && !path.startsWith("/v1/solve") && !path.startsWith("/v1/verify") && !path.startsWith("/v1/frontier")) h["idempotency-key"] = "k-" + crypto.randomUUID();
    const r = await (exports as any).default.fetch(new Request("http://x" + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }));
    const sc = r.headers.get("set-cookie"); if (sc) this.cookie = sc.split(";")[0]!;
    return { status: r.status, json: (await r.json().catch(() => null)) as any, headers: r.headers };
  }
  async login() {
    const ch = await this.req("POST", "/v1/session/challenge", { address: this.address });
    const sig = this.kp.sign(Buffer.from(await crypto.subtle.digest("SHA-256", enc("Stellar Signed Message:\n" + ch.json.message))));
    const v = await this.req("POST", "/v1/session/verify", { address: this.address, nonce: ch.json.nonce, signature_b64: b64(sig) });
    expect(v.status, JSON.stringify(v.json)).toBe(200);
    this.csrf = v.json.csrf_token;
    return { ch: ch.json, v: v.json };
  }
}

let chain: FakeChain;
const id = (n: number) => n.toString(16).padStart(64, "0");

async function scenario(off = 0) {
  const [A, B, C] = [Keypair.random(), Keypair.random(), Keypair.random()];
  chain.addParty(A.publicKey(), 20n); chain.addParty(B.publicKey(), 20n); chain.addParty(C.publicKey(), 20n);
  chain.addObligation({ id: id(1 + off), debtor: A.publicKey(), creditor: B.publicKey(), amount: "100" });
  chain.addObligation({ id: id(2 + off), debtor: B.publicKey(), creditor: C.publicKey(), amount: "100" });
  chain.addObligation({ id: id(3 + off), debtor: C.publicKey(), creditor: A.publicKey(), amount: "100" });
  const owner = new Client(A);
  await owner.login();
  const o = await owner.req("POST", "/v1/orgs", { name: "Acme AP" });
  expect(o.status).toBe(201);
  return { A, B, C, owner, off, org: o.json.id as string };
}
async function toReady(s: Awaited<ReturnType<typeof scenario>>) {
  const snap = await s.owner.req("POST", `/v1/orgs/${s.org}/snapshots`, { obligation_ids: [id(1 + s.off), id(2 + s.off), id(3 + s.off)] });
  expect(snap.status, JSON.stringify(snap.json)).toBe(201);
  const prop = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals`, { snapshot_id: snap.json.id });
  expect(prop.status, JSON.stringify(prop.json)).toBe(201);
  expect(prop.json).toMatchObject({ status: "VERIFIED", planned: true, gross_discharge: "300", cash_moved: "0" });
  const pid = prop.json.id as string;
  const pa = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/prepare-auth`, {});
  expect(pa.status, JSON.stringify(pa.json)).toBe(200);
  for (const r of pa.json.requests) {
    const kp = [s.A, s.B, s.C].find((k) => k.publicKey() === r.address)!;
    const sig = kp.sign(Buffer.from(r.payload_sha256, "hex"));
    const ap = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/approvals`, { address: r.address, entry_xdr: r.entry_xdr, valid_until: r.valid_until, signature_b64: b64(sig) });
    expect(ap.status, JSON.stringify(ap.json)).toBe(200);
  }
  return { pid, pa: pa.json };
}

beforeEach(async () => {
  chain = new FakeChain(); setChainOverride(chain);
  for (const t of ["approvals", "execution_attempts", "proposals", "snapshots", "obligation_meta", "idempotency_keys", "audit_log", "proposal_shares", "network_orgs", "networks", "invitations", "members", "orgs", "sessions", "challenges", "chain_receipts", "chain_obligations", "chain_events", "indexer_cursor", "reconcile_discrepancies", "job_leases", "rate_limits", "relayer_state", "pending_projection", "scheduler_cursors"]) await E.DB.prepare(`DELETE FROM ${t}`).run();
});

describe("wallet session", () => {
  it("signs in with a SEP-53 challenge; nonce is single-use; CSRF is required for mutations", async () => {
    const c = new Client(Keypair.random());
    const { ch } = await c.login();
    expect(ch.message).toContain("authorises no transaction");
    const who = await c.req("GET", "/v1/session");
    expect(who.json).toMatchObject({ authenticated: true, address: c.address });
    // replaying the same signed challenge fails
    const sig = c.kp.sign(Buffer.from(await crypto.subtle.digest("SHA-256", enc("Stellar Signed Message:\n" + ch.message))));
    const replay = await new Client(c.kp).req("POST", "/v1/session/verify", { address: c.address, nonce: ch.nonce, signature_b64: b64(sig) });
    expect(replay.status).toBe(401);
    // missing CSRF token on a cookie-authenticated mutation
    const noCsrf = await (exports as any).default.fetch(new Request("http://x/v1/orgs", { method: "POST", headers: { cookie: c.cookie, "content-type": "application/json", "idempotency-key": "abcdefgh1" }, body: JSON.stringify({ name: "x" }) }));
    expect(noCsrf.status).toBe(403);
    // cross-origin mutation
    const evil = await c.req("POST", "/v1/orgs", { name: "x" }, { origin: "https://evil.example" });
    expect(evil.status).toBe(403);
  });
  it("rotates the CSRF token for a recovered session; the old token stops working", async () => {
    const c = new Client(Keypair.random());
    await c.login();
    const old = c.csrf;
    const r = await c.req("POST", "/v1/session/csrf", {}, { origin: ORIGIN });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.csrf_token).toBeTruthy();
    expect(r.json.csrf_token).not.toBe(old);
    // old token is now rejected
    const stale = await c.req("POST", "/v1/orgs", { name: "stale" });
    expect(stale.status).toBe(403);
    c.csrf = r.json.csrf_token;
    const ok = await c.req("POST", "/v1/orgs", { name: "fresh org" });
    expect(ok.status, JSON.stringify(ok.json)).toBeLessThan(300);
    // cross-origin refresh is refused
    const evil = await c.req("POST", "/v1/session/csrf", {}, { origin: "https://evil.example" });
    expect(evil.status).toBe(403);
  });
  it("rejects a signature by another key, and a challenge for a different address", async () => {
    const victim = new Client(Keypair.random());
    const ch = await victim.req("POST", "/v1/session/challenge", { address: victim.address });
    const attacker = Keypair.random();
    const sig = attacker.sign(Buffer.from(await crypto.subtle.digest("SHA-256", enc("Stellar Signed Message:\n" + ch.json.message))));
    expect((await victim.req("POST", "/v1/session/verify", { address: victim.address, nonce: ch.json.nonce, signature_b64: b64(sig) })).status).toBe(401);
    expect((await victim.req("POST", "/v1/session/verify", { address: attacker.publicKey(), nonce: ch.json.nonce, signature_b64: b64(sig) })).status).toBe(401);
  });
  it("private routes require a session", async () => {
    const c = new Client(Keypair.random());
    expect((await c.req("GET", "/v1/orgs/org_x/proposals")).status).toBe(401);
  });
});

describe("public solve / verify", () => {
  it("solves and independently verifies a snapshot; rejects oversize and malformed input", async () => {
    const c = new Client(Keypair.random());
    const snap = { network: "n", contract_id: "C", token_id: "T", ledger: 1, objective_version: 1,
      parties: ["P0", "P1", "P2"].map((address) => ({ address, balance: "0", reserve: "0", max_debit: "0", min_receipt: "0", policy_version: 1 })),
      edges: [["a", "P0", "P1"], ["b", "P1", "P2"], ["c", "P2", "P0"]].map(([i, d, cr]) => ({ id: i, debtor: d, creditor: cr, amount: "10", version: 1, weight: 1, partial_allowed: true })) };
    const r = await c.req("POST", "/v1/solve", { snapshot: snap });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.result.status).toBe("OPTIMAL");
    expect(r.json.verdict.verified).toBe(true);
    expect(r.json.result.D).toBe("30");
    const v = await c.req("POST", "/v1/verify", { kind: "certificate", snapshot: snap, result: r.json.result });
    expect(v.json.verdict.verified).toBe(true);
    // a tampered certificate is rejected
    const bad = structuredClone(r.json.result); bad.D = "31";
    expect((await c.req("POST", "/v1/verify", { kind: "certificate", snapshot: snap, result: bad })).json.verdict.verified).toBe(false);
    expect((await c.req("POST", "/v1/solve", { snapshot: { ...snap, parties: [{ address: "P0", balance: "-1", reserve: "0", max_debit: "0", min_receipt: "0", policy_version: 1 }] } })).status).toBe(400);
    const f = await c.req("POST", "/v1/frontier", { snapshot: snap, party: "P0", caps: ["0", "5", "10"] });
    expect(f.json.points).toHaveLength(3);
  });
});

describe("full settlement flow against a deterministic chain", () => {
  it("snapshot → proposal → prepare-auth → approvals → execute → CONFIRMED only after chain evidence", async () => {
    const s = await scenario();
    const { pid } = await toReady(s);
    const ex = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {});
    expect(ex.status, JSON.stringify(ex.json)).toBe(202);                         // not confirmed: nothing has landed
    expect(ex.json.status).toBe("SUBMITTING");
    const hash = ex.json.tx_hash as string;
    expect(chain.sent).toEqual([hash]);
    let g = await s.owner.req("GET", `/v1/orgs/${s.org}/proposals/${pid}`);
    expect(g.json.proposal.status).toBe("SUBMITTING");
    expect(g.json.proposal.tx_hash).toBeNull();
    chain.land(hash);                                                              // the chain, not D1, makes it true
    g = await s.owner.req("GET", `/v1/orgs/${s.org}/proposals/${pid}`);
    expect(g.json.proposal).toMatchObject({ status: "CONFIRMED", tx_hash: hash });
    expect(g.json.proposal.evidence_ledger).toBeGreaterThan(1000);
    const rc = await s.owner.req("GET", `/v1/receipts/${g.json.proposal.batch_id}`);
    expect(rc.json.receipt.gross_discharge).toBe("300");
    expect(rc.json.tx_hash).toBe(hash);
    // downloadable proof bundle: re-verified here by the standalone offline verifier
    const bd = await s.owner.req("GET", `/v1/orgs/${s.org}/proposals/${pid}/bundle`);
    expect(bd.status).toBe(200);
    const { verifyBundle } = await import("@clearing-confidential/soroban");
    const vb = verifyBundle(bd.json);
    expect(vb.math.checks.filter((c: any) => !c.ok), JSON.stringify(vb.math.checks.filter((c: any) => !c.ok))).toEqual([]);
    // the fake chain has no transaction XDR: the bundle must say so rather than claim execution
    expect(vb.status).toBe("MATHEMATICALLY_VERIFIED"); expect(vb.execution.status).toBe("EVIDENCE_UNAVAILABLE");
    expect(bd.json.format).toBe("clearing-proof-bundle/2");
  });

  it("a receipt that disagrees with the approved plan (snapshot hash, transfers hash, gross discharge) is never confirmed", async () => {
    for (const field of ["snapshot_hash", "transfers_hash", "gross_discharge"] as const) {
      const s = await scenario(); const { pid } = await toReady(s);
      const ex = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {});
      chain.land(ex.json.tx_hash);
      const r: any = chain.receipts.get([...chain.receipts.keys()].at(-1)!);
      // rewind: pretend the chain recorded a different value, then reconcile again from a SUBMITTING state
      await E.DB.prepare("UPDATE proposals SET status='SUBMITTING' WHERE id=?").bind(pid).run();
      await E.DB.prepare("UPDATE execution_attempts SET status='PENDING' WHERE proposal_id=?").bind(pid).run();
      await E.DB.prepare("DELETE FROM chain_receipts").run();
      r[field] = field === "gross_discharge" ? "299" : "ab".repeat(32);
      const out = await reconcileProposal(E, chain, s.org, pid);
      expect(out.status, field).toBe("UNKNOWN");
      expect((await E.DB.prepare("SELECT COUNT(*) c FROM chain_receipts").first()).c).toBe(0);
    }
  });

  it("a successful tx with a matching receipt that is NOT the execution of the plan is never confirmed; unavailable evidence stays in flight", async () => {
    const s = await scenario(); const { pid } = await toReady(s);
    const ex = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {});
    chain.land(ex.json.tx_hash);
    await E.DB.prepare("UPDATE proposals SET status='SUBMITTING' WHERE id=?").bind(pid).run();
    await E.DB.prepare("UPDATE execution_attempts SET status='PENDING' WHERE proposal_id=?").bind(pid).run();
    chain.execBinding = "unavailable";
    expect((await reconcileProposal(E, chain, s.org, pid)).status).toBe("SUBMITTING");
    chain.execBinding = "mismatch";
    expect((await reconcileProposal(E, chain, s.org, pid)).status).toBe("UNKNOWN");
    expect((await E.DB.prepare("SELECT COUNT(*) c FROM reconcile_discrepancies WHERE kind='TX_NOT_THE_PLANNED_SETTLEMENT'").first()).c).toBe(1);
    expect((await E.DB.prepare("SELECT COUNT(*) c FROM chain_receipts").first()).c).toBe(0);
    chain.execBinding = "ok";
  });

  it("a batch settled by a transaction we never recorded is adopted only after the same execution binding; a non-bound one stays UNKNOWN", async () => {
    for (const mode of ["ok", "mismatch"] as const) {
      const s = await scenario(); const { pid } = await toReady(s);
      const row = await E.DB.prepare("SELECT plan_json FROM proposals WHERE id=?").bind(pid).first();
      const ext = "ee".repeat(32);                                        // someone else's submission of the signed plan
      chain.txs.set(ext, { plan: planFromJson(JSON.parse(row.plan_json)), landed: false, failed: false }); chain.land(ext);
      await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 20000);           // the indexer sees batch_settled for that tx
      chain.execBinding = mode;
      const out = await resolveInFlight(E, chain, 20001);
      const g = await s.owner.req("GET", `/v1/orgs/${s.org}/proposals/${pid}`);
      if (mode === "ok") { expect(out[pid]).toBe("CONFIRMED"); expect(g.json.proposal).toMatchObject({ status: "CONFIRMED", tx_hash: ext }); }
      else { expect(out[pid]).toBe("UNKNOWN"); expect(g.json.proposal.status).not.toBe("CONFIRMED"); }
      chain.execBinding = "ok";
    }
  });

  it("a successful tx WITHOUT a matching on-chain receipt is never confirmed (forged/inconsistent evidence)", async () => {
    const s = await scenario(); const { pid } = await toReady(s);
    const ex = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {});
    chain.land(ex.json.tx_hash, { skipReceipt: true });
    const g = await s.owner.req("GET", `/v1/orgs/${s.org}/proposals/${pid}`);
    expect(g.json.proposal.status).toBe("UNKNOWN");
    expect((await E.DB.prepare("SELECT COUNT(*) c FROM reconcile_discrepancies WHERE kind='TX_SUCCESS_WITHOUT_MATCHING_RECEIPT'").first()).c).toBe(1);
    expect((await E.DB.prepare("SELECT COUNT(*) c FROM chain_receipts").first()).c).toBe(0);
  });

  it("execute is idempotent and single-flight: replays and concurrent requests submit exactly one transaction", async () => {
    const s = await scenario(); const { pid } = await toReady(s);
    const key = "same-key-0001";
    const a = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {}, { "idempotency-key": key });
    const b = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {}, { "idempotency-key": key });
    expect(b.headers.get("idempotent-replay")).toBe("true");
    expect(b.json).toEqual(a.json);
    // a different key while the first attempt is in flight must not send a second transaction
    const c2 = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {}, { "idempotency-key": "other-key-0002" });
    expect(c2.status).toBe(202);
    expect(chain.sent).toHaveLength(1);
  });

  it("parallel execute with different keys: one wins, the rest are told it is in flight", async () => {
    const s = await scenario(); const { pid } = await toReady(s);
    const rs = await Promise.all(["k-par-0001", "k-par-0002", "k-par-0003"].map((k) => s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {}, { "idempotency-key": k })));
    expect(chain.sent).toHaveLength(1);
    expect(rs.every((r) => r.status === 202)).toBe(true);
    expect((await E.DB.prepare("SELECT COUNT(*) c FROM execution_attempts").first()).c).toBe(1);
  });

  it("relayer sequence coordination: concurrent executes of different proposals never reuse a sequence number", async () => {
    const s1 = await scenario(), s2 = await scenario(10);
    const p1 = await toReady(s1), p2 = await toReady(s2);
    chain.seqCollisions = 0;
    const rs = await Promise.all([
      s1.owner.req("POST", `/v1/orgs/${s1.org}/proposals/${p1.pid}/execute`, {}, { "idempotency-key": "k-seq-0001" }),
      s2.owner.req("POST", `/v1/orgs/${s2.org}/proposals/${p2.pid}/execute`, {}, { "idempotency-key": "k-seq-0002" }),
    ]);
    expect(rs.map((r) => r.status), JSON.stringify(rs.map((r) => r.json))).toEqual([202, 202]);
    expect(chain.seqCollisions).toBe(0);
    const seqs = [...chain.seqOf.values()].slice(-2);
    expect(new Set(seqs).size).toBe(2);
  });

  it("an unreachable network after write-ahead leaves SUBMISSION_UNKNOWN, resolved by hash once the tx lands", async () => {
    const s = await scenario(); const { pid } = await toReady(s);
    chain.sendBehaviour = "throw";
    const ex = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {});
    expect(ex.json.status).toBe("SUBMISSION_UNKNOWN");
    const att = await E.DB.prepare("SELECT tx_hash, status FROM execution_attempts").first();
    expect(att.tx_hash).toBe(ex.json.tx_hash);                                    // hash was durable BEFORE the send
    chain.land(ex.json.tx_hash);                                                   // it had actually reached the network
    const r = await reconcileProposal(E, chain, s.org, pid);
    expect(r.status).toBe("CONFIRMED");
  });

  it("a failed transaction returns the proposal to READY for a safe retry; a rejected send does too", async () => {
    const s = await scenario(); const { pid } = await toReady(s);
    const ex = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {});
    chain.fail(ex.json.tx_hash);
    const g = await s.owner.req("GET", `/v1/orgs/${s.org}/proposals/${pid}`);
    expect(g.json.proposal.status).toBe("READY");
    chain.sendBehaviour = "error";
    const e2 = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {});
    expect(e2.status).toBe(422);
    expect((await s.owner.req("GET", `/v1/orgs/${s.org}/proposals/${pid}`)).json.proposal.status).toBe("READY");
  });

  it("missing approval blocks execution (APPROVAL_MISSING) and nothing is submitted", async () => {
    const s = await scenario();
    const snap = await s.owner.req("POST", `/v1/orgs/${s.org}/snapshots`, { obligation_ids: [id(1), id(2), id(3)] });
    const prop = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals`, { snapshot_id: snap.json.id });
    const pa = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${prop.json.id}/prepare-auth`, {});
    const r = pa.json.requests[0];
    const sig = [s.A, s.B, s.C].find((k) => k.publicKey() === r.address)!.sign(Buffer.from(r.payload_sha256, "hex"));
    await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${prop.json.id}/approvals`, { address: r.address, entry_xdr: r.entry_xdr, valid_until: r.valid_until, signature_b64: b64(sig) });
    const g = await s.owner.req("GET", `/v1/orgs/${s.org}/proposals/${prop.json.id}`);
    expect(g.json.proposal.status).toBe("COLLECTING_APPROVALS");
    const ex = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${prop.json.id}/execute`, {});
    expect(ex.status).toBe(409);                                                   // not READY
    expect(chain.sent).toHaveLength(0);
  });

  it("rejects forged approvals: wrong key, wrong plan, non-participant", async () => {
    const s = await scenario();
    const snap = await s.owner.req("POST", `/v1/orgs/${s.org}/snapshots`, { obligation_ids: [id(1), id(2), id(3)] });
    const prop = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals`, { snapshot_id: snap.json.id });
    const pa = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${prop.json.id}/prepare-auth`, {});
    const r = pa.json.requests[0];
    const url = `/v1/orgs/${s.org}/proposals/${prop.json.id}/approvals`;
    const wrongKey = Keypair.random().sign(Buffer.from(r.payload_sha256, "hex"));
    expect((await s.owner.req("POST", url, { address: r.address, entry_xdr: r.entry_xdr, valid_until: r.valid_until, signature_b64: b64(wrongKey) })).status).toBe(422);
    const right = [s.A, s.B, s.C].find((k) => k.publicKey() === r.address)!.sign(Buffer.from(r.payload_sha256, "hex"));
    const otherPlan = JSON.stringify({ ...JSON.parse(r.entry_xdr), batch: "f".repeat(64) });
    expect((await s.owner.req("POST", url, { address: r.address, entry_xdr: otherPlan, valid_until: r.valid_until, signature_b64: b64(right) })).status).toBe(422);
    const outsider = Keypair.random();
    expect((await s.owner.req("POST", url, { address: outsider.publicKey(), entry_xdr: r.entry_xdr, valid_until: r.valid_until, signature_b64: b64(right) })).status).toBe(400);
    expect((await E.DB.prepare("SELECT COUNT(*) c FROM approvals").first()).c).toBe(0);
  });

  it("stored approvals are encrypted and bound to (org, proposal, address)", async () => {
    const s = await scenario(); const { pid } = await toReady(s);
    const rows = (await E.DB.prepare("SELECT address, auth_entry_enc FROM approvals").all()).results as any[];
    expect(rows).toHaveLength(3);
    for (const r of rows) { expect(r.auth_entry_enc.startsWith("v1.")).toBe(true); expect(r.auth_entry_enc).not.toContain("signed:"); }
    const { open } = await import("../src/crypto");
    await expect(open(E.AUTH_ENC_KEY, `${s.org}|${pid}|${rows[1].address}`, rows[0].auth_entry_enc)).rejects.toThrow();   // wrong AAD
    expect(await open(E.AUTH_ENC_KEY, `${s.org}|${pid}|${rows[0].address}`, rows[0].auth_entry_enc)).toContain("signed:");
  });
});

describe("tenant isolation over HTTP", () => {
  it("another org's member (and a non-member) cannot read or act on a proposal; response does not reveal existence", async () => {
    const s = await scenario(); const { pid } = await toReady(s);
    const other = new Client(Keypair.random()); await other.login();
    const o2 = await other.req("POST", "/v1/orgs", { name: "Rival" });
    for (const [m, p, b] of [["GET", `/v1/orgs/${s.org}/proposals/${pid}`, undefined], ["POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {}], ["GET", `/v1/orgs/${s.org}/proposals`, undefined], ["POST", `/v1/orgs/${s.org}/snapshots`, { obligation_ids: [id(1)] }]] as const) {
      const r = await other.req(m, p, b);
      expect(r.status, `${m} ${p}`).toBe(404);
    }
    // own org id with the other org's proposal id
    expect((await other.req("GET", `/v1/orgs/${o2.json.id}/proposals/${pid}`)).status).toBe(404);
  });
  it("roles: a reviewer can read but not create snapshots or execute", async () => {
    const s = await scenario();
    const rev = new Client(Keypair.random()); await rev.login();
    expect((await s.owner.req("POST", `/v1/orgs/${s.org}/members`, { address: rev.address, role: "reviewer" })).status).toBe(200);
    expect((await rev.req("GET", `/v1/orgs/${s.org}/proposals`)).status).toBe(200);
    expect((await rev.req("POST", `/v1/orgs/${s.org}/snapshots`, { obligation_ids: [id(1)] })).status).toBe(403);
  });
  it("financial entities: only owners add or revoke; only the entity's own wallet can consent; non-members learn nothing", async () => {
    const s = await scenario();
    const rev = new Client(Keypair.random()); await rev.login();
    expect((await s.owner.req("POST", `/v1/orgs/${s.org}/members`, { address: rev.address, role: "reviewer" })).status).toBe(200);
    const outsider = new Client(Keypair.random()); await outsider.login();
    const entity = new Client(Keypair.random()); await entity.login();
    const bystander = new Client(Keypair.random()); await bystander.login();
    // a non-member cannot list, add or revoke, and gets 404 (existence is not revealed)
    expect((await outsider.req("GET", `/v1/orgs/${s.org}/entities`)).status).toBe(404);
    expect((await outsider.req("POST", `/v1/orgs/${s.org}/entities`, { address: entity.address, label: "Treasury" })).status).toBe(404);
    // a reviewer can read but never add
    expect((await rev.req("GET", `/v1/orgs/${s.org}/entities`)).status).toBe(200);
    expect((await rev.req("POST", `/v1/orgs/${s.org}/entities`, { address: entity.address, label: "Treasury" })).status).toBe(403);
    // an owner requests; the entity stays pending and is not active
    const add = await s.owner.req("POST", `/v1/orgs/${s.org}/entities`, { address: entity.address, label: "Treasury" });
    expect(add.status, JSON.stringify(add.json)).toBe(201);
    expect(add.json.status).toBe("pending");
    // nobody but the entity's own session can consent: the owner, a bystander and a reviewer have no pending request
    for (const who of [s.owner, bystander, rev]) expect((await who.req("POST", `/v1/orgs/${s.org}/entities/me/accept`, {})).status).toBe(404);
    const listed = (await s.owner.req("GET", `/v1/orgs/${s.org}/entities`)).json.entities.find((e: any) => e.address === entity.address);
    expect(listed.status).toBe("pending");
    expect((await entity.req("GET", "/v1/me/entity-requests")).json.requests.length).toBe(1);
    expect((await bystander.req("GET", "/v1/me/entity-requests")).json.requests.length).toBe(0);
    // consent is single-use
    expect((await entity.req("POST", `/v1/orgs/${s.org}/entities/me/accept`, {})).status).toBe(200);
    expect((await entity.req("POST", `/v1/orgs/${s.org}/entities/me/accept`, {})).status).toBe(404);
    expect((await s.owner.req("GET", `/v1/orgs/${s.org}/entities`)).json.entities.find((e: any) => e.address === entity.address).status).toBe("active");
    // being an entity grants no membership: the wallet still cannot read the org's data
    expect((await entity.req("GET", `/v1/orgs/${s.org}/proposals`)).status).toBe(404);
    // revoking needs an owner
    expect((await rev.req("DELETE", `/v1/orgs/${s.org}/entities/${entity.address}`)).status).toBe(403);
    expect((await outsider.req("DELETE", `/v1/orgs/${s.org}/entities/${entity.address}`)).status).toBe(404);
    expect((await s.owner.req("DELETE", `/v1/orgs/${s.org}/entities/${entity.address}`)).status).toBe(200);
    expect((await s.owner.req("GET", `/v1/orgs/${s.org}/entities`)).json.entities.find((e: any) => e.address === entity.address).status).toBe("revoked");
  });
});

describe("mutual (joint) actions: access control", () => {
  it("only the two parties can start, list or sign; a signature is accepted only for your own address, with a valid authorisation", async () => {
    const A = new Client(Keypair.random()), B = new Client(Keypair.random()), X = new Client(Keypair.random());
    for (const c of [A, B, X]) await c.login();
    chain.addObligation({ id: id(61), debtor: A.address, creditor: B.address, amount: "100" });
    // a non-party cannot start an action, and sees nothing
    expect((await X.req("POST", "/v1/joint-actions", { kind: "cancel", obligation_id: id(61) })).status).toBe(403);
    // a party can; the other party starting the same action is routed to the same open action
    const a = await A.req("POST", "/v1/joint-actions", { kind: "cancel", obligation_id: id(61) });
    expect(a.status, JSON.stringify(a.json)).toBe(201);
    const b = await B.req("POST", "/v1/joint-actions", { kind: "cancel", obligation_id: id(61) });
    expect(b.json.id).toBe(a.json.id);
    // a party receives only their own authorisation request
    expect(a.json.my_request.address).toBe(A.address);
    expect(b.json.my_request.address).toBe(B.address);
    // non-parties cannot enumerate or sign
    expect((await X.req("GET", "/v1/me/joint-actions")).json.actions).toEqual([]);
    expect((await X.req("GET", `/v1/obligations/${id(61)}/joint-actions`)).json.actions).toEqual([]);
    const sigBody = (c: Client, req: any, kp: Keypair) => ({ address: c.address, entry_xdr: req.entry_xdr, valid_until: req.valid_until, signature_b64: b64(kp.sign(Buffer.from(req.payload_sha256, "hex"))) });
    expect((await X.req("POST", `/v1/joint-actions/${a.json.id}/signatures`, sigBody(X, a.json.my_request, X.kp))).status).toBe(404);
    // B cannot submit A's authorisation, nor sign for A's address
    expect((await B.req("POST", `/v1/joint-actions/${a.json.id}/signatures`, { ...sigBody(A, a.json.my_request, A.kp) })).status).toBe(403);
    // a signature by the wrong key is rejected and records nothing
    const bad = await A.req("POST", `/v1/joint-actions/${a.json.id}/signatures`, sigBody(A, a.json.my_request, X.kp));
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect((await A.req("GET", `/v1/obligations/${id(61)}/joint-actions`)).json.actions[0].status).toBe("COLLECTING");
    // an obligation that is not in a state that allows the action cannot start one
    chain.addObligation({ id: id(62), debtor: A.address, creditor: B.address, amount: "10", state: "Settled" as any });
    expect((await A.req("POST", "/v1/joint-actions", { kind: "cancel", obligation_id: id(62) })).status).toBe(409);
    // unknown obligations are not found on chain
    expect((await A.req("POST", "/v1/joint-actions", { kind: "cancel", obligation_id: id(63) })).status).toBe(404);
  });
});

describe("network membership: who may invite, remove and leave", () => {
  it("only the creating organisation's owner invites or removes; members can leave; outsiders and reviewers cannot; removal is immediate", async () => {
    const s = await scenario();
    const b = new Client(Keypair.random()); await b.login(); const org2 = (await b.req("POST", "/v1/orgs", { name: "Member org" })).json.id as string;
    const c3 = new Client(Keypair.random()); await c3.login(); const org3 = (await c3.req("POST", "/v1/orgs", { name: "Third org" })).json.id as string;
    const rev = new Client(Keypair.random()); await rev.login();
    expect((await s.owner.req("POST", `/v1/orgs/${s.org}/members`, { address: rev.address, role: "reviewer" })).status).toBe(200);
    const net = (await s.owner.req("POST", `/v1/orgs/${s.org}/networks`, { name: "Access test" })).json.id as string;
    // a reviewer of the creating org cannot invite; an outsider cannot invite using someone else's org id
    expect((await rev.req("POST", `/v1/orgs/${s.org}/networks/${net}/invite`, { org_id: org2 })).status).toBe(403);
    expect((await c3.req("POST", `/v1/orgs/${s.org}/networks/${net}/invite`, { org_id: org2 })).status).toBe(404);
    // an organisation outside the network cannot invite into it
    expect((await c3.req("POST", `/v1/orgs/${org3}/networks/${net}/invite`, { org_id: org2 })).status).toBe(404);
    for (const [cl, o] of [[b, org2]] as const) { expect((await s.owner.req("POST", `/v1/orgs/${s.org}/networks/${net}/invite`, { org_id: o })).status).toBe(201); expect((await cl.req("POST", `/v1/orgs/${o}/networks/${net}/join`, {})).status).toBe(200); }
    // a plain member cannot remove another member or the creator; a stranger cannot remove anyone
    expect((await b.req("POST", `/v1/orgs/${org2}/networks/${net}/remove`, { org_id: s.org })).status).toBe(403);
    expect((await c3.req("POST", `/v1/orgs/${org3}/networks/${net}/remove`, { org_id: org2 })).status).toBe(403);
    // the creating org cannot remove itself
    expect((await s.owner.req("POST", `/v1/orgs/${s.org}/networks/${net}/remove`, { org_id: s.org })).status).toBe(400);
    // the creator removes the member; the member is out immediately and its view of the network is gone
    expect((await s.owner.req("POST", `/v1/orgs/${s.org}/networks/${net}/remove`, { org_id: org2 })).status).toBe(200);
    expect((await b.req("GET", `/v1/orgs/${org2}/networks`)).json.networks).toEqual([]);
    expect((await b.req("GET", `/v1/networks/${net}/obligations`)).status).toBeGreaterThanOrEqual(400);
    // a removed org cannot re-join without a new invitation, and cannot leave what it is not in
    expect((await b.req("POST", `/v1/orgs/${org2}/networks/${net}/join`, {})).status).toBe(404);
    expect((await b.req("POST", `/v1/orgs/${org2}/networks/${net}/leave`, {})).status).toBe(404);
    // re-invited, the member may leave on its own
    expect((await s.owner.req("POST", `/v1/orgs/${s.org}/networks/${net}/invite`, { org_id: org2 })).status).toBe(201);
    expect((await b.req("POST", `/v1/orgs/${org2}/networks/${net}/join`, {})).status).toBe(200);
    expect((await b.req("POST", `/v1/orgs/${org2}/networks/${net}/leave`, {})).status).toBe(200);
    expect((await b.req("GET", `/v1/orgs/${org2}/networks`)).json.networks).toEqual([]);
  });
});

describe("idempotency-key protocol", () => {
  it("mutations require a key; same key + different body is refused", async () => {
    const c = new Client(Keypair.random()); await c.login();
    const r0 = await (exports as any).default.fetch(new Request("http://x/v1/orgs", { method: "POST", headers: { cookie: c.cookie, "x-csrf-token": c.csrf, "content-type": "application/json" }, body: JSON.stringify({ name: "x" }) }));
    expect(r0.status).toBe(400);
    const a = await c.req("POST", "/v1/orgs", { name: "One" }, { "idempotency-key": "same-key-aaaa" });
    const b = await c.req("POST", "/v1/orgs", { name: "One" }, { "idempotency-key": "same-key-aaaa" });
    expect(b.json.id).toBe(a.json.id);
    const m = await c.req("POST", "/v1/orgs", { name: "Two" }, { "idempotency-key": "same-key-aaaa" });
    expect(m.status).toBe(422);
    expect((await E.DB.prepare("SELECT COUNT(*) c FROM orgs").first()).c).toBe(1);
  });
});

describe("bootstrap idempotency is scoped to the actor; last owner is protected", () => {
  it("two different users using the same key create separate orgs and never replay each other", async () => {
    const a = new Client(Keypair.random()); await a.login();
    const b = new Client(Keypair.random()); await b.login();
    const ra = await a.req("POST", "/v1/orgs", { name: "A Co" }, { "idempotency-key": "shared-key-0001" });
    const rb = await b.req("POST", "/v1/orgs", { name: "A Co" }, { "idempotency-key": "shared-key-0001" });
    expect(rb.status).toBe(201);
    expect(rb.json.id).not.toBe(ra.json.id);
  });
  it("cannot demote or remove the last owner, but can once a second owner exists", async () => {
    const o = new Client(Keypair.random()); await o.login();
    const created = await o.req("POST", "/v1/orgs", { name: "Solo" });
    const org = created.json.id;
    expect((await o.req("POST", `/v1/orgs/${org}/members`, { address: o.address, role: "reviewer" })).status).toBe(409);
    expect((await o.req("DELETE", `/v1/orgs/${org}/members/${o.address}`)).status).toBe(409);
    const second = new Client(Keypair.random()); await second.login();
    expect((await o.req("POST", `/v1/orgs/${org}/members`, { address: second.address, role: "owner" })).status).toBe(200);
    expect((await o.req("DELETE", `/v1/orgs/${org}/members/${o.address}`)).status).toBe(200);
    expect((await second.req("DELETE", `/v1/orgs/${org}/members/${second.address}`)).status).toBe(409);
  });
});

describe("last-owner protection under concurrency", () => {
  it("two owners demoting/removing each other at the same time can never leave the org ownerless", async () => {
    for (let round = 0; round < 6; round++) {
      const a = new Client(Keypair.random()); await a.login();
      const b = new Client(Keypair.random()); await b.login();
      const org = (await a.req("POST", "/v1/orgs", { name: "Race" + round })).json.id;
      expect((await a.req("POST", `/v1/orgs/${org}/members`, { address: b.address, role: "owner" })).status).toBe(200);
      const ops = round % 2 === 0
        ? [a.req("DELETE", `/v1/orgs/${org}/members/${b.address}`), b.req("DELETE", `/v1/orgs/${org}/members/${a.address}`)]
        : [a.req("POST", `/v1/orgs/${org}/members`, { address: b.address, role: "reviewer" }), b.req("POST", `/v1/orgs/${org}/members`, { address: a.address, role: "reviewer" })];
      const res = await Promise.all(ops);
      const owners = (await E.DB.prepare("SELECT COUNT(*) c FROM members WHERE org_id = ? AND role = 'owner'").bind(org).first()).c;
      expect(owners, `round ${round}: statuses ${res.map((r) => r.status)}`).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("indexer / reconciler", () => {
  it("indexes events idempotently, re-reads state from chain, and holds a lease", async () => {
    const s = await scenario(); const { pid } = await toReady(s);
    const ex = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {});
    chain.land(ex.json.tx_hash);
    const r1 = await indexOnce(E, chain, E.CLEARING_CONTRACT_ID);
    const r2 = await indexOnce(E, chain, E.CLEARING_CONTRACT_ID);
    expect(r1.events).toBe(4); expect(r2.events).toBeGreaterThanOrEqual(0);
    expect((await E.DB.prepare("SELECT COUNT(*) c FROM chain_events").first()).c).toBe(4);
    const o = await E.DB.prepare("SELECT remaining, state, version FROM chain_obligations WHERE id = ?").bind(id(1)).first();
    expect(o).toMatchObject({ remaining: "0", state: "Settled", version: 3 });
    const held = await withLease(E, "x", 60, 1000, async () => withLease(E, "x", 60, 1001, async () => "inner"));
    expect(held).toBe("LEASE_HELD");
  });
});

describe("indexer across a quiet period longer than the RPC scan window", () => {
  it("follows the cursor the RPC returns for an empty scanned range and then ingests later events (production regression)", async () => {
    const s = await scenario(); const { pid } = await toReady(s);
    const ex = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {});
    chain.land(ex.json.tx_hash);
    await indexOnce(E, chain, E.CLEARING_CONTRACT_ID);                 // cursor now sits at the last stored event
    const before = (await E.DB.prepare("SELECT COUNT(*) c FROM chain_events").first()).c;
    const last = chain.events[chain.events.length - 1]!;
    chain.scanWindow = 1000;                                            // the RPC scans 1000 ledgers per call
    chain.ledger = last.ledger + 3500;                                  // a long quiet period, then a new event
    chain.events.push({ ...last, id: "late-event-1", ledger: chain.ledger - 10, topic: "registered", payload: { id: "ab".repeat(32), amount: "1" } } as any);
    await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 30000); // bounded scanning persists its cursor after two empty RPC windows
    const r = await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 30001);
    expect(r.events).toBe(1);
    expect((await E.DB.prepare("SELECT COUNT(*) c FROM chain_events").first()).c).toBe(before + 1);
    chain.scanWindow = null;
  });
});

describe("D1 reconstruction", () => {
  it("wiping every chain projection and re-indexing from the start of the event stream rebuilds identical state", async () => {
    const s = await scenario(); const { pid } = await toReady(s);
    const ex = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {});
    chain.land(ex.json.tx_hash);
    await indexOnce(E, chain, E.CLEARING_CONTRACT_ID);
    const snap = async () => ({
      obl: (await E.DB.prepare("SELECT id, version, remaining, state, debtor, creditor FROM chain_obligations ORDER BY id").all()).results,
      pol: (await E.DB.prepare("SELECT owner, version, max_debit, min_balance, enabled FROM chain_policies ORDER BY owner").all()).results,
      rec: (await E.DB.prepare("SELECT batch_id, gross_discharge, cash_moved FROM chain_receipts ORDER BY batch_id").all()).results,
      ev: (await E.DB.prepare("SELECT event_id FROM chain_events ORDER BY event_id").all()).results,
    });
    const before = await snap();
    expect(before.obl.length).toBeGreaterThan(0);
    for (const t of ["chain_events", "chain_obligations", "chain_policies", "chain_receipts", "indexer_cursor"]) await E.DB.prepare(`DELETE FROM ${t}`).run();
    expect((await snap()).obl).toHaveLength(0);
    await indexOnce(E, chain, E.CLEARING_CONTRACT_ID);
    expect(await snap()).toEqual(before);
  });
});

describe("event indexing cursor semantics", () => {
  const mkEvents = (n: number, ledger: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `${String(ledger).padStart(10, "0")}-${String(from + i + 1).padStart(6, "0")}`, ledger, tx_hash: "ab".repeat(32), topic: "noop", payload: {} }));
  const count = async () => (await E.DB.prepare("SELECT COUNT(*) c FROM chain_events").first()).c;
  const wipe = async () => { for (const t of ["chain_events", "indexer_cursor", "reconcile_discrepancies"]) await E.DB.prepare(`DELETE FROM ${t}`).run(); chain.events = []; chain.oldest = 1; chain.eventsFailing = false; };
  it("more events than one page inside a single ledger are all indexed (no stuck ledger cursor)", async () => {
    await wipe(); chain.events = mkEvents(7, 2000); chain.ledger = 2001;
    const r = await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 5000, 3, 10);
    expect(r.events).toBe(7); expect(await count()).toBe(7);
    // new events in the same ledger, later in the stream, are picked up from the exact cursor
    chain.events = [...chain.events, ...mkEvents(2, 2000, 7)];
    expect((await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 5001, 3, 10)).events).toBe(2);
    expect(await count()).toBe(9);
  });
  it("an interrupted run resumes without skipping or duplicating events", async () => {
    await wipe(); chain.events = mkEvents(6, 3000); chain.ledger = 3001;
    await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 6000, 2, 1); // only one page of two events, then stop
    expect(await count()).toBe(2);
    await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 6001, 2, 10);
    expect(await count()).toBe(6);
    await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 6002, 2, 10);
    expect(await count()).toBe(6);
  });
  it("RPC outage leaves the cursor untouched; a lost cursor raises a gap that is never cleared automatically", async () => {
    await wipe(); chain.events = mkEvents(3, 4000); chain.ledger = 4001;
    await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 7000);
    const before = await E.DB.prepare("SELECT last_event_id FROM indexer_cursor").first();
    chain.eventsFailing = true; await expect(indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 7001)).rejects.toThrow(); chain.eventsFailing = false;
    expect((await E.DB.prepare("SELECT last_event_id FROM indexer_cursor").first()).last_event_id).toBe(before.last_event_id);
    // retention window passes the stored cursor: events before the new oldest are unrecoverable
    chain.events = mkEvents(2, 9000); chain.oldest = 8000; chain.ledger = 9001;
    const g = await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 7002);
    expect(g.gap).toBe(true);
    expect((await E.DB.prepare("SELECT COUNT(*) c FROM reconcile_discrepancies WHERE kind = 'EVENT_GAP'").first()).c).toBeGreaterThan(0);
    const again = await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 7003);
    expect(again.gap).toBe(true); // sticky
    expect((await E.DB.prepare("SELECT gap_detected g FROM indexer_cursor").first()).g).toBe(1);
  });
});

describe("crash-consistent projection (durable pending queue)", () => {
  const oid = (n: number) => (n + 5000).toString(16).padStart(64, "0");
  const ev = (n: number, ledger: number) => ({ id: `${String(ledger).padStart(10, "0")}-${String(n).padStart(6, "0")}`, ledger, tx_hash: "cd".repeat(32), topic: "registered", payload: { id: oid(n) } });
  const reset = async () => { for (const t of ["chain_events", "indexer_cursor", "reconcile_discrepancies", "chain_obligations", "pending_projection"]) await E.DB.prepare(`DELETE FROM ${t}`).run(); chain.events = []; chain.oldest = 1; chain.eventsFailing = false; chain.obligations.clear(); };
  const objs = async () => (await E.DB.prepare("SELECT id FROM chain_obligations ORDER BY id").all()).results.map((r: any) => r.id);
  const pend = async () => (await E.DB.prepare("SELECT COUNT(*) c FROM pending_projection").first()).c;
  const seed = (n: number) => { for (let i = 1; i <= n; i++) chain.addObligation({ id: oid(i), debtor: "GA", creditor: "GB", amount: "10" }); chain.events = Array.from({ length: n }, (_, i) => ev(i + 1, 7000)); chain.ledger = 7001; };

  it("cursor advanced, then the chain read fails: the obligation stays queued and is projected on the next run even though no new events arrive", async () => {
    await reset(); seed(3);
    const orig = chain.getObligation.bind(chain);
    chain.getObligation = async () => { throw new Error("rpc unavailable"); };
    const r1 = await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 9000);
    expect(r1.events).toBe(3); expect(await objs()).toHaveLength(0); expect(await pend()).toBe(3);
    expect((await E.DB.prepare("SELECT last_event_id FROM indexer_cursor").first()).last_event_id).toBe(chain.events[2]!.id);   // cursor DID advance
    chain.getObligation = orig;
    const r2 = await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 9001);
    expect(r2.events).toBe(0); expect(await objs()).toHaveLength(3); expect(await pend()).toBe(0);
  });
  it("a process that dies at EVERY point of a run loses nothing: after each simulated crash a fresh run converges to the full projection", async () => {
    // inject a fatal failure into the Nth D1 write of a run, for every N, then recover with a healthy run
    for (let crashAt = 1; crashAt <= 12; crashAt++) {
      await reset(); seed(4);
      const realBatch = E.DB.batch.bind(E.DB); let n = 0;
      const flaky = { ...E, DB: new Proxy(E.DB, { get: (t: any, k) => k === "batch" ? async (x: any) => { if (++n === crashAt) throw new Error("worker terminated"); return realBatch(x); } : typeof t[k] === "function" ? t[k].bind(t) : t[k] }) } as any;
      await indexOnce(flaky, chain, E.CLEARING_CONTRACT_ID, 9100, 2, 5).catch(() => {});
      await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 9101, 2, 10);
      await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 9102, 2, 10);
      expect(await objs(), `crash at write ${crashAt}`).toHaveLength(4);
      expect(await pend(), `crash at write ${crashAt}`).toBe(0);
      expect((await E.DB.prepare("SELECT COUNT(*) c FROM chain_events").first()).c, `crash at write ${crashAt}`).toBe(4);
    }
  });
  it("a temporary RPC outage is NOT recorded as lost history; only an out-of-range cursor is", async () => {
    await reset(); seed(2);
    await indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 9200);
    chain.eventsFailing = true;
    await expect(indexOnce(E, chain, E.CLEARING_CONTRACT_ID, 9201)).rejects.toThrow();
    chain.eventsFailing = false;
    expect((await E.DB.prepare("SELECT COUNT(*) c FROM reconcile_discrepancies WHERE kind='EVENT_GAP'").first()).c).toBe(0);
    const { isCursorExpiredError } = await import("../src/reconcile");
    for (const m of ["fetch failed", "429 Too Many Requests", "502 Bad Gateway", "request timed out"]) expect(isCursorExpiredError(new Error(m)), m).toBe(false);
    for (const m of ["cursor outside retention window", "startLedger must be within the ledger range: 100 - 200"]) expect(isCursorExpiredError(new Error(m)), m).toBe(true);
  });
});

describe("misc surface", () => {
  it("does not log exception text from unexpected API failures", async () => {
    const secret = "witness-sensitive-provider-detail";
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    setChainOverride({ health: async () => { throw new Error(secret); } } as any);
    try {
      const response = await (exports as any).default.fetch(new Request("http://x/v1/health"));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: { code: "INTERNAL", message: "internal error" } });
      expect(log).toHaveBeenCalledWith(JSON.stringify({ event: "ccc_api_unhandled_error" }));
      expect(log.mock.calls.flat().join(" ")).not.toContain(secret);
    } finally {
      log.mockRestore();
      setChainOverride(chain);
    }
  });

  it("health reports degraded when the RPC is down; unimplemented prepare endpoints say so explicitly", async () => {
    const c = new Client(Keypair.random());
    chain.down = true;
    expect((await c.req("GET", "/v1/health")).json.status).toBe("degraded");
    chain.down = false;
    expect((await c.req("GET", "/v1/health")).json.status).toBe("ok");
    const p = await c.req("POST", "/v1/obligations/prepare", {});
    expect(p.status).toBe(501);
    expect(p.json.error.code).toBe("NOT_IMPLEMENTED");
    expect((await c.req("GET", "/v1/config")).json.capabilities.prepare_wallet_transactions).toBe(false);
  });
});

import { effectiveCap } from "../src/app";
describe("effective cap with cumulative budget", () => {
  it("is the smaller of per-settlement limit and remaining budget", () => {
    expect(effectiveCap({ max_debit: "500", budget_remaining: null })).toBe("500");
    expect(effectiveCap({ max_debit: "500", budget_remaining: "120" })).toBe("120");
    expect(effectiveCap({ max_debit: "100", budget_remaining: "900" })).toBe("100");
    expect(effectiveCap({ max_debit: "100", budget_remaining: "0" })).toBe("0");
  });
});

describe("invitations and the treasury-approver role", () => {
  it("an invitation changes nothing until the invitee accepts with their own session; only the invitee can accept", async () => {
    const o = new Client(Keypair.random()); await o.login();
    const org = (await o.req("POST", "/v1/orgs", { name: "Invite Co" })).json.id;
    const guest = new Client(Keypair.random()); await guest.login();
    const other = new Client(Keypair.random()); await other.login();
    const inv = await o.req("POST", `/v1/orgs/${org}/invitations`, { address: guest.address, role: "treasury_approver" });
    expect(inv.status).toBe(201);
    expect((await o.req("POST", `/v1/orgs/${org}/invitations`, { address: guest.address, role: "reviewer" })).status).toBe(409);
    expect((await guest.req("GET", `/v1/orgs/${org}/members`)).status).toBe(404);          // not a member yet
    expect((await other.req("POST", `/v1/invitations/${inv.json.id}/accept`, {})).status).toBe(404); // not addressed to them
    expect((await guest.req("GET", "/v1/me/invitations")).json.invitations).toHaveLength(1);
    expect((await guest.req("POST", `/v1/invitations/${inv.json.id}/accept`, {})).status).toBe(200);
    expect((await guest.req("POST", `/v1/invitations/${inv.json.id}/accept`, {})).status).toBe(404); // single use
    const members = (await guest.req("GET", `/v1/orgs/${org}/members`)).json.members;
    expect(members.find((m: any) => m.address === guest.address).role).toBe("treasury_approver");
    // a treasury approver is not an owner
    expect((await guest.req("POST", `/v1/orgs/${org}/invitations`, { address: other.address, role: "reviewer" })).status).toBe(403);
    const inv2 = await o.req("POST", `/v1/orgs/${org}/invitations`, { address: other.address, role: "reviewer" });
    expect((await o.req("DELETE", `/v1/orgs/${org}/invitations/${inv2.json.id}`)).status).toBe(200);
    expect((await other.req("POST", `/v1/invitations/${inv2.json.id}/accept`, {})).status).toBe(404);
  });
  it("an accountant can prepare but cannot release (execute) a settlement or approve for other addresses", async () => {
    const s = await scenario();
    const acc = new Client(Keypair.random()); await acc.login();
    await s.owner.req("POST", `/v1/orgs/${s.org}/members`, { address: acc.address, role: "accountant" });
    expect((await acc.req("POST", `/v1/orgs/${s.org}/proposals/prop_x/execute`, {})).status).toBe(403);
    expect((await acc.req("POST", `/v1/orgs/${s.org}/proposals/prop_x/approvals`, { address: s.A.publicKey(), entry_xdr: "x", valid_until: 1, signature_b64: "A".repeat(88) })).status).not.toBe(200);
  });
});

describe("clearing networks, shared rooms and the approval inbox", () => {
  it("participants in another organisation see a shared proposal, get only their own auth request and approve only for themselves", async () => {
    const s = await scenario();
    const snap = await s.owner.req("POST", `/v1/orgs/${s.org}/snapshots`, { obligation_ids: [id(1), id(2), id(3)] });
    const prop = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals`, { snapshot_id: snap.json.id });
    const pid = prop.json.id as string;
    expect((await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/prepare-auth`, {})).status).toBe(200);

    const b = new Client(s.B); await b.login();
    const org2 = (await b.req("POST", "/v1/orgs", { name: "Beta Supplies" })).json.id as string;
    const outsider = new Client(Keypair.random()); await outsider.login();
    await outsider.req("POST", "/v1/orgs", { name: "Elsewhere" });

    const net = (await s.owner.req("POST", `/v1/orgs/${s.org}/networks`, { name: "Regional suppliers" })).json.id as string;
    // before invitation: B has no access, inbox is empty
    expect((await b.req("GET", `/v1/rooms/${net}/${s.org}/proposals/${pid}`)).status).toBe(404);
    expect((await b.req("POST", `/v1/orgs/${org2}/networks/${net}/join`, {})).status).toBe(404);
    expect((await s.owner.req("POST", `/v1/orgs/${s.org}/networks/${net}/invite`, { org_id: org2 })).status).toBe(201);
    // invited but not active yet: still no access
    expect((await b.req("GET", `/v1/rooms/${net}/${s.org}/proposals/${pid}`)).status).toBe(404);
    expect((await b.req("POST", `/v1/orgs/${org2}/networks/${net}/join`, {})).status).toBe(200);
    // not shared yet
    expect((await b.req("GET", `/v1/rooms/${net}/${s.org}/proposals/${pid}`)).status).toBe(404);
    expect((await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/share`, { network_id: net })).status).toBe(200);

    const ib = await b.req("GET", "/v1/me/inbox"); expect(ib.status, JSON.stringify(ib.json)).toBe(200); expect(ib.json.inbox.map((x: any) => x.proposal_id)).toContain(pid);
    expect((await outsider.req("GET", `/v1/rooms/${net}/${s.org}/proposals/${pid}`)).status).toBe(404);
    expect((await outsider.req("GET", "/v1/me/inbox")).json.inbox).toHaveLength(0);
    const detail = await b.req("GET", `/v1/rooms/${net}/${s.org}/proposals/${pid}`);
    expect(detail.status).toBe(200); expect(detail.json.plan).toBeTruthy();

    const pa = await b.req("POST", `/v1/rooms/${net}/${s.org}/proposals/${pid}/prepare-auth`, {});
    expect(pa.status, JSON.stringify(pa.json)).toBe(200);
    expect(pa.json.requests).toHaveLength(1); expect(pa.json.requests[0].address).toBe(s.B.publicKey());
    const r = pa.json.requests[0];
    const sig = b64(s.B.sign(Buffer.from(r.payload_sha256, "hex")));
    // cannot approve for someone else
    const other = (await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/prepare-auth`, {})).json.requests.find((x: any) => x.address === s.A.publicKey());
    expect((await b.req("POST", `/v1/rooms/${net}/${s.org}/proposals/${pid}/approvals`, { address: s.A.publicKey(), entry_xdr: other.entry_xdr, valid_until: other.valid_until, signature_b64: sig })).status).toBe(403);
    const ok = await b.req("POST", `/v1/rooms/${net}/${s.org}/proposals/${pid}/approvals`, { address: s.B.publicKey(), entry_xdr: r.entry_xdr, valid_until: r.valid_until, signature_b64: sig });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect((await b.req("GET", "/v1/me/inbox")).json.inbox).toHaveLength(0); // B has signed
    // B (member of org2 only) still cannot execute in the coordinator's organisation
    expect((await b.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {})).status).toBe(404);
  });

  it("network-wide discovery lists only obligations whose two parties both belong to the network's organisations", async () => {
    const s = await scenario();
    const b = new Client(s.B); await b.login();
    const org2 = (await b.req("POST", "/v1/orgs", { name: "Beta" })).json.id as string;
    const net = (await s.owner.req("POST", `/v1/orgs/${s.org}/networks`, { name: "N" })).json.id as string;
    await s.owner.req("POST", `/v1/orgs/${s.org}/networks/${net}/invite`, { org_id: org2 }); await b.req("POST", `/v1/orgs/${org2}/networks/${net}/join`, {});
    const ins = (oid: string, d: string, c: string) => E.DB.prepare("INSERT INTO chain_obligations (contract_id,id,version,debtor,creditor,original_amount,remaining,state,due,partial_allowed,priority,doc_commitment,created_ledger,updated_ledger,verified_ledger) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(E.CLEARING_CONTRACT_ID, oid, 2, d, c, "100", "100", "Accepted", 0, 1, 1, "0".repeat(64), 1, 1, 1).run();
    await ins(id(1), s.A.publicKey(), s.B.publicKey());          // both in network (A in org1, B in org2)
    await ins(id(2), s.B.publicKey(), s.C.publicKey());          // C is in no member org
    const r = await b.req("GET", `/v1/networks/${net}/obligations`);
    expect(r.json.obligations.map((o: any) => o.id)).toEqual([id(1)]);
    const stranger = new Client(Keypair.random()); await stranger.login();
    expect((await stranger.req("GET", `/v1/networks/${net}/obligations`)).status).toBe(404);
  });
});

describe("expiry, replacement and superseded authorizations", () => {
  async function prepared(s: Awaited<ReturnType<typeof scenario>>, ids?: number[]) {
    const oids = (ids ?? [1, 2, 3]).map((n) => id(n + s.off));
    const snap = await s.owner.req("POST", `/v1/orgs/${s.org}/snapshots`, { obligation_ids: oids }, { "idempotency-key": "snap-" + Math.random() });
    const prop = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals`, { snapshot_id: snap.json.id }, { "idempotency-key": "prop-" + Math.random() });
    const pa = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${prop.json.id}/prepare-auth`, {}, { "idempotency-key": "pa-" + Math.random() });
    expect(pa.status, JSON.stringify(pa.json)).toBe(200);
    return { pid: prop.json.id as string, pa: pa.json };
  }
  const approve = (s: any, pid: string, r: any, kp?: Keypair) => {
    const k = kp ?? [s.A, s.B, s.C].find((x: Keypair) => x.publicKey() === r.address)!;
    return s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/approvals`, { address: r.address, entry_xdr: r.entry_xdr, valid_until: r.valid_until, signature_b64: b64(k.sign(Buffer.from(r.payload_sha256, "hex"))) });
  };
  const refused = (r: { status: number; json: any }) => { expect(r.status, JSON.stringify(r.json)).toBeGreaterThanOrEqual(400); expect(r.status).toBeLessThan(500); };
  it("after the authorization window has passed: approvals and re-preparation are refused (PLAN_EXPIRED); a replacement proposal is prepared and approved", async () => {
    const s = await scenario(); const { pid, pa } = await prepared(s);
    const r0 = pa.requests[0]; const start = chain.ledger;
    chain.ledger = r0.valid_until + 5;
    const late = await approve(s, pid, r0); expect(late.status).toBe(410); expect(late.json.error.code).toBe("PLAN_EXPIRED");
    const again = await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/prepare-auth`, {}, { "idempotency-key": "re-" + Math.random() }); expect(again.status).toBe(410);
    const old = await s.owner.req("GET", `/v1/orgs/${s.org}/proposals/${pid}`); expect(old.json.proposal.status).toBe("EXPIRED");
    // recovery: a NEW proposal from a fresh snapshot, with fresh authorization windows
    const fresh = await prepared(s);
    expect(fresh.pid).not.toBe(pid); expect(fresh.pa.requests[0].valid_until).toBeGreaterThan(r0.valid_until);
    for (const r of fresh.pa.requests) expect((await approve(s, fresh.pid, r)).status).toBe(200);
    // the expired proposal's entries cannot be used on the replacement
    refused(await approve(s, fresh.pid, r0)); chain.ledger = start;
  });
  it("an earlier, unexpired authorization entry stays bound to the same immutable plan: accepted for it, refused on any other proposal", async () => {
    const s = await scenario(); const p1 = await prepared(s);
    chain.ledger += 3;
    expect((await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${p1.pid}/prepare-auth`, {}, { "idempotency-key": "re2-" + Math.random() })).status).toBe(200);
    expect((await approve(s, p1.pid, p1.pa.requests[0])).status).toBe(200);
    const p2 = await prepared(s, [1, 2]).catch(() => null);
    if (p2) refused(await approve(s, p2.pid, p1.pa.requests[0]));
  });
  it("a signature by the wrong key, or for a non-participant, is refused", async () => {
    const s = await scenario(); const { pid, pa } = await prepared(s);
    refused(await approve(s, pid, pa.requests[0], Keypair.random()));
    const outsider = Keypair.random(); refused(await approve(s, pid, { ...pa.requests[0], address: outsider.publicKey() }, outsider));
  });
  it("executing before every approval is present is refused and submits nothing", async () => {
    const s = await scenario(); const { pid, pa } = await prepared(s);
    expect((await approve(s, pid, pa.requests[0])).status).toBe(200);
    refused(await s.owner.req("POST", `/v1/orgs/${s.org}/proposals/${pid}/execute`, {}, { "idempotency-key": "ex-" + Math.random() }));
    expect((await E.DB.prepare("SELECT COUNT(*) c FROM execution_attempts").first()).c).toBe(0);
  });
});
