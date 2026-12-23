// THROWAWAY: proof -> three signatures -> transfer, in one Testnet transaction.
// It publishes amounts and totals. Never present it as private.
import { readFileSync, writeFileSync } from "node:fs";
import { Asset, Keypair, xdr, nativeToScVal, Address } from "@stellar/stellar-sdk";
import { Chain, ChainError, TESTNET, keypairSigner } from "../../apps/web/features/private-round/lib/chain.ts";
const here = new URL(".", import.meta.url).pathname;
const [verifierWasm] = process.argv.slice(2);
const fx = `${here}../groth16/netting-dual/fixtures-context-bound-lab-20261222/`;
const chain = new Chain();
const [relay, a, b, c] = Array.from({ length: 4 }, () => Keypair.random());
await Promise.all([relay, a, b, c].map((k) => chain.fund(k!.publicKey())));
const verifier = await chain.deploy(relay!, readFileSync(verifierWasm!));
const spike = await chain.deploy(relay!, readFileSync(`${here}contract/target/wasm32v1-none/release/settlement_spike.wasm`));
const p = readFileSync(`${fx}valid-proof.bin`), pub = readFileSync(`${fx}public-inputs.bin`);
const bytes = (x: Uint8Array) => xdr.ScVal.scvBytes(new Uint8Array(x));
const entry = (k: string, v: Uint8Array) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: bytes(v) });
const proof = (tamper = false) => { const q = new Uint8Array(p); if (tamper) q.copyWithin(192, 0, 64); return xdr.ScVal.scvMap([entry("a", q.slice(0, 64)), entry("b", q.slice(64, 192)), entry("c", q.slice(192, 256))]); };
const token = Asset.native().contractId(TESTNET.passphrase);
const parties = [a!, b!, c!];
const args = (tamper = false) => [Address.fromString(verifier.contractId).toScVal(), Address.fromString(token).toScVal(), xdr.ScVal.scvVec(parties.map((k) => Address.fromString(k.publicKey()).toScVal())), proof(tamper), xdr.ScVal.scvVec(Array.from({ length: pub.length / 32 }, (_, i) => bytes(pub.subarray(i * 32, i * 32 + 32))))];
const balances = () => Promise.all(parties.map((k) => chain.read(token, "balance", [Address.fromString(k.publicKey()).toScVal()]).then(String)));
const before = await balances();
const refused: Record<string, string> = {};
for (const [name, tamper, signers] of [["bad_proof", true, parties], ["missing_signature", false, parties.slice(0, 2)]] as const)
  try { await chain.invoke(relay!, spike.contractId, "settle", args(tamper), signers.map(keypairSigner)); refused[name] = "ACCEPTED"; } catch (e) { refused[name] = (e as ChainError).kind; }
if (JSON.stringify(await balances()) !== JSON.stringify(before) || Object.values(refused).includes("ACCEPTED")) throw new Error(`attack moved money: ${JSON.stringify(refused)}`);
const done = await chain.invoke(relay!, spike.contractId, "settle", args(), parties.map(keypairSigner));
const after = await balances();
const delta = after.map((x, i) => (BigInt(x) - BigInt(before[i]!)).toString());
if (delta.join() !== "-30000000,20000000,10000000") throw new Error(`unexpected transfers ${delta}`);
const record = { warning: "Throwaway. Publishes amounts and totals. Not private.", network: TESTNET.passphrase, verifier: verifier.contractId, spike: spike.contractId, transaction: done.hash, ledger: done.ledger, stroop_delta_by_party: delta, refused, envelope_bytes: done.envelopeBytes, resources: done.resources };
writeFileSync(`${here}result.json`, `${JSON.stringify(record, null, 2)}\n`);
console.log(record);
