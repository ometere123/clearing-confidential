// Solve the flagship snapshot through the public API, then check the certificate with a second, independent request.
// Usage: node solve-and-verify.mjs   (CLEARING_CONFIDENTIAL_API_ORIGIN overrides the base URL; Node 22+, no dependencies)
const API = process.env.CLEARING_CONFIDENTIAL_API_ORIGIN ?? "http://localhost:8787";
import { readFileSync } from "node:fs";
const snapshot = JSON.parse(readFileSync(new URL("./flagship-snapshot.json", import.meta.url), "utf8"));
const post = async (path, body) => { const r = await fetch(API + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(j)}`); return j; };
const { result, verdict } = await post("/v1/solve", { snapshot });
console.log("status", result.status, "| discharged", result.D, "| cash moved", result.cash_moved, "| verified by server:", verdict.verified);
const again = await post("/v1/verify", { kind: "certificate", snapshot, result });
if (!again.verdict.verified) throw new Error("certificate did not verify: do not execute this plan");
console.log("certificate re-verified independently: OK");
