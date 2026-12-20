import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { loadReferenceCases, fixtureToSnapshot } from "@clearing-confidential/fixtures";
import { buildPlan } from "../src/build-plan";
import { planToScVal } from "../src/client";
import { readFileSync } from "node:fs";
import { verifyBundleOffline, verifyBundle, confirmExecutionOnline, type ProofBundle } from "../src/bundle";

const BIN = new URL("../../../target/release/clearing-solve", import.meta.url).pathname;
const solve = (s: unknown) => JSON.parse(spawnSync(BIN, { input: JSON.stringify(s), encoding: "utf8", maxBuffer: 1 << 28 }).stdout);
const contract = StrKey.encodeContract(Buffer.alloc(32, 1)), token = StrKey.encodeContract(Buffer.alloc(32, 2));
void planToScVal;

function makeBundle(): ProofBundle {
  for (const c of loadReferenceCases().filter((x) => x.expected.status === "OPTIMAL")) {
    const snap = fixtureToSnapshot(c); const map = new Map<string, string>();
    const a = (x: string) => map.get(x) ?? (map.set(x, Keypair.random().publicKey()), map.get(x)!);
    const snapshot = { ...snap, contract_id: contract, token_id: token, parties: snap.parties.map((p) => ({ ...p, address: a(p.address) })), edges: snap.edges.map((e) => ({ ...e, debtor: a(e.debtor), creditor: a(e.creditor) })) } as any;
    const result = solve(snapshot);
    if (result.status !== "OPTIMAL") continue;
    try {
      const { plan } = buildPlan({ snapshot, result, contractId: contract, token, expiresLedger: 9000 });
      const planJson = { ...plan, clearings: plan.clearings.map((x) => ({ ...x, amount: x.amount.toString() })), expected_net: plan.expected_net.map(String) } as any;
      const gross = plan.clearings.reduce((s, x) => s + x.amount, 0n).toString();
      return { format: "clearing-proof-bundle/1", network: "testnet", contract_id: contract, token, snapshot, result, plan: planJson, tx_hash: "ab".repeat(32),
        receipt: { batch_id: plan.batch_id, gross_discharge: gross, cash_moved: String(result.cash_moved), snapshot_hash: plan.snapshot_hash, cert_hash: plan.cert_hash, transfers_hash: plan.expected_transfers_hash, ledger: 1234 } };
    } catch { /* zero discharge etc. */ }
  }
  throw new Error("no fixture");
}

describe("proof bundle verification (offline, no trust in any server)", () => {
  it("accepts a consistent bundle", () => { const v = verifyBundleOffline(makeBundle()); expect(v.checks.filter((c) => !c.ok)).toEqual([]); expect(v.ok).toBe(true); });
  it("rejects a tampered certificate", () => { const b = makeBundle(); b.result.D = String(BigInt(b.result.D) + 1n); expect(verifyBundleOffline(b).ok).toBe(false); });
  it("rejects a plan that is not what the certified result implies", () => { const b = makeBundle(); b.plan.clearings[0]!.amount = String(BigInt(b.plan.clearings[0]!.amount) - 1n); expect(verifyBundleOffline(b).ok).toBe(false); });
  it("rejects a snapshot altered after the fact", () => { const b = makeBundle(); b.snapshot.edges[0].amount = String(BigInt(b.snapshot.edges[0].amount) + 1n); expect(verifyBundleOffline(b).ok).toBe(false); });
  it("rejects a receipt that disagrees with the plan, and claims nothing without a receipt", () => {
    const b = makeBundle(); b.receipt!.transfers_hash = "cd".repeat(32); expect(verifyBundleOffline(b).ok).toBe(false);
    const c = makeBundle(); c.receipt = null; const v = verifyBundleOffline(c); expect(v.ok).toBe(false); expect(v.checks.at(-1)!.name).toBe("receipt present");
  });
});

