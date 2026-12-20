import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { verifyBundle, verifyBundleOffline, confirmExecutionOnline, validateBundleShape, type ProofBundle } from "../src/bundle";

const upstream = JSON.parse(readFileSync(new URL("./fixtures/upstream-clearing-settlement-bundle.json", import.meta.url), "utf8")) as ProofBundle;
const clone = () => structuredClone(upstream);
const anchors = (b: ProofBundle) => [{ label: "fixture", contractId: b.contract_id, tokenId: b.token, wasmSha256: b.contract_wasm_sha256! }];
const codeOk = async () => upstream.contract_wasm_sha256!;
const liveFor = (b: ProofBundle, over: Record<string, unknown> = {}) => (async () => ({ json: async () => ({ result: { status: "SUCCESS", ledger: b.tx_evidence!.ledger, envelopeXdr: b.tx_evidence!.envelope_xdr, resultXdr: b.tx_evidence!.result_xdr, events: { contractEventsXdr: [b.tx_evidence!.contract_events_xdr] }, ...over } }) })) as any;

describe("exact and unique invoice coverage", () => {
  it("the upstream reference fixture passes every coverage check", () => { expect(verifyBundleOffline(upstream).checks.filter((c) => !c.ok)).toEqual([]); });
  it("rejects a duplicated invoice id even when the array length still matches", () => {
    const b = clone(); b.invoice_states![2] = { ...b.invoice_states![0]! };
    const bad = verifyBundleOffline(b).checks.filter((c) => !c.ok).map((c) => c.name);
    expect(bad.some((n) => /duplicate/.test(n))).toBe(true); expect(verifyBundle(b).status).toBe("UNVERIFIED");
  });
  it("rejects a missing and an unexpected invoice id", () => {
    const missing = clone(); missing.invoice_states!.pop(); expect(verifyBundle(missing).status).toBe("UNVERIFIED");
    const unexpected = clone(); unexpected.invoice_states![0] = { ...unexpected.invoice_states![0]!, id: "ff".repeat(32) }; expect(verifyBundle(unexpected).status).toBe("UNVERIFIED");
  });
  it("rejects wrong before, discharged and residual amounts", () => {
    for (const k of ["before_remaining", "discharged", "after_remaining"] as const) {
      const b = clone(); b.invoice_states![0]![k] = String(BigInt(b.invoice_states![0]![k]) + 1n); expect(verifyBundle(b).status, k).toBe("UNVERIFIED");
    }
  });
  it("rejects a duplicated snapshot invoice and a plan clearing that names an unknown or oversized invoice", () => {
    const dup = clone(); (dup.snapshot.edges as any[]).push({ ...dup.snapshot.edges[0] }); expect(verifyBundle(dup).status).toBe("UNVERIFIED");
    const unk = clone(); unk.plan.clearings[0]!.id = "ee".repeat(32); expect(verifyBundle(unk).status).toBe("UNVERIFIED");
    const big = clone(); big.plan.clearings[0]!.amount = String(BigInt(big.snapshot.edges[0].amount) * 2n); expect(verifyBundle(big).status).toBe("UNVERIFIED");
  });
  it("never reaches EXECUTION_VERIFIED without invoice-level states", async () => {
    const b = clone(); delete b.invoice_states; const v = verifyBundle(b);
    expect(v.status).toBe("MATHEMATICALLY_VERIFIED"); expect(v.execution.status).toBe("EVIDENCE_UNAVAILABLE");
    const o = await confirmExecutionOnline(b, v, "http://x", liveFor(b), anchors(b)); expect(o.status).not.toBe("EXECUTION_VERIFIED");
  });
});

