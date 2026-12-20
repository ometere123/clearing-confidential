// Condense the newest Testnet e2e evidence file into the public JSON the /proof page renders. Pure extraction: nothing is invented.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { ROOT } from "./lib/deploy";

const dir = `${ROOT}evidence/testnet`;
const f = readdirSync(dir).filter((x) => x.startsWith("api-e2e-")).sort().pop();
if (!f) throw new Error("no testnet evidence file");
const log = JSON.parse(readFileSync(`${dir}/${f}`, "utf8"));
const step = (needle: string) => log.steps.find((s: any) => s.name.startsWith(needle));
const dep = step("contracts deployed"), conf = step("CONFIRMED"), rec = step("receipt served"), prop = step("proposal solved"), snap = step("snapshot built");
if (!dep || !conf || !rec || !prop || !snap) throw new Error("evidence file is missing required steps");
const out = {
  network: log.network, passphrase: "Test SDF Network ; September 2015", captured_at: log.finished, source_file: `evidence/testnet/${f}`,
  contract_id: log.contract, settlement_token_contract: log.token, settlement_asset_note: "CCLAB: a disposable test asset issued by a throwaway key for this run. It has no monetary value.",
  wasm_sha256: dep.wasmSha256, deploy_tx: dep.txHash, deploy_ledger: dep.ledger,
  batch_id: conf.batch_id, settle_tx: conf.tx_hash, settle_ledger: conf.evidence_ledger, chain_status: conf.chain_status,
  gross_discharge_base_units: rec.gross_discharge, cash_moved_base_units: rec.cash_moved, decimals: 7,
  snapshot_hash: snap.snapshot_hash, snapshot_ledger: snap.ledger, certificate_hash: prop.cert_hash, solve_status: prop.solve_status,
  parties: prop.participants, steps: log.steps.map((s: any) => s.name),
};
mkdirSync(`${ROOT}apps/web/public/evidence`, { recursive: true });
writeFileSync(`${ROOT}apps/web/public/evidence/testnet-latest.json`, JSON.stringify(out, null, 2));
console.log("wrote apps/web/public/evidence/testnet-latest.json", out.settle_tx);
