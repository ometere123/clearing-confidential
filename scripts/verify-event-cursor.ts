// Verifies event paging against an explicitly configured independent Testnet contract.
import { rpc } from "@stellar/stellar-sdk";
import { writeFileSync } from "node:fs";
const server = new rpc.Server("https://soroban-testnet.stellar.org");
const contractId = process.env.CLEARING_CONFIDENTIAL_CONTRACT_ID?.trim();
const deployLedger = Number(process.env.CLEARING_CONFIDENTIAL_DEPLOY_LEDGER);
if (!contractId || !Number.isSafeInteger(deployLedger) || deployLedger < 1) throw new Error("Set CLEARING_CONFIDENTIAL_CONTRACT_ID and CLEARING_CONFIDENTIAL_DEPLOY_LEDGER for an independent Testnet deployment.");
if (contractId === "CBYTDWS4P7RJR73UTXCF23FZ5HESZIQ7HG655Z3RWJZ2ODQABTQGBTSW") throw new Error("Refusing to query an original Clearing contract.");
const filters = [{ type: "contract" as const, contractIds: [contractId] }];
const checks: { name: string; ok: boolean; detail?: string }[] = [];
const check = (name: string, ok: boolean, detail?: string) => { checks.push({ name, ok, detail }); console.log(ok ? "✓" : "✗", name, detail ?? ""); };

(async () => {
  const health = await server.getLatestLedger();
  const all: any = await server.getEvents({ startLedger: deployLedger, filters, limit: 200 } as any);
  const ids: string[] = all.events.map((e: any) => e.id);
  check("full fetch returns events for the independent contract", ids.length > 0, `${ids.length} events from ledger ${deployLedger}`);
  check("ids are unique", new Set(ids).size === ids.length);
  check("events are ordered by id", ids.every((x, i) => i === 0 || ids[i - 1]! < x));
  // page by cursor with a tiny page size
  const paged: string[] = []; let cursor: string | undefined; let pages = 0;
  for (;;) {
    const r: any = cursor ? await server.getEvents({ cursor, filters, limit: 3 } as any) : await server.getEvents({ startLedger: deployLedger, filters, limit: 3 });
    pages++; if (!r.events.length) break; paged.push(...r.events.map((e: any) => e.id)); cursor = r.cursor ?? r.events[r.events.length - 1].id;
    if (pages > 100) break;
  }
  check("cursor paging (limit 3) reproduces the full set exactly, no gap, no duplicate", JSON.stringify(paged) === JSON.stringify(ids), `${pages} pages, ${paged.length} events`);
  // checkpoint recovery: resume from the id of event #7 (what the indexer persists)
  const k = Math.min(6, ids.length - 2);
  const resumed: any = await server.getEvents({ cursor: ids[k]!, filters, limit: 200 } as any);
  const rids = resumed.events.map((e: any) => e.id);
  check("resuming after a stored checkpoint id yields exactly the later events", JSON.stringify(rids) === JSON.stringify(ids.slice(k + 1)), `checkpoint ${ids[k]} → ${rids.length} events`);
  // retention boundary
  check("RPC reports a retention window", health.sequence > 0 && all.oldestLedger > 0, `oldest ${all.oldestLedger}, latest ${all.latestLedger} (~${Math.round((all.latestLedger - all.oldestLedger) / 17280 * 10) / 10} days)`);
  let beyond = "";
  try { await server.getEvents({ startLedger: Math.max(1, all.oldestLedger - 1000), filters, limit: 1 } as any); beyond = "accepted"; } catch (e: any) { beyond = String(e?.message ?? e).slice(0, 160); }
  check("a start ledger older than retention is refused (so the indexer must treat it as a gap)", beyond !== "accepted", beyond);
  writeFileSync("evidence/testnet/clearing-confidential-event-cursor-check.json", JSON.stringify({ contractId, captured_at: new Date().toISOString(), oldestLedger: all.oldestLedger, latestLedger: all.latestLedger, events: ids.length, checks }, null, 2));
  if (checks.some((c) => !c.ok)) process.exit(1);
})();
