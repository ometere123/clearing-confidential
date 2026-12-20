import { snapshotHash } from "@clearing-confidential/schema";
import { verifyResult } from "@clearing-confidential/verifier";
import { rpc } from "@stellar/stellar-sdk";
import { sha256Hex } from "@clearing-confidential/schema";
import { buildPlan } from "./build-plan";
import { verifySettlementExecution, type TxEvidence } from "./execution";
import type { Plan } from "./plan";

/** A self-contained settlement proof. It carries everything needed to re-derive, WITHOUT trusting Clearing's servers:
 *  the snapshot the parties approved, the optimizer's result with its certificate, the on-chain plan, and the claimed receipt/tx. */
export interface InvoiceState { id: string; before_remaining: string; discharged: string; after_remaining: string }
export interface ProofBundle {
  /** v1 carried only the mathematics and receipt; v2 adds the executing transaction itself, the contract code identity and invoice-level states. */
  format: "clearing-proof-bundle/1" | "clearing-proof-bundle/2";
  /** v2 */ tx_evidence?: TxEvidence | null;
  /** v2: sha256 of the contract WASM the settlement ran on (checkable online against the deployed instance). */ contract_wasm_sha256?: string;
  /** v2: per-invoice before / after, derived from the certified snapshot and the plan (cross-checked against the discharged events). */ invoice_states?: InvoiceState[];
  network: string; contract_id: string; token: string;
  snapshot: any; result: any;
  plan: { batch_id: string; snapshot_hash: string; cert_hash: string; expected_transfers_hash: string; expires_ledger: number; clearings: { id: string; expected_version: number; amount: string }[]; participants: { address: string; expected_policy_version: number }[]; expected_net: string[] };
  tx_hash: string | null;
  receipt: { batch_id: string; gross_discharge: string; cash_moved: string; snapshot_hash: string; cert_hash: string; transfers_hash: string; ledger: number } | null;
}
export interface BundleCheck { name: string; ok: boolean; detail?: string }

const UINT = /^(0|[1-9][0-9]*)$/;
const HEX64 = /^[0-9a-f]{64}$/;
const isObj = (x: unknown): x is Record<string, any> => typeof x === "object" && x !== null && !Array.isArray(x);

/** Structural validation. Returns a list of problems; never throws, whatever the input is. */
export function validateBundleShape(b: unknown): string[] {
  const bad: string[] = [];
  if (!isObj(b)) return ["bundle is not an object"];
  if (b.format !== "clearing-proof-bundle/1" && b.format !== "clearing-proof-bundle/2") bad.push("unsupported format");
  for (const k of ["network", "contract_id", "token"]) if (typeof b[k] !== "string" || !b[k]) bad.push(`${k} must be a non-empty string`);
  if (!isObj(b.snapshot) || !Array.isArray(b.snapshot.edges)) bad.push("snapshot.edges must be an array");
  else b.snapshot.edges.forEach((e: any, i: number) => { if (!isObj(e) || typeof e.id !== "string" || typeof e.amount !== "string" || !UINT.test(e.amount)) bad.push(`snapshot.edges[${i}] needs a string id and a canonical unsigned decimal amount`); });
  if (!isObj(b.result)) bad.push("result must be an object");
  const pl = b.plan;
  if (!isObj(pl)) bad.push("plan must be an object");
  else {
    for (const k of ["batch_id", "snapshot_hash", "cert_hash", "expected_transfers_hash"]) if (typeof pl[k] !== "string" || !HEX64.test(pl[k])) bad.push(`plan.${k} must be 64 lowercase hex characters`);
    if (!Number.isSafeInteger(pl.expires_ledger)) bad.push("plan.expires_ledger must be an integer");
    if (!Array.isArray(pl.clearings)) bad.push("plan.clearings must be an array");
    else pl.clearings.forEach((c: any, i: number) => { if (!isObj(c) || typeof c.id !== "string" || !c.id || !Number.isSafeInteger(c.expected_version) || typeof c.amount !== "string" || !UINT.test(c.amount)) bad.push(`plan.clearings[${i}] malformed`); });
    if (!Array.isArray(pl.participants) || pl.participants.some((x: any) => !isObj(x) || typeof x.address !== "string")) bad.push("plan.participants malformed");
    if (!Array.isArray(pl.expected_net) || pl.expected_net.some((x: any) => typeof x !== "string" || !/^-?(0|[1-9][0-9]*)$/.test(x))) bad.push("plan.expected_net must be an array of integer strings");
  }
  if (b.receipt != null) {
    const r = b.receipt;
    if (!isObj(r) || ["batch_id", "gross_discharge", "cash_moved", "snapshot_hash", "cert_hash", "transfers_hash"].some((k) => typeof r[k] !== "string") || !Number.isSafeInteger(r.ledger)) bad.push("receipt malformed");
    else if (!UINT.test(r.gross_discharge) || !UINT.test(r.cash_moved)) bad.push("receipt amounts must be canonical unsigned decimals");
  }
  if (b.invoice_states != null && (!Array.isArray(b.invoice_states) || b.invoice_states.some((x: any) => !isObj(x) || typeof x.id !== "string" || ["before_remaining", "discharged", "after_remaining"].some((k) => typeof x[k] !== "string" || !UINT.test(x[k]))))) bad.push("invoice_states malformed");
  if (b.tx_evidence != null) {
    const t = b.tx_evidence;
    if (!isObj(t) || ["tx_hash", "envelope_xdr", "result_xdr", "status"].some((k) => typeof t[k] !== "string") || !Number.isSafeInteger(t.ledger) || !Array.isArray(t.contract_events_xdr) || t.contract_events_xdr.some((x: any) => typeof x !== "string")) bad.push("tx_evidence malformed");
  }
  return bad;
}

