// Deploys verifier, inventory, gate and test token to Testnet from a throwaway
// key, then records ids and hashes. The deployer keeps no power over them.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { Address, Keypair } from "@stellar/stellar-sdk";
import { Chain, TESTNET } from "../apps/web/features/private-round/lib/chain.ts";
const root = new URL("..", import.meta.url).pathname;
const wasm = (n: string) => readFileSync(`${root}contracts/target/wasm32v1-none/release/${n}.wasm`);
const manifest = JSON.parse(readFileSync(`${root}circuits/artifacts/manifest.json`, "utf8"));
const chain = new Chain(); const deployer = Keypair.random();
await chain.fund(deployer.publicKey());
const put = async (n: string, args: string[] = []) => { const code = wasm(n); const r = await chain.deploy(deployer, code, args.map((a) => Address.fromString(a).toScVal())); if (r.wasmHash !== createHash("sha256").update(code).digest("hex")) throw new Error(`${n}: hash differs`); console.log(n, r.contractId); return { contract_id: r.contractId, wasm_sha256: r.wasmHash, wasm_bytes: code.length, upload_tx: r.uploadTx, create_tx: r.createTx }; };
const verifier = await put("clearing_confidential_groth16_verifier"); const inventory = await put("clearing_confidential_round"); const token = await put("clearing_test_token");
const gate = await put("clearing_confidential_proof_gate", [verifier.contract_id, inventory.contract_id]);
writeFileSync(`${root}deployments/private-round-testnet.json`, `${JSON.stringify({ network: TESTNET.passphrase, deployed_at: new Date().toISOString(), warning: "Testnet only. Demo keys: the final setup phase has one contributor.", verifier, inventory, gate, test_token: { ...token, symbol: "CLRTEST" } }, null, 2)}\n`);
writeFileSync(`${root}apps/web/features/private-round/deployment.json`, `${JSON.stringify({ inventory: inventory.contract_id, gate: gate.contract_id, verifier: verifier.contract_id, testToken: token.contract_id, testTokenSymbol: "CLRTEST", provingKeySha256: manifest.files["proving_key.zkey"], witnessWasmSha256: manifest.files["private_round.wasm"] }, null, 2)}\n`);
