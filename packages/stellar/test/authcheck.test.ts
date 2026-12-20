import { describe, it, expect, beforeAll } from "vitest";
import { spawnSync } from "node:child_process";
import { Address, Keypair, StrKey, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { loadReferenceCases, fixtureToSnapshot } from "@clearing-confidential/fixtures";
import { transferPlan, sha256, toHex } from "@clearing-confidential/schema";
import { buildPlan } from "../src/build-plan";
import { planToScVal } from "../src/client";
import { planId, type Plan } from "../src/plan";
import { AuthRejection, TESTNET_PASSPHRASE, assertPlansEqual, buildReview, verifyAuthorizationRequest, type AuthRequestInput, type TrustedDeployment } from "../src/authcheck";

const BIN = new URL("../../../target/release/clearing-solve", import.meta.url).pathname;
const solve = (s: unknown) => JSON.parse(spawnSync(BIN, { input: JSON.stringify(s), encoding: "utf8", maxBuffer: 1 << 28 }).stdout);
const contract = StrKey.encodeContract(Buffer.alloc(32, 1)), token = StrKey.encodeContract(Buffer.alloc(32, 2));
const otherContract = StrKey.encodeContract(Buffer.alloc(32, 9)), otherToken = StrKey.encodeContract(Buffer.alloc(32, 8));
const trusted: TrustedDeployment = { passphrase: TESTNET_PASSPHRASE, contractId: contract, tokenId: token };
const LATEST = 5000, VALID = LATEST + 720;

function realSnapshot(c: ReturnType<typeof loadReferenceCases>[number]) {
  const snap = fixtureToSnapshot(c); const map = new Map<string, string>();
  const a = (x: string) => map.get(x) ?? (map.set(x, Keypair.random().publicKey()), map.get(x)!);
  return { ...snap, contract_id: contract, token_id: token, parties: snap.parties.map((p) => ({ ...p, address: a(p.address) })), edges: snap.edges.map((e) => ({ ...e, debtor: a(e.debtor), creditor: a(e.creditor) })) };
}
let plan: Plan, snapshot: ReturnType<typeof realSnapshot>, payer: string;
beforeAll(() => {
  for (const c of loadReferenceCases().filter((x) => x.expected.status === "OPTIMAL")) {
    const snap = realSnapshot(c), res = solve(snap);
    if (res.status !== "OPTIMAL") continue;
    try { const b = buildPlan({ snapshot: snap, result: res, contractId: contract, token, expiresLedger: LATEST + 2000 }); if (b.transfers.length) { plan = b.plan; snapshot = snap; payer = b.transfers[0]!.from; return; } } catch { /* zero discharge */ }
  }
  throw new Error("no fixture with a cash transfer");
});

const addr = (a: string) => new Address(a).toScVal();
const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const contractFn = (c: string, name: string, args: xdr.ScVal[]) => xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({ contractAddress: new Address(c).toScAddress(), functionName: name, args }));

interface Opts { kind?: "legacy" | "v2"; fnName?: string; contractId?: string; planOverride?: Plan; transfers?: { token?: string; from?: string; to?: string; amount?: bigint }[]; extraSub?: xdr.SorobanAuthorizedInvocation[]; nonce?: bigint; expiry?: number; passphrase?: string; signed?: boolean; address?: string }
function makeReq(signer: string, o: Opts = {}): AuthRequestInput {
  const p = o.planOverride ?? plan;
  const want = transferPlan(p.participants.map((x) => x.address), p.expected_net).filter((t) => t.from === signer).map((t) => ({ from: t.from, to: t.to, amount: BigInt(t.amount) }));
  const list: { token?: string; from?: string; to?: string; amount?: bigint }[] = o.transfers ?? want;
  const subs = list.map((t) => new xdr.SorobanAuthorizedInvocation({ function: contractFn(t.token ?? token, "transfer", [addr(t.from ?? signer), addr(t.to!), i128(t.amount!)]), subInvocations: [] })).concat(o.extraSub ?? []);
  const root = new xdr.SorobanAuthorizedInvocation({ function: contractFn(o.contractId ?? contract, o.fnName ?? "settle", [planToScVal(p)]), subInvocations: subs });
  const nonce = o.nonce ?? 123456789n, expiry = o.expiry ?? VALID;
  const body = { address: new Address(o.address ?? signer).toScAddress(), nonce, signatureExpirationLedger: o.signed ? expiry : 0, signature: o.signed ? nativeToScVal("sig") : xdr.ScVal.scvVoid() };
  const ac = new xdr.SorobanAddressCredentials(body);
  const credentials = o.kind === "v2" ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(ac) : xdr.SorobanCredentials.sorobanCredentialsAddress(ac);
  const entry = new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: root });
  const networkId = sha256(new TextEncoder().encode(o.passphrase ?? TESTNET_PASSPHRASE));
  const pb = { networkId, nonce, signatureExpirationLedger: expiry, invocation: root };
  const pre = o.kind === "v2" ? xdr.HashIdPreimage.envelopeTypeSorobanAuthorizationWithAddress(new xdr.HashIdPreimageSorobanAuthorizationWithAddress({ ...pb, address: new Address(signer).toScAddress() }))
    : xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(new xdr.HashIdPreimageSorobanAuthorization(pb));
  return { address: signer, entry_xdr: entry.toXDR("base64"), preimage_xdr: pre.toXDR("base64"), valid_until: expiry, payload_sha256: toHex(sha256(Uint8Array.from(Buffer.from(pre.toXDR("base64"), "base64")))) };
}
const verify = (req: AuthRequestInput, over: Partial<{ plan: Plan; trusted: TrustedDeployment; latest: number; signer: string }> = {}) =>
  verifyAuthorizationRequest({ req, plan: over.plan ?? plan, trusted: over.trusted ?? trusted, latestLedger: over.latest ?? LATEST, signer: over.signer ?? payer });
