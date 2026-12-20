/** Chain projections. Only the reconciler/indexer should import `chainWriter`; request handlers only get `chainReader`
 *  (read-only, public-by-nature data). Soroban is authoritative: nothing here lets D1 independently decide that an
 *  obligation was discharged or a settlement confirmed. A proposal becomes CONFIRMED only through `confirmProposal`,
 *  which requires a matching chain_receipts row (itself requiring a 64-char tx hash and ledger > 0). */
import { guardedBatch } from "./guard.js";
import { assertMoney } from "./money.js";

export interface ChainObligation {
  id: string; version: number; debtor: string; creditor: string; original_amount: string; remaining: string;
  state: "Proposed" | "Accepted" | "Disputed" | "Rejected" | "Cancelled" | "Settled";
  due: number; partial_allowed: boolean; priority: number; doc_commitment: string;
  created_ledger: number; updated_ledger: number;
}
export interface ChainReceipt {
  batch_id: string; tx_hash: string; ledger: number; gross_discharge: string; cash_moved: string;
  snapshot_hash: string; cert_hash: string; transfers_hash: string; receipt_json: string;
}

export function chainReader(db: D1Database) {
  return {
    async obligationsFor(contractId: string, party: string, limit = 200) {
      const r = await db.prepare(`SELECT * FROM chain_obligations WHERE contract_id = ? AND (debtor = ? OR creditor = ?) ORDER BY updated_ledger DESC, id LIMIT ?`)
        .bind(contractId, party, party, Math.min(limit, 500)).all<any>();
      return r.results;
    },
    async receipt(contractId: string, batchId: string) {
      return db.prepare("SELECT * FROM chain_receipts WHERE contract_id = ? AND batch_id = ?").bind(contractId, batchId).first<any>();
    },
    async cursor(contractId: string) {
      return db.prepare("SELECT * FROM indexer_cursor WHERE contract_id = ?").bind(contractId).first<any>();
    },
  };
}

