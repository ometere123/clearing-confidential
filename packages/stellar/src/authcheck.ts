// Independent authorization verification. This module is deliberately PURE (no network, no API calls) so a browser can
// run it before ever asking a wallet for a signature, and so a compromised or malicious backend cannot influence the
// verdict. Nothing here trusts any field of the server's reply except as something to be COMPARED with a value the
// browser derived itself (pinned deployment manifest + locally solved plan + locally reconstructed preimage).
import { Address, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { parseSnapshot, sha256, toHex, transferPlan, type Snapshot } from "@clearing-confidential/schema";
import { planId, type Plan } from "./plan";
import { planToScVal } from "./client";

export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
/** Upper bound on how far in the future a signature may stay valid (≈ one day of 5-second ledgers). */
export const MAX_AUTH_HORIZON_LEDGERS = 17_280;

export type AuthRejectionCode =
  | "SNAPSHOT_STALE" | "MALFORMED" | "NETWORK_MISMATCH" | "DEPLOYMENT_MISMATCH" | "TOKEN_MISMATCH" | "SNAPSHOT_MISMATCH" | "PLAN_MISMATCH" | "BATCH_ID_MISMATCH"
  | "SIGNER_MISMATCH" | "FUNCTION_MISMATCH" | "EXTRA_INVOCATION" | "TRANSFER_MISMATCH" | "PREIMAGE_MISMATCH" | "NONCE_MISMATCH" | "EXPIRY_INVALID" | "ALREADY_SIGNED";
export class AuthRejection extends Error { constructor(readonly code: AuthRejectionCode, message: string) { super(message); this.name = "AuthRejection"; } }
const reject = (c: AuthRejectionCode, m: string): never => { throw new AuthRejection(c, m); };

/** The deployment the browser trusts, pinned in the product frontend bundle, never taken from the API. */
export interface TrustedDeployment { passphrase: string; contractId: string; tokenId: string }
export interface AuthRequestInput { address: string; entry_xdr: string; preimage_xdr: string; valid_until: number; payload_sha256: string }

export function assertTrustedNetwork(t: TrustedDeployment, allow: string[] = [TESTNET_PASSPHRASE]) {
  if (!allow.includes(t.passphrase)) reject("NETWORK_MISMATCH", `refusing to operate on “${t.passphrase}”: Clearing signs on Stellar Testnet only`);
}

/** Every identity field of the snapshot the plan was derived from must equal the pinned deployment. */
export function assertSnapshotMatchesDeployment(s: Snapshot, t: TrustedDeployment) {
  if (s.contract_id !== t.contractId) reject("DEPLOYMENT_MISMATCH", "snapshot names a different Clearing contract");
  if (s.token_id !== t.tokenId) reject("TOKEN_MISMATCH", "snapshot names a different settlement token");
}

/** A snapshot is a HISTORICAL observation. Before anything is signed it must name the pinned network and be recent enough that
 *  the browser's live re-reads (which are what is actually trusted) are about the same state. */
export const MAX_SNAPSHOT_AGE_LEDGERS = 720; // about one hour at 5 s/ledger
export function assertSnapshotFresh(s: Snapshot, passphrase: string, latestLedger: number) {
  if (s.network !== passphrase) reject("NETWORK_MISMATCH", "the snapshot is for a different Stellar network than the one pinned in this application");
  const l = Number(s.ledger);
  if (!Number.isInteger(l) || l <= 0) reject("SNAPSHOT_MISMATCH", "the snapshot has no valid observation ledger");
  if (l > latestLedger + 2) reject("SNAPSHOT_MISMATCH", "the snapshot claims an observation ledger in the future");
  if (latestLedger - l > MAX_SNAPSHOT_AGE_LEDGERS) reject("SNAPSHOT_STALE", `the snapshot was observed ${latestLedger - l} ledgers ago; request a fresh one (balances shown in it are historical, not current)`);
}

/** Compare one snapshot edge with the obligation the chain itself reports. Every field the optimizer or the contract relies on must agree. */
export function assertObligationMatches(e: Snapshot["edges"][number], o: { state: string; debtor: string; creditor: string; original_amount: bigint | string; remaining: bigint | string; version: number | bigint; partial_allowed: boolean }) {
  const tag = e.id.slice(0, 8);
  if (o.state !== "Accepted") reject("SNAPSHOT_MISMATCH", `obligation ${tag}… is ${o.state} on chain, not Accepted`);
  if (String(o.debtor) !== e.debtor || String(o.creditor) !== e.creditor) reject("SNAPSHOT_MISMATCH", `obligation ${tag}… has different parties on chain`);
  if (Number(o.version) !== Number(e.version)) reject("SNAPSHOT_MISMATCH", `obligation ${tag}… is at a different version on chain`);
  if (String(o.remaining) !== String(e.amount)) reject("SNAPSHOT_MISMATCH", `obligation ${tag}… outstanding amount differs on chain (the snapshot amount is the OUTSTANDING balance, not the original face value)`);
  if (BigInt(o.original_amount) < BigInt(o.remaining)) reject("SNAPSHOT_MISMATCH", `obligation ${tag}… reports an outstanding amount above its face value`);
  if (Boolean(o.partial_allowed) !== Boolean(e.partial_allowed)) reject("SNAPSHOT_MISMATCH", `obligation ${tag}… partial-settlement permission differs from the chain`);
}

const planB64 = (p: Plan) => planToScVal(p).toXDR("base64");

/** The browser's own plan (built from its own solve of the snapshot) must equal the plan the server proposes, field for field. */
export function assertPlansEqual(local: Plan, server: Plan, contractId: string) {
  if (planId(contractId, server) !== server.batch_id) reject("BATCH_ID_MISMATCH", "server batch id is not the hash of the server's own plan");
  if (planId(contractId, local) !== local.batch_id) reject("BATCH_ID_MISMATCH", "local batch id inconsistent");
  if (planB64(local) !== planB64(server)) reject("PLAN_MISMATCH", "the plan proposed by the server differs from the plan this browser derived from the snapshot");
}

type CredKind = "legacy" | "v2";
function creds(entry: xdr.SorobanAuthorizationEntry) {
  const c: any = entry.credentials;
  const t: string = c.type;
  if (t !== "sorobanCredentialsAddress" && t !== "sorobanCredentialsAddressV2") return reject("MALFORMED", `unsupported credential type ${t} (source-account and delegated credentials are not accepted for settlement approvals)`);
  const v = c.value;
  return { kind: (t === "sorobanCredentialsAddress" ? "legacy" : "v2") as CredKind, scAddress: v.address, address: Address.fromScAddress(v.address).toString(), nonce: v.nonce as bigint, expiry: v.signatureExpirationLedger as number, signature: v.signature as any };
}
const isVoid = (v: any) => v.type === "scvVoid";
const call = (inv: xdr.SorobanAuthorizedInvocation): xdr.InvokeContractArgs => {
  const f: any = inv.function;
  if (f.type !== "sorobanAuthorizedFunctionTypeContractFn") return reject("FUNCTION_MISMATCH", "authorization is not a contract invocation");
  return f.contractFn;
};
const fromB64 = (b: string): Uint8Array => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));

