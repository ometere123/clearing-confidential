// End-to-end integration against a real Stellar network (localnet Quickstart by default; NETWORK=testnet for Testnet).
// Deploys the compiled contract + a Stellar Asset Contract, registers/accepts obligations, sets policies, builds the
// snapshot from CHAIN state, solves with the Rust optimizer, verifies with the independent TS verifier, then settles with
// REAL per-participant Soroban auth entries. Prints/writes only what actually happened. Throwaway keypairs only.
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { Chain, LOCALNET, TESTNET, verifyAuthorizationRequest, addr, bool, bytes32, buildPlan, i128, obligationId, planToScVal, u32, u64 } from "../packages/stellar/src/index";
import { verifyResult } from "../packages/verifier/src/index";
import type { Snapshot } from "../packages/schema/src/index";
import { sha256Hex } from "../packages/schema/src/index";

import { fileURLToPath } from "node:url";
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const network = process.env.NETWORK === "testnet" ? "testnet" : "localnet";
const localnetBase = process.env.STELLAR_LOCALNET_URL?.replace(/\/$/, "");
const net = network === "testnet" ? TESTNET : localnetBase
  ? { ...LOCALNET, rpcUrl: `${localnetBase}/rpc`, friendbot: `${localnetBase}/friendbot` }
  : LOCALNET;
const UNIT = 10_000_000n; // 7-decimal asset
const u = (n: number) => BigInt(n) * UNIT;
const chain = new Chain(net);
const log: Record<string, unknown> = { network, passphrase: net.passphrase, started: new Date().toISOString(), steps: [] as unknown[] };
const step = (name: string, data: Record<string, unknown> = {}) => { (log.steps as unknown[]).push({ name, ...data }); console.log(`✓ ${name}`, Object.keys(data).length ? JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) : ""); };

