// Shared by the localnet/Testnet integration, API e2e and evidence scripts. Throwaway keypairs only; Testnet/localnet only.
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Chain, addr, bool, bytes32, i128, obligationId, u32, u64 } from "../../packages/stellar/src/index";
import { sha256Hex } from "../../packages/schema/src/index";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const UNIT = 10_000_000n; // 7-decimal asset
export const u = (n: number) => BigInt(n) * UNIT;

export interface Deployed {
  issuer: Keypair; relayer: Keypair; parties: Keypair[]; token: string; contractId: string; wasmSha256: string;
  deployTx: string; deployLedger: number; ids: string[]; assetCode: string;
}
export interface Def { debtor: number; creditor: number; amt: number; ref: string; partial?: boolean; priority?: number }

/** Fund accounts, issue a clearly-named TEST asset, deploy its SAC and the Clearing contract, register + accept obligations, set policies. */
export async function deployScenario(chain: Chain, opts: { partyCount: number; startBalance: number; defs: Def[]; maxDebit: number; limits?: { clearings: number; participants: number }; assetCode?: string; externalAsset?: { code: string; issuer: string; sac: string; xlmBudgetPerParty: string }; log?: (s: string, d?: object) => void }): Promise<Deployed> {
  const log = opts.log ?? (() => {});
  const issuer = Keypair.random(), relayer = Keypair.random();
  const parties = Array.from({ length: opts.partyCount }, () => Keypair.random());
  for (const k of [issuer, relayer, ...parties]) await chain.fund(k.publicKey());
  log("funded accounts", { accounts: 2 + parties.length });
  const assetCode = opts.externalAsset?.code ?? opts.assetCode ?? "CCLAB";
  let token: string;
  if (opts.externalAsset) {
    // Real third-party asset (e.g. Circle's Testnet USDC): acquire it from the public Testnet DEX with Testnet XLM; we never mint it.
    const ex = opts.externalAsset; const asset = new Asset(ex.code, ex.issuer);
    for (const k of parties) await chain.classic(k, [Operation.changeTrust({ asset })]);
    for (const k of parties) await chain.classic(k, [Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: ex.xlmBudgetPerParty, destination: k.publicKey(), destAsset: asset, destAmount: String(opts.startBalance) })]);
    log(`${opts.startBalance} ${assetCode} bought per party on the Testnet DEX`);
    token = ex.sac;
  } else {
    const asset = new Asset(assetCode, issuer.publicKey());
    for (const k of parties) await chain.classic(k, [Operation.changeTrust({ asset })]);
    for (const k of parties) await chain.classic(issuer, [Operation.payment({ destination: k.publicKey(), asset, amount: String(opts.startBalance) })]);
    log(`trustlines + ${opts.startBalance} ${assetCode} each (illustrative test asset issued by a throwaway key)`);
    token = await chain.deployAssetContract(relayer, asset);
  }
  const wasm = readFileSync(ROOT + "target/wasm32v1-none/release/clearing.wasm");
  const localHash = sha256Hex(new Uint8Array(wasm));
  const wasmHash = await chain.uploadWasm(relayer, wasm);
  if (wasmHash !== localHash) throw new Error("wasm hash mismatch");
  const dep = await chain.deploy(relayer, wasmHash, [addr(token), u32(1), u32(opts.limits?.clearings ?? 16), u32(opts.limits?.participants ?? 8)]);
  const cid = dep.contractId;
  log("contracts deployed", { token, contract: cid, wasmSha256: wasmHash, txHash: dep.txHash, ledger: dep.ledger });
  const ids: string[] = [];
  for (const d of opts.defs) {
    const debtor = parties[d.debtor]!, creditor = parties[d.creditor]!;
    const refHash = sha256Hex(new TextEncoder().encode(d.ref));
    const id = obligationId(cid, creditor.publicKey(), refHash);
    await chain.invoke(relayer, cid, "register", [addr(creditor.publicKey()), addr(debtor.publicKey()), bytes32(refHash), i128(u(d.amt)), u64(0), bool(d.partial ?? true), u32(d.priority ?? 1), bytes32("00".repeat(32))], [creditor]);
    await chain.invoke(relayer, cid, "accept", [bytes32(id), u32(1)], [debtor]);
    ids.push(id);
  }
  log(`${ids.length} obligations registered by creditors and accepted by debtors`, { ids });
  const lat = await chain.latestLedger();
  for (const k of parties) await chain.invoke(relayer, cid, "set_policy", [addr(k.publicKey()), u32(0), i128(u(opts.maxDebit)), i128(0n), i128(0n), u32(lat + 50000)], [k]);
  log(`policies set by each owner (max_debit ${opts.maxDebit}, reserve 0)`);
  return { issuer, relayer, parties, token, contractId: cid, wasmSha256: wasmHash, deployTx: dep.txHash, deployLedger: dep.ledger, ids, assetCode };
}