export interface VerifiedAuth {
  /** HashIdPreimage the wallet must sign (rebuilt locally; equal to the server's). */
  preimageXdr: string; payloadSha256: string;
  signer: string; validUntil: number; nonce: string;
  transfers: { from: string; to: string; amount: string }[];
}

/**
 * Verify, before any wallet prompt, that signing `req` authorises EXACTLY the locally derived settlement plan
 * for `signer` and nothing else. Throws AuthRejection on the first discrepancy.
 */
export function verifyAuthorizationRequest(o: { req: AuthRequestInput; plan: Plan; trusted: TrustedDeployment; latestLedger: number; signer: string; /** test/integration only: the browser never sets this, so only Testnet is ever accepted */ allowNetworks?: string[] }): VerifiedAuth {
  const { req, plan, trusted, latestLedger, signer } = o;
  assertTrustedNetwork(trusted, o.allowNetworks);
  if (plan.token !== trusted.tokenId) reject("TOKEN_MISMATCH", "plan settles in a different token than the pinned deployment");
  if (planId(trusted.contractId, plan) !== plan.batch_id) reject("BATCH_ID_MISMATCH", "plan batch id is inconsistent");
  if (!plan.participants.some((p) => p.address === signer)) reject("SIGNER_MISMATCH", "connected wallet is not a participant of this plan");
  if (req.address !== signer) reject("SIGNER_MISMATCH", "authorization is requested for another address than the connected wallet");

  let entry: xdr.SorobanAuthorizationEntry;
  try { entry = xdr.SorobanAuthorizationEntry.fromXDR(req.entry_xdr, "base64"); } catch { return reject("MALFORMED", "authorization entry is not valid XDR"); }
  const cr = creds(entry);
  if (cr.address !== signer) reject("SIGNER_MISMATCH", "authorization entry is for a different address");
  if (!isVoid(cr.signature)) reject("ALREADY_SIGNED", "entry already carries a signature");

  // root invocation: exactly settle(plan) on the pinned contract
  const root = entry.rootInvocation;
  const fn = call(root);
  if (Address.fromScAddress(fn.contractAddress).toString() !== trusted.contractId) reject("DEPLOYMENT_MISMATCH", "authorization targets a different contract than the pinned Clearing deployment");
  if (fn.functionName.toString() !== "settle") reject("FUNCTION_MISMATCH", `authorization is for “${fn.functionName.toString()}”, not settle`);
  const args = fn.args;
  if (args.length !== 1 || args[0]!.toXDR("base64") !== planB64(plan)) reject("PLAN_MISMATCH", "authorized settle() argument is not the plan this browser derived");

  // sub-invocations: ONLY this signer's own token transfers, exactly as derived from the plan, no nesting
  const expected = transferPlan(plan.participants.map((p) => p.address), plan.expected_net).filter((t) => t.from === signer);
  const want = expected.map((t) => `${t.from}>${t.to}:${t.amount}`).sort();
  const got: string[] = [];
  const subs = root.subInvocations;
  for (const sub of subs) {
    if (sub.subInvocations.length) reject("EXTRA_INVOCATION", "nested sub-invocation present");
    const f = call(sub);
    if (f.functionName.toString() !== "transfer") reject("EXTRA_INVOCATION", `unexpected call “${f.functionName.toString()}”`);
    if (Address.fromScAddress(f.contractAddress).toString() !== trusted.tokenId) reject("TOKEN_MISMATCH", "transfer targets a different token contract");
    const a = f.args;
    if (a.length !== 3) reject("TRANSFER_MISMATCH", "transfer has unexpected arguments");
    const [from, to, amt] = a.map((x) => scValToNative(x));
    if (typeof from !== "string" || typeof to !== "string" || typeof amt !== "bigint") reject("TRANSFER_MISMATCH", "transfer arguments have unexpected types");
    got.push(`${from}>${to}:${amt}`);
  }
  got.sort();
  if (JSON.stringify(want) !== JSON.stringify(got)) reject("TRANSFER_MISMATCH", `transfers differ from plan: expected [${want.join(", ")}], got [${got.join(", ")}]`);

  // expiry and nonce: the values in the entry must be the values the server presents and be sane
  if (!Number.isInteger(req.valid_until)) reject("EXPIRY_INVALID", "valid_until is not an integer");
  if (cr.expiry !== req.valid_until && cr.expiry !== 0) reject("EXPIRY_INVALID", "entry expiry differs from the requested expiry");
  if (req.valid_until <= latestLedger) reject("EXPIRY_INVALID", "authorization window already expired");
  if (req.valid_until > latestLedger + MAX_AUTH_HORIZON_LEDGERS) reject("EXPIRY_INVALID", "authorization stays valid unreasonably long");
  if (plan.expires_ledger <= latestLedger) reject("EXPIRY_INVALID", "the plan itself has expired");

  // preimage: decode what the server sent, rebuild our own from the verified entry, require equality
  let sent: any;
  try { sent = xdr.HashIdPreimage.fromXDR(req.preimage_xdr, "base64"); } catch { return reject("MALFORMED", "preimage is not valid XDR"); }
  const wantNet = toHex(sha256(new TextEncoder().encode(trusted.passphrase)));
  let sa: any, rebuilt: xdr.HashIdPreimage;
  if (cr.kind === "legacy") {
    if (sent.type !== "envelopeTypeSorobanAuthorization") return reject("PREIMAGE_MISMATCH", "preimage type does not match the entry's credential type");
    sa = sent.sorobanAuthorization;
  } else {
    if (sent.type !== "envelopeTypeSorobanAuthorizationWithAddress") return reject("PREIMAGE_MISMATCH", "preimage type does not match the entry's credential type");
    sa = sent.sorobanAuthorizationWithAddress;
    if (Address.fromScAddress(sa.address).toString() !== signer) reject("SIGNER_MISMATCH", "preimage binds a different address");
  }
  if (toHex(new Uint8Array((sa.networkId as any).value ?? sa.networkId)) !== wantNet) reject("NETWORK_MISMATCH", "preimage is bound to a different network than Stellar Testnet");
  if (BigInt(sa.nonce) !== cr.nonce) reject("NONCE_MISMATCH", "preimage nonce differs from the entry nonce");
  if (sa.signatureExpirationLedger !== req.valid_until) reject("EXPIRY_INVALID", "preimage expiry differs from the requested expiry");
  const body = { networkId: sa.networkId, nonce: cr.nonce, signatureExpirationLedger: req.valid_until, invocation: root };
  rebuilt = cr.kind === "legacy"
    ? xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(new xdr.HashIdPreimageSorobanAuthorization(body))
    : xdr.HashIdPreimage.envelopeTypeSorobanAuthorizationWithAddress(new xdr.HashIdPreimageSorobanAuthorizationWithAddress({ ...body, address: cr.scAddress }));
  const rebuiltB64 = rebuilt.toXDR("base64");
  if (rebuiltB64 !== req.preimage_xdr) reject("PREIMAGE_MISMATCH", "server preimage does not match the one rebuilt locally from the verified authorization entry");
  const payload = toHex(sha256(fromB64(rebuiltB64)));
  if (payload !== req.payload_sha256.toLowerCase()) reject("PREIMAGE_MISMATCH", "payload hash does not match the locally rebuilt preimage");
  return { preimageXdr: rebuiltB64, payloadSha256: payload, signer, validUntil: req.valid_until, nonce: cr.nonce.toString(), transfers: expected };
}