/** Exact and unique invoice coverage: the snapshot's invoices, the plan's clearings and (v2) the invoice states must describe the same set with consistent amounts. */
function coverageChecks(b: ProofBundle): BundleCheck[] {
  const out: BundleCheck[] = [];
  const edges = b.snapshot.edges as { id: string; amount: string }[];
  const edgeMap = new Map(edges.map((e) => [e.id, BigInt(e.amount)]));
  out.push({ name: "snapshot invoice ids are unique", ok: edgeMap.size === edges.length });
  const cl = new Map<string, bigint>(); let dupCl = false;
  for (const c of b.plan.clearings) { if (cl.has(c.id)) dupCl = true; cl.set(c.id, BigInt(c.amount)); }
  out.push({ name: "plan clearings are unique and each names an invoice of the snapshot, within its amount", ok: !dupCl && [...cl].every(([id, amt]) => edgeMap.has(id) && amt <= edgeMap.get(id)!) });
  if (b.invoice_states) {
    const st = new Map<string, InvoiceState>(); let dup = false;
    for (const x of b.invoice_states) { if (st.has(x.id)) dup = true; st.set(x.id, x); }
    out.push({ name: "invoice states: no duplicate invoice ids", ok: !dup });
    out.push({ name: "invoice states: no missing and no unexpected invoice ids (exactly the snapshot's invoices)", ok: st.size === edgeMap.size && [...edgeMap.keys()].every((id) => st.has(id)) });
    out.push({ name: "invoice states: before, discharged and residual amounts are exactly right for every invoice", ok: [...edgeMap].every(([id, amt]) => { const x = st.get(id); const d = cl.get(id) ?? 0n; return !!x && BigInt(x.before_remaining) === amt && BigInt(x.discharged) === d && BigInt(x.after_remaining) === amt - d; }) });
  }
  return out;
}

