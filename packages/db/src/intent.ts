/** Org-scoped repository for PRIVATE INTENT data. D1 has no row-level security, so tenant isolation is enforced here:
 *  every query takes the org id from the closure (never from a caller-supplied row) and every table key is
 *  composite (org_id, ...). Request handlers receive only this object (never a raw D1Database), and
 *  chain_* tables are not reachable through it. */
import { ConflictError, guardedBatch } from "./guard.js";
import { randomId, sha256Hex } from "./ids.js";

export type ProposalStatus =
  | "DRAFT" | "SOLVED" | "VERIFIED" | "COLLECTING_APPROVALS" | "READY" | "SUBMITTING"
  | "CONFIRMED" | "REJECTED" | "UNKNOWN" | "STALE" | "EXPIRED";

/** Statuses a handler may set. CONFIRMED is deliberately absent: only the reconciler may confirm. */
export type HandlerStatus = Exclude<ProposalStatus, "CONFIRMED">;

export interface ProposalRow {
  org_id: string; id: string; snapshot_id: string; status: ProposalStatus; solve_status: string;
  result_json: string; plan_json: string | null; batch_id: string | null; cert_hash: string | null;
  expires_ledger: number | null; verified_ok: number; version: number; created_by: string;
  created_at: number; updated_at: number; tx_hash: string | null; evidence_ledger: number | null; verified_at: number | null;
}

const ALLOWED: Record<string, HandlerStatus[]> = {
  DRAFT: ["SOLVED", "REJECTED", "EXPIRED", "STALE"],
  SOLVED: ["VERIFIED", "REJECTED", "STALE", "EXPIRED"],
  VERIFIED: ["COLLECTING_APPROVALS", "REJECTED", "STALE", "EXPIRED"],
  COLLECTING_APPROVALS: ["READY", "REJECTED", "STALE", "EXPIRED"],
  READY: ["SUBMITTING", "COLLECTING_APPROVALS", "REJECTED", "STALE", "EXPIRED"],
  SUBMITTING: ["UNKNOWN", "READY", "REJECTED", "STALE"],
  UNKNOWN: ["READY", "STALE", "REJECTED"],
};

export function transitionAllowed(from: ProposalStatus, to: ProposalStatus): boolean {
  return (ALLOWED[from] ?? []).includes(to as HandlerStatus);
}

export type IdempotentOutcome =
  | { kind: "fresh" }
  | { kind: "replay"; status: number; body: string }
  | { kind: "mismatch" }
  | { kind: "in_flight" };