/** Browser-side check for a MUTUAL obligation action (cancel / resolve_dispute): the entry must authorise exactly that call on the pinned contract, for the connected wallet, with no sub-invocations, and the preimage the wallet signs is rebuilt locally. */
export function verifyJointAuthorization(o: { req: AuthRequestInput; call: { method: "cancel" | "resolve_dispute"; id: string; version: number }; trusted: TrustedDeployment; latestLedger: number; signer: string }): VerifiedAuth {
  const { req, call: want, trusted, latestLedger, signer } = o;
  assertTrustedNetwork(trusted);
  if (req.address !== signer) reject("SIGNER_MISMATCH", "authorization is requested for another address than the connected wallet");
  let entry: xdr.SorobanAuthorizationEntry;
  try { entry = xdr.SorobanAuthorizationEntry.fromXDR(req.entry_xdr, "base64"); } catch { return reject("MALFORMED", "authorization entry is not valid XDR"); }
  const cr = creds(entry);
  if (cr.address !== signer) reject("SIGNER_MISMATCH", "authorization entry is for a different address");
  if (!isVoid(cr.signature)) reject("ALREADY_SIGNED", "entry already carries a signature");
  const root = entry.rootInvocation; const fn = call(root);
  if (Address.fromScAddress(fn.contractAddress).toString() !== trusted.contractId) reject("DEPLOYMENT_MISMATCH", "authorization targets a different contract than the pinned Clearing deployment");
  if (fn.functionName.toString() !== want.method) reject("FUNCTION_MISMATCH", `authorization is for “${fn.functionName.toString()}”, not ${want.method}`);
  const idArg = xdr.ScVal.scvBytes(Uint8Array.from(want.id.match(/../g)!.map((h) => parseInt(h, 16))) as any).toXDR("base64");
  const verArg = nativeToScVal(want.version, { type: "u32" }).toXDR("base64");
  if (fn.args.length !== 2 || fn.args[0]!.toXDR("base64") !== idArg || fn.args[1]!.toXDR("base64") !== verArg) reject("PLAN_MISMATCH", "authorised arguments are not the obligation and version this browser expects");
  if (root.subInvocations.length) reject("EXTRA_INVOCATION", "this action must not authorise any sub-invocation");
  if (!Number.isInteger(req.valid_until) || req.valid_until <= latestLedger) reject("EXPIRY_INVALID", "authorization window already expired");
  if (req.valid_until > latestLedger + MAX_AUTH_HORIZON_LEDGERS) reject("EXPIRY_INVALID", "authorization stays valid unreasonably long");
  if (cr.expiry !== req.valid_until && cr.expiry !== 0) reject("EXPIRY_INVALID", "entry expiry differs from the requested expiry");
  let sent: any;
  try { sent = xdr.HashIdPreimage.fromXDR(req.preimage_xdr, "base64"); } catch { return reject("MALFORMED", "preimage is not valid XDR"); }
  const wantNet = toHex(sha256(new TextEncoder().encode(trusted.passphrase)));
  let sa: any;
  if (cr.kind === "legacy") { if (sent.type !== "envelopeTypeSorobanAuthorization") return reject("PREIMAGE_MISMATCH", "preimage type does not match the entry's credential type"); sa = sent.sorobanAuthorization; }
  else { if (sent.type !== "envelopeTypeSorobanAuthorizationWithAddress") return reject("PREIMAGE_MISMATCH", "preimage type does not match the entry's credential type"); sa = sent.sorobanAuthorizationWithAddress; if (Address.fromScAddress(sa.address).toString() !== signer) reject("SIGNER_MISMATCH", "preimage binds a different address"); }
  if (toHex(new Uint8Array((sa.networkId as any).value ?? sa.networkId)) !== wantNet) reject("NETWORK_MISMATCH", "preimage is bound to a different network than Stellar Testnet");
  if (BigInt(sa.nonce) !== cr.nonce) reject("NONCE_MISMATCH", "preimage nonce differs from the entry nonce");
  if (sa.signatureExpirationLedger !== req.valid_until) reject("EXPIRY_INVALID", "preimage expiry differs from the requested expiry");
  const body = { networkId: sa.networkId, nonce: cr.nonce, signatureExpirationLedger: req.valid_until, invocation: root };
  const rebuilt = cr.kind === "legacy"
    ? xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(new xdr.HashIdPreimageSorobanAuthorization(body))
    : xdr.HashIdPreimage.envelopeTypeSorobanAuthorizationWithAddress(new xdr.HashIdPreimageSorobanAuthorizationWithAddress({ ...body, address: cr.scAddress }));
  const rebuiltB64 = rebuilt.toXDR("base64");
  if (rebuiltB64 !== req.preimage_xdr) reject("PREIMAGE_MISMATCH", "server preimage does not match the one rebuilt locally from the verified authorization entry");
  const payload = toHex(sha256(fromB64(rebuiltB64)));
  if (payload !== req.payload_sha256.toLowerCase()) reject("PREIMAGE_MISMATCH", "payload hash does not match the locally rebuilt preimage");
  return { preimageXdr: rebuiltB64, payloadSha256: payload, signer, validUntil: req.valid_until, nonce: cr.nonce.toString(), transfers: [] };
}