async function main() {
  const [issuer, relayer, A, B, C] = Array.from({ length: 5 }, () => Keypair.random());
  for (const k of [issuer!, relayer!, A!, B!, C!]) await chain.fund(k.publicKey());
  step("funded accounts", { accounts: 5 });

  const asset = new Asset("CCLAB", issuer!.publicKey());
  for (const k of [A!, B!, C!]) await chain.classic(k, [Operation.changeTrust({ asset })]);
  for (const k of [A!, B!, C!]) await chain.classic(issuer!, [Operation.payment({ destination: k.publicKey(), asset, amount: "20" })]);
  step("trustlines + 20 CCLAB each (illustrative test asset, issued by a throwaway key)");
  const token = await chain.deployAssetContract(relayer!, asset);
  step("SAC deployed", { token });

  const wasm = readFileSync(ROOT + "target/wasm32v1-none/release/clearing.wasm");
  const wasmHash = await chain.uploadWasm(relayer!, wasm);
  const dep = await chain.deploy(relayer!, wasmHash, [addr(token), u32(1), u32(16), u32(8)]);
  const cid = dep.contractId;
  step("Clearing contract deployed", { contract: cid, wasmSha256: wasmHash, txHash: dep.txHash, ledger: dep.ledger, localWasmSha256: sha256Hex(new Uint8Array(wasm)) });
  if (sha256Hex(new Uint8Array(wasm)) !== wasmHash) throw new Error("wasm hash mismatch");

  // Obligations: A->B 100, B->C 100, C->A 100 (cycle), plus A->C 10 (acyclic spur forcing a real cash movement).
  const dueProbe = Math.floor(Date.UTC(2028, 1, 29) / 1000);
  const defs = [
    { debtor: A!, creditor: B!, amt: 100, ref: "inv-001", due: dueProbe }, { debtor: B!, creditor: C!, amt: 100, ref: "inv-002" },
    { debtor: C!, creditor: A!, amt: 100, ref: "inv-003" }, { debtor: A!, creditor: C!, amt: 10, ref: "inv-004" },
  ];
  const ids: string[] = [];
  for (const d of defs) {
    const refHash = sha256Hex(new TextEncoder().encode(d.ref));
    const id = obligationId(cid, d.creditor.publicKey(), refHash);
    await chain.invoke(relayer!, cid, "register", [addr(d.creditor.publicKey()), addr(d.debtor.publicKey()), bytes32(refHash), i128(u(d.amt)), u64(BigInt(d.due ?? 0)), bool(true), u32(1), bytes32("00".repeat(32))], [d.creditor]);
    await chain.invoke(relayer!, cid, "accept", [bytes32(id), u32(1)], [d.debtor]);
    const registered: any = await chain.read(relayer!.publicKey(), cid, "get_obligation", [bytes32(id)]);
    if (BigInt(registered.due) !== BigInt(d.due ?? 0)) throw new Error(`due timestamp mismatch for ${d.ref}: ${registered.due}`);
    ids.push(id);
  }
  step("4 obligations registered by creditors and accepted by debtors", { ids });
  step("UTC invoice deadline persists through registration and acceptance", { date: "2028-02-29", unix_seconds: dueProbe });

  const lat = await chain.latestLedger();
  for (const k of [A!, B!, C!]) await chain.invoke(relayer!, cid, "set_policy", [addr(k.publicKey()), u32(0), i128(u(500)), i128(0n), i128(0n), u32(lat + 5000)], [k]);
  step("policies set by each owner (max_debit 500, reserve 0)");

  // Snapshot strictly from chain state
  const parties = [];
  for (const k of [A!, B!, C!]) {
    const bal = await chain.tokenBalance(token, k.publicKey());
    const pol: any = await chain.read(relayer!.publicKey(), cid, "get_policy", [addr(k.publicKey())]);
    parties.push({ address: k.publicKey(), balance: bal.toString(), reserve: String(pol.min_balance), max_debit: String(pol.max_debit), min_receipt: String(pol.min_receipt), policy_version: pol.version });
  }
  const edges = [];
  for (const id of ids) {
    const o: any = await chain.read(relayer!.publicKey(), cid, "get_obligation", [bytes32(id)]);
    edges.push({ id, debtor: o.debtor, creditor: o.creditor, amount: String(o.remaining), version: o.version, weight: o.priority, partial_allowed: o.partial_allowed });
  }
  const ledgerNow = await chain.latestLedger();
  const snapshot: Snapshot = { network: net.passphrase, contract_id: cid, token_id: token, ledger: ledgerNow, objective_version: 1, parties, edges };
  const solved = spawnSync(ROOT + "target/release/clearing-solve", { input: JSON.stringify(snapshot), encoding: "utf8" });
  if (solved.status !== 0) throw new Error(`solver failed: ${solved.stdout}${solved.stderr}`);
  const result = JSON.parse(solved.stdout);
  const verdict = verifyResult(snapshot, result);
  if (!verdict.verified) throw new Error(`independent verifier rejected the solver result: ${JSON.stringify(verdict)}`);
  step("solved (Rust) and independently verified (TypeScript)", { status: result.status, D: result.D, W: result.W, cash_moved: result.cash_moved, certificate_hash: result.certificate_hash, snapshot_hash: result.snapshot_hash });

  const built = buildPlan({ snapshot, result, contractId: cid, token, expiresLedger: ledgerNow + 500 });
  const before = new Map<string, bigint>();
  for (const k of [A!, B!, C!]) before.set(k.publicKey(), await chain.tokenBalance(token, k.publicKey()));

  const signers = [A!, B!, C!].filter((k) => built.plan.participants.some((p) => p.address === k.publicKey()));
  // The same prepare -> wallet-sign -> verify -> build -> submit flow the API uses (wallets simulated by throwaway keypairs).
  const reqs = await chain.prepareSettleAuth(relayer!.publicKey(), cid, built.plan);
  if (reqs.length !== signers.length) throw new Error(`expected ${signers.length} auth requests, got ${reqs.length}`);
  const signedEntries: string[] = [];
  for (const rq of reqs) {
    const kp = signers.find((k) => k.publicKey() === rq.address)!;
    Chain.assertEntryMatchesPlan(rq.entry_xdr, rq.address, cid, built.plan);
    // the browser-side verifier must accept every REAL entry produced by Soroban simulation (and nothing it should reject)
    verifyAuthorizationRequest({ req: rq, plan: built.plan, trusted: { passphrase: chain.cfg.passphrase, contractId: cid, tokenId: token }, latestLedger: await chain.latestLedger(), signer: rq.address, allowNetworks: [chain.cfg.passphrase] });
    const sig = kp.sign(Buffer.from(rq.payload_sha256, "hex"));
    signedEntries.push(await chain.completeAuthEntry(rq.entry_xdr, rq.address, new Uint8Array(sig), rq.valid_until));
  }
  let missingSignerRejected = false;
  if (signedEntries.length < 2) throw new Error("integration fixture expected more than one participant authorization");
  try {
    // Simulation only: omit one independently produced participant entry. The contract must refuse the settle call before submission.
    await chain.buildSettleTx(relayer!, cid, signedEntries.slice(0, -1), built.plan);
  } catch (e: any) {
    missingSignerRejected = /auth|sign|authorization/i.test(String(e?.message ?? e));
  }
  step("settlement simulation rejects a plan missing one participant authorization", { rejected: missingSignerRejected });
  if (!missingSignerRejected) throw new Error("settle simulation did not reject the missing participant authorization");
  const tx = await chain.buildSettleTx(relayer!, cid, signedEntries, built.plan);
  const sent = await chain.sendRaw(tx.xdr);
  if (sent.status !== "PENDING") throw new Error(`send status ${sent.status} ${sent.error}`);
  if (sent.hash !== tx.hash) throw new Error("write-ahead tx hash differs from submitted hash");
  let landed: { status: string; ledger?: number } = { status: "NOT_FOUND" };
  for (let i = 0; i < 60 && landed.status === "NOT_FOUND"; i++) { await new Promise((r) => setTimeout(r, 1000)); landed = await chain.txStatus(tx.hash); }
  if (landed.status !== "SUCCESS") throw new Error(`tx ${tx.hash} ended ${landed.status}`);
  const sim = { txHash: tx.hash, ledger: landed.ledger };
  step("settle() confirmed on-chain", { txHash: sim.txHash, ledger: sim.ledger, batch_id: built.plan.batch_id, gross_discharge: built.grossDischarge.toString(), cash_moved: built.cashMoved.toString(), signers: signers.length, flow: "prepare-auth/verify/build/submit", writeAheadHashMatched: true });

  // Verify post-state against chain, not against what we expected
  const receipt: any = await chain.read(relayer!.publicKey(), cid, "get_receipt", [bytes32(built.plan.batch_id)]);
  const mismatches: string[] = [];
  if (BigInt(receipt.gross_discharge) !== built.grossDischarge) mismatches.push("gross_discharge");
  if (BigInt(receipt.cash_moved) !== built.cashMoved) mismatches.push("cash_moved");
  for (const k of [A!, B!, C!]) {
    const i = built.plan.participants.findIndex((p) => p.address === k.publicKey());
    const exp = before.get(k.publicKey())! - (i >= 0 ? built.plan.expected_net[i]! : 0n);
    const got = await chain.tokenBalance(token, k.publicKey());
    if (got !== exp) mismatches.push(`balance ${k.publicKey()} expected ${exp} got ${got}`);
  }
  for (const c of built.plan.clearings) {
    const o: any = await chain.read(relayer!.publicKey(), cid, "get_obligation", [bytes32(c.id)]);
    const e = edges.find((x) => x.id === c.id)!;
    if (BigInt(o.remaining) !== BigInt(e.amount) - c.amount) mismatches.push(`remaining ${c.id}`);
  }
  if (mismatches.length) throw new Error(`POST-STATE MISMATCH: ${mismatches.join(", ")}`);
  step("post-state matches plan exactly (receipt, balances, remaining amounts read from chain)");

  // Replay must fail
  let replayRejected = false;
  try { await chain.invoke(relayer!, cid, "settle", [planToScVal(built.plan)], signers); } catch (e: any) { replayRejected = /#20|DuplicateBatch|Error\(Contract/.test(String(e.message)); }
  step("replay of the same plan rejected", { rejected: replayRejected });
  if (!replayRejected) throw new Error("replay was not rejected");

  log.finished = new Date().toISOString(); log.contract = cid; log.token = token; log.batchId = built.plan.batch_id; log.txHash = sim.txHash;
  mkdirSync(`${ROOT}evidence/${network}`, { recursive: true });
  writeFileSync(`${ROOT}evidence/${network}/integration-${Date.now()}.json`, JSON.stringify(log, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
}
main().then(() => console.log("INTEGRATION PASSED")).catch((e) => { console.error("INTEGRATION FAILED:", e); process.exit(1); });
