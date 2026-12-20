/** ProposalCoordinator: a Durable Object used ONLY as a scratch lock for single-flight settlement submission.
 *  It holds no financial truth. Correctness never depends on it: the on-chain batch_id replay protection and the D1
 *  write-ahead execution_attempts row (UNIQUE tx_hash / idempotency key) are the real guards; this prevents two concurrent
 *  requests from both building and sending a transaction for the same proposal. */
import { DurableObject } from "cloudflare:workers";
import { intentRepo, randomId, ConflictError } from "@clearing-confidential/db";
import type { Env } from "./env";
import { getChain } from "./hooks";
import { planFromJson, type PlanJson } from "./plan-json";
import { open } from "./crypto";
import { reconcileProposal, withLease } from "./reconcile";

export interface ExecuteRequest { orgId: string; proposalId: string; idempotencyKey: string; actor: string }
export type ExecuteOutcome =
  | { kind: "submitted"; tx_hash: string; status: "PENDING" | "UNKNOWN"; attempt_id: string }
  | { kind: "already"; tx_hash: string; attempt_status: string }
  | { kind: "error"; code: string; message: string };

/** The relayer account is a single Stellar source: two transactions built from the same on-chain sequence collide (tx_bad_seq),
 *  and a PENDING tx does not advance the chain sequence until inclusion. Build+send is therefore serialised across ALL proposals
 *  by a D1 lease ("relayer"), and the lease is held until the previous tx from this relayer is no longer pending (see waitSeq). */
const RELAYER_LEASE = "relayer", RELAYER_TTL_S = 30;
async function sleep(ms: number) { await new Promise((r) => setTimeout(r, ms)); }

export class ProposalCoordinator extends DurableObject<Env> {
  async execute(req: ExecuteRequest): Promise<ExecuteOutcome> {
    const env = this.env, now = Math.floor(Date.now() / 1000);
    const repo = intentRepo(env.DB, req.orgId, () => now);
    const chain = getChain(env);

    const prior = await env.DB.prepare("SELECT * FROM execution_attempts WHERE org_id = ? AND proposal_id = ? ORDER BY submitted_at DESC LIMIT 1").bind(req.orgId, req.proposalId).first<any>();
    if (prior && ["SUBMITTING", "PENDING"].includes(prior.status)) return { kind: "already", tx_hash: prior.tx_hash, attempt_status: prior.status };

    const p = await repo.getProposal(req.proposalId);
    if (!p || !p.plan_json) return { kind: "error", code: "NOT_FOUND", message: "proposal has no plan" };
    if (p.status !== "READY") return { kind: "error", code: "CONFLICT", message: `proposal is ${p.status}, not READY` };
    const plan = planFromJson(JSON.parse(p.plan_json) as PlanJson);
    const latest = await chain.latestLedger();
    if (plan.expires_ledger < latest) { await repo.transition(p.id, p.version, "READY", "EXPIRED").catch(() => {}); return { kind: "error", code: "PLAN_EXPIRED", message: "plan expired; create a new proposal" }; }

    const approvals = await repo.listApprovals(p.id);
    const have = new Set(approvals.map((a: any) => a.address));
    const missing = plan.participants.filter((x) => !have.has(x.address)).map((x) => x.address);
    if (missing.length) return { kind: "error", code: "APPROVAL_MISSING", message: `missing approvals: ${missing.join(",")}` };
    const entries: string[] = [];
    for (const a of approvals) entries.push(await open(env.AUTH_ENC_KEY, `${req.orgId}|${p.id}|${a.address}`, a.auth_entry_enc));

    // Serialise relayer sequence usage across proposals; wait (bounded) for the lease instead of failing immediately.
    for (let i = 0; i < 40; i++) {
      const r = await withLease(env, RELAYER_LEASE, RELAYER_TTL_S, Math.floor(Date.now() / 1000), () => this.buildAndSend(req, p, plan, entries, repo, now));
      if (r !== "LEASE_HELD") return r;
      await sleep(250);
    }
    return { kind: "error", code: "RELAYER_BUSY", message: "another settlement is being submitted; retry shortly (nothing was submitted)" };
  }