export function intentRepo(db: D1Database, orgId: string, clock: () => number = () => Math.floor(Date.now() / 1000)) {
  if (!orgId) throw new Error("orgId required");
  const now = clock;

  return {
    orgId,

    async role(address: string): Promise<"owner" | "treasury_approver" | "accountant" | "reviewer" | null> {
      const r = await db.prepare("SELECT role FROM members WHERE org_id = ? AND address = ?").bind(orgId, address).first<{ role: any }>();
      return r?.role ?? null;
    },

    async audit(actor: string, action: string, detail: unknown) {
      await db.prepare("INSERT INTO audit_log (org_id, actor, action, detail_json, created_at) VALUES (?,?,?,?,?)")
        .bind(orgId, actor, action, JSON.stringify(detail), now()).run();
    },

    /** Idempotency-Key protocol. Same key + same request hash replays the stored response; same key + different request is rejected. */
    async beginIdempotent(key: string, requestSha256: string): Promise<IdempotentOutcome> {
      const ins = await db.prepare("INSERT OR IGNORE INTO idempotency_keys (org_id, key, request_sha256, created_at) VALUES (?,?,?,?)")
        .bind(orgId, key, requestSha256, now()).run();
      if (ins.meta.changes === 1) return { kind: "fresh" };
      const r = await db.prepare("SELECT request_sha256, status_code, response_json FROM idempotency_keys WHERE org_id = ? AND key = ?")
        .bind(orgId, key).first<{ request_sha256: string; status_code: number | null; response_json: string | null }>();
      if (!r) return { kind: "in_flight" };
      if (r.request_sha256 !== requestSha256) return { kind: "mismatch" };
      if (r.status_code == null || r.response_json == null) return { kind: "in_flight" };
      return { kind: "replay", status: r.status_code, body: r.response_json };
    },
    async finishIdempotent(key: string, status: number, body: string) {
      await db.prepare("UPDATE idempotency_keys SET status_code = ?, response_json = ? WHERE org_id = ? AND key = ? AND status_code IS NULL")
        .bind(status, body, orgId, key).run();
    },

    async putSnapshot(s: { contract_id: string; ledger: number; snapshot_hash: string; snapshot_json: string; created_by: string }) {
      const id = randomId("snap");
      // snapshots are content-addressed per org: re-uploading the same snapshot returns the existing row
      await db.prepare("INSERT OR IGNORE INTO snapshots (org_id, id, contract_id, ledger, snapshot_hash, snapshot_json, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(orgId, id, s.contract_id, s.ledger, s.snapshot_hash, s.snapshot_json, s.created_by, now()).run();
      const row = await db.prepare("SELECT id FROM snapshots WHERE org_id = ? AND snapshot_hash = ?").bind(orgId, s.snapshot_hash).first<{ id: string }>();
      return row!.id;
    },
    async getSnapshot(id: string) {
      return db.prepare("SELECT * FROM snapshots WHERE org_id = ? AND id = ?").bind(orgId, id).first<any>();
    },

    async createProposal(p: { snapshot_id: string; solve_status: string; result_json: string; created_by: string; status?: "DRAFT" | "SOLVED" | "VERIFIED"; verified_ok?: boolean }) {
      const id = randomId("prop");
      const t = now();
      await db.prepare(`INSERT INTO proposals (org_id, id, snapshot_id, status, solve_status, result_json, verified_ok, created_by, created_at, updated_at)
                        VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .bind(orgId, id, p.snapshot_id, p.status ?? "SOLVED", p.solve_status, p.result_json, p.verified_ok ? 1 : 0, p.created_by, t, t).run();
      return id;
    },
    async getProposal(id: string): Promise<ProposalRow | null> {
      return db.prepare("SELECT * FROM proposals WHERE org_id = ? AND id = ?").bind(orgId, id).first<ProposalRow>();
    },
    async listProposals(limit = 50): Promise<ProposalRow[]> {
      const r = await db.prepare("SELECT * FROM proposals WHERE org_id = ? ORDER BY created_at DESC, id DESC LIMIT ?").bind(orgId, Math.min(limit, 200)).all<ProposalRow>();
      return r.results;
    },

    /** Optimistic status transition: succeeds only if the row is still at `expectedVersion` AND the transition is legal. */
    async transition(id: string, expectedVersion: number, from: ProposalStatus, to: HandlerStatus, extra: { plan_json?: string; batch_id?: string; cert_hash?: string; expires_ledger?: number; verified_ok?: boolean } = {}) {
      if (!transitionAllowed(from, to)) throw new ConflictError(`illegal transition ${from} -> ${to}`);
      await guardedBatch(
        db,
        db.prepare(`UPDATE proposals SET status = ?, version = version + 1, updated_at = ?,
                      plan_json = COALESCE(?, plan_json), batch_id = COALESCE(?, batch_id), cert_hash = COALESCE(?, cert_hash),
                      expires_ledger = COALESCE(?, expires_ledger), verified_ok = COALESCE(?, verified_ok)
                    WHERE org_id = ? AND id = ? AND version = ? AND status = ?`)
          .bind(to, now(), extra.plan_json ?? null, extra.batch_id ?? null, extra.cert_hash ?? null, extra.expires_ledger ?? null,
                extra.verified_ok === undefined ? null : extra.verified_ok ? 1 : 0, orgId, id, expectedVersion, from),
        [db.prepare("INSERT INTO audit_log (org_id, actor, action, detail_json, created_at) VALUES (?,?,?,?,?)")
          .bind(orgId, "system", "proposal.transition", JSON.stringify({ id, from, to, expectedVersion }), now())],
      );
    },

    async putApproval(proposalId: string, address: string, authEntryEnc: string, expiresAt: number) {
      await db.prepare(`INSERT INTO approvals (org_id, proposal_id, address, auth_entry_enc, expires_at, created_at) VALUES (?,?,?,?,?,?)
                        ON CONFLICT (org_id, proposal_id, address) DO UPDATE SET auth_entry_enc = excluded.auth_entry_enc, expires_at = excluded.expires_at`)
        .bind(orgId, proposalId, address, authEntryEnc, expiresAt, now()).run();
    },
    async listApprovals(proposalId: string) {
      const r = await db.prepare("SELECT address, auth_entry_enc, expires_at FROM approvals WHERE org_id = ? AND proposal_id = ? AND expires_at > ?").bind(orgId, proposalId, now()).all<any>();
      return r.results;
    },

    async listObligationMeta(contractId: string, limit = 200) {
      const r = await db.prepare("SELECT * FROM obligation_meta WHERE org_id = ? AND contract_id = ? ORDER BY created_at DESC, obligation_id LIMIT ?").bind(orgId, contractId, Math.min(limit, 500)).all<any>();
      return r.results;
    },
    async putObligationMeta(m: { contract_id: string; obligation_id: string; external_ref?: string; counterparty_label?: string; notes?: string; created_by: string }) {
      await db.prepare(`INSERT INTO obligation_meta (org_id, contract_id, obligation_id, external_ref, counterparty_label, notes, created_by, created_at)
                        VALUES (?,?,?,?,?,?,?,?)
                        ON CONFLICT (org_id, contract_id, obligation_id) DO UPDATE SET external_ref = excluded.external_ref, counterparty_label = excluded.counterparty_label, notes = excluded.notes`)
        .bind(orgId, m.contract_id, m.obligation_id, m.external_ref ?? null, m.counterparty_label ?? null, m.notes ?? null, m.created_by, now()).run();
    },

    async auditTail(limit = 100) {
      const r = await db.prepare("SELECT id, actor, action, detail_json, created_at FROM audit_log WHERE org_id = ? ORDER BY id DESC LIMIT ?").bind(orgId, Math.min(limit, 500)).all<any>();
      return r.results;
    },
  };
}
export type IntentRepo = ReturnType<typeof intentRepo>;
export { sha256Hex };
