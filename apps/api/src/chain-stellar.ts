import { Keypair, scValToNative } from "@stellar/stellar-sdk";
import { Chain, addr, bytes32, u32, Chain as C } from "@clearing-confidential/soroban";
import type { Plan } from "@clearing-confidential/soroban";
import { verifySettlementExecution } from "@clearing-confidential/soroban";
import type { ChainClient, ChainObligationRead, ChainPolicyRead, ChainReceiptRead } from "./chain";
import type { Env } from "./env";

const STATE = ["Proposed", "Accepted", "Disputed", "Rejected", "Cancelled", "Settled"] as const;
const hex = (v: unknown) => (typeof v === "string" ? v : Buffer.from(v as Uint8Array).toString("hex"));
const str = (v: unknown) => String(v);

/** Real Soroban RPC implementation. The relayer key (Testnet-only secret) is the transaction source/fee payer; it is never a party. */
export function stellarChain(env: Env): ChainClient {
  const chain = new Chain({ rpcUrl: env.STELLAR_RPC_URL, passphrase: env.STELLAR_NETWORK_PASSPHRASE });
  const relayer = () => { if (!env.RELAYER_SECRET) throw new Error("RELAYER_SECRET not configured"); return Keypair.fromSecret(env.RELAYER_SECRET); };
  // simulations need an existing account as source; reads use the relayer's public key
  const readSource = () => relayer().publicKey();

  return {
    async health() {
      try { const h = await chain.server.getHealth(); const l = await chain.server.getLatestLedger(); return { ok: h.status === "healthy", latestLedger: l.sequence, oldestLedger: (h as any).oldestLedger }; }
      catch (e) { return { ok: false, error: String((e as Error).message) }; }
    },
    latestLedger: () => chain.latestLedger(),
    async getObligation(contractId, id): Promise<ChainObligationRead | null> {
      try {
        const o: any = await chain.read(readSource(), contractId, "get_obligation", [bytes32(id)]);
        return { id: hex(o.id), version: Number(o.version), debtor: str(o.debtor), creditor: str(o.creditor), original_amount: str(o.original_amount), remaining: str(o.remaining),
          state: STATE[Array.isArray(o.state) ? STATE.indexOf(o.state[0]) : Number(o.state)] ?? (o.state as any), due: Number(o.due), partial_allowed: !!o.partial_allowed, priority: Number(o.priority),
          doc_commitment: hex(o.doc_commitment), created_ledger: Number(o.created_ledger), updated_ledger: Number(o.updated_ledger) };
      } catch (e: any) { if (e.code === 3) return null; throw e; }
    },
    async getPolicy(contractId, owner): Promise<ChainPolicyRead | null> {
      try {
        const p: any = await chain.read(readSource(), contractId, "get_policy", [addr(owner)]);
        const budget = str(p.period_budget ?? "0");
        let remaining: string | null = null;
        if (budget !== "0") { const b: any = await chain.read(readSource(), contractId, "get_budget", [addr(owner)]); remaining = b ? str(b.remaining) : null; }
        return { owner: str(p.owner), version: Number(p.version), max_debit: str(p.max_debit), min_balance: str(p.min_balance), min_receipt: str(p.min_receipt), valid_until_ledger: Number(p.valid_until_ledger), enabled: !!p.enabled,
          period_budget: budget, period_ledgers: Number(p.period_ledgers ?? 0), budget_remaining: remaining };
      } catch (e: any) { if (e.code === 4) return null; throw e; }
    },
    async tokenBalance(token, holder) { return (await chain.tokenBalance(token, holder)).toString(); },
    async getReceipt(contractId, batchId): Promise<ChainReceiptRead | null> {
      try {
        const r: any = await chain.read(readSource(), contractId, "get_receipt", [bytes32(batchId)]);
        return { batch_id: hex(r.batch_id), gross_discharge: str(r.gross_discharge), cash_moved: str(r.cash_moved), snapshot_hash: hex(r.snapshot_hash), cert_hash: hex(r.cert_hash), transfers_hash: hex(r.transfers_hash), ledger: Number(r.ledger),
          raw: JSON.parse(JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v instanceof Uint8Array ? Buffer.from(v).toString("hex") : v))) };
      } catch (e: any) { if (e.code === 5) return null; throw e; }
    },
    async getEvents(contractId, from, limit) {
      const filters = [{ type: "contract" as const, contractIds: [contractId] }];
      const r: any = "cursor" in from ? await chain.server.getEvents({ cursor: from.cursor, filters, limit } as any) : await chain.server.getEvents({ startLedger: from.ledger, filters, limit });
      return {
        latestLedger: r.latestLedger, oldestLedger: r.oldestLedger, cursor: r.cursor,
        events: (r.events as any[]).map((e) => ({ id: e.id, ledger: e.ledger, tx_hash: e.txHash, topic: String(scValToNative(e.topic[0])), payload: JSON.parse(JSON.stringify(scValToNative(e.value), (_k, v) => (typeof v === "bigint" ? v.toString() : v instanceof Uint8Array ? Buffer.from(v).toString("hex") : v))) })),
      };
    },
    prepareSettleAuth: (contractId, plan) => chain.prepareSettleAuth(readSource(), contractId, plan),
    async completeAuthEntry(contractId, plan: Plan, req) {
      C.assertEntryMatchesPlan(req.entry_xdr, req.address, contractId, plan);
      return chain.completeAuthEntry(req.entry_xdr, req.address, req.signature, req.valid_until);
    },
    prepareJointAuth: (contractId, call) => chain.prepareJointAuth(readSource(), contractId, call.method, [bytes32(call.id), u32(call.version)]),
    async completeJointEntry(contractId, call, req) {
      C.assertJointEntry(req.entry_xdr, req.address, contractId, call.method, [bytes32(call.id), u32(call.version)]);
      return chain.completeAuthEntry(req.entry_xdr, req.address, req.signature, req.valid_until);
    },
    buildJointTx: (contractId, call, entries) => chain.buildJointTx(relayer(), contractId, call.method, [bytes32(call.id), u32(call.version)], entries),
    buildSettleTx: (contractId, plan, entries, min) => chain.buildSettleTx(relayer(), contractId, entries, plan, min),
    sendTransaction: (x) => chain.sendRaw(x),
    txStatus: (h) => chain.txStatus(h),
    async verifyExecution(contractId, tokenId, txHash, plan, receiptLedger) {
      const ev = await chain.getTxEvidence(txHash);
      if (!ev) return { ok: false, unavailable: true, checks: [] };
      return { ...verifySettlementExecution(ev, { passphrase: env.STELLAR_NETWORK_PASSPHRASE, contractId, tokenId, plan, receiptLedger }), evidence: ev };
    },
  };
}