export function chainWriter(db: D1Database, clock: () => number = () => Math.floor(Date.now() / 1000)) {
  return {
    /** Upsert a verified-from-chain obligation. Money fields are validated canonical before they touch SQL. */
    upsertObligation(contractId: string, o: ChainObligation, verifiedLedger: number): D1PreparedStatement {
      assertMoney(o.original_amount, "original_amount"); assertMoney(o.remaining, "remaining");
      return db.prepare(`INSERT INTO chain_obligations (contract_id,id,version,debtor,creditor,original_amount,remaining,state,due,partial_allowed,priority,doc_commitment,created_ledger,updated_ledger,verified_ledger)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT (contract_id, id) DO UPDATE SET version=excluded.version, remaining=excluded.remaining, state=excluded.state, due=excluded.due,
          updated_ledger=excluded.updated_ledger, verified_ledger=excluded.verified_ledger
        WHERE excluded.version >= chain_obligations.version`)
        .bind(contractId, o.id, o.version, o.debtor, o.creditor, o.original_amount, o.remaining, o.state, o.due, o.partial_allowed ? 1 : 0, o.priority, o.doc_commitment, o.created_ledger, o.updated_ledger, verifiedLedger);
    },
    insertEvent(e: { event_id: string; contract_id: string; ledger: number; tx_hash: string; topic: string; payload_json: string }): D1PreparedStatement {
      return db.prepare("INSERT OR IGNORE INTO chain_events (event_id,contract_id,ledger,tx_hash,topic,payload_json,ingested_at) VALUES (?,?,?,?,?,?,?)")
        .bind(e.event_id, e.contract_id, e.ledger, e.tx_hash, e.topic, e.payload_json, clock());
    },
    upsertReceipt(contractId: string, r: ChainReceipt): D1PreparedStatement {
      assertMoney(r.gross_discharge, "gross_discharge"); assertMoney(r.cash_moved, "cash_moved");
      return db.prepare(`INSERT OR IGNORE INTO chain_receipts (contract_id,batch_id,tx_hash,ledger,gross_discharge,cash_moved,snapshot_hash,cert_hash,transfers_hash,receipt_json,verified_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(contractId, r.batch_id, r.tx_hash, r.ledger, r.gross_discharge, r.cash_moved, r.snapshot_hash, r.cert_hash, r.transfers_hash, r.receipt_json, clock());
    },
    upsertPolicy(contractId: string, p: Parameters<typeof upsertPolicyStmt>[2], verifiedLedger: number): D1PreparedStatement { return upsertPolicyStmt(db, contractId, p, verifiedLedger); },
    setCursor(contractId: string, lastLedger: number, lastEventId: string | null, gap: boolean): D1PreparedStatement {
      return db.prepare(`INSERT INTO indexer_cursor (contract_id,last_ledger,last_event_id,gap_detected,updated_at) VALUES (?,?,?,?,?)
        ON CONFLICT (contract_id) DO UPDATE SET last_ledger=excluded.last_ledger, last_event_id=excluded.last_event_id, gap_detected=excluded.gap_detected, updated_at=excluded.updated_at`)
        .bind(contractId, lastLedger, lastEventId, gap ? 1 : 0, clock());
    },
    recordDiscrepancy(contractId: string, kind: string, subject: string, d1: unknown, chain: unknown): D1PreparedStatement {
      return db.prepare("INSERT INTO reconcile_discrepancies (contract_id,kind,subject,d1_json,chain_json,detected_at) VALUES (?,?,?,?,?,?)")
        .bind(contractId, kind, subject, d1 == null ? null : JSON.stringify(d1), chain == null ? null : JSON.stringify(chain), clock());
    },

    /** Mark a proposal CONFIRMED. Succeeds only if (a) the proposal's batch_id has a chain_receipts row, (b) that row's tx_hash matches,
     *  and (c) the proposal is at the expected version. Otherwise the whole batch aborts. */
    async confirmProposal(orgId: string, proposalId: string, expectedVersion: number, contractId: string, txHash: string) {
      await guardedBatch(
        db,
        db.prepare(`UPDATE proposals SET status='CONFIRMED', version = version + 1, updated_at = ?,
                      tx_hash = (SELECT r.tx_hash FROM chain_receipts r WHERE r.contract_id = ? AND r.batch_id = proposals.batch_id AND r.tx_hash = ?),
                      evidence_ledger = (SELECT r.ledger FROM chain_receipts r WHERE r.contract_id = ? AND r.batch_id = proposals.batch_id AND r.tx_hash = ?),
                      verified_at = ?
                    WHERE org_id = ? AND id = ? AND version = ? AND status IN ('SUBMITTING','UNKNOWN','READY')
                      AND EXISTS (SELECT 1 FROM chain_receipts r WHERE r.contract_id = ? AND r.batch_id = proposals.batch_id AND r.tx_hash = ?)`)
          .bind(clock(), contractId, txHash, contractId, txHash, clock(), orgId, proposalId, expectedVersion, contractId, txHash),
      );
    },
  };
}
export type ChainWriter = ReturnType<typeof chainWriter>;

export function upsertPolicyStmt(db: D1Database, contractId: string, p: { owner: string; version: number; max_debit: string; min_balance: string; min_receipt: string; valid_until_ledger: number; enabled: boolean; period_budget?: string; period_ledgers?: number; budget_remaining?: string | null }, verifiedLedger: number): D1PreparedStatement {
  assertMoney(p.max_debit); assertMoney(p.min_balance); assertMoney(p.min_receipt); assertMoney(p.period_budget ?? "0"); if (p.budget_remaining != null) assertMoney(p.budget_remaining);
  return db.prepare(`INSERT INTO chain_policies (contract_id,owner,version,max_debit,min_balance,min_receipt,valid_until_ledger,enabled,verified_ledger,period_budget,period_ledgers,budget_remaining) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (contract_id, owner) DO UPDATE SET version=excluded.version, max_debit=excluded.max_debit, min_balance=excluded.min_balance, min_receipt=excluded.min_receipt,
      valid_until_ledger=excluded.valid_until_ledger, enabled=excluded.enabled, verified_ledger=excluded.verified_ledger, period_budget=excluded.period_budget, period_ledgers=excluded.period_ledgers, budget_remaining=excluded.budget_remaining WHERE excluded.version >= chain_policies.version`)
    .bind(contractId, p.owner, p.version, p.max_debit, p.min_balance, p.min_receipt, p.valid_until_ledger, p.enabled ? 1 : 0, verifiedLedger, p.period_budget ?? "0", p.period_ledgers ?? 0, p.budget_remaining ?? null);
}