const expectReject = (f: () => unknown, code: string) => { try { f(); } catch (e) { expect(e).toBeInstanceOf(AuthRejection); expect((e as AuthRejection).code, (e as Error).message).toBe(code); return; } throw new Error(`expected rejection ${code}, but the request was accepted`); };

describe("honest requests are accepted (and only they)", () => {
  it("accepts a correct legacy-credential request and returns the locally rebuilt preimage", () => {
    const req = makeReq(payer); const v = verify(req);
    expect(v.preimageXdr).toBe(req.preimage_xdr); expect(v.transfers.length).toBeGreaterThan(0);
  });
  it("accepts a correct address-bound (v2) credential request", () => { expect(verify(makeReq(payer, { kind: "v2" })).signer).toBe(payer); });
  it("a participant with no outgoing transfer expects an empty sub-invocation list", () => {
    const rec = plan.participants.map((x) => x.address).find((a) => !transferPlan(plan.participants.map((x) => x.address), plan.expected_net).some((t) => t.from === a));
    if (rec) expect(verify(makeReq(rec), { signer: rec }).transfers).toEqual([]);
  });
});

describe("malicious-backend regression: every tampering is rejected BEFORE a wallet prompt", () => {
  const to = () => plan.participants.find((x) => x.address !== payer)!.address;
  it("wrong network passphrase (pinned deployment or preimage)", () => {
    expectReject(() => verify(makeReq(payer), { trusted: { ...trusted, passphrase: "Public Global Stellar Network ; September 2015" } }), "NETWORK_MISMATCH");
    expectReject(() => verify(makeReq(payer, { passphrase: "Public Global Stellar Network ; September 2015" })), "NETWORK_MISMATCH");
  });
  it("contract substitution", () => {
    expectReject(() => verify(makeReq(payer, { contractId: otherContract })), "DEPLOYMENT_MISMATCH");
    expectReject(() => verify(makeReq(payer), { trusted: { ...trusted, contractId: otherContract } }), "BATCH_ID_MISMATCH"); // plan was derived for another contract
  });
  it("token substitution (in a transfer, or in the plan)", () => {
    const t = transferPlan(plan.participants.map((x) => x.address), plan.expected_net).filter((x) => x.from === payer).map((x) => ({ from: x.from, to: x.to, amount: BigInt(x.amount), token: otherToken }));
    expectReject(() => verify(makeReq(payer, { transfers: t })), "TOKEN_MISMATCH");
    expectReject(() => verify(makeReq(payer), { trusted: { ...trusted, tokenId: otherToken } }), "TOKEN_MISMATCH");
  });
  it("altered recipient, altered amount, extra transfer, missing transfer", () => {
    const real = transferPlan(plan.participants.map((x) => x.address), plan.expected_net).filter((x) => x.from === payer).map((x) => ({ from: x.from, to: x.to, amount: BigInt(x.amount) }));
    expectReject(() => verify(makeReq(payer, { transfers: [{ ...real[0]!, to: Keypair.random().publicKey() }, ...real.slice(1)] })), "TRANSFER_MISMATCH");
    expectReject(() => verify(makeReq(payer, { transfers: [{ ...real[0]!, amount: real[0]!.amount + 1n }, ...real.slice(1)] })), "TRANSFER_MISMATCH");
    expectReject(() => verify(makeReq(payer, { transfers: [...real, { from: payer, to: Keypair.random().publicKey(), amount: 1n }] })), "TRANSFER_MISMATCH");
    expectReject(() => verify(makeReq(payer, { transfers: real.slice(1) })), "TRANSFER_MISMATCH");
  });
  it("transfers drawn from somebody else's account are rejected", () => {
    const real = transferPlan(plan.participants.map((x) => x.address), plan.expected_net).filter((x) => x.from === payer).map((x) => ({ from: to(), to: x.to, amount: BigInt(x.amount) }));
    expectReject(() => verify(makeReq(payer, { transfers: real })), "TRANSFER_MISMATCH");
  });
  it("extra sub-invocations (other call, nested call)", () => {
    const evil = new xdr.SorobanAuthorizedInvocation({ function: contractFn(token, "approve", [addr(payer), addr(to()), i128(10n ** 18n), nativeToScVal(9999999, { type: "u32" })]), subInvocations: [] });
    expectReject(() => verify(makeReq(payer, { extraSub: [evil] })), "EXTRA_INVOCATION");
    const nested = new xdr.SorobanAuthorizedInvocation({ function: contractFn(token, "transfer", [addr(payer), addr(to()), i128(1n)]), subInvocations: [evil] });
    expectReject(() => verify(makeReq(payer, { extraSub: [nested] })), "EXTRA_INVOCATION");
  });
  it("different function than settle", () => { expectReject(() => verify(makeReq(payer, { fnName: "set_policy" })), "FUNCTION_MISMATCH"); });
  it("changed plan: certificate, snapshot commitment, amounts, batch id", () => {
    const certs: Plan = { ...plan, cert_hash: "ab".repeat(32) }; certs.batch_id = planId(contract, certs);
    expectReject(() => verify(makeReq(payer, { planOverride: certs })), "PLAN_MISMATCH");
    const snaps: Plan = { ...plan, snapshot_hash: "cd".repeat(32) }; snaps.batch_id = planId(contract, snaps);
    expectReject(() => verify(makeReq(payer, { planOverride: snaps })), "PLAN_MISMATCH");
    const amt: Plan = { ...plan, clearings: plan.clearings.map((c, i) => (i === 0 ? { ...c, amount: c.amount + 1n } : c)) }; amt.batch_id = planId(contract, amt);
    expectReject(() => verify(makeReq(payer, { planOverride: amt })), "PLAN_MISMATCH");
    const stale: Plan = { ...plan, cert_hash: "ab".repeat(32) }; // batch id no longer matches contents
    expectReject(() => verify(makeReq(payer, { planOverride: stale })), "PLAN_MISMATCH");
  });
  it("wrong signer / entry for another address / already signed", () => {
    expectReject(() => verify(makeReq(payer), { signer: Keypair.random().publicKey() }), "SIGNER_MISMATCH");
    expectReject(() => verify(makeReq(payer, { address: to() })), "SIGNER_MISMATCH");
    expectReject(() => verify(makeReq(payer, { signed: true })), "ALREADY_SIGNED");
  });
  it("preimage substitution: other invocation, other nonce, other expiry, wrong payload hash", () => {
    const a = makeReq(payer), b = makeReq(payer, { nonce: 42n });
    expectReject(() => verify({ ...a, preimage_xdr: b.preimage_xdr, payload_sha256: b.payload_sha256 }), "NONCE_MISMATCH");
    const e = makeReq(payer, { expiry: VALID + 5 });
    expectReject(() => verify({ ...a, preimage_xdr: e.preimage_xdr, payload_sha256: e.payload_sha256 }), "EXPIRY_INVALID");
    expectReject(() => verify({ ...a, payload_sha256: "00".repeat(32) }), "PREIMAGE_MISMATCH");
    const other = makeReq(payer, { extraSub: [new xdr.SorobanAuthorizedInvocation({ function: contractFn(token, "transfer", [addr(payer), addr(to()), i128(1n)]), subInvocations: [] })] });
    expectReject(() => verify({ ...a, preimage_xdr: other.preimage_xdr, payload_sha256: other.payload_sha256 }), "PREIMAGE_MISMATCH");
    expectReject(() => verify({ ...a, preimage_xdr: "AAAA" }), "MALFORMED");
    const v2 = makeReq(payer, { kind: "v2" });
    expectReject(() => verify({ ...a, preimage_xdr: v2.preimage_xdr, payload_sha256: v2.payload_sha256 }), "PREIMAGE_MISMATCH");
  });
  it("expired, over-long and malformed", () => {
    expectReject(() => verify(makeReq(payer, { expiry: LATEST })), "EXPIRY_INVALID");
    expectReject(() => verify(makeReq(payer, { expiry: LATEST + 10_000_000 })), "EXPIRY_INVALID");
    expectReject(() => verify({ ...makeReq(payer), entry_xdr: "not xdr" }), "MALFORMED");
    expectReject(() => verify(makeReq(payer), { plan: { ...plan, expires_ledger: LATEST - 1 } }), "BATCH_ID_MISMATCH");
  });
});