/** Offline verification: every check is recomputed locally from the bundle's own contents. Never throws. */
export function verifyBundleOffline(b: ProofBundle): { ok: boolean; checks: BundleCheck[] } {
  try { return verifyBundleOfflineUnsafe(b); } catch (e: any) { return { ok: false, checks: [{ name: "bundle is processable", ok: false, detail: String(e?.message ?? e).slice(0, 160) }] }; }
}
function verifyBundleOfflineUnsafe(b: ProofBundle): { ok: boolean; checks: BundleCheck[] } {
  const checks: BundleCheck[] = [];
  const add = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, detail });
  if (b?.format !== "clearing-proof-bundle/1" && b?.format !== "clearing-proof-bundle/2") { add("format", false, "unknown bundle format"); return { ok: false, checks }; }
  add("format", true);
  const shape = validateBundleShape(b);
  add("bundle is structurally well-formed", shape.length === 0, shape.slice(0, 4).join("; "));
  if (shape.length) return { ok: false, checks };
  for (const c of coverageChecks(b)) checks.push(c);
  let verdict: any;
  try { verdict = verifyResult(b.snapshot, b.result); add("optimality certificate verifies against the snapshot", !!verdict.verified && b.result.status === "OPTIMAL", verdict.verified ? undefined : JSON.stringify(verdict.errors).slice(0, 300)); }
  catch (e: any) { add("optimality certificate verifies against the snapshot", false, String(e.message)); return { ok: false, checks }; }
  add("snapshot hash matches the plan", snapshotHash(b.snapshot) === b.plan.snapshot_hash, snapshotHash(b.snapshot));
  add("certificate hash matches the plan", b.result.certificate_hash === b.plan.cert_hash);
  let rebuilt: any = null;
  try {
    rebuilt = buildPlan({ snapshot: b.snapshot, result: b.result, contractId: b.contract_id, token: b.token, expiresLedger: b.plan.expires_ledger }).plan;
    const same = rebuilt.batch_id === b.plan.batch_id && rebuilt.expected_transfers_hash === b.plan.expected_transfers_hash
      && JSON.stringify(rebuilt.clearings.map((c: any) => [c.id, c.expected_version, c.amount.toString()])) === JSON.stringify(b.plan.clearings.map((c) => [c.id, c.expected_version, String(c.amount)]))
      && JSON.stringify(rebuilt.participants) === JSON.stringify(b.plan.participants)
      && JSON.stringify(rebuilt.expected_net.map(String)) === JSON.stringify(b.plan.expected_net.map(String));
    add("the settlement plan is exactly what the certified result implies (independently rebuilt)", same);
  } catch (e: any) { add("the settlement plan is exactly what the certified result implies (independently rebuilt)", false, String(e.message)); }
  if (b.receipt) {
    const gross = b.plan.clearings.reduce((a, c) => a + BigInt(c.amount), 0n).toString();
    add("receipt is bound to this plan (batch, snapshot, certificate, transfers, gross discharge)",
      b.receipt.batch_id === b.plan.batch_id && b.receipt.snapshot_hash === b.plan.snapshot_hash && b.receipt.cert_hash === b.plan.cert_hash
      && b.receipt.transfers_hash === b.plan.expected_transfers_hash && b.receipt.gross_discharge === gross);
    add("cash moved equals the certified cash", b.receipt.cash_moved === String(b.result.cash_moved));
    if (b.tx_hash != null && b.tx_evidence) add("transaction hash, evidence and receipt ledger are consistent", b.tx_hash === b.tx_evidence.tx_hash && b.receipt.ledger === b.tx_evidence.ledger);
  } else add("receipt present", false, "bundle has no receipt: nothing is claimed as settled");
  return { ok: checks.every((c) => c.ok), checks };
}

export type BundleStatus = "MATHEMATICALLY_VERIFIED" | "EXECUTION_VERIFIED" | "UNVERIFIED" | "EVIDENCE_UNAVAILABLE";
export interface BundleVerdict { status: BundleStatus; math: { ok: boolean; checks: BundleCheck[] }; execution: { status: "EXECUTION_VERIFIED" | "EVIDENCE_UNAVAILABLE" | "UNVERIFIED" | "NOT_CHAIN_CONFIRMED" | "UNTRUSTED_CONTRACT"; checks: BundleCheck[]; note: string } }

