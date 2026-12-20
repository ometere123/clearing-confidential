"use client";
// Judge Lab: a REAL Stellar Testnet run, executed from this browser tab with throwaway keys generated here (never your wallet).
// Every step below is an actual network operation; the result lists only what the network confirmed.
import { Buffer } from "buffer";
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import { Chain, TESTNET, addr, bool, buildPlan, bytes32, i128, obligationId, planToScVal, u32, u64, verifyAuthorizationRequest } from "@clearing-confidential/soroban";
import { sha256Hex, type Snapshot } from "@clearing-confidential/schema";
import { solveAndVerify } from "./solver";

// Hash of the inherited contract build artifact used by this disposable lab run. This is not a deployment trust anchor.
const REFERENCE_CLEARING_WASM_SHA256 = "1f2f963a3c34e402f5472d51ee837e75dae0762d7a7ae2289c7f5f7d08c6569b";

(globalThis as any).Buffer ??= Buffer;
const UNIT = 10_000_000n; const u = (n: number) => BigInt(n) * UNIT;

export interface JudgeStep { name: string; detail?: Record<string, unknown>; at: number }
export interface JudgeResult { contract: string; token: string; wasmSha256: string; settleTx: string; settleLedger: number; batchId: string; grossDischarge: string; cashMoved: string; steps: JudgeStep[]; replayRejected: boolean }

