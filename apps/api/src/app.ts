import { Hono, type Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { z } from "zod";
import { intentRepo, chainReader, randomId, ConflictError, type IntentRepo } from "@clearing-confidential/db";
import { parseSnapshot, snapshotHash, SchemaError, deadlineWeight, referenceDay, type Snapshot } from "@clearing-confidential/schema";
import { verifyResult } from "@clearing-confidential/verifier";
import { buildPlan } from "@clearing-confidential/soroban";
import { ApiError } from "./errors";
import type { AppEnv, Env } from "./env";
import { getChain } from "./hooks";
import { solveSnapshot, SolverInputError, MAX_SNAPSHOT_BYTES } from "./solver/index";
import { issueChallenge, verifyChallenge, loadSession, SESSION_TTL } from "./session";
import { b64, hex, sha256, seal, randomToken } from "./crypto";
import { planFromJson, planToJson, type PlanJson } from "./plan-json";
import { reconcileProposal } from "./reconcile";
import { HEX64, GADDR, ROLES, SnapshotZ, S } from "./schemas";
const nowS = (c: Context<AppEnv>) => c.var.now();

/** The cap a settlement may actually use: the per-settlement limit, further bounded by whatever is left of the cumulative period budget. */
export function effectiveCap(p: { max_debit: string; budget_remaining: string | null }): string {
  if (p.budget_remaining === null) return p.max_debit;
  return BigInt(p.budget_remaining) < BigInt(p.max_debit) ? p.budget_remaining : p.max_debit;
}

export function createApp() {
  const app = new Hono<AppEnv>();

  // ---------------------------------------------------------------- global middleware
  app.use("*", async (c, next) => {
    c.set("now", () => Math.floor(Date.now() / 1000));
    c.set("chain", getChain(c.env));
    c.header("x-content-type-options", "nosniff");
    c.header("cache-control", "no-store");
    c.header("referrer-policy", "no-referrer");
    const origin = c.req.header("origin");
    if (origin && origin === c.env.APP_ORIGIN) {
      c.header("access-control-allow-origin", origin); c.header("access-control-allow-credentials", "true"); c.header("vary", "origin");
      c.header("access-control-allow-headers", "content-type, idempotency-key, x-csrf-token"); c.header("access-control-allow-methods", "GET,POST,DELETE,OPTIONS");
    }
    if (c.req.method === "OPTIONS") return c.body(null, 204);
    const session = await loadSession(c.env, nowS(c), getCookie(c, "clearing_session"));
    if (session) c.set("session", session);
    // CSRF + origin check for every mutating request that rides on a cookie session
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && session && new URL(c.req.url).pathname !== "/v1/session/csrf") {
      if (origin && origin !== c.env.APP_ORIGIN) throw new ApiError("FORBIDDEN", "cross-origin mutation refused");
      const tok = c.req.header("x-csrf-token");
      if (!tok || hex(await sha256(tok)) !== session.csrfHash) throw new ApiError("FORBIDDEN", "missing or invalid CSRF token");
    }
    await next();
  });

  app.onError((e, c) => {
    if (e instanceof ApiError) return c.json({ error: { code: e.code, message: e.message, details: e.details } }, e.status as any);
    if (e instanceof ConflictError) return c.json({ error: { code: "STALE_VERSION", message: e.message } }, 409);
    if (e instanceof SolverInputError || e instanceof SchemaError) return c.json({ error: { code: "BAD_REQUEST", message: e.message } }, 400);
    // Error messages may include values supplied by a request or an upstream provider. Keep
    // request handling telemetry constant so a future confidential route cannot leak them.
    console.error(JSON.stringify({ event: "ccc_api_unhandled_error" }));
    return c.json({ error: { code: "INTERNAL", message: "internal error" } }, 500);
  });
  app.notFound((c) => c.json({ error: { code: "NOT_FOUND", message: "no such route" } }, 404));

  // ---------------------------------------------------------------- helpers
  async function rateLimit(c: Context<AppEnv>, name: string, max: number, windowSec: number) {
    const ip = c.req.header("cf-connecting-ip") ?? "local";
    const now = nowS(c), ws = Math.floor(now / windowSec) * windowSec;
    const bucket = `${name}:${ip}`;
    const r = await c.env.DB.prepare(`INSERT INTO rate_limits (bucket,window_start,count) VALUES (?,?,1)
        ON CONFLICT (bucket) DO UPDATE SET count = CASE WHEN rate_limits.window_start < excluded.window_start THEN 1 ELSE rate_limits.count + 1 END,
          window_start = MAX(rate_limits.window_start, excluded.window_start) RETURNING count`).bind(bucket, ws).first<{ count: number }>();
    if (r && r.count > max) throw new ApiError("RATE_LIMITED", "too many requests", { retry_after_s: ws + windowSec - now });
  }
  async function body<T extends z.ZodTypeAny>(c: Context<AppEnv>, schema: T, maxBytes = 512 * 1024): Promise<{ data: z.infer<T>; raw: string }> {
    const raw = await c.req.text();
    if (raw.length > maxBytes) throw new ApiError("BAD_REQUEST", "request too large");
    let j: unknown; try { j = JSON.parse(raw); } catch { throw new ApiError("BAD_REQUEST", "invalid JSON"); }
    const r = schema.safeParse(j);
    if (!r.success) throw new ApiError("BAD_REQUEST", "invalid request", r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
    return { data: r.data, raw };
  }
  const needSession = (c: Context<AppEnv>) => { const s = c.get("session"); if (!s) throw new ApiError("UNAUTHENTICATED", "sign in with your wallet first"); return s; };

  type Role = "owner" | "treasury_approver" | "accountant" | "reviewer";
  // reviewer: read + sign own approval; accountant: manage obligations, snapshots, proposals; treasury_approver: additionally approve on behalf of
  // participants and release settlements; owner: members and policy of the organisation.
  const RANK: Record<Role, number> = { reviewer: 1, accountant: 2, treasury_approver: 3, owner: 4 };
    async function org(c: Context<AppEnv>, min: Role) {
    const s = needSession(c);
    const orgId = c.req.param("org")!;
    const repo = intentRepo(c.env.DB, orgId, c.var.now);
    const role = await repo.role(s.address);
    if (!role) throw new ApiError("NOT_FOUND", "organization not found");          // same answer for "absent" and "not yours": no enumeration
    if (RANK[role] < RANK[min]) throw new ApiError("FORBIDDEN", `requires role ${min}`);
    return { repo, role, address: s.address, orgId };
  }

  /** Idempotency-Key protocol around a mutation. Deterministic outcomes are stored and replayed; transient failures release the key. */
  async function idempotent(c: Context<AppEnv>, repo: IntentRepo, raw: string, run: () => Promise<{ status: number; json: unknown }>, actor?: string) {
    const hdr = c.req.header("idempotency-key");
    if (!hdr || hdr.length < 8 || hdr.length > 128 || !/^[\w.:-]+$/.test(hdr)) throw new ApiError("BAD_REQUEST", "Idempotency-Key header (8-128 chars) is required");
    // keys outside an organization (bootstrap) are scoped to the authenticated actor so two users can never collide or replay each other
    const key = actor ? `${actor}:${hdr}` : hdr;
    const reqHash = hex(await sha256(`${c.req.method} ${new URL(c.req.url).pathname}\n${raw}`));
    const o = await repo.beginIdempotent(key, reqHash);
    if (o.kind === "replay") return c.body(o.body, o.status as any, { "content-type": "application/json", "idempotent-replay": "true" });
    if (o.kind === "mismatch") throw new ApiError("IDEMPOTENCY_MISMATCH", "this Idempotency-Key was used with a different request");
    if (o.kind === "in_flight") throw new ApiError("IDEMPOTENCY_IN_FLIGHT", "a request with this key is still running");
    try {
      const r = await run();
      await repo.finishIdempotent(key, r.status, JSON.stringify(r.json));
      return c.json(r.json as any, r.status as any);
    } catch (e) {
      if (e instanceof ApiError && e.status < 500 && e.code !== "RATE_LIMITED" && e.code !== "CONFLICT") await repo.finishIdempotent(key, e.status, JSON.stringify({ error: { code: e.code, message: e.message, details: e.details } }));
      else await c.env.DB.prepare("DELETE FROM idempotency_keys WHERE org_id = ? AND key = ? AND status_code IS NULL").bind(repo.orgId, key).run();
      throw e;
    }
  }

  // ---------------------------------------------------------------- public: health / config
  app.get("/v1/health", async (c) => {
    const h = await c.var.chain.health();
    const cur = c.env.CLEARING_CONTRACT_ID ? await chainReader(c.env.DB).cursor(c.env.CLEARING_CONTRACT_ID) : null;
    const lag = cur && h.latestLedger ? Math.max(0, h.latestLedger - cur.last_ledger) : null;
    const mig = await c.env.DB.prepare("SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1").first<{ name: string }>().catch(() => null);
    const open = await c.env.DB.prepare("SELECT COUNT(*) n FROM reconcile_discrepancies").first<{ n: number }>().catch(() => null);
    const degraded = !h.ok || !!cur?.gap_detected || (lag !== null && lag > 200);
    return c.json({ status: degraded ? "degraded" : "ok", network: c.env.STELLAR_NETWORK, release: { git_sha: c.env.RELEASE_SHA ?? null, last_migration: mig?.name ?? null }, rpc: h,
      indexer: cur ? { last_ledger: cur.last_ledger, lag_ledgers: lag, gap_detected: !!cur.gap_detected, updated_at: cur.updated_at } : null, recorded_discrepancies: open?.n ?? null, time: new Date().toISOString() });
  });
  app.get("/v1/config", (c) => c.json({
    release: { git_sha: c.env.RELEASE_SHA ?? null, solver_wasm_sha256: c.env.SOLVER_WASM_SHA256 ?? null },
    network: c.env.STELLAR_NETWORK, passphrase: c.env.STELLAR_NETWORK_PASSPHRASE,
    contract_id: c.env.CLEARING_CONTRACT_ID || null, settlement_token_id: c.env.SETTLEMENT_TOKEN_ID || null,
    settlement_asset: { code: c.env.SETTLEMENT_ASSET_CODE ?? null, issuer: c.env.SETTLEMENT_ASSET_ISSUER ?? null, class: c.env.ASSET_CLASS ?? null },
    capabilities: { solve: true, verify: true, frontier: true, org_sessions: true, proposals: true, approvals: true, execute: !!c.env.CLEARING_CONTRACT_ID, prepare_wallet_transactions: false, r2_documents: !!c.env.DOCS, demo_live: c.env.DEMO_LIVE_ENABLED === "true" },
    limits: { max_snapshot_bytes: MAX_SNAPSHOT_BYTES, max_frontier_points: 16 },
  }));

  // ---------------------------------------------------------------- session (wallet ownership by signed challenge)
  app.post("/v1/session/challenge", async (c) => {
    await rateLimit(c, "challenge", 30, 60);
    const { data } = await body(c, S.challenge, 1024);
    return c.json(await issueChallenge(c.env, nowS(c), data.address, new URL(c.env.APP_ORIGIN).host));
  });
  app.post("/v1/session/verify", async (c) => {
    await rateLimit(c, "verify", 20, 60);
    const { data } = await body(c, S.sessionVerify, 2048);
    const s = await verifyChallenge(c.env, nowS(c), { ...data, domain: new URL(c.env.APP_ORIGIN).host });
    const secure = c.env.APP_ORIGIN.startsWith("https://");
    setCookie(c, "clearing_session", s.token, { httpOnly: true, secure, sameSite: "Lax", path: "/", maxAge: SESSION_TTL });
    const orgs = (await c.env.DB.prepare("SELECT o.id, o.name, o.kind, m.role FROM members m JOIN orgs o ON o.id = m.org_id WHERE m.address = ? ORDER BY o.created_at").bind(data.address).all()).results;
    return c.json({ address: data.address, csrf_token: s.csrf, expires_at: s.expires_at, orgs });
  });
  app.get("/v1/session", async (c) => {
    const s = c.get("session");
    if (!s) return c.json({ authenticated: false });
    const orgs = (await c.env.DB.prepare("SELECT o.id, o.name, o.kind, m.role FROM members m JOIN orgs o ON o.id = m.org_id WHERE m.address = ? ORDER BY o.created_at").bind(s.address).all()).results;
    return c.json({ authenticated: true, address: s.address, orgs });
  });
  // A tab that holds the session cookie but not the CSRF token (new tab, cleared sessionStorage) re-obtains one here.
  // Safe because the request must come from the exact app origin (a cross-site page cannot send that Origin nor read the reply).
  app.post("/v1/session/csrf", async (c) => {
    if (!c.get("session")) throw new ApiError("UNAUTHENTICATED", "no session");
    if (c.req.header("origin") !== c.env.APP_ORIGIN) throw new ApiError("FORBIDDEN", "cross-origin mutation refused");
    const tok = getCookie(c, "clearing_session")!; const csrf = randomToken(16);
    await c.env.DB.prepare("UPDATE sessions SET csrf_hash = ? WHERE token_hash = ?").bind(hex(await sha256(csrf)), hex(await sha256(tok))).run();
    return c.json({ csrf_token: csrf });
  });
  app.post("/v1/session/logout", async (c) => {
    const tok = getCookie(c, "clearing_session");
    if (tok) await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hex(await sha256(tok))).run();
    deleteCookie(c, "clearing_session", { path: "/" });
    return c.json({ ok: true });
  });

  /** Atomic last-owner protection: the guard lives INSIDE the write statement, so two concurrent demotions/removals can never both succeed. */
  const OWNERS_LEFT = "(SELECT COUNT(*) FROM members WHERE org_id = ?1 AND role = 'owner' AND address <> ?2) >= 1";

  // ---------------------------------------------------------------- orgs
  app.post("/v1/orgs", async (c) => {
    const s = needSession(c);
    const { data, raw } = await body(c, S.orgCreate, 2048);
    const tmp = intentRepo(c.env.DB, "bootstrap", c.var.now);
    return idempotent(c, tmp, raw, async () => {
      const id = randomId("org"), t = nowS(c);
      await c.env.DB.batch([
        c.env.DB.prepare("INSERT INTO orgs (id,name,kind,created_at) VALUES (?,?,'real',?)").bind(id, data.name, t),
        c.env.DB.prepare("INSERT INTO members (org_id,address,role,created_at) VALUES (?,?,'owner',?)").bind(id, s.address, t),
      ]);
      return { status: 201, json: { id, name: data.name, role: "owner" } };
    }, s.address);
  });
  app.delete("/v1/orgs/:org/members/:address", async (c) => {
    const { repo, address } = await org(c, "owner");
    const target = c.req.param("address");
    if (!GADDR.test(target)) throw new ApiError("BAD_REQUEST", "invalid address");
    const r = await c.env.DB.prepare(`DELETE FROM members WHERE org_id = ?1 AND address = ?2 AND (role <> 'owner' OR ${OWNERS_LEFT})`).bind(repo.orgId, target).run();
    if (r.meta.changes !== 1) {
      const exists = await c.env.DB.prepare("SELECT role FROM members WHERE org_id = ? AND address = ?").bind(repo.orgId, target).first();
      throw exists ? new ApiError("CONFLICT", "cannot demote or remove the last owner of an organization") : new ApiError("NOT_FOUND", "no such member");
    }
    await repo.audit(address, "member.remove", { address: target });
    return c.json({ removed: target });
  });
  app.post("/v1/orgs/:org/members", async (c) => {
    const { repo, address } = await org(c, "owner");
    const { data, raw } = await body(c, S.memberSet, 2048);
    return idempotent(c, repo, raw, async () => {
      // upsert; a demotion of an existing owner only applies while another owner remains (checked inside the same statement)
      const r = await c.env.DB.prepare(`INSERT INTO members (org_id,address,role,created_at) VALUES (?1,?2,?3,?4)
        ON CONFLICT (org_id,address) DO UPDATE SET role = excluded.role WHERE members.role = excluded.role OR members.role <> 'owner' OR ${OWNERS_LEFT}`).bind(repo.orgId, data.address, data.role, nowS(c)).run();
      if (r.meta.changes !== 1) throw new ApiError("CONFLICT", "cannot demote or remove the last owner of an organization");
      await repo.audit(address, "member.set", data);
      return { status: 200, json: { address: data.address, role: data.role } };
    });
  });

  app.get("/v1/orgs/:org/members", async (c) => {
    const { repo } = await org(c, "reviewer");
    const rows = (await c.env.DB.prepare("SELECT address, role, created_at FROM members WHERE org_id = ? ORDER BY created_at, address").bind(repo.orgId).all()).results;
    return c.json({ members: rows });
  });

  // Invitations: an owner proposes (address, role); nothing changes until that wallet signs in and accepts.
  app.post("/v1/orgs/:org/invitations", async (c) => {
    const { repo, address } = await org(c, "owner");
    const { data, raw } = await body(c, S.invitationCreate, 2048);
    return idempotent(c, repo, raw, async () => {
      const id = randomId("inv"), t = nowS(c);
      const already = await c.env.DB.prepare("SELECT role FROM members WHERE org_id = ? AND address = ?").bind(repo.orgId, data.address).first<{ role: string }>();
      if (already) throw new ApiError("CONFLICT", `address is already a member (${already.role})`);
      try { await c.env.DB.prepare("INSERT INTO invitations (id,org_id,address,role,invited_by,status,created_at) VALUES (?,?,?,?,?,'pending',?)").bind(id, repo.orgId, data.address, data.role, address, t).run(); }
      catch { throw new ApiError("CONFLICT", "a pending invitation for this address already exists"); }
      await repo.audit(address, "invitation.create", { id, ...data });
      return { status: 201, json: { id, address: data.address, role: data.role, status: "pending" } };
    });
  });
  app.get("/v1/orgs/:org/invitations", async (c) => {
    const { repo } = await org(c, "owner");
    const rows = (await c.env.DB.prepare("SELECT id, address, role, status, invited_by, created_at, resolved_at FROM invitations WHERE org_id = ? ORDER BY created_at DESC LIMIT 100").bind(repo.orgId).all()).results;
    return c.json({ invitations: rows });
  });
  app.delete("/v1/orgs/:org/invitations/:id", async (c) => {
    const { repo, address } = await org(c, "owner");
    const r = await c.env.DB.prepare("UPDATE invitations SET status='revoked', resolved_at=? WHERE id=? AND org_id=? AND status='pending'").bind(nowS(c), c.req.param("id"), repo.orgId).run();
    if (r.meta.changes !== 1) throw new ApiError("NOT_FOUND", "no such pending invitation");
    await repo.audit(address, "invitation.revoke", { id: c.req.param("id") });
    return c.json({ revoked: c.req.param("id") });
  });
  app.get("/v1/me/invitations", async (c) => {
    const s = needSession(c);
    const rows = (await c.env.DB.prepare("SELECT i.id, i.role, i.created_at, i.invited_by, o.id AS org_id, o.name AS org_name FROM invitations i JOIN orgs o ON o.id = i.org_id WHERE i.address = ? AND i.status = 'pending' ORDER BY i.created_at DESC").bind(s.address).all()).results;
    return c.json({ invitations: rows });
  });
  for (const verb of ["accept", "decline"] as const) {
    app.post(`/v1/invitations/:id/${verb}`, async (c) => {
      const s = needSession(c);
      const inv = await c.env.DB.prepare("SELECT id, org_id, role FROM invitations WHERE id = ? AND address = ? AND status = 'pending'").bind(c.req.param("id"), s.address).first<{ id: string; org_id: string; role: string }>();
      if (!inv) throw new ApiError("NOT_FOUND", "no such pending invitation for your address");
      const t = nowS(c);
      const stmts = [c.env.DB.prepare("UPDATE invitations SET status=?, resolved_at=? WHERE id=? AND status='pending'").bind(verb === "accept" ? "accepted" : "declined", t, inv.id)];
      if (verb === "accept") stmts.push(c.env.DB.prepare("INSERT INTO members (org_id,address,role,created_at) VALUES (?,?,?,?) ON CONFLICT (org_id,address) DO NOTHING").bind(inv.org_id, s.address, inv.role, t));
      await c.env.DB.batch(stmts);
      await intentRepo(c.env.DB, inv.org_id, c.var.now).audit(s.address, `invitation.${verb}`, { id: inv.id });
      return c.json({ id: inv.id, status: verb === "accept" ? "accepted" : "declined" });
    });
  }

  // ---------------------------------------------------------------- public stateless: solve / verify / frontier
  function solveChecked(snapshot: Snapshot) {
    parseSnapshot(snapshot);                                  // strict validation (canonical decimals, bounds) before the solver sees it
    const json = JSON.stringify(snapshot);
    const result = solveSnapshot(json);
    const verdict = verifyResult(snapshot, result);           // independent TS implementation re-checks the Rust result
    return { result, verdict };
  }
  app.post("/v1/solve", async (c) => {
    await rateLimit(c, "solve", 60, 60);
    const { data } = await body(c, S.solve, MAX_SNAPSHOT_BYTES);
    const { result, verdict } = solveChecked(data.snapshot as unknown as Snapshot);
    return c.json({ result, verdict });
  });
  app.post("/v1/verify", async (c) => {
    await rateLimit(c, "verify-cert", 60, 60);
    const { data } = await body(c, S.verify, MAX_SNAPSHOT_BYTES * 2);
    if (data.kind === "certificate") return c.json({ verdict: verifyResult(data.snapshot as unknown as Snapshot, data.result) });
    const r = await c.var.chain.getReceipt(c.env.CLEARING_CONTRACT_ID, data.batch_id);
    if (!r) throw new ApiError("NOT_FOUND", "no such receipt on chain");
    const indexed = await chainReader(c.env.DB).receipt(c.env.CLEARING_CONTRACT_ID, data.batch_id);
    return c.json({ receipt: r, source: "soroban-rpc", indexed_tx_hash: indexed?.tx_hash ?? null });
  });
  app.post("/v1/frontier", async (c) => {
    await rateLimit(c, "frontier", 20, 60);
    const { data } = await body(c, S.frontier, MAX_SNAPSHOT_BYTES);
    const snap = data.snapshot as unknown as Snapshot;
    if (!snap.parties.some((p) => p.address === data.party)) throw new ApiError("BAD_REQUEST", "party not in snapshot");
    const points = data.caps.map((cap) => {
      const s2: Snapshot = { ...snap, parties: snap.parties.map((p) => (p.address === data.party ? { ...p, max_debit: cap } : p)) };
      const { result, verdict } = solveChecked(s2);
      return { cap, status: result.status, discharged: result.D, cash_moved: result.cash_moved, verified: verdict.verified };
    });
    return c.json({ party: data.party, points });
  });

  // ---------------------------------------------------------------- public chain reads
  app.get("/v1/transactions/:hash", async (c) => {
    const h = c.req.param("hash");
    if (!HEX64.test(h)) throw new ApiError("BAD_REQUEST", "hash must be 64 hex chars");
    return c.json({ hash: h, ...(await c.var.chain.txStatus(h)), source: "soroban-rpc" });
  });
  app.get("/v1/receipts/:batch", async (c) => {
    const b = c.req.param("batch");
    if (!HEX64.test(b)) throw new ApiError("BAD_REQUEST", "batch id must be 64 hex chars");
    const r = await c.var.chain.getReceipt(c.env.CLEARING_CONTRACT_ID, b);
    if (!r) throw new ApiError("NOT_FOUND", "no such receipt");
    const indexed = await chainReader(c.env.DB).receipt(c.env.CLEARING_CONTRACT_ID, b);
    return c.json({ receipt: r, tx_hash: indexed?.tx_hash ?? null, source: "soroban-rpc" });
  });
  app.get("/v1/events", async (c) => {
    await rateLimit(c, "events", 120, 60);
    const after = c.req.query("after") ?? "";
    const limit = Math.min(Number(c.req.query("limit") ?? 50) || 50, 200);
    const rows = (await c.env.DB.prepare("SELECT event_id, ledger, tx_hash, topic, payload_json FROM chain_events WHERE contract_id = ? AND event_id > ? ORDER BY event_id LIMIT ?").bind(c.env.CLEARING_CONTRACT_ID, after, limit).all<any>()).results;
    return c.json({ events: rows.map((r) => ({ id: r.event_id, ledger: r.ledger, tx_hash: r.tx_hash, topic: r.topic, payload: JSON.parse(r.payload_json) })), next: rows.length === limit ? rows[rows.length - 1].event_id : null });
  });
  app.get("/v1/policies/:address", async (c) => {
    const a = c.req.param("address");
    if (!GADDR.test(a)) throw new ApiError("BAD_REQUEST", "address must be a G… key");
    const p = await c.var.chain.getPolicy(c.env.CLEARING_CONTRACT_ID, a);
    if (!p) throw new ApiError("NOT_FOUND", "no policy on chain for this address");
    return c.json({ policy: p, source: "soroban-rpc" });
  });
  app.get("/v1/obligations", async (c) => {
    const party = c.req.query("party") ?? "";
    if (!GADDR.test(party)) throw new ApiError("BAD_REQUEST", "?party=G… is required");
    return c.json({ obligations: await chainReader(c.env.DB).obligationsFor(c.env.CLEARING_CONTRACT_ID, party), source: "d1-projection-of-chain", note: "Projection indexed from contract events; amounts and states are re-verified against Soroban by the reconciler." });
  });

  // wallet-transaction preparation is not implemented server-side: the web app builds these with the SDK. Say so, don't fake it.
  for (const path of ["/v1/obligations/prepare", "/v1/obligations/:id/actions/prepare", "/v1/policies/prepare"]) {
    app.post(path, () => { throw new ApiError("NOT_IMPLEMENTED", "server-side wallet transaction preparation is not available; use the SDK (@clearing-confidential/sdk) to build and sign this call locally"); });
  }

  // ---------------------------------------------------------------- org: obligations / snapshots / proposals
  app.get("/v1/orgs/:org/obligations", async (c) => {
    const { repo } = await org(c, "reviewer");
    return c.json({ meta: await repo.listObligationMeta(c.env.CLEARING_CONTRACT_ID) });
  });

  app.post("/v1/orgs/:org/snapshots", async (c) => {
    const { repo, address } = await org(c, "accountant");
    const { data, raw } = await body(c, S.snapshotCreate, 8 * 1024);
    return idempotent(c, repo, raw, async () => {
      const contract = c.env.CLEARING_CONTRACT_ID, token = c.env.SETTLEMENT_TOKEN_ID;
      if (!contract || !token) throw new ApiError("TOKEN_UNAVAILABLE", "contract/token not configured");
      const chain = c.var.chain;
      let ledger: number;
      try { ledger = await chain.latestLedger(); } catch { throw new ApiError("RPC_UNAVAILABLE", "cannot reach Stellar RPC"); }
      const excluded: { id: string; reason: string }[] = [];
      const obls = [];
      for (const id of [...new Set(data.obligation_ids)]) {
        const o = await chain.getObligation(contract, id);
        if (!o) { excluded.push({ id, reason: "not found on chain" }); continue; }
        if (o.state !== "Accepted") { excluded.push({ id, reason: `state is ${o.state}, not Accepted` }); continue; }
        if (o.remaining === "0") { excluded.push({ id, reason: "nothing remaining" }); continue; }
        obls.push(o);
      }
      const addrs = [...new Set(obls.flatMap((o) => [o.debtor, o.creditor]))];
      const parties = [];
      const noPolicy = new Set<string>();
      for (const a of addrs) {
        const pol = await chain.getPolicy(contract, a);
        if (!pol || !pol.enabled || pol.valid_until_ledger <= ledger) { noPolicy.add(a); continue; }
        parties.push({ address: a, balance: await chain.tokenBalance(token, a), reserve: pol.min_balance, max_debit: effectiveCap(pol), min_receipt: pol.min_receipt, policy_version: pol.version });
      }
      const refDay = referenceDay(nowS(c));
      const edges = obls.filter((o) => { const ok = !noPolicy.has(o.debtor) && !noPolicy.has(o.creditor); if (!ok) excluded.push({ id: o.id, reason: "a party has no active policy" }); return ok; })
        .map((o) => ({ id: o.id, debtor: o.debtor, creditor: o.creditor, amount: o.remaining, version: o.version, weight: deadlineWeight(o.priority, o.due, refDay), partial_allowed: o.partial_allowed }));
      if (!edges.length) throw new ApiError("INFEASIBLE", "no eligible obligations in scope", { excluded });
      const used = new Set(edges.flatMap((e) => [e.debtor, e.creditor]));
      const snapshot: Snapshot = { network: c.env.STELLAR_NETWORK_PASSPHRASE, contract_id: contract, token_id: token, ledger, objective_version: 1, parties: parties.filter((p) => used.has(p.address)), edges };
      parseSnapshot(snapshot);
      const sh = snapshotHash(snapshot);
      const id = await repo.putSnapshot({ contract_id: contract, ledger, snapshot_hash: sh, snapshot_json: JSON.stringify(snapshot), created_by: address });
      await repo.audit(address, "snapshot.create", { id, snapshot_hash: sh, edges: edges.length });
      return { status: 201, json: { id, snapshot_hash: sh, ledger, parties: snapshot.parties.length, edges: edges.length, excluded } };
    });
  });

  app.post("/v1/orgs/:org/proposals", async (c) => {
    const { repo, address } = await org(c, "accountant");
    const { data, raw } = await body(c, S.proposalCreate, 4096);
    return idempotent(c, repo, raw, async () => {
      const snap = await repo.getSnapshot(data.snapshot_id);
      if (!snap) throw new ApiError("NOT_FOUND", "snapshot not found");
      const snapshot = JSON.parse(snap.snapshot_json) as Snapshot;
      const { result, verdict } = solveChecked(snapshot);
      const resultJson = JSON.stringify({ result, verdict });
      const zero = result.status === "OPTIMAL" && !result.discharge.some((d: any) => BigInt(d.amount) > 0n);
      const ok = result.status === "OPTIMAL" && !zero;
      if (!verdict.verified && result.status !== "FEASIBLE_ONLY") throw new ApiError("CERT_INVALID", "independent verifier rejected the solver result", verdict);
      const id = await repo.createProposal({ snapshot_id: snap.id, solve_status: result.status, result_json: resultJson, created_by: address, status: "SOLVED", verified_ok: verdict.verified });
      if (!ok) {
        await repo.audit(address, "proposal.create", { id, solve_status: result.status, planned: false });
        return { status: 201, json: { id, status: "SOLVED", solve_status: result.status, planned: false, message: zero ? "The optimal outcome discharges nothing under the stated limits; no settlement transaction is needed." : result.status === "FEASIBLE_ONLY" ? "Feasible but not proven optimal; such results are never executable." : (result.message ?? "no executable plan for this snapshot"), zero_discharge: zero } };
      }
      const latest = await c.var.chain.latestLedger();
      const built = buildPlan({ snapshot, result, contractId: c.env.CLEARING_CONTRACT_ID, token: c.env.SETTLEMENT_TOKEN_ID, expiresLedger: latest + 720 });
      const pj = planToJson(built.plan);
      await repo.transition(id, 1, "SOLVED", "VERIFIED", { plan_json: JSON.stringify(pj), batch_id: built.plan.batch_id, cert_hash: built.plan.cert_hash, expires_ledger: built.plan.expires_ledger, verified_ok: verdict.verified });
      await repo.audit(address, "proposal.create", { id, solve_status: result.status, batch_id: built.plan.batch_id });
      return { status: 201, json: { id, status: "VERIFIED", solve_status: result.status, planned: true, batch_id: built.plan.batch_id, cert_hash: built.plan.cert_hash, expires_ledger: built.plan.expires_ledger,
        gross_discharge: built.grossDischarge.toString(), cash_moved: built.cashMoved.toString(), participants: pj.participants.map((p) => p.address) } };
    });
  });

  app.get("/v1/orgs/:org/proposals", async (c) => {
    const { repo } = await org(c, "reviewer");
    return c.json({ proposals: (await repo.listProposals(50)).map(publicProposal) });
  });
  async function proposalDetail(c: Context<AppEnv>, repo: IntentRepo, orgId: string, id: string) {
    let p = await repo.getProposal(id);
    if (!p) throw new ApiError("NOT_FOUND", "proposal not found");
    if (["SUBMITTING", "UNKNOWN"].includes(p.status)) { await reconcileProposal(c.env, c.var.chain, orgId, p.id, nowS(c)).catch(() => {}); p = (await repo.getProposal(p.id))!; }
    const approvals = (await repo.listApprovals(p.id)).map((a: any) => a.address);
    const attempts = (await c.env.DB.prepare("SELECT id, tx_hash, status, error, submitted_at, resolved_at FROM execution_attempts WHERE org_id = ? AND proposal_id = ? ORDER BY submitted_at DESC").bind(orgId, p.id).all()).results;
    const required = p.plan_json ? (JSON.parse(p.plan_json) as PlanJson).participants.map((x) => x.address) : [];
    const snapRow = await repo.getSnapshot(p.snapshot_id);
    return { proposal: publicProposal(p), result: JSON.parse(p.result_json), plan: p.plan_json ? JSON.parse(p.plan_json) : null, snapshot: snapRow ? JSON.parse(snapRow.snapshot_json) : null, approvals: { required, have: approvals }, attempts };
  }
  app.get("/v1/orgs/:org/proposals/:id", async (c) => {
    const { repo, orgId } = await org(c, "reviewer");
    return c.json(await proposalDetail(c, repo, orgId, c.req.param("id")));
  });

  /** Downloadable, independently verifiable proof bundle. Available only once the chain itself has produced the receipt:
   *  a bundle never claims a settlement that Soroban has not recorded. Verify offline with `clearing verify-bundle`. */
  app.get("/v1/orgs/:org/proposals/:id/bundle", async (c) => {
    const { repo, orgId } = await org(c, "reviewer");
    const d = await proposalDetail(c, repo, orgId, c.req.param("id"));
    if (d.proposal.status !== "CONFIRMED" || !d.plan) throw new ApiError("CONFLICT", "a proof bundle exists only for a CONFIRMED settlement");
    const receipt = await c.var.chain.getReceipt(c.env.CLEARING_CONTRACT_ID, (d.plan as PlanJson).batch_id);
    if (!receipt) throw new ApiError("NOT_FOUND", "receipt not readable from the chain right now");
    const { raw: _raw, ...rc } = receipt;
    const evRow = d.proposal.tx_hash ? await c.env.DB.prepare("SELECT evidence_json FROM tx_evidence WHERE tx_hash = ?").bind(d.proposal.tx_hash).first<{ evidence_json: string }>() : null;
    const snapshotEdges = ((d.snapshot as any)?.edges ?? []) as any[];
    const cl = new Map<string, string>(((d.plan as PlanJson).clearings).map((x) => [x.id, x.amount]));
    const invoice_states = snapshotEdges.map((e) => { const dis = BigInt(cl.get(e.id) ?? "0"); return { id: e.id, before_remaining: String(e.amount), discharged: dis.toString(), after_remaining: (BigInt(e.amount) - dis).toString() }; });
    const bundle = { format: "clearing-proof-bundle/2" as const, tx_evidence: evRow ? JSON.parse(evRow.evidence_json) : null, contract_wasm_sha256: c.env.CONTRACT_WASM_SHA256 ?? null, invoice_states, network: c.env.STELLAR_NETWORK, contract_id: c.env.CLEARING_CONTRACT_ID, token: (d.plan as PlanJson).token, snapshot: d.snapshot, result: (d.result as any).result ?? d.result, plan: d.plan, tx_hash: d.proposal.tx_hash ?? null, receipt: rc };
    return new Response(JSON.stringify(bundle, null, 2), { headers: { "content-type": "application/json", "content-disposition": `attachment; filename="clearing-proof-${(d.plan as PlanJson).batch_id.slice(0, 12)}.json"` } });
  });

  app.post("/v1/orgs/:org/proposals/:id/prepare-auth", async (c) => {
    const { repo, address } = await org(c, "accountant");
    const { raw } = await body(c, S.empty, 64);
    return idempotent(c, repo, raw, async () => {
      const p = await repo.getProposal(c.req.param("id"));
      if (!p || !p.plan_json) throw new ApiError("NOT_FOUND", "proposal has no plan");
      if (!["VERIFIED", "COLLECTING_APPROVALS", "READY"].includes(p.status)) throw new ApiError("CONFLICT", `proposal is ${p.status}`);
      const plan = planFromJson(JSON.parse(p.plan_json));
      if (plan.expires_ledger < (await c.var.chain.latestLedger())) { await repo.transition(p.id, p.version, p.status as any, "EXPIRED"); throw new ApiError("PLAN_EXPIRED", "plan expired; create a new proposal"); }
      let requests;
      try { requests = await c.var.chain.prepareSettleAuth(c.env.CLEARING_CONTRACT_ID, plan); }
      catch (e) { throw new ApiError("INFEASIBLE", `contract simulation rejected this plan: ${(e as Error).message}`); }
      if (p.status === "VERIFIED") await repo.transition(p.id, p.version, "VERIFIED", "COLLECTING_APPROVALS");
      await repo.audit(address, "proposal.prepare_auth", { id: p.id, signers: requests.length });
      return { status: 200, json: { proposal_id: p.id, requests, instructions: "Each address must sign payload_sha256 (Ed25519) with its wallet's auth-entry signer and return it via POST …/approvals." } };
    });
  });

  const ApprovalBody = S.approval;
  async function submitApproval(c: Context<AppEnv>, repo: IntentRepo, orgId: string, actor: string, id: string, data: z.infer<typeof ApprovalBody>) {
    const p = await repo.getProposal(id);
    if (!p || !p.plan_json) throw new ApiError("NOT_FOUND", "proposal has no plan");
    if (!["COLLECTING_APPROVALS", "READY"].includes(p.status)) throw new ApiError("CONFLICT", `proposal is ${p.status}`);
    const plan = planFromJson(JSON.parse(p.plan_json));
    if (!plan.participants.some((x) => x.address === data.address)) throw new ApiError("BAD_REQUEST", "address is not a participant of this plan");
    let signedEntry: string;
    try { signedEntry = await c.var.chain.completeAuthEntry(c.env.CLEARING_CONTRACT_ID, plan, { address: data.address, entry_xdr: data.entry_xdr, valid_until: data.valid_until, signature: b64.dec(data.signature_b64) }); }
    catch (e) { throw new ApiError("CERT_INVALID", `auth entry rejected: ${(e as Error).message}`); }
    const latest = await c.var.chain.latestLedger();
    // An authorization whose own window has already passed can never be submitted on chain: refuse it now and tell the participant to request a fresh one.
    if (data.valid_until <= latest) throw new ApiError("PLAN_EXPIRED", "this authorization has expired; request a fresh approval (prepare approvals again) and sign it");
    const expiresAt = nowS(c) + Math.max(0, data.valid_until - latest) * 5;
    await repo.putApproval(p.id, data.address, await seal(c.env.AUTH_ENC_KEY, `${orgId}|${p.id}|${data.address}`, signedEntry), expiresAt);
    await repo.audit(actor, "proposal.approval", { id: p.id, address: data.address });
    const have = new Set((await repo.listApprovals(p.id)).map((a: any) => a.address));
    const complete = plan.participants.every((x) => have.has(x.address));
    let status = p.status;
    if (complete && p.status === "COLLECTING_APPROVALS") { await repo.transition(p.id, p.version, "COLLECTING_APPROVALS", "READY"); status = "READY"; }
    return { status: 200, json: { proposal_id: p.id, status, approvals: have.size, required: plan.participants.length } };
  }
  app.post("/v1/orgs/:org/proposals/:id/approvals", async (c) => {
    const { repo, address: actor, role, orgId } = await org(c, "reviewer");
    const { data, raw } = await body(c, ApprovalBody, 32 * 1024);
    if (data.address !== actor && RANK[role] < RANK.treasury_approver) throw new ApiError("FORBIDDEN", "only the signing address or a treasury approver may submit this approval");
    return idempotent(c, repo, raw, () => submitApproval(c, repo, orgId, actor, c.req.param("id")!, data));
  });

  // ---------------------------------------------------------------- clearing networks, shared settlement rooms, approval inbox
  const activeNetworkOrgs = "SELECT no.org_id FROM network_orgs no JOIN members m ON m.org_id = no.org_id WHERE no.network_id = ?1 AND no.status = 'active' AND m.address = ?2";
  async function needNetworkMember(c: Context<AppEnv>, net: string) {
    const s = needSession(c);
    const r = await c.env.DB.prepare(activeNetworkOrgs).bind(net, s.address).first();
    if (!r) throw new ApiError("NOT_FOUND", "network not found");
    return s;
  }
  app.post("/v1/orgs/:org/networks", async (c) => {
    const { repo, address } = await org(c, "owner");
    const { data, raw } = await body(c, S.networkCreate, 2048);
    return idempotent(c, repo, raw, async () => {
      const id = randomId("net"), t = nowS(c);
      await c.env.DB.batch([
        c.env.DB.prepare("INSERT INTO networks (id,name,created_by_org,created_at) VALUES (?,?,?,?)").bind(id, data.name, repo.orgId, t),
        c.env.DB.prepare("INSERT INTO network_orgs (network_id,org_id,status,invited_by,created_at) VALUES (?,?,'active',?,?)").bind(id, repo.orgId, address, t),
      ]);
      await repo.audit(address, "network.create", { id });
      return { status: 201, json: { id, name: data.name } };
    });
  });
  app.get("/v1/orgs/:org/networks", async (c) => {
    const { repo } = await org(c, "reviewer");
    const nets = (await c.env.DB.prepare("SELECT n.id, n.name, no.status FROM network_orgs no JOIN networks n ON n.id = no.network_id WHERE no.org_id = ? AND no.status IN ('invited','active') ORDER BY n.created_at").bind(repo.orgId).all()).results as any[];
    for (const n of nets) n.orgs = (await c.env.DB.prepare("SELECT o.id, o.name, no.status FROM network_orgs no JOIN orgs o ON o.id = no.org_id WHERE no.network_id = ? AND no.status IN ('invited','active') ORDER BY no.created_at").bind(n.id).all()).results;
    return c.json({ networks: nets });
  });
  app.post("/v1/orgs/:org/networks/:net/invite", async (c) => {
    const { repo, address } = await org(c, "owner");
    const { data, raw } = await body(c, S.networkInvite, 1024);
    return idempotent(c, repo, raw, async () => {
      const mine = await c.env.DB.prepare("SELECT status FROM network_orgs WHERE network_id = ? AND org_id = ?").bind(c.req.param("net"), repo.orgId).first<{ status: string }>();
      if (mine?.status !== "active") throw new ApiError("NOT_FOUND", "network not found");
      const target = await c.env.DB.prepare("SELECT id FROM orgs WHERE id = ?").bind(data.org_id).first();
      if (!target) throw new ApiError("NOT_FOUND", "organization not found");
      const r = await c.env.DB.prepare("INSERT INTO network_orgs (network_id,org_id,status,invited_by,created_at) VALUES (?,?,'invited',?,?) ON CONFLICT (network_id,org_id) DO UPDATE SET status='invited', invited_by=excluded.invited_by, created_at=excluded.created_at WHERE network_orgs.status IN ('left','declined','removed')").bind(c.req.param("net"), data.org_id, address, nowS(c)).run();
      if (r.meta.changes !== 1) throw new ApiError("CONFLICT", "organization is already invited or a member");
      await repo.audit(address, "network.invite_org", { network: c.req.param("net"), org_id: data.org_id });
      return { status: 201, json: { network_id: c.req.param("net"), org_id: data.org_id, status: "invited" } };
    });
  });
  app.post("/v1/orgs/:org/networks/:net/join", async (c) => {
    const { repo, address } = await org(c, "owner");
    const r = await c.env.DB.prepare("UPDATE network_orgs SET status='active' WHERE network_id = ? AND org_id = ? AND status = 'invited'").bind(c.req.param("net"), repo.orgId).run();
    if (r.meta.changes !== 1) throw new ApiError("NOT_FOUND", "no pending network invitation for this organization");
    await repo.audit(address, "network.join", { network: c.req.param("net") });
    return c.json({ network_id: c.req.param("net"), status: "active" });
  });
  /** Network-wide discovery: accepted, open obligations whose BOTH parties belong to the network's member organisations. Indexed data; re-verified at snapshot time. */
  app.get("/v1/networks/:net/obligations", async (c) => {
    await needNetworkMember(c, c.req.param("net")!);
    const rows = (await c.env.DB.prepare(`
      WITH addrs AS (SELECT e.address FROM org_entities e JOIN network_orgs no ON no.org_id = e.org_id WHERE no.network_id = ?1 AND no.status = 'active' AND e.status = 'active'
        UNION SELECT m.address FROM members m JOIN network_orgs no ON no.org_id = m.org_id WHERE no.network_id = ?1 AND no.status = 'active' AND NOT EXISTS (SELECT 1 FROM org_entities x WHERE x.org_id = m.org_id AND x.status = 'active'))
      SELECT o.id, o.debtor, o.creditor, o.original_amount, o.remaining, o.state, o.version, o.due, o.priority, o.verified_ledger FROM chain_obligations o
      WHERE o.contract_id = ?2 AND o.state = 'Accepted' AND o.remaining <> '0' AND o.debtor IN (SELECT address FROM addrs) AND o.creditor IN (SELECT address FROM addrs)
      ORDER BY o.updated_ledger DESC, o.id LIMIT 500`).bind(c.req.param("net"), c.env.CLEARING_CONTRACT_ID).all()).results;
    return c.json({ obligations: rows, scope: "both counterparties are members of organisations in this network", source: "indexed from contract events" });
  });
  app.post("/v1/orgs/:org/proposals/:id/share", async (c) => {
    const { repo, address } = await org(c, "accountant");
    const { data, raw } = await body(c, S.share, 1024);
    return idempotent(c, repo, raw, async () => {
      const m = await c.env.DB.prepare("SELECT status FROM network_orgs WHERE network_id = ? AND org_id = ?").bind(data.network_id, repo.orgId).first<{ status: string }>();
      if (m?.status !== "active") throw new ApiError("NOT_FOUND", "network not found");
      if (!(await repo.getProposal(c.req.param("id")!))) throw new ApiError("NOT_FOUND", "proposal not found");
      await c.env.DB.prepare("INSERT INTO proposal_shares (org_id,proposal_id,network_id,shared_by,created_at) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING").bind(repo.orgId, c.req.param("id"), data.network_id, address, nowS(c)).run();
      await repo.audit(address, "proposal.share", { id: c.req.param("id"), network: data.network_id });
      return { status: 200, json: { proposal_id: c.req.param("id"), network_id: data.network_id, shared: true } };
    });
  });
  async function room(c: Context<AppEnv>) {
    const net = c.req.param("net")!, orgId = c.req.param("org")!, id = c.req.param("id")!;
    const s = await needNetworkMember(c, net);
    const shared = await c.env.DB.prepare("SELECT 1 FROM proposal_shares WHERE org_id = ? AND proposal_id = ? AND network_id = ?").bind(orgId, id, net).first();
    if (!shared) throw new ApiError("NOT_FOUND", "proposal not found in this room");
    return { repo: intentRepo(c.env.DB, orgId, c.var.now), orgId, id, address: s.address };
  }
  app.get("/v1/rooms/:net/:org/proposals/:id", async (c) => {
    const { repo, orgId, id } = await room(c);
    return c.json(await proposalDetail(c, repo, orgId, id));
  });
  /** Room participants only ever get the request for THEIR OWN address. */
  app.post("/v1/rooms/:net/:org/proposals/:id/prepare-auth", async (c) => {
    const { repo, id, address } = await room(c);
    const p = await repo.getProposal(id);
    if (!p || !p.plan_json) throw new ApiError("NOT_FOUND", "proposal has no plan");
    if (!["COLLECTING_APPROVALS", "READY"].includes(p.status)) throw new ApiError("CONFLICT", `proposal is ${p.status}; the coordinating organisation must prepare approvals first`);
    const plan = planFromJson(JSON.parse(p.plan_json));
    if (!plan.participants.some((x) => x.address === address)) throw new ApiError("FORBIDDEN", "your address is not a participant of this plan");
    if (plan.expires_ledger < (await c.var.chain.latestLedger())) throw new ApiError("PLAN_EXPIRED", "plan expired");
    let requests;
    try { requests = await c.var.chain.prepareSettleAuth(c.env.CLEARING_CONTRACT_ID, plan); } catch (e) { throw new ApiError("INFEASIBLE", `contract simulation rejected this plan: ${(e as Error).message}`); }
    return c.json({ proposal_id: p.id, requests: requests.filter((r) => r.address === address) });
  });
  app.post("/v1/rooms/:net/:org/proposals/:id/approvals", async (c) => {
    const { repo, orgId, id, address } = await room(c);
    const { data, raw } = await body(c, ApprovalBody, 32 * 1024);
    if (data.address !== address) throw new ApiError("FORBIDDEN", "in a shared room you can only approve for your own address");
    return idempotent(c, repo, raw, () => submitApproval(c, repo, orgId, address, id, data), address);
  });
  /** Approval inbox: proposals waiting for MY signature, from my own organisations and from rooms of networks they belong to. */
  app.get("/v1/me/inbox", async (c) => {
    const s = needSession(c);
    const rows = (await c.env.DB.prepare(`
      SELECT p.org_id, p.id, p.status, p.expires_ledger, p.created_at, o.name AS org_name,
             (SELECT ps.network_id FROM proposal_shares ps WHERE ps.org_id = p.org_id AND ps.proposal_id = p.id AND ps.network_id IN (SELECT network_id FROM network_orgs WHERE status='active' AND org_id IN (SELECT org_id FROM members WHERE address = ?1)) LIMIT 1) AS network_id,
             p.plan_json
      FROM proposals p JOIN orgs o ON o.id = p.org_id
      WHERE p.status = 'COLLECTING_APPROVALS'
        AND (p.org_id IN (SELECT org_id FROM members WHERE address = ?1)
          OR EXISTS (SELECT 1 FROM proposal_shares ps JOIN network_orgs no ON no.network_id = ps.network_id AND no.status = 'active' JOIN members m ON m.org_id = no.org_id AND m.address = ?1 WHERE ps.org_id = p.org_id AND ps.proposal_id = p.id))
      ORDER BY p.created_at DESC LIMIT 100`).bind(s.address).all()).results as any[];
    const out = [];
    for (const r of rows) {
      const plan = JSON.parse(r.plan_json) as PlanJson;
      if (!plan.participants.some((x) => x.address === s.address)) continue;
      const have = await c.env.DB.prepare("SELECT 1 FROM approvals WHERE org_id = ? AND proposal_id = ? AND address = ?").bind(r.org_id, r.id, s.address).first();
      if (have) continue;
      out.push({ org_id: r.org_id, org_name: r.org_name, proposal_id: r.id, network_id: r.network_id, expires_ledger: r.expires_ledger, created_at: r.created_at, participants: plan.participants.length });
    }
    return c.json({ inbox: out });
  });

  app.post("/v1/orgs/:org/proposals/:id/execute", async (c) => {
    const { repo, address, orgId } = await org(c, "treasury_approver");
    const { raw } = await body(c, S.empty, 64);
    return idempotent(c, repo, raw, async () => {
      const id = c.req.param("id");
      const stub = c.env.PROPOSAL_COORDINATOR.getByName(`${orgId}:${id}`);
      const key = c.req.header("idempotency-key")!;
      const out = await stub.execute({ orgId, proposalId: id, idempotencyKey: key, actor: address });
      if (out.kind === "error") throw new ApiError(out.code as any, out.message);
      if (out.kind === "already") return { status: 202, json: { proposal_id: id, status: "SUBMITTING", tx_hash: out.tx_hash, message: "an attempt for this proposal is already in flight" } };
      // Brief bounded wait, then report truthfully. Confirmation only ever comes from chain reconciliation.
      let r: { status: string } = { status: "SUBMITTING" };
      for (let i = 0; i < 3; i++) { await new Promise((res) => setTimeout(res, Number(c.env.EXECUTE_POLL_MS ?? 1500))); r = await reconcileProposal(c.env, c.var.chain, orgId, id, nowS(c)); if (r.status === "CONFIRMED") break; }
      await repo.audit(address, "proposal.execute", { id, tx_hash: out.tx_hash, submit_status: out.status });
      return { status: r.status === "CONFIRMED" ? 200 : 202, json: { proposal_id: id, status: r.status === "CONFIRMED" ? "CONFIRMED" : out.status === "UNKNOWN" ? "SUBMISSION_UNKNOWN" : "SUBMITTING", tx_hash: out.tx_hash,
        note: r.status === "CONFIRMED" ? "confirmed against the on-chain receipt" : "submitted; confirmation will be recorded only after the chain receipt is verified (poll GET proposal)" } };
    });
  });

  // ---------------------------------------------------------------- mutual obligation actions (both parties authorise ONE transaction)
  /** Cancelling an accepted/disputed obligation and resolving a dispute both require the debtor's AND the creditor's authorisation on-chain. */
  const JOINT_STATES: Record<string, string[]> = { cancel: ["Accepted", "Disputed"], resolve_dispute: ["Disputed"] };
  const jointCall = (r: any) => ({ method: r.kind as "cancel" | "resolve_dispute", id: r.obligation_id as string, version: r.obligation_version as number });
  const publicJoint = (r: any, me: string) => {
    const reqs = JSON.parse(r.requests_json) as any[]; const signed = Object.keys(JSON.parse(r.entries_json));
    return { id: r.id, kind: r.kind, obligation_id: r.obligation_id, obligation_version: r.obligation_version, debtor: r.debtor, creditor: r.creditor, remaining: r.remaining, status: r.status, tx_hash: r.tx_hash, ledger: r.ledger,
      expires_ledger: r.expires_ledger, created_by: r.created_by, created_at: r.created_at, signed, my_request: r.status === "COLLECTING" && !signed.includes(me) ? reqs.find((x) => x.address === me) ?? null : null };
  };
  async function refreshJoint(c: Context<AppEnv>, r: any): Promise<any> {
    if (r.status === "SUBMITTED" && r.tx_hash) {
      const st = await c.var.chain.txStatus(r.tx_hash);
      if (st.status === "SUCCESS" || st.status === "FAILED") {
        await c.env.DB.prepare("UPDATE joint_actions SET status=?, ledger=?, updated_at=? WHERE id=? AND status='SUBMITTED'").bind(st.status === "SUCCESS" ? "CONFIRMED" : "FAILED", st.ledger ?? null, nowS(c), r.id).run();
        return { ...r, status: st.status === "SUCCESS" ? "CONFIRMED" : "FAILED", ledger: st.ledger ?? null };
      }
    }
    if (r.status === "COLLECTING" && r.expires_ledger < (await c.var.chain.latestLedger())) {
      await c.env.DB.prepare("UPDATE joint_actions SET status='EXPIRED', updated_at=? WHERE id=? AND status='COLLECTING'").bind(nowS(c), r.id).run();
      return { ...r, status: "EXPIRED" };
    }
    return r;
  }
  app.post("/v1/joint-actions", async (c) => {
    const s = needSession(c);
    const { data } = await body(c, S.jointCreate, 1024);
    const contract = c.env.CLEARING_CONTRACT_ID;
    const o = await c.var.chain.getObligation(contract, data.obligation_id);
    if (!o) throw new ApiError("NOT_FOUND", "obligation not found on chain");
    if (s.address !== o.debtor && s.address !== o.creditor) throw new ApiError("FORBIDDEN", "only a party to the obligation can start a mutual action");
    if (!JOINT_STATES[data.kind]!.includes(o.state)) throw new ApiError("CONFLICT", `${data.kind} is not possible while the obligation is ${o.state}`);
    const open = await c.env.DB.prepare("SELECT * FROM joint_actions WHERE contract_id=? AND obligation_id=? AND kind=? AND obligation_version=? AND status IN ('COLLECTING','SUBMITTED')").bind(contract, o.id, data.kind, o.version).first<any>();
    if (open) return c.json(publicJoint(open, s.address));
    let requests;
    try { requests = await c.var.chain.prepareJointAuth(contract, { method: data.kind, id: o.id, version: o.version }); }
    catch (e) { throw new ApiError("INFEASIBLE", `contract simulation rejected this action: ${(e as Error).message}`); }
    const addrs = requests.map((r) => r.address).sort().join();
    if (requests.length !== 2 || addrs !== [o.debtor, o.creditor].sort().join()) throw new ApiError("INFEASIBLE", "unexpected authorisation set for this action");
    const id = randomId("jnt"), t = nowS(c);
    await c.env.DB.prepare("INSERT INTO joint_actions (id,contract_id,kind,obligation_id,obligation_version,debtor,creditor,remaining,requests_json,status,expires_ledger,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,'COLLECTING',?,?,?,?)")
      .bind(id, contract, data.kind, o.id, o.version, o.debtor, o.creditor, o.remaining, JSON.stringify(requests), Math.min(...requests.map((r) => r.valid_until)), s.address, t, t).run();
    return c.json(publicJoint(await c.env.DB.prepare("SELECT * FROM joint_actions WHERE id=?").bind(id).first<any>(), s.address), 201);
  });
  app.get("/v1/me/joint-actions", async (c) => {
    const s = needSession(c);
    const rows = (await c.env.DB.prepare("SELECT * FROM joint_actions WHERE contract_id=?1 AND (debtor=?2 OR creditor=?2) AND (status IN ('COLLECTING','SUBMITTED') OR updated_at > ?3) ORDER BY created_at DESC LIMIT 50").bind(c.env.CLEARING_CONTRACT_ID, s.address, nowS(c) - 86400).all()).results as any[];
    const out = []; for (const r of rows) out.push(publicJoint(await refreshJoint(c, r), s.address));
    return c.json({ actions: out });
  });
  app.get("/v1/obligations/:id/joint-actions", async (c) => {
    const s = needSession(c);
    const rows = (await c.env.DB.prepare("SELECT * FROM joint_actions WHERE contract_id=? AND obligation_id=? AND (debtor=? OR creditor=?) ORDER BY created_at DESC LIMIT 20").bind(c.env.CLEARING_CONTRACT_ID, c.req.param("id"), s.address, s.address).all()).results as any[];
    const out = []; for (const r of rows) out.push(publicJoint(await refreshJoint(c, r), s.address));
    return c.json({ actions: out });
  });
  app.post("/v1/joint-actions/:id/signatures", async (c) => {
    const s = needSession(c);
    const { data } = await body(c, ApprovalBody, 32 * 1024);
    let r = await c.env.DB.prepare("SELECT * FROM joint_actions WHERE id=? AND (debtor=? OR creditor=?)").bind(c.req.param("id"), s.address, s.address).first<any>();
    if (!r) throw new ApiError("NOT_FOUND", "no such action for your address");
    if (data.address !== s.address) throw new ApiError("FORBIDDEN", "you can only sign for your own address");
    r = await refreshJoint(c, r);
    if (r.status !== "COLLECTING") throw new ApiError("CONFLICT", `action is ${r.status}`);
    let signed: string;
    try { signed = await c.var.chain.completeJointEntry(c.env.CLEARING_CONTRACT_ID, jointCall(r), { address: data.address, entry_xdr: data.entry_xdr, valid_until: data.valid_until, signature: b64.dec(data.signature_b64) }); }
    catch (e) { throw new ApiError("CERT_INVALID", `authorisation rejected: ${(e as Error).message}`); }
    const entries = JSON.parse(r.entries_json); entries[data.address] = await seal(c.env.AUTH_ENC_KEY, `joint|${r.id}|${data.address}`, signed);
    const upd = await c.env.DB.prepare("UPDATE joint_actions SET entries_json=?, updated_at=? WHERE id=? AND status='COLLECTING'").bind(JSON.stringify(entries), nowS(c), r.id).run();
    if (upd.meta.changes !== 1) throw new ApiError("CONFLICT", "action changed; reload");
    if (Object.keys(entries).length < 2) return c.json(publicJoint({ ...r, entries_json: JSON.stringify(entries) }, s.address));
    // both parties authorised: claim the single submission atomically, then build and send
    const claim = await c.env.DB.prepare("UPDATE joint_actions SET status='SUBMITTED', updated_at=? WHERE id=? AND status='COLLECTING'").bind(nowS(c), r.id).run();
    if (claim.meta.changes !== 1) return c.json(publicJoint(await c.env.DB.prepare("SELECT * FROM joint_actions WHERE id=?").bind(r.id).first<any>(), s.address));
    try {
      const opened: string[] = []; for (const a of [r.debtor, r.creditor]) opened.push(await (await import("./crypto")).open(c.env.AUTH_ENC_KEY, `joint|${r.id}|${a}`, entries[a]));
      const tx = await c.var.chain.buildJointTx(c.env.CLEARING_CONTRACT_ID, jointCall(r), opened);
      await c.env.DB.prepare("UPDATE joint_actions SET tx_hash=?, updated_at=? WHERE id=?").bind(tx.hash, nowS(c), r.id).run();
      const sent = await c.var.chain.sendTransaction(tx.xdr);
      if (sent.status === "ERROR") { await c.env.DB.prepare("UPDATE joint_actions SET status='FAILED', updated_at=? WHERE id=?").bind(nowS(c), r.id).run(); throw new ApiError("CONFLICT", `network refused the transaction: ${sent.error ?? "error"}`); }
    } catch (e) {
      if (e instanceof ApiError) throw e;
      await c.env.DB.prepare("UPDATE joint_actions SET status='FAILED', updated_at=? WHERE id=?").bind(nowS(c), r.id).run();
      throw new ApiError("INFEASIBLE", `could not submit: ${(e as Error).message}`);
    }
    return c.json(publicJoint(await refreshJoint(c, await c.env.DB.prepare("SELECT * FROM joint_actions WHERE id=?").bind(r.id).first<any>()), s.address));
  });

  // ---------------------------------------------------------------- invoice history (contract events for one obligation)
  app.get("/v1/obligations/:id/history", async (c) => {
    await rateLimit(c, "events", 120, 60);
    const id = c.req.param("id")!; if (!HEX64.test(id)) throw new ApiError("BAD_REQUEST", "id must be 64 hex characters");
    const rows = (await c.env.DB.prepare("SELECT event_id, ledger, tx_hash, topic, payload_json FROM chain_events WHERE contract_id = ? AND instr(payload_json, ?) > 0 ORDER BY ledger, event_id LIMIT 200").bind(c.env.CLEARING_CONTRACT_ID, id).all<any>()).results;
    const events = rows.map((r) => ({ event_id: r.event_id, ledger: r.ledger, tx_hash: r.tx_hash, topic: r.topic, payload: JSON.parse(r.payload_json) })).filter((e) => JSON.stringify(e.payload).includes(id));
    return c.json({ obligation_id: id, events, source: "indexed contract events", note: "Ledger numbers and transaction hashes link every entry to public chain data." });
  });

  // ---------------------------------------------------------------- financial entities (on-chain parties) are separate from workspace members
  app.get("/v1/orgs/:org/entities", async (c) => {
    const { repo } = await org(c, "reviewer");
    return c.json({ entities: (await c.env.DB.prepare("SELECT address, label, status, requested_by, created_at, resolved_at FROM org_entities WHERE org_id = ? ORDER BY created_at").bind(repo.orgId).all()).results });
  });
  app.post("/v1/orgs/:org/entities", async (c) => {
    const { repo, address } = await org(c, "owner");
    const { data, raw } = await body(c, S.entityAdd, 1024);
    return idempotent(c, repo, raw, async () => {
      const r = await c.env.DB.prepare("INSERT INTO org_entities (org_id,address,label,status,requested_by,created_at) VALUES (?,?,?,'pending',?,?) ON CONFLICT (org_id,address) DO UPDATE SET status='pending', label=excluded.label, resolved_at=NULL WHERE org_entities.status='revoked'").bind(repo.orgId, data.address, data.label, address, nowS(c)).run();
      if (r.meta.changes !== 1) throw new ApiError("CONFLICT", "this address is already an entity of the organisation");
      await repo.audit(address, "entity.request", { address: data.address });
      return { status: 201, json: { address: data.address, label: data.label, status: "pending", note: "The wallet that controls this address must consent with its own signed-in session before it becomes active." } };
    });
  });
  app.get("/v1/me/entity-requests", async (c) => {
    const s = needSession(c);
    return c.json({ requests: (await c.env.DB.prepare("SELECT e.org_id, o.name AS org_name, e.label, e.created_at FROM org_entities e JOIN orgs o ON o.id = e.org_id WHERE e.address = ? AND e.status = 'pending'").bind(s.address).all()).results });
  });
  for (const verb of ["accept", "decline"] as const) {
    app.post(`/v1/orgs/:org/entities/me/${verb}`, async (c) => {
      const s = needSession(c);
      const r = await c.env.DB.prepare("UPDATE org_entities SET status=?, resolved_at=? WHERE org_id=? AND address=? AND status='pending'").bind(verb === "accept" ? "active" : "revoked", nowS(c), c.req.param("org"), s.address).run();
      if (r.meta.changes !== 1) throw new ApiError("NOT_FOUND", "no pending entity request for your address in this organisation");
      await intentRepo(c.env.DB, c.req.param("org")!, c.var.now).audit(s.address, `entity.${verb}`, { address: s.address });
      return c.json({ org_id: c.req.param("org"), address: s.address, status: verb === "accept" ? "active" : "revoked" });
    });
  }
  app.delete("/v1/orgs/:org/entities/:address", async (c) => {
    const { repo, address } = await org(c, "owner");
    const r = await c.env.DB.prepare("UPDATE org_entities SET status='revoked', resolved_at=? WHERE org_id=? AND address=? AND status IN ('pending','active')").bind(nowS(c), repo.orgId, c.req.param("address")).run();
    if (r.meta.changes !== 1) throw new ApiError("NOT_FOUND", "no such entity");
    await repo.audit(address, "entity.revoke", { address: c.req.param("address") });
    return c.json({ address: c.req.param("address"), status: "revoked" });
  });

  // ---------------------------------------------------------------- network membership can end
  app.post("/v1/orgs/:org/networks/:net/leave", async (c) => {
    const { repo, address } = await org(c, "owner");
    const r = await c.env.DB.prepare("UPDATE network_orgs SET status=CASE status WHEN 'invited' THEN 'declined' ELSE 'left' END WHERE network_id = ? AND org_id = ? AND status IN ('invited','active')").bind(c.req.param("net"), repo.orgId).run();
    if (r.meta.changes !== 1) throw new ApiError("NOT_FOUND", "your organization is not in this network");
    await c.env.DB.prepare("DELETE FROM proposal_shares WHERE network_id = ? AND org_id = ?").bind(c.req.param("net"), repo.orgId).run();
    await repo.audit(address, "network.leave", { network: c.req.param("net") });
    return c.json({ network_id: c.req.param("net"), status: "left" });
  });
  app.post("/v1/orgs/:org/networks/:net/remove", async (c) => {
    const { repo, address } = await org(c, "owner");
    const { data } = await body(c, S.networkRemove, 1024);
    const net = await c.env.DB.prepare("SELECT created_by_org FROM networks WHERE id = ?").bind(c.req.param("net")).first<{ created_by_org: string }>();
    if (!net || net.created_by_org !== repo.orgId) throw new ApiError("FORBIDDEN", "only the organisation that created the network can remove a member");
    if (data.org_id === repo.orgId) throw new ApiError("BAD_REQUEST", "the creating organisation cannot remove itself; leave instead");
    const r = await c.env.DB.prepare("UPDATE network_orgs SET status='removed' WHERE network_id = ? AND org_id = ? AND status IN ('invited','active')").bind(c.req.param("net"), data.org_id).run();
    if (r.meta.changes !== 1) throw new ApiError("NOT_FOUND", "that organization is not in this network");
    await c.env.DB.prepare("DELETE FROM proposal_shares WHERE network_id = ? AND org_id = ?").bind(c.req.param("net"), data.org_id).run();
    await repo.audit(address, "network.remove_org", { network: c.req.param("net"), org_id: data.org_id });
    return c.json({ network_id: c.req.param("net"), org_id: data.org_id, status: "removed" });
  });

  return app;
}

function publicProposal(p: any) {
  return { id: p.id, status: p.status, solve_status: p.solve_status, batch_id: p.batch_id, cert_hash: p.cert_hash, verified_ok: !!p.verified_ok, expires_ledger: p.expires_ledger, version: p.version,
    created_at: p.created_at, updated_at: p.updated_at, tx_hash: p.tx_hash, evidence_ledger: p.evidence_ledger, verified_at: p.verified_at };
}