describe("authoritative transaction result", () => {
  it("the upstream reference evidence confirms against a chain that agrees on envelope, result, events and ledger", async () => {
    const v = verifyBundle(upstream); const o = await confirmExecutionOnline(upstream, v, "http://x", liveFor(upstream), anchors(upstream), codeOk);
    expect(o.status).toBe("EXECUTION_VERIFIED"); expect(o.execution.checks.some((c) => /result XDR/.test(c.name) && c.ok)).toBe(true);
  });
  it("a different result XDR on chain is UNVERIFIED", async () => {
    const v = verifyBundle(upstream); const o = await confirmExecutionOnline(upstream, v, "http://x", liveFor(upstream, { resultXdr: "AAAAAAAAAAAAAAAAAAAAAA==" }), anchors(upstream), codeOk);
    expect(o.status).toBe("UNVERIFIED"); expect(o.execution.checks.find((c) => /result XDR/.test(c.name))!.ok).toBe(false);
  });
  it("a missing chain result field never passes", async () => {
    const v = verifyBundle(upstream); const o = await confirmExecutionOnline(upstream, v, "http://x", liveFor(upstream, { resultXdr: undefined }), anchors(upstream), codeOk);
    expect(o.status).toBe("UNVERIFIED");
  });
  it("transaction hash, evidence and receipt ledger must agree", () => {
    const h = clone(); h.tx_hash = "00".repeat(32); expect(verifyBundle(h).status).toBe("UNVERIFIED");
    const l = clone(); l.receipt!.ledger += 1; expect(verifyBundle(l).status).toBe("UNVERIFIED");
  });
});

describe("malformed evidence yields structured failures, never exceptions", () => {
  const cases: [string, (b: any) => any][] = [
    ["null", () => null], ["array", () => []], ["string", () => "bundle"], ["number", () => 7], ["empty object", () => ({})],
    ["unsupported format", (b) => ({ ...b, format: "clearing-proof-bundle/9" })],
    ["missing snapshot", (b) => ({ ...b, snapshot: undefined })], ["snapshot edges not an array", (b) => ({ ...b, snapshot: { ...b.snapshot, edges: "x" } })],
    ["non-numeric edge amount", (b) => { const c = structuredClone(b); c.snapshot.edges[0].amount = "1e9"; return c; }],
    ["negative amount", (b) => { const c = structuredClone(b); c.plan.clearings[0].amount = "-5"; return c; }],
    ["leading-zero amount", (b) => { const c = structuredClone(b); c.plan.clearings[0].amount = "0100"; return c; }],
    ["floating point amount", (b) => { const c = structuredClone(b); c.plan.clearings[0].amount = 1.5; return c; }],
    ["plan not an object", (b) => ({ ...b, plan: 3 })], ["clearings not an array", (b) => ({ ...b, plan: { ...b.plan, clearings: {} } })],
    ["bad hash length", (b) => ({ ...b, plan: { ...b.plan, batch_id: "abc" } })],
    ["receipt malformed", (b) => ({ ...b, receipt: { ledger: "x" } })], ["invoice_states malformed", (b) => ({ ...b, invoice_states: [null] })],
    ["tx_evidence malformed", (b) => ({ ...b, tx_evidence: { tx_hash: 1 } })],
    ["invalid envelope XDR", (b) => { const c = structuredClone(b); c.tx_evidence.envelope_xdr = "not-xdr"; return c; }],
    ["invalid result XDR", (b) => { const c = structuredClone(b); c.tx_evidence.result_xdr = "!!"; return c; }],
    ["invalid event XDR", (b) => { const c = structuredClone(b); c.tx_evidence.contract_events_xdr = ["zzzz"]; return c; }],
    ["events not an array", (b) => { const c = structuredClone(b); c.tx_evidence.contract_events_xdr = "x"; return c; }],
    ["wrong network id in contract", (b) => ({ ...b, contract_id: "GABC" })],
    ["result missing", (b) => ({ ...b, result: undefined })],
  ];
  for (const [name, mut] of cases) it(`${name}: structured UNVERIFIED, no throw (offline and online)`, async () => {
    const m = mut(upstream) as any;
    expect(() => validateBundleShape(m)).not.toThrow();
    let v: any; expect(() => { v = verifyBundle(m); }).not.toThrow();
    expect(v.status).toBe("UNVERIFIED"); expect(v.math.checks.concat(v.execution.checks).some((c: any) => !c.ok)).toBe(true);
    const o = await confirmExecutionOnline(m, v, "http://x", (async () => { throw new Error("must not be reached"); }) as any); expect(o.status).not.toBe("EXECUTION_VERIFIED");
  });
});