describe("local plan reconstruction must equal the server's plan", () => {
  it("identical plans pass; any differing field is rejected", () => {
    assertPlansEqual(plan, JSON.parse(JSON.stringify(plan, (_k, v) => (typeof v === "bigint" ? { __b: v.toString() } : v), 0), (_k, v) => (v && v.__b ? BigInt(v.__b) : v)), contract);
    const forged: Plan = { ...plan, expected_net: plan.expected_net.map((n, i) => (i === 0 ? n + 1n : n)) }; forged.batch_id = planId(contract, forged);
    expectReject(() => assertPlansEqual(plan, forged, contract), "PLAN_MISMATCH");
    expectReject(() => assertPlansEqual(plan, { ...plan, expected_net: forged.expected_net }, contract), "BATCH_ID_MISMATCH");
  });
});

describe("human-readable review", () => {
  it("lists invoice-level original/discharged/residual amounts and projected balances that conserve value", () => {
    const r = buildReview(snapshot, plan);
    expect(r.invoices.length).toBe(plan.clearings.length);
    for (const i of r.invoices) expect(BigInt(i.original) - BigInt(i.discharged)).toBe(BigInt(i.residual));
    expect(r.parties.reduce((s, p) => s + BigInt(p.net), 0n)).toBe(0n);
    expect(r.parties.every((p) => p.meetsPolicy)).toBe(true);
    expect(BigInt(r.cashMoved)).toBe(r.transfers.reduce((s, t) => s + BigInt(t.amount), 0n));
  });
});