  private async buildAndSend(req: ExecuteRequest, p: any, plan: ReturnType<typeof planFromJson>, entries: string[], repo: ReturnType<typeof intentRepo>, now: number): Promise<ExecuteOutcome> {
    const env = this.env, chain = getChain(env);
    // re-check under the lease: a concurrent execute of the same proposal may have won the lease first
    const cur0 = await repo.getProposal(p.id);
    const prior2 = await env.DB.prepare("SELECT * FROM execution_attempts WHERE org_id = ? AND proposal_id = ? ORDER BY submitted_at DESC LIMIT 1").bind(req.orgId, p.id).first<any>();
    if (prior2 && ["SUBMITTING", "PENDING"].includes(prior2.status)) return { kind: "already", tx_hash: prior2.tx_hash, attempt_status: prior2.status };
    if (!cur0 || cur0.status !== "READY") return { kind: "error", code: "CONFLICT", message: `proposal is ${cur0?.status ?? "missing"}, not READY` };
    const st = await env.DB.prepare("SELECT last_seq, updated_at FROM relayer_state WHERE name='relayer'").first<{ last_seq: string; updated_at: number }>();
    // txs carry a 120 s timebound: after that window every earlier submission has either landed (chain sequence advanced) or expired,
    // so a stale hint is ignored (otherwise an expired tx would leave a permanent sequence gap).
    const minNext = st && now - st.updated_at < 125 ? (BigInt(st.last_seq) + 1n).toString() : undefined;
    let built: { xdr: string; hash: string; sequence?: string };
    try { built = await chain.buildSettleTx(env.CLEARING_CONTRACT_ID, plan, entries, minNext); }
    catch (e) { return { kind: "error", code: "INFEASIBLE", message: `final simulation failed: ${(e as Error).message}` }; }

    // WRITE-AHEAD: the tx hash is durable (and the proposal is SUBMITTING) BEFORE the network sees the transaction.
    const attemptId = randomId("att");
    try {
      await env.DB.batch([
        env.DB.prepare(`UPDATE proposals SET status='SUBMITTING', version=version+1, updated_at=? WHERE org_id=? AND id=? AND version=? AND status='READY'`).bind(now, req.orgId, p.id, p.version),
        env.DB.prepare("INSERT INTO write_guard (v) SELECT CASE WHEN changes()=1 THEN 1 END"),
        env.DB.prepare(`INSERT INTO execution_attempts (org_id,id,proposal_id,idempotency_key,tx_hash,status,submitted_at) VALUES (?,?,?,?,?,'SUBMITTING',?)`).bind(req.orgId, attemptId, p.id, req.idempotencyKey, built.hash, now),
        env.DB.prepare("DELETE FROM write_guard"),
      ]);
    } catch (e) {
      return { kind: "error", code: e instanceof ConflictError || /write_guard|UNIQUE/.test(String(e)) ? "CONFLICT" : "INTERNAL", message: "could not record attempt; nothing was submitted" };
    }

    let status: "PENDING" | "UNKNOWN" = "UNKNOWN";
    try {
      const sent = await chain.sendTransaction(built.xdr);
      if (sent.status === "PENDING" || sent.status === "DUPLICATE") {
        status = "PENDING";   // written under the relayer lease, and the built sequence is always >= the stored hint+1, so this is monotone
        if (built.sequence) await env.DB.prepare(`INSERT INTO relayer_state (name,last_seq,updated_at) VALUES ('relayer',?,?) ON CONFLICT(name) DO UPDATE SET last_seq=excluded.last_seq, updated_at=excluded.updated_at`).bind(built.sequence, now).run();
      }
      else if (sent.status === "ERROR") {
        await env.DB.prepare("UPDATE execution_attempts SET status='FAILED', error=?, resolved_at=? WHERE org_id=? AND id=?").bind(String(sent.error ?? "rejected"), now, req.orgId, attemptId).run();
        const cur = await repo.getProposal(p.id);
        if (cur) await repo.transition(p.id, cur.version, "SUBMITTING", "READY").catch(() => {});
        return { kind: "error", code: "INFEASIBLE", message: `network rejected the transaction: ${sent.error ?? "unknown"}` };
      }
    } catch { status = "UNKNOWN"; }   // we cannot tell whether it landed: SUBMISSION_UNKNOWN, resolved by hash
    await env.DB.prepare("UPDATE execution_attempts SET status=? WHERE org_id=? AND id=?").bind(status, req.orgId, attemptId).run();
    if (status === "UNKNOWN") { const cur = await repo.getProposal(p.id); if (cur) await repo.transition(p.id, cur.version, "SUBMITTING", "UNKNOWN").catch(() => {}); }
    return { kind: "submitted", tx_hash: built.hash, status, attempt_id: attemptId };
  }

  /** Same-DO helper so the HTTP layer can also resolve after a short wait. */
  async resolve(orgId: string, proposalId: string) { return reconcileProposal(this.env, getChain(this.env), orgId, proposalId); }
}