export async function runJudgeOnTestnet(onStep: (s: JudgeStep) => void, signal: AbortSignal): Promise<JudgeResult> {
  const steps: JudgeStep[] = []; const t0 = Date.now();
  const step = (name: string, detail?: Record<string, unknown>) => { if (signal.aborted) throw new Error("Cancelled"); const s = { name, detail, at: Date.now() - t0 }; steps.push(s); onStep(s); };
  const chain = new Chain(TESTNET);
  const [issuer, relayer, A, B, C] = Array.from({ length: 5 }, () => Keypair.random());
  const parties = [A!, B!, C!];
  step("Generated 5 throwaway keypairs in this tab", { note: "never leave the browser; Testnet only" });
  for (const k of [issuer!, relayer!, ...parties]) await chain.fund(k.publicKey());
  step("Funded the accounts from Friendbot (Testnet XLM, no value)");
  const asset = new Asset("CCLAB", issuer!.publicKey());
  for (const k of parties) await chain.classic(k, [Operation.changeTrust({ asset })]);
  for (const k of parties) await chain.classic(issuer!, [Operation.payment({ destination: k.publicKey(), asset, amount: "20" })]);
  step("Issued 20 CCLAB to each party (disposable test asset)");
  const token = await chain.deployAssetContract(relayer!, asset);
  step("Deployed the token's Stellar Asset Contract", { token });

  const wasm = new Uint8Array(await (await fetch("/contract/clearing.wasm")).arrayBuffer());
  const local = sha256Hex(wasm);
  if (local !== REFERENCE_CLEARING_WASM_SHA256) throw new Error("bundled contract does not match the reference build checksum");
  const wasmHash = await chain.uploadWasm(relayer!, Buffer.from(wasm));
  if (wasmHash !== local) throw new Error("uploaded WASM hash differs from the bundled one");
  const dep = await chain.deploy(relayer!, wasmHash, [addr(token), u32(1), u32(16), u32(8)]);
  const cid = dep.contractId;
  step("Deployed a fresh Clearing contract", { contract: cid, wasmSha256: wasmHash, tx: dep.txHash, ledger: dep.ledger });

  const defs = [
    { d: A!, c: B!, amt: 100, ref: "inv-001" }, { d: B!, c: C!, amt: 100, ref: "inv-002" },
    { d: C!, c: A!, amt: 100, ref: "inv-003" }, { d: A!, c: C!, amt: 10, ref: "inv-004" },
  ];
  const ids: string[] = [];
  for (const x of defs) {
    const refHash = sha256Hex(new TextEncoder().encode(x.ref));
    const id = obligationId(cid, x.c.publicKey(), refHash);
    await chain.invoke(relayer!, cid, "register", [addr(x.c.publicKey()), addr(x.d.publicKey()), bytes32(refHash), i128(u(x.amt)), u64(0), bool(true), u32(1), bytes32("00".repeat(32))], [x.c]);
    await chain.invoke(relayer!, cid, "accept", [bytes32(id), u32(1)], [x.d]);
    ids.push(id);
  }
  step("Registered by creditors and accepted by debtors (4 obligations, signed by the owning keys)", { ids });
  const lat = await chain.latestLedger();
  for (const k of parties) await chain.invoke(relayer!, cid, "set_policy", [addr(k.publicKey()), u32(0), i128(u(500)), i128(0n), i128(0n), u32(lat + 5000)], [k]);
  step("Each party published its liquidity policy on-chain");

  const snapParties = [];
  for (const k of parties) {
    const pol: any = await chain.read(relayer!.publicKey(), cid, "get_policy", [addr(k.publicKey())]);
    snapParties.push({ address: k.publicKey(), balance: (await chain.tokenBalance(token, k.publicKey())).toString(), reserve: String(pol.min_balance), max_debit: String(pol.max_debit), min_receipt: String(pol.min_receipt), policy_version: pol.version });
  }
  const edges = [];
  for (const id of ids) { const o: any = await chain.read(relayer!.publicKey(), cid, "get_obligation", [bytes32(id)]); edges.push({ id, debtor: o.debtor, creditor: o.creditor, amount: String(o.remaining), version: o.version, weight: o.priority, partial_allowed: o.partial_allowed }); }
  const ledgerNow = await chain.latestLedger();
  const snapshot: Snapshot = { network: TESTNET.passphrase, contract_id: cid, token_id: token, ledger: ledgerNow, objective_version: 1, parties: snapParties, edges };
  step("Built the snapshot strictly from chain state", { ledger: ledgerNow });

  const solved = await solveAndVerify(snapshot, { signal });
  if (!solved.verdict.verified) throw new Error("independent verifier rejected the solver result");
  step("Solved (Rust→WASM, in a Web Worker) and independently verified (TypeScript)", { status: solved.result.status, discharged: solved.result.D, cash_moved: solved.result.cash_moved, ms: Math.round(solved.ms) });

  const built = buildPlan({ snapshot, result: solved.result, contractId: cid, token, expiresLedger: ledgerNow + 500 });
  const signers = parties.filter((k) => built.plan.participants.some((p) => p.address === k.publicKey()));
  const reqs = await chain.prepareSettleAuth(relayer!.publicKey(), cid, built.plan);
  const signed: string[] = [];
  for (const rq of reqs) {
    const kp = signers.find((k) => k.publicKey() === rq.address)!;
    verifyAuthorizationRequest({ req: rq, plan: built.plan, trusted: { passphrase: TESTNET.passphrase, contractId: cid, tokenId: token }, latestLedger: await chain.latestLedger(), signer: rq.address, allowNetworks: [TESTNET.passphrase] });
    signed.push(await chain.completeAuthEntry(rq.entry_xdr, rq.address, new Uint8Array(kp.sign(Buffer.from(rq.payload_sha256, "hex"))), rq.valid_until));
  }
  step(`Independently verified ${reqs.length} authorization requests, then each participant signed its own`, { signers: reqs.length });
  const tx = await chain.buildSettleTx(relayer!, cid, signed, built.plan);
  const sent = await chain.sendRaw(tx.xdr);
  if (sent.status !== "PENDING") throw new Error(`send status ${sent.status}`);
  let landed: { status: string; ledger?: number } = { status: "NOT_FOUND" };
  for (let i = 0; i < 60 && landed.status === "NOT_FOUND"; i++) { await new Promise((r) => setTimeout(r, 1000)); landed = await chain.txStatus(tx.hash); }
  if (landed.status !== "SUCCESS") throw new Error(`settle transaction ended ${landed.status}`);
  step("settle() confirmed on Stellar Testnet", { tx: tx.hash, ledger: landed.ledger });

  const receipt: any = await chain.read(relayer!.publicKey(), cid, "get_receipt", [bytes32(built.plan.batch_id)]);
  if (BigInt(receipt.gross_discharge) !== built.grossDischarge || BigInt(receipt.cash_moved) !== built.cashMoved) throw new Error("on-chain receipt differs from the plan");
  for (const k of parties) {
    const i = built.plan.participants.findIndex((p) => p.address === k.publicKey());
    const bal = await chain.tokenBalance(token, k.publicKey());
    if (bal !== u(20) - (i >= 0 ? built.plan.expected_net[i]! : 0n)) throw new Error("a balance differs from the plan");
  }
  step("Receipt and every balance read back from the chain match the plan exactly", { gross_discharge: receipt.gross_discharge.toString(), cash_moved: receipt.cash_moved.toString() });
  let replayRejected = false;
  try { await chain.invoke(relayer!, cid, "settle", [planToScVal(built.plan)], signers); } catch { replayRejected = true; }
  step(replayRejected ? "Replaying the same plan was rejected by the contract" : "WARNING: replay was not rejected", { rejected: replayRejected });
  if (!replayRejected) throw new Error("replay not rejected");
  return { contract: cid, token, wasmSha256: wasmHash, settleTx: tx.hash, settleLedger: landed.ledger!, batchId: built.plan.batch_id, grossDischarge: built.grossDischarge.toString(), cashMoved: built.cashMoved.toString(), steps, replayRejected };
}