function planOf(b: ProofBundle): Plan {
  return { version: 1, batch_id: b.plan.batch_id, token: b.token, expires_ledger: b.plan.expires_ledger, snapshot_hash: b.plan.snapshot_hash, objective_version: Number(b.snapshot.objective_version), cert_hash: b.plan.cert_hash,
    clearings: b.plan.clearings.map((c) => ({ id: c.id, expected_version: c.expected_version, amount: BigInt(c.amount) })), participants: b.plan.participants, expected_net: b.plan.expected_net.map((x) => BigInt(x)), expected_transfers_hash: b.plan.expected_transfers_hash };
}

/** Full offline verdict. Distinguishes what the file proves by itself (mathematics + internal consistency) from what only the chain can confirm.
 *  An internally consistent offline bundle is NEVER reported as EXECUTION_VERIFIED: that status needs `confirmExecutionOnline`. */
export function verifyBundle(b: ProofBundle, passphrase = "Test SDF Network ; September 2015"): BundleVerdict {
  try { return verifyBundleUnsafe(b, passphrase); } catch (e: any) {
    const c = { name: "bundle is processable", ok: false, detail: String(e?.message ?? e).slice(0, 160) };
    return { status: "UNVERIFIED", math: { ok: false, checks: [c] }, execution: { status: "UNVERIFIED", checks: [], note: "the bundle could not be processed" } };
  }
}
function verifyBundleUnsafe(b: ProofBundle, passphrase: string): BundleVerdict {
  const math = verifyBundleOffline(b);
  const mathOk = math.ok || (math.checks.every((c) => c.ok || c.name === "receipt present")); // a bundle without receipt can still be mathematically sound
  const exec: BundleVerdict["execution"] = { status: "EVIDENCE_UNAVAILABLE", checks: [], note: "" };
  if (!mathOk) return { status: "UNVERIFIED", math, execution: { ...exec, status: "UNVERIFIED", note: "the mathematics or plan failed verification" } };
  if (b.format !== "clearing-proof-bundle/2" || !b.tx_evidence) { exec.note = "no transaction evidence in this bundle: nothing is claimed about on-chain execution"; return { status: "MATHEMATICALLY_VERIFIED", math, execution: exec }; }
  const r = verifySettlementExecution(b.tx_evidence, { passphrase, contractId: b.contract_id, tokenId: b.token, plan: planOf(b), receiptLedger: b.receipt?.ledger });
  exec.checks = r.checks;
  const inv: BundleCheck[] = [];
  exec.checks = [...r.checks, ...inv];
  if (!exec.checks.every((c) => c.ok)) { exec.status = "UNVERIFIED"; exec.note = "the embedded transaction evidence contradicts the plan"; return { status: "UNVERIFIED", math, execution: exec }; }
  exec.checks = r.checks;
  if (!b.invoice_states) { exec.note = "invoice-level states are missing: the strongest execution status needs exact invoice coverage, so no execution claim is made"; return { status: "MATHEMATICALLY_VERIFIED", math, execution: exec }; }
  exec.checks = [...r.checks, ...inv];
  exec.status = "NOT_CHAIN_CONFIRMED"; exec.note = "the embedded transaction is internally consistent with the plan, but this offline check cannot prove the chain contains it (run the online confirmation)";
  return { status: "MATHEMATICALLY_VERIFIED", math, execution: exec };
}

/** A Clearing Confidential deployment the verifier already trusts, independent of any bundle. A bundle cannot create its own anchor by supplying a matching hash. */
export interface TrustAnchor { label: string; contractId: string; tokenId: string; wasmSha256: string }
/** Empty until this product has an independently reviewed and deployed settlement contract. */
export const KNOWN_DEPLOYMENTS: readonly TrustAnchor[] = [];

const defaultCodeHash = async (contractId: string, rpcUrl: string) => sha256Hex(new Uint8Array(await new rpc.Server(rpcUrl).getContractWasmByContractId(contractId)));

