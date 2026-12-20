/** Everything the API needs from Stellar, behind one interface so tests can run against a deterministic fake and
 *  production uses the real RPC. Soroban state read through this interface is the ONLY source of financial truth. */
import type { Plan, AuthRequest } from "@clearing-confidential/soroban";

export interface ChainObligationRead {
  id: string; version: number; debtor: string; creditor: string; original_amount: string; remaining: string;
  state: "Proposed" | "Accepted" | "Disputed" | "Rejected" | "Cancelled" | "Settled";
  due: number; partial_allowed: boolean; priority: number; doc_commitment: string; created_ledger: number; updated_ledger: number;
}
export interface ChainPolicyRead { owner: string; version: number; max_debit: string; min_balance: string; min_receipt: string; valid_until_ledger: number; enabled: boolean;
  /** Cumulative per-window budget (0 = none) and the window length in ledgers. */
  period_budget: string; period_ledgers: number;
  /** Budget still spendable in the current window, or null when the policy has no budget. */
  budget_remaining: string | null }
export interface ChainReceiptRead { batch_id: string; gross_discharge: string; cash_moved: string; snapshot_hash: string; cert_hash: string; transfers_hash: string; ledger: number; raw: unknown }
export interface ChainEventRead { id: string; ledger: number; tx_hash: string; topic: string; payload: unknown }
export type TxStatus = { status: "SUCCESS" | "FAILED" | "NOT_FOUND"; ledger?: number };

export interface JointCall { method: "cancel" | "resolve_dispute"; id: string; version: number }
export interface ChainClient {
  health(): Promise<{ ok: boolean; latestLedger?: number; oldestLedger?: number; error?: string }>;
  latestLedger(): Promise<number>;
  getObligation(contractId: string, id: string): Promise<ChainObligationRead | null>;
  getPolicy(contractId: string, owner: string): Promise<ChainPolicyRead | null>;
  tokenBalance(token: string, holder: string): Promise<string>;
  getReceipt(contractId: string, batchId: string): Promise<ChainReceiptRead | null>;
  /** `from` is either a ledger (first run) or the exact Stellar event cursor (id) of the last stored event, so several pages inside one ledger are never skipped or re-read forever. */
  getEvents(contractId: string, from: { ledger: number } | { cursor: string }, limit: number): Promise<{ events: ChainEventRead[]; latestLedger: number; oldestLedger: number; cursor?: string }>;
  prepareSettleAuth(contractId: string, plan: Plan): Promise<AuthRequest[]>;
  /** Mutual obligation actions that need BOTH parties' authorisation in one transaction (cancel of an accepted/disputed obligation, dispute resolution). */
  prepareJointAuth(contractId: string, call: JointCall): Promise<AuthRequest[]>;
  completeJointEntry(contractId: string, call: JointCall, req: { address: string; entry_xdr: string; valid_until: number; signature: Uint8Array }): Promise<string>;
  buildJointTx(contractId: string, call: JointCall, signedEntries: string[]): Promise<{ xdr: string; hash: string }>;
  /** Throws unless the entry authorises exactly this plan (and this party's own transfers) and the signature verifies. */
  completeAuthEntry(contractId: string, plan: Plan, req: { address: string; entry_xdr: string; valid_until: number; signature: Uint8Array }): Promise<string>;
  /** `minNextSequence`: lowest relayer sequence known to be free (a pending tx has not advanced the on-chain value yet). */
  buildSettleTx(contractId: string, plan: Plan, signedEntries: string[], minNextSequence?: string): Promise<{ xdr: string; hash: string; sequence: string }>;
  sendTransaction(envelopeXdr: string): Promise<{ status: "PENDING" | "DUPLICATE" | "TRY_AGAIN_LATER" | "ERROR"; hash: string; error?: string }>;
  txStatus(hash: string): Promise<TxStatus>;
  /** Decode the transaction itself and compare envelope, invocation, authorizations, token transfers and settlement events with the plan.
   *  `unavailable` = the RPC cannot serve the transaction right now (never a pass). */
  verifyExecution(contractId: string, tokenId: string, txHash: string, plan: Plan, receiptLedger: number): Promise<{ ok: boolean; unavailable?: boolean; checks: { name: string; ok: boolean; detail?: string }[]; evidence?: import("@clearing-confidential/soroban").TxEvidence }>;
}