describe("what each status means", () => {
  it("an untrusted-but-consistent bundle is mathematically verified, not execution verified", async () => {
    const v = verifyBundle(upstream); const o = await confirmExecutionOnline(upstream, v, "http://x", liveFor(upstream), []);
    expect(o.status).toBe("MATHEMATICALLY_VERIFIED"); expect(o.execution.status).toBe("UNTRUSTED_CONTRACT");
  });
  it("a deployed code hash different from the trusted anchor is UNVERIFIED", async () => {
    const v = verifyBundle(upstream); const o = await confirmExecutionOnline(upstream, v, "http://x", liveFor(upstream), anchors(upstream), async () => "00".repeat(32));
    expect(o.status).toBe("UNVERIFIED");
  });
  it("an unreachable chain is EVIDENCE_UNAVAILABLE, never a pass", async () => {
    const v = verifyBundle(upstream); const o = await confirmExecutionOnline(upstream, v, "http://x", (async () => { throw new Error("net"); }) as any, anchors(upstream));
    expect(o.status).toBe("MATHEMATICALLY_VERIFIED"); expect(o.execution.status).toBe("EVIDENCE_UNAVAILABLE");
  });
});

describe("I34: field-by-field corruption of the receipt and the evidence record", () => {
  const strFields = ["batch_id", "snapshot_hash", "cert_hash", "transfers_hash"] as const;
  for (const f of strFields) it(`receipt.${f} altered`, () => { const b = clone(); (b.receipt as any)[f] = "0".repeat(64); expect(verifyBundle(b).status).toBe("UNVERIFIED"); });
  for (const f of ["gross_discharge", "cash_moved"] as const) it(`receipt.${f} altered by one unit`, () => { const b = clone(); b.receipt![f] = String(BigInt(b.receipt![f]) + 1n); expect(verifyBundle(b).status).toBe("UNVERIFIED"); });
  it("receipt.ledger altered", () => { const b = clone(); b.receipt!.ledger += 1; expect(verifyBundle(b).status).toBe("UNVERIFIED"); });
  for (const f of ["tx_hash", "status", "result_xdr", "envelope_xdr"] as const) it(`tx_evidence.${f} altered`, () => { const b = clone(); (b.tx_evidence as any)[f] = f === "status" ? "FAILED" : f === "tx_hash" ? "ab".repeat(32) : "AAAA"; expect(verifyBundle(b).status).toBe("UNVERIFIED"); });
  it("tx_evidence.ledger altered", () => { const b = clone(); b.tx_evidence!.ledger += 1; expect(verifyBundle(b).status).toBe("UNVERIFIED"); });
  it("every plan field is bound: batch id, snapshot hash, certificate hash, transfers hash, expiry, participants, net", () => {
    const mut: ((b: ProofBundle) => void)[] = [(b) => { b.plan.batch_id = "1".repeat(64); }, (b) => { b.plan.snapshot_hash = "1".repeat(64); }, (b) => { b.plan.cert_hash = "1".repeat(64); }, (b) => { b.plan.expected_transfers_hash = "1".repeat(64); },
      (b) => { b.plan.expires_ledger += 1; }, (b) => { b.plan.participants.reverse(); }, (b) => { b.plan.expected_net[0] = String(BigInt(b.plan.expected_net[0]!) + 1n); }];
    for (const m of mut) { const b = clone(); m(b); expect(verifyBundle(b).status).toBe("UNVERIFIED"); }
  });
});