// ---------------------------------------------------------------- human-readable review

export interface InvoiceReview { id: string; debtor: string; creditor: string; original: string; discharged: string; residual: string }
export interface PartyReview { address: string; net: string; balanceBefore: string; balanceAfter: string; reserve: string; maxDebit: string; minReceipt: string; meetsPolicy: boolean }
export interface PlanReview { invoices: InvoiceReview[]; parties: PartyReview[]; transfers: { from: string; to: string; amount: string }[]; grossDischarged: string; cashMoved: string }

/** Everything a human must see before signing, computed locally from the verified snapshot and the verified plan. */
export function buildReview(snapshot: Snapshot, plan: Plan): PlanReview {
  const p = parseSnapshot(snapshot);
  const dis = new Map(plan.clearings.map((c) => [c.id, c.amount]));
  const invoices = p.edges.filter((e) => dis.has(e.id)).map((e) => ({ id: e.id, debtor: p.parties[e.debtor]!.address, creditor: p.parties[e.creditor]!.address, original: e.amount.toString(), discharged: dis.get(e.id)!.toString(), residual: (e.amount - dis.get(e.id)!).toString() }));
  const parties = plan.participants.map((x, i) => {
    const q = p.parties.find((y) => y.address === x.address)!; const net = plan.expected_net[i]!;
    const after = q.balance - net;
    return { address: x.address, net: net.toString(), balanceBefore: q.balance.toString(), balanceAfter: after.toString(), reserve: q.reserve.toString(), maxDebit: q.maxDebit.toString(), minReceipt: q.minReceipt.toString(),
      meetsPolicy: net <= q.maxDebit && after >= q.reserve && (q.minReceipt === 0n || net <= -q.minReceipt || (net === 0n && q.minReceipt === 0n)) };
  });
  const transfers = transferPlan(plan.participants.map((x) => x.address), plan.expected_net);
  return { invoices, parties, transfers, grossDischarged: plan.clearings.reduce((s, c) => s + c.amount, 0n).toString(), cashMoved: transfers.reduce((s, t) => s + BigInt(t.amount), 0n).toString() };
}
