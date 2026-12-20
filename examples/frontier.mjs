// Clearing Frontier: how much clears at different spend caps for one party. Usage: node frontier.mjs
import { readFileSync } from "node:fs";
const API = process.env.CLEARING_CONFIDENTIAL_API_ORIGIN ?? "http://localhost:8787";
const snapshot = JSON.parse(readFileSync(new URL("./flagship-snapshot.json", import.meta.url), "utf8"));
const party = snapshot.parties[0].address;
const r = await fetch(API + "/v1/frontier", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ snapshot, party, caps: ["0", "100000000", "200000000", "400000000"] }) });
const j = await r.json(); if (!r.ok) throw new Error(JSON.stringify(j));
for (const p of j.points) console.log(`cap ${p.cap.padStart(10)}  ${String(p.status).padEnd(10)} discharged ${String(p.discharged ?? "-").padStart(11)}  cash ${String(p.cash_moved ?? "-").padStart(10)}  verified ${p.verified}`);
