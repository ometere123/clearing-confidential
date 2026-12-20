import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { verifySettlementExecution, type TxEvidence } from "../src/execution";
import type { Plan } from "../src/plan";

// Upstream Standard Clearing Testnet reference evidence. Tests use it offline and never contact the referenced deployment.
const ev: TxEvidence = JSON.parse(readFileSync(new URL("./fixtures/upstream-clearing-transaction-evidence.json", import.meta.url), "utf8"));
const PASS = "Test SDF Network ; September 2015";
const CONTRACT = "CAVLOS45PYAXMLD4ACFPEQEF47QL5XL3E5BO2JVZZGLUXSMH4SKMGMMA", TOKEN = "CDKZBYEH5Z6MYPUEORZC6WQIPYODL5HPNQL2TVBMLL4EYKHZYWXGPRBN";
const hex = (b: any) => Buffer.from(b).toString("hex");

/** The plan as the transaction itself carries it. (A verifier normally rebuilds the plan from the certified snapshot; here that equality is
 *  what the proof-bundle tests cover, so this suite isolates the transaction-vs-plan comparison.) */
function planFromTx(): Plan {
  const tx: any = TransactionBuilder.fromXDR(ev.envelope_xdr, PASS);
  const n: any = scValToNative(tx.operations[0].func.invokeContract.args[0]);
  return { version: n.version, batch_id: hex(n.batch_id), token: n.token, expires_ledger: n.expires_ledger, snapshot_hash: hex(n.snapshot_hash), objective_version: n.objective_version, cert_hash: hex(n.cert_hash),
    clearings: n.clearings.map((c: any) => ({ id: hex(c.id), expected_version: c.expected_version, amount: BigInt(c.amount) })),
    participants: n.participants.map((p: any) => ({ address: p.address, expected_policy_version: p.expected_policy_version })), expected_net: n.expected_net.map((x: any) => BigInt(x)), expected_transfers_hash: hex(n.expected_transfers_hash) };
}
const exp = (over: any = {}) => ({ passphrase: PASS, contractId: CONTRACT, tokenId: TOKEN, plan: planFromTx(), receiptLedger: ev.ledger, ...over });
const failed = (r: ReturnType<typeof verifySettlementExecution>) => r.checks.filter((c) => !c.ok).map((c) => c.name);

describe("execution binding against an upstream Testnet settlement reference transaction", () => {
  it("accepts the genuine transaction for its own plan, with every check passing", () => {
    const r = verifySettlementExecution(ev, exp()); expect(failed(r)).toEqual([]); expect(r.ok).toBe(true);
  });
  it("rejects a forged transaction hash", () => { expect(failed(verifySettlementExecution({ ...ev, tx_hash: "00".repeat(32) }, exp()))).toContain("envelope hashes to the claimed transaction hash (network-bound)"); });
  it("rejects the wrong network (the hash is passphrase-bound)", () => { expect(verifySettlementExecution(ev, exp({ passphrase: "Public Global Stellar Network ; September 2015" })).ok).toBe(false); });
  it("rejects the wrong Clearing contract identity", () => { expect(failed(verifySettlementExecution(ev, exp({ contractId: TOKEN })))).toContain("invokes the pinned Clearing contract"); });
  it("rejects a plan that differs from the executed one (amount, batch id)", () => {
    const p = planFromTx(); p.clearings[0]!.amount += 1n; expect(failed(verifySettlementExecution(ev, exp({ plan: p })))).toContain("settle argument is exactly the expected plan");
    const q = planFromTx(); q.batch_id = "11".repeat(32); expect(verifySettlementExecution(ev, exp({ plan: q })).ok).toBe(false);
  });
  it("rejects altered or missing settlement events", () => {
    const evs = ev.contract_events_xdr;
    const withoutSettled = evs.filter((b) => { const e: any = xdr.ContractEvent.fromXDR(b, "base64"); return String(scValToNative((e.body.v0 ?? e.body.value).topics[0])) !== "batch_settled"; });
    expect(failed(verifySettlementExecution({ ...ev, contract_events_xdr: withoutSettled }, exp()))).toContain("exactly one batch_settled event from the Clearing contract");
    expect(verifySettlementExecution({ ...ev, contract_events_xdr: [] }, exp()).ok).toBe(false);
    expect(verifySettlementExecution({ ...ev, contract_events_xdr: ["AAAA"] }, exp()).ok).toBe(false);
  });
  it("rejects a different token contract and a wrong receipt ledger", () => {
    expect(verifySettlementExecution(ev, exp({ tokenId: CONTRACT })).ok).toBe(false);
    expect(failed(verifySettlementExecution(ev, exp({ receiptLedger: ev.ledger + 1 })))).toContain("transaction ledger equals the receipt ledger");
  });
  it("rejects a FAILED status and garbage envelopes", () => {
    expect(failed(verifySettlementExecution({ ...ev, status: "FAILED" }, exp()))).toContain("status SUCCESS");
    expect(verifySettlementExecution({ ...ev, envelope_xdr: "AAAA" }, exp()).ok).toBe(false);
  });
});
