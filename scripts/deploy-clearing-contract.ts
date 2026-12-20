// Deploys the inherited settlement contract using only an independent Clearing Confidential Testnet asset.
// The worker/API deployment remains separate and the token address must be provided explicitly.
import { Keypair } from "@stellar/stellar-sdk";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Chain, TESTNET, addr, u32 } from "../packages/stellar/src/index";
import { sha256Hex } from "../packages/schema/src/index";
import { ROOT } from "./lib/deploy";

const FORBIDDEN_TOKENS = new Set([
  "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  "CDKZBYEH5Z6MYPUEORZC6WQIPYODL5HPNQL2TVBMLL4EYKHZYWXGPRBN",
  "CB46X6Y6IB3AUN6QZJEW5JUU7EOXNJ6QOKSBRUIGLJX2ZMBVDZ3UYBIP",
]);

async function main() {
  const tokenId = process.env.CLEARING_CONFIDENTIAL_SETTLEMENT_TOKEN_ID?.trim() ?? "";
  if (!tokenId) throw new Error("Set CLEARING_CONFIDENTIAL_SETTLEMENT_TOKEN_ID to an independently issued Testnet asset contract.");
  if (FORBIDDEN_TOKENS.has(tokenId)) throw new Error("The selected token is a standard Clearing asset; use an independent Clearing Confidential Testnet asset.");

  const chain = new Chain(TESTNET);
  const keyFile = ROOT + ".keys/clearing-confidential-deployer.secret";
  mkdirSync(ROOT + ".keys", { recursive: true, mode: 0o700 });
  let deployer: Keypair;
  if (process.env.CLEARING_CONFIDENTIAL_DEPLOYER_SECRET) {
    deployer = Keypair.fromSecret(process.env.CLEARING_CONFIDENTIAL_DEPLOYER_SECRET.trim());
  } else if (existsSync(keyFile)) {
    deployer = Keypair.fromSecret(readFileSync(keyFile, "utf8").trim());
  } else {
    deployer = Keypair.random();
    writeFileSync(keyFile, deployer.secret() + "\n", { mode: 0o600, flag: "wx" });
  }

  if (deployer.publicKey().startsWith("G") === false) throw new Error("invalid independent deployer account");
  try { await chain.server.getAccount(deployer.publicKey()); } catch { await chain.fund(deployer.publicKey()); }
  const wasm = readFileSync(ROOT + "target/wasm32v1-none/release/clearing.wasm");
  const localHash = sha256Hex(new Uint8Array(wasm));
  const wasmHash = await chain.uploadWasm(deployer, wasm);
  if (wasmHash !== localHash) throw new Error("WASM hash mismatch");

  const limits = { clearings: 32, participants: 16 };
  const dep = await chain.deploy(deployer, wasmHash, [addr(tokenId), u32(1), u32(limits.clearings), u32(limits.participants)]);
  const manifest = {
    product: "clearing-confidential", network: "stellar-testnet", networkPassphrase: TESTNET.passphrase,
    status: "deployed", settlement_token_contract: tokenId, contract_id: dep.contractId, wasm_sha256: wasmHash,
    limits, deployer_public_key: deployer.publicKey(), deploy_tx: dep.txHash, deploy_ledger: dep.ledger,
  };
  writeFileSync(ROOT + "deployments/clearing-confidential-testnet.json", JSON.stringify(manifest, null, 2) + "\n");
  console.log(JSON.stringify({ contract_id: dep.contractId, settlement_token_contract: tokenId, deploy_tx: dep.txHash, deploy_ledger: dep.ledger, wasm_sha256: wasmHash }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
