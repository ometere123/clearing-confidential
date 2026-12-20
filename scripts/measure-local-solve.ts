// Measures the locally configured Worker /v1/solve for reproducible synthetic sizes.
// This is not a production or hosted Worker benchmark.
import { writeFileSync } from "node:fs";
import { Rng, SAMPLE_NETWORK } from "@clearing-confidential/fixtures";
const API = process.env.CLEARING_CONFIDENTIAL_API_ORIGIN ?? "http://localhost:8787";
const out: any[] = [];
(async () => {
for (const n of [3, 10, 20, 50]) {
  const r = new Rng(900 + n);
  const names = Array.from({ length: n }, (_, i) => `P${String(i).padStart(2, "0")}`);
  const edges = Array.from({ length: Math.round(n * 2.5) }, (_, i) => { let d = r.range(0, n - 1), c = r.range(0, n - 1); if (c === d) c = (c + 1) % n; return { id: `e${String(i).padStart(3, "0")}`, debtor: names[d], creditor: names[c], amount: String(r.range(10, 1000)), version: 1, weight: r.range(0, 3), partial_allowed: true }; });
  const parties = names.map((address) => ({ address, balance: "100000", reserve: "0", max_debit: "100000", min_receipt: "0", policy_version: 1 }));
  const snapshot = { network: SAMPLE_NETWORK, contract_id: "SAMPLE", token_id: "SAMPLE", ledger: 1, objective_version: 1, parties, edges };
  const ms: number[] = []; let status = "", verified: any;
  for (let k = 0; k < 7; k++) {
    const t = performance.now();
    const res = await fetch(`${API}/v1/solve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ snapshot }) });
    const j: any = await res.json(); ms.push(performance.now() - t);
    if (res.status !== 200) { status = `HTTP ${res.status} ${JSON.stringify(j).slice(0, 120)}`; break; }
    status = j.result.status; verified = j.verdict.verified;
  }
  ms.sort((a, b) => a - b);
  out.push({ parties: n, edges: edges.length, status, verified, samples: ms.length, wall_ms_median: +ms[Math.floor(ms.length / 2)]!.toFixed(0), wall_ms_max: +ms[ms.length - 1]!.toFixed(0) });
  console.log(out.at(-1));
}
writeFileSync("evidence/local-solve-latency.json", JSON.stringify({ api: API, measured: new Date().toISOString(), note: "client-observed wall time against the local Worker; not hosted Worker CPU time", rows: out }, null, 2));
})();
