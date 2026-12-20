// Independent verification that a SPECIFIC successful Stellar transaction is the execution of a SPECIFIC Clearing plan.
// Pure (no network): it decodes the transaction envelope, result and emitted contract events and compares them with values the
// verifier derived itself (the pinned deployment and the plan rebuilt from the certified snapshot). A "successful tx" plus a
// "matching receipt" is not accepted as proof of causality by itself; the envelope, the invocation, the authorizations, the token
// transfers and the settlement events must all agree.
import { Address, StrKey, TransactionBuilder, scValToNative, xdr } from "@stellar/stellar-sdk";
import { transferPlan } from "@clearing-confidential/schema";
import { planToScVal } from "./client";
import type { Plan } from "./plan";

/** Authoritative transaction evidence as served by Soroban RPC `getTransaction` (all XDR base64). */
export interface TxEvidence {
  tx_hash: string; ledger: number; status: "SUCCESS" | "FAILED";
  envelope_xdr: string; result_xdr: string;
  /** Soroban RPC groups contract events per operation; flattened here (the settle tx has one operation). */
  contract_events_xdr: string[];
  result_meta_xdr?: string;
}
export interface ExecCheck { name: string; ok: boolean; detail?: string }
export interface ExpectedExecution { passphrase: string; contractId: string; tokenId: string; plan: Plan; receiptLedger?: number }

const g = (o: any, k: string) => (o == null ? undefined : typeof o[k] === "function" ? o[k]() : o[k]);
const hex = (b: any) => Buffer.from(b).toString("hex");
const j = (v: any) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x instanceof Uint8Array ? hex(x) : x));

/** Decode every contract event of the transaction into {contract, topics, data} (native values). Throws on malformed XDR. */
export function decodeEvents(b64s: string[]) {
  return b64s.map((b) => {
    const e: any = xdr.ContractEvent.fromXDR(b, "base64");
    const body: any = e.body.v0 ?? e.body.value ?? e.body;
    const cid = e.contractId?.value ?? e.contractId;
    return { contract: cid ? StrKey.encodeContract(Buffer.from(cid)) : null, topics: body.topics.map((t: any) => scValToNative(t)), data: scValToNative(body.data) as any };
  });
}

const sortKey = (xs: string[]) => [...xs].sort();

export function verifySettlementExecution(ev: TxEvidence, exp: ExpectedExecution): { ok: boolean; checks: ExecCheck[] } {
  const checks: ExecCheck[] = [];
  const add = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, detail });
  const plan = exp.plan;
  let tx: any;
  try { tx = TransactionBuilder.fromXDR(ev.envelope_xdr, exp.passphrase); } catch (e: any) { add("transaction envelope decodes on the pinned network", false, String(e.message).slice(0, 160)); return { ok: false, checks }; }
  add("transaction envelope decodes on the pinned network", true);
  const h = hex(tx.hash());
  add("envelope hashes to the claimed transaction hash (network-bound)", h === ev.tx_hash, `computed ${h}`);
  add("status SUCCESS", ev.status === "SUCCESS");
  try { const res: any = xdr.TransactionResult.fromXDR(ev.result_xdr, "base64"); add("transaction result is txSuccess", g(res, "result")?.type === "txSuccess", String(g(res, "result")?.type)); }
  catch (e: any) { add("transaction result is txSuccess", false, String(e.message).slice(0, 120)); }
  const ops: any[] = tx.operations ?? [];
  add("exactly one operation", ops.length === 1);
  const op = ops[0];
  const f = op?.type === "invokeHostFunction" ? op.func : null;
  const ic = f?.type === "hostFunctionTypeInvokeContract" ? f.invokeContract : null;
  add("operation is a contract invocation", !!ic);
  if (!ic) return { ok: false, checks };
  add("invokes the pinned Clearing contract", Address.fromScAddress(ic.contractAddress).toString() === exp.contractId);
  add("invokes `settle`", String(ic.functionName) === "settle");
  add("settle argument is exactly the expected plan", ic.args.length === 1 && ic.args[0].toXDR("base64") === planToScVal(plan).toXDR("base64"));
  // one signed authorization per participant, for exactly the planned participants
  const auth: any[] = op.auth ?? [];
  const signers = auth.map((a) => { try { return Address.fromScAddress(a.credentials.value.address).toString(); } catch { return "?"; } });
  add("authorization entries are exactly the plan's participants", j(sortKey(signers)) === j(sortKey(plan.participants.map((p) => p.address))), signers.join(","));
  // events
  let events: ReturnType<typeof decodeEvents> = [];
  try { events = decodeEvents(ev.contract_events_xdr); add("contract events decode", true); } catch (e: any) { add("contract events decode", false, String(e.message).slice(0, 120)); return { ok: false, checks }; }
  const mine = events.filter((e) => e.contract === exp.contractId);
  const settled = mine.filter((e) => e.topics[0] === "batch_settled");
  const gross = plan.clearings.reduce((a, c) => a + c.amount, 0n);
  add("exactly one batch_settled event from the Clearing contract", settled.length === 1);
  const s = settled[0]?.data;
  if (s) {
    add("batch_settled binds batch id, snapshot hash and certificate hash", hex(s.batch_id) === plan.batch_id && hex(s.snapshot_hash) === plan.snapshot_hash && hex(s.cert_hash) === plan.cert_hash);
    add("batch_settled gross discharge equals the plan", BigInt(s.gross_discharge) === gross);
  }
  const dis = mine.filter((e) => e.topics[0] === "discharged");
  add("discharged events equal the plan's clearings (id, amount, batch)", j(sortKey(dis.map((e) => `${hex(e.data.id)}:${e.data.amount}:${hex(e.data.batch_id)}`))) === j(sortKey(plan.clearings.map((c) => `${c.id}:${c.amount}:${plan.batch_id}`))));
  const idx = plan.participants.map((p, i) => ({ a: p.address, v: plan.expected_net[i]! })).filter((x) => x.v !== 0n);
  const expTransfers = transferPlan(idx.map((x) => x.a), idx.map((x) => x.v)).map((t: any) => `${t.from}>${t.to}:${t.amount}`);
  const netPay = mine.filter((e) => e.topics[0] === "net_payment" && hex(e.data.batch_id) === plan.batch_id);
  add("net_payment events equal the plan's transfers", j(sortKey(netPay.map((e) => `${e.data.from}>${e.data.to}:${e.data.amount}`))) === j(sortKey(expTransfers)));
  const tok = events.filter((e) => e.contract === exp.tokenId && e.topics[0] === "transfer");
  add("token transfers (from the pinned token contract) equal the plan's transfers", j(sortKey(tok.map((e) => `${e.topics[1]}>${e.topics[2]}:${e.data}`))) === j(sortKey(expTransfers)));
  add("no other contract emitted unexpected events", events.every((e) => e.contract === exp.contractId || e.contract === exp.tokenId));
  if (exp.receiptLedger !== undefined) add("transaction ledger equals the receipt ledger", ev.ledger === exp.receiptLedger);
  return { ok: checks.every((c) => c.ok), checks };
}