const real = JSON.parse(readFileSync(new URL("./fixtures/upstream-clearing-transaction-evidence.json", import.meta.url), "utf8"));
describe("proof bundle v2 statuses (never confuse internal consistency with execution)", () => {
  it("an offline bundle without transaction evidence is MATHEMATICALLY_VERIFIED at best and says execution evidence is unavailable", () => {
    const v = verifyBundle(makeBundle()); expect(v.status).toBe("MATHEMATICALLY_VERIFIED"); expect(v.execution.status).toBe("EVIDENCE_UNAVAILABLE");
  });
  it("a tampered certificate is UNVERIFIED regardless of any evidence", () => { const b = makeBundle(); b.result.D = String(BigInt(b.result.D) + 1n); expect(verifyBundle(b).status).toBe("UNVERIFIED"); });
  it("a forged transaction (a real tx that is not this plan's execution) is UNVERIFIED, not 'verified because a tx exists'", () => {
    const m = makeBundle(); const b: ProofBundle = { ...m, format: "clearing-proof-bundle/2", tx_evidence: real, tx_hash: real.tx_hash, receipt: m.receipt && { ...m.receipt, ledger: real.ledger } };
    const v = verifyBundle(b); expect(v.status).toBe("UNVERIFIED"); expect(v.execution.status).toBe("UNVERIFIED"); expect(v.execution.checks.some((c) => !c.ok)).toBe(true);
  });
  it("online confirmation: RPC NOT_FOUND is EVIDENCE_UNAVAILABLE and unreachable RPC never upgrades the status", async () => {
    const b = makeBundle() as ProofBundle;
    const fake: any = { ...verifyBundle(b), execution: { status: "NOT_CHAIN_CONFIRMED", checks: [], note: "" } };
    const bb: ProofBundle = { ...b, format: "clearing-proof-bundle/2", tx_evidence: real, contract_wasm_sha256: "aa".repeat(32) };
    const anchors = [{ label: "test", contractId: bb.contract_id, tokenId: bb.token, wasmSha256: "aa".repeat(32) }];
    const nf = await confirmExecutionOnline(bb, fake, "http://x", (async () => ({ json: async () => ({ result: { status: "NOT_FOUND" } }) })) as any, anchors);
    expect(nf.execution.status).toBe("EVIDENCE_UNAVAILABLE"); expect(nf.status).toBe("MATHEMATICALLY_VERIFIED");
    const down = await confirmExecutionOnline(bb, fake, "http://x", (async () => { throw new Error("net"); }) as any, anchors);
    expect(down.status).toBe("MATHEMATICALLY_VERIFIED");
    const diff = await confirmExecutionOnline(bb, fake, "http://x", (async () => ({ json: async () => ({ result: { status: "SUCCESS", ledger: real.ledger, envelopeXdr: "AAAA", events: { contractEventsXdr: [real.contract_events_xdr] } } }) })) as any, anchors);
    expect(diff.status).toBe("UNVERIFIED");
    // trust boundary: the bundle cannot vouch for its own contract identity
    const unknown = await confirmExecutionOnline(bb, fake, "http://x", (async () => { throw new Error("must not even ask the chain"); }) as any);
    expect(unknown.status).toBe("MATHEMATICALLY_VERIFIED"); expect(unknown.execution.status).toBe("UNTRUSTED_CONTRACT");
    const wrongHash = await confirmExecutionOnline({ ...bb, contract_wasm_sha256: "bb".repeat(32) }, fake, "http://x", (async () => { throw new Error("no"); }) as any, anchors);
    expect(wrongHash.status).toBe("UNVERIFIED");
    const noHash = await confirmExecutionOnline({ ...bb, contract_wasm_sha256: undefined }, fake, "http://x", (async () => { throw new Error("no"); }) as any, anchors);
    expect(noHash.status).toBe("UNVERIFIED");
  });
});

const upstream = JSON.parse(readFileSync(new URL("./fixtures/upstream-clearing-settlement-bundle.json", import.meta.url), "utf8")) as ProofBundle;
describe("upstream Standard Clearing Testnet reference bundle", () => {
  it("verifies mathematically, binds the real envelope/events to the plan, and awaits only chain confirmation", () => {
    const v = verifyBundle(upstream);
    expect(verifyBundleOffline(upstream).checks.filter((c) => !c.ok)).toEqual([]);
    expect(v.execution.checks.filter((c) => !c.ok)).toEqual([]);
    expect(v.execution.status).toBe("NOT_CHAIN_CONFIRMED");
    expect(v.status).toBe("MATHEMATICALLY_VERIFIED");
    expect(upstream.result.D).toBe("2100000000"); // 210 units at 7 decimals
  });
  it("rejects the real evidence if the plan, events, or contract are altered", () => {
    const a = structuredClone(upstream); a.plan.clearings[0]!.amount = String(BigInt(a.plan.clearings[0]!.amount) - 1n);
    expect(verifyBundle(a).status).toBe("UNVERIFIED");
    const b = structuredClone(upstream); b.tx_evidence!.contract_events_xdr = b.tx_evidence!.contract_events_xdr.slice(1);
    expect(verifyBundle(b).status).toBe("UNVERIFIED");
    const c = structuredClone(upstream); c.contract_id = "CAVLOS45PYAXMLD4ACFPEQEF47QL5XL3E5BO2JVZZGLUXSMH4SKMGMMA".replace("CAV", "CBV");
    expect(verifyBundle(c).status).toBe("UNVERIFIED");
  });
});