import { assertObligationMatches, assertSnapshotFresh, MAX_SNAPSHOT_AGE_LEDGERS } from "../src/authcheck";
describe("snapshot ↔ chain trust (adversarial)", () => {
  const edge: any = { id: "ab".repeat(32), debtor: "GD", creditor: "GC", amount: "80", version: 3, weight: 5, partial_allowed: true };
  const chain = (o: any = {}) => ({ state: "Accepted", debtor: "GD", creditor: "GC", original_amount: 100n, remaining: 80n, version: 3, partial_allowed: true, ...o });
  it("accepts an exact match", () => expect(() => assertObligationMatches(edge, chain())).not.toThrow());
  for (const [name, o] of Object.entries({
    state: { state: "Disputed" }, debtor: { debtor: "GX" }, creditor: { creditor: "GX" }, version: { version: 4 }, outstanding: { remaining: 79n },
    "partial permission flipped": { partial_allowed: false }, "outstanding above face value": { original_amount: 50n },
  })) it(`rejects: ${name}`, () => expect(() => assertObligationMatches(edge, chain(o))).toThrow());
  const snap: any = { network: TESTNET_PASSPHRASE, ledger: 1000 };
  it("rejects a different network id, a future ledger, and a stale observation", () => {
    expect(() => assertSnapshotFresh(snap, TESTNET_PASSPHRASE, 1010)).not.toThrow();
    expect(() => assertSnapshotFresh({ ...snap, network: "Public Global Stellar Network ; September 2015" }, TESTNET_PASSPHRASE, 1010)).toThrow();
    expect(() => assertSnapshotFresh({ ...snap, ledger: 2000 }, TESTNET_PASSPHRASE, 1010)).toThrow();
    expect(() => assertSnapshotFresh(snap, TESTNET_PASSPHRASE, 1000 + MAX_SNAPSHOT_AGE_LEDGERS + 1)).toThrow();
    expect(() => assertSnapshotFresh({ ...snap, ledger: 0 }, TESTNET_PASSPHRASE, 1010)).toThrow();
  });
});