/** Ask the public RPC whether the chain really holds exactly this transaction and runs exactly this contract code. NOT_FOUND is never a pass. */
export async function confirmExecutionOnline(b: ProofBundle, v: BundleVerdict, rpcUrl: string, fetchImpl: typeof fetch = fetch, trusted: readonly TrustAnchor[] = KNOWN_DEPLOYMENTS, codeHashOf?: (contractId: string, rpcUrl: string) => Promise<string>): Promise<BundleVerdict> {
  try { return await confirmExecutionOnlineUnsafe(b, v, rpcUrl, fetchImpl, trusted, codeHashOf ?? defaultCodeHash); } catch (e: any) {
    return { ...v, status: "UNVERIFIED", execution: { ...v.execution, status: "UNVERIFIED", note: `online confirmation failed unexpectedly: ${String(e?.message ?? e).slice(0, 120)}` } };
  }
}
async function confirmExecutionOnlineUnsafe(b: ProofBundle, v: BundleVerdict, rpcUrl: string, fetchImpl: typeof fetch, trusted: readonly TrustAnchor[], codeHashOf: (contractId: string, rpcUrl: string) => Promise<string>): Promise<BundleVerdict> {
  if (v.execution.status !== "NOT_CHAIN_CONFIRMED" || !b.tx_evidence) return v;
  // The strongest status needs a contract identity established OUTSIDE the bundle: the (contract, token) pair must be a trusted anchor and the bundle must declare that anchor's code hash.
  const anchor = trusted.find((a) => a.contractId === b.contract_id && a.tokenId === b.token);
  if (!anchor) return { ...v, status: "MATHEMATICALLY_VERIFIED", execution: { ...v.execution, status: "UNTRUSTED_CONTRACT", note: "this contract and token are not a deployment the verifier trusts; execution is not verified (supply the deployment as a trust anchor if you trust it)" } };
  if (b.contract_wasm_sha256 !== anchor.wasmSha256) return { ...v, status: "UNVERIFIED", execution: { ...v.execution, status: "UNVERIFIED", checks: [...v.execution.checks, { name: "bundle declares the trusted contract code hash", ok: false }], note: "the bundle does not declare the trusted code hash for this deployment" } };
  const checks: BundleCheck[] = [];
  let live: any = null;
  try {
    const res = await fetchImpl(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: { hash: b.tx_evidence.tx_hash } }) });
    live = (await res.json() as any).result;
  } catch { return { ...v, status: "MATHEMATICALLY_VERIFIED", execution: { ...v.execution, status: "EVIDENCE_UNAVAILABLE", note: "the public RPC could not be reached; the chain was not consulted" } }; }
  if (!live || live.status === "NOT_FOUND") return { ...v, status: "MATHEMATICALLY_VERIFIED", execution: { ...v.execution, status: "EVIDENCE_UNAVAILABLE", note: "the public RPC does not hold this transaction (never executed, or older than its retention window): not verified" } };
  const evs = ((live.events?.contractEventsXdr ?? []) as string[][]).flat();
  checks.push({ name: "chain reports SUCCESS at the bundle's ledger", ok: live.status === "SUCCESS" && Number(live.ledger) === b.tx_evidence.ledger });
  checks.push({ name: "chain's transaction result XDR equals the bundle's result XDR", ok: typeof live.resultXdr === "string" && live.resultXdr === b.tx_evidence.result_xdr });
  checks.push({ name: "chain's envelope equals the bundle's envelope", ok: live.envelopeXdr === b.tx_evidence.envelope_xdr });
  checks.push({ name: "chain's emitted events equal the bundle's events", ok: JSON.stringify(evs) === JSON.stringify(b.tx_evidence.contract_events_xdr) });
  {
    try {
      const deployedHash = await codeHashOf(b.contract_id, rpcUrl);
      checks.push({ name: "deployed contract code hash equals the trusted anchor's code hash", ok: deployedHash === anchor.wasmSha256 });
    } catch (e: any) { checks.push({ name: "deployed contract code hash equals the trusted anchor's code hash", ok: false, detail: String(e.message).slice(0, 100) }); }
  }
  const ok = checks.every((c) => c.ok);
  return { ...v, status: ok ? "EXECUTION_VERIFIED" : "UNVERIFIED", execution: { status: ok ? "EXECUTION_VERIFIED" : "UNVERIFIED", checks: [...v.execution.checks, ...checks], note: ok ? "the public chain confirms this exact transaction, its events and the contract code" : "the chain disagrees with the bundle" } };
}
