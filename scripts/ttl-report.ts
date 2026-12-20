// Reports one independent Clearing Confidential contract's instance/code TTL on Stellar Testnet.
// Read-only: RPC getLedgerEntries. Requires CLEARING_CONFIDENTIAL_CONTRACT_ID; it never selects an upstream contract by default.
import { rpc, xdr, Address } from "@stellar/stellar-sdk";
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
const RPC = process.env.SOROBAN_RPC ?? "https://soroban-testnet.stellar.org";
const server = new rpc.Server(RPC);
const contractId = process.env.CLEARING_CONFIDENTIAL_CONTRACT_ID?.trim();
if (!contractId) throw new Error("Set CLEARING_CONFIDENTIAL_CONTRACT_ID to an independent Clearing Confidential Testnet contract.");
if (["CBYTDWS4P7RJR73UTXCF23FZ5HESZIQ7HG655Z3RWJZ2ODQABTQGBTSW", "CAVLOS45PYAXMLD4ACFPEQEF47QL5XL3E5BO2JVZZGLUXSMH4SKMGMMA"].includes(contractId)) throw new Error("Refusing to query an original Clearing contract.");
const targets = [{ label: "Clearing Confidential Testnet contract", id: contractId }];
(async () => {
const out: any = { rpc: RPC, observed_at: new Date().toISOString(), entries: [] as any[] };
const latest = (await server.getLatestLedger()).sequence; out.latest_ledger = latest;
for (const t of targets) {
  const key = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(t.id).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent as any }));
  const r = await server.getLedgerEntries(key); const e = r.entries[0];
  if (!e) { out.entries.push({ ...t, kind: "instance", found: false }); continue; }
  const codeHash = createHash('sha256').update(await server.getContractWasmByContractId(t.id)).digest();
  out.entries.push({ ...t, kind: "instance", found: true, live_until_ledger: e.liveUntilLedgerSeq, ledgers_remaining: (e.liveUntilLedgerSeq ?? 0) - latest, approx_days_remaining: Math.round((((e.liveUntilLedgerSeq ?? 0) - latest) * 5) / 86400 * 10) / 10 });
  const ck = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: codeHash })); const cr = await server.getLedgerEntries(ck); const ce = cr.entries[0];
  out.entries.push({ ...t, kind: "code", code_hash: codeHash.toString("hex"), found: !!ce, live_until_ledger: ce?.liveUntilLedgerSeq, ledgers_remaining: ce ? (ce.liveUntilLedgerSeq ?? 0) - latest : null, approx_days_remaining: ce ? Math.round((((ce.liveUntilLedgerSeq ?? 0) - latest) * 5) / 86400 * 10) / 10 : null });
}
out.note = "Persistent entries expire when live_until_ledger passes and are then archived, not deleted: a restore operation (paid by any funded Testnet account) brings them back. Extension is permissionless via the contract's keep_alive. ~5 s per ledger.";
console.log(JSON.stringify(out, null, 1));
if (process.argv.includes("--write")) writeFileSync("evidence/testnet/clearing-confidential-ttl-report.json", JSON.stringify(out, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });
