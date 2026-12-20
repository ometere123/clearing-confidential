// Compare an exported obligations CSV with an explicitly configured independent Testnet contract and local API.
// Usage: CLEARING_CONFIDENTIAL_CONTRACT_ID=... CLEARING_CONFIDENTIAL_READ_SECRET=... pnpm exec tsx scripts/verify-export.ts <csv> [--write]
import { readFileSync, writeFileSync } from "node:fs";
import { stellarChain } from "../apps/api/src/chain-stellar";
const csvPath = process.argv[2]!; const meta = JSON.parse(readFileSync(csvPath + ".meta.json", "utf8"));
const API = process.env.CLEARING_CONFIDENTIAL_API_ORIGIN ?? "http://localhost:8787";
const CONTRACT = process.env.CLEARING_CONFIDENTIAL_CONTRACT_ID?.trim();
const key = process.env.CLEARING_CONFIDENTIAL_READ_SECRET?.trim();
if (!CONTRACT || !key) throw new Error("Set CLEARING_CONFIDENTIAL_CONTRACT_ID and CLEARING_CONFIDENTIAL_READ_SECRET for an independent Testnet deployment.");
if (CONTRACT === "CBYTDWS4P7RJR73UTXCF23FZ5HESZIQ7HG655Z3RWJZ2ODQABTQGBTSW") throw new Error("Refusing to query an original Clearing contract.");
const chain = stellarChain({ STELLAR_RPC_URL: "https://soroban-testnet.stellar.org", STELLAR_NETWORK_PASSPHRASE: "Test SDF Network ; September 2015", RELAYER_SECRET: key } as any);
const parse = (t: string) => t.trim().split("\n").map((l) => { const o: string[] = []; let cur = "", q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]!; if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ",") { o.push(cur); cur = ""; } else cur += ch; } o.push(cur); return o; });
const dec = (v: string) => { const [i, f = ""] = v.split("."); return BigInt(i!) * 10_000_000n + BigInt((f + "0000000").slice(0, 7)); };
(async () => {
  const rows = parse(readFileSync(csvPath, "utf8")); const head = rows[0]!; const col = (r: string[], n: string) => r[head.indexOf(n)]!;
  const res: any = { csv_file: meta.filename, party: meta.party, ui_rows: meta.ui_rows, csv_rows: rows.length - 1, checked_against: "Soroban RPC contract reads + public API list + Horizon", mismatches: [] as string[], obligations: 0, history_events: 0 };
  const api: any = await (await fetch(`${API}/v1/obligations?party=${meta.party}`)).json(); const ids = new Set<string>(api.obligations.map((o: any) => o.id));
  const csvIds = new Set(rows.slice(1).map((r) => col(r, "obligation_id")));
  for (const id of ids) if (!csvIds.has(id)) res.mismatches.push(`missing from CSV: ${id}`);
  for (const id of csvIds) if (!ids.has(id)) res.mismatches.push(`unexpected in CSV: ${id}`);
  if (rows.length - 1 !== csvIds.size) res.mismatches.push("duplicate obligation ids in CSV");
  for (const r of rows.slice(1)) {
    const id = col(r, "obligation_id"); const o = await chain.getObligation(CONTRACT, id); res.obligations++;
    if (!o) { res.mismatches.push(`${id}: not on chain`); continue; }
    const orig = BigInt(o.original_amount), rem = BigInt(o.remaining);
    if (dec(col(r, "original_amount")) !== orig) res.mismatches.push(`${id}: original ${col(r, "original_amount")} != chain ${orig}`);
    if (dec(col(r, "outstanding_amount")) !== rem) res.mismatches.push(`${id}: outstanding ${col(r, "outstanding_amount")} != chain ${rem}`);
    if (dec(col(r, "discharged_amount")) !== orig - rem) res.mismatches.push(`${id}: discharged ${col(r, "discharged_amount")} != chain ${orig - rem}`);
    if (col(r, "state") !== o.state) res.mismatches.push(`${id}: state ${col(r, "state")} != chain ${o.state}`);
    const dir = col(r, "direction"); const cp = col(r, "counterparty");
    if (dir === "receivable" ? (o.creditor !== meta.party || o.debtor !== cp) : (o.debtor !== meta.party || o.creditor !== cp)) res.mismatches.push(`${id}: direction/counterparty wrong`);
    if (col(r, "asset") !== (process.env.CLEARING_CONFIDENTIAL_ASSET_CODE ?? "TEST")) res.mismatches.push(`${id}: asset ${col(r, "asset")} != configured independent asset`);
    // invoice history: every event's transaction exists on Horizon and succeeded, and the event list contains the registration
    const h: any = await (await fetch(`${API}/v1/obligations/${id}/history`)).json();
    if (!h.events?.length) res.mismatches.push(`${id}: no history events`);
    else {
      if (!h.events.some((e: any) => e.topic === "registered")) res.mismatches.push(`${id}: history lacks 'registered'`);
      for (const e of h.events) { res.history_events++; const t: any = await (await fetch(`https://horizon-testnet.stellar.org/transactions/${e.tx_hash}`)).json(); if (t.successful !== true || t.ledger !== e.ledger) res.mismatches.push(`${id}: history tx ${e.tx_hash.slice(0, 8)} not successful at ledger ${e.ledger}`); }
    }
  }
  res.ok = res.mismatches.length === 0; res.verified_at = new Date().toISOString();
  console.log(JSON.stringify(res, null, 1)); if (process.argv.includes("--write")) writeFileSync("evidence/testnet/clearing-confidential-export-verification.json", JSON.stringify(res, null, 1));
  process.exit(res.ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
