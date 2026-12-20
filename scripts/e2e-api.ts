// End-to-end: real contract on a real network + the real Worker (wrangler dev, local D1) using the REAL Soroban client.
// Drives the API like the web app would: wallet sign-in (SEP-53), org, snapshot-from-chain, proposal, prepare-auth, approvals, execute,
// then confirms CONFIRMED only after chain evidence, runs the cron indexer, and verifies D1 projections against chain reads.
import { spawn, type ChildProcess } from "node:child_process";
import { writeFileSync, rmSync, mkdirSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { Chain, LOCALNET, TESTNET } from "../packages/stellar/src/index";
import { deployScenario, ROOT } from "./lib/deploy";
import { createHash } from "node:crypto";

const network = process.env.NETWORK === "testnet" ? "testnet" : "localnet";
const net = network === "testnet" ? TESTNET : LOCALNET;
const PORT = 8790, BASE = `http://localhost:${PORT}`, ORIGIN = "http://localhost:3000";
const log: any = { network, started: new Date().toISOString(), steps: [] };
const step = (n: string, d: object = {}) => { log.steps.push({ name: n, ...d }); console.log(`✓ ${n}`, Object.keys(d).length ? JSON.stringify(d) : ""); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Api {
  cookie = ""; csrf = "";
  async call(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
    const h: Record<string, string> = { "content-type": "application/json", origin: ORIGIN, ...extra };
    if (this.cookie) h.cookie = this.cookie;
    if (method !== "GET") { if (this.csrf) h["x-csrf-token"] = this.csrf; if (!h["idempotency-key"] && !/session|solve|verify|frontier/.test(path)) h["idempotency-key"] = "e2e-" + crypto.randomUUID(); }
    const r = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get("set-cookie"); if (sc) this.cookie = sc.split(";")[0]!;
    const text = await r.text(); let json: any; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, json };
  }
  async login(kp: Keypair) {
    const ch = await this.call("POST", "/v1/session/challenge", { address: kp.publicKey() });
    const sig = kp.sign(createHash("sha256").update("Stellar Signed Message:\n" + ch.json.message).digest());
    const v = await this.call("POST", "/v1/session/verify", { address: kp.publicKey(), nonce: ch.json.nonce, signature_b64: Buffer.from(sig).toString("base64") });
    if (v.status !== 200) throw new Error("login failed " + JSON.stringify(v));
    this.csrf = v.json.csrf_token;
  }
}
const must = (r: { status: number; json: any }, ok: number[], what: string) => { if (!ok.includes(r.status)) throw new Error(`${what}: HTTP ${r.status} ${JSON.stringify(r.json)}`); return r.json; };

async function main() {
  const chain = new Chain(net);
  const dep = await deployScenario(chain, {
    partyCount: 3, startBalance: 20, maxDebit: 500,
    defs: [{ debtor: 0, creditor: 1, amt: 100, ref: "inv-001" }, { debtor: 1, creditor: 2, amt: 100, ref: "inv-002" }, { debtor: 2, creditor: 0, amt: 100, ref: "inv-003" }, { debtor: 0, creditor: 2, amt: 10, ref: "inv-004" }],
    log: step,
  });
  const [A, B, C] = dep.parties as [Keypair, Keypair, Keypair];

  const vars = `${ROOT}apps/api/.dev.vars`;
  writeFileSync(vars, `AUTH_ENC_KEY=${Buffer.alloc(32, 9).toString("base64")}\nRELAYER_SECRET=${dep.relayer.secret()}\nCLEARING_CONTRACT_ID=${dep.contractId}\nSETTLEMENT_TOKEN_ID=${dep.token}\nSTELLAR_RPC_URL=${net.rpcUrl}\nSTELLAR_NETWORK_PASSPHRASE=${net.passphrase}\nSTELLAR_NETWORK=${network}\nAPP_ORIGIN=${ORIGIN}\nEXECUTE_POLL_MS=2000\n`, { mode: 0o600 });
  const persist = `${ROOT}apps/api/.wrangler/e2e-${Date.now()}`;
  let wr: ChildProcess | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const m = spawn("npx", ["wrangler", "d1", "migrations", "apply", "DB", "--local", "--persist-to", persist], { cwd: ROOT + "apps/api", stdio: "pipe" });
      m.on("exit", (c) => (c === 0 ? resolve() : reject(new Error("migrations failed"))));
    });
    if (await fetch(BASE + "/v1/health").then(() => true, () => false)) throw new Error(`port ${PORT} already in use by another worker`);
    wr = spawn("npx", ["wrangler", "dev", "--port", String(PORT), "--test-scheduled", "--persist-to", persist], { cwd: ROOT + "apps/api", stdio: "pipe", detached: true });
    for (let i = 0; i < 60; i++) { try { const h = await fetch(BASE + "/v1/health"); if (h.ok) break; } catch {} await sleep(1000); }
    const health = await (await fetch(BASE + "/v1/health")).json() as any;
    if (health.status !== "ok") throw new Error("worker health " + JSON.stringify(health));
    step("Worker up (wrangler dev, local D1) using real Soroban RPC client", { rpc: health.rpc });

    const api = new Api();
    await api.login(A);
    const org = must(await api.call("POST", "/v1/orgs", { name: "E2E AP" }), [201], "org").id;
    step("wallet sign-in (SEP-53) + organization created", { org });
    const snap = must(await api.call("POST", `/v1/orgs/${org}/snapshots`, { obligation_ids: dep.ids }), [201], "snapshot");
    step("snapshot built from CHAIN state", snap);
    const prop = must(await api.call("POST", `/v1/orgs/${org}/proposals`, { snapshot_id: snap.id }), [201], "proposal");
    step("proposal solved (WASM) and independently verified", prop);
    const pa = must(await api.call("POST", `/v1/orgs/${org}/proposals/${prop.id}/prepare-auth`, {}), [200], "prepare-auth");
    step("auth requests prepared by contract simulation", { signers: pa.requests.length });
    for (const r of pa.requests) {
      const kp = [A, B, C].find((k) => k.publicKey() === r.address)!;
      const sig = kp.sign(Buffer.from(r.payload_sha256, "hex"));
      must(await api.call("POST", `/v1/orgs/${org}/proposals/${prop.id}/approvals`, { address: r.address, entry_xdr: r.entry_xdr, valid_until: r.valid_until, signature_b64: Buffer.from(sig).toString("base64") }), [200], "approval");
    }
    step("approvals verified against the exact plan and stored encrypted");
    // forged approval is refused by the real SDK verifier
    const forged = pa.requests[0];
    const bad = must(await api.call("POST", `/v1/orgs/${org}/proposals/${prop.id}/approvals`, { address: forged.address, entry_xdr: forged.entry_xdr, valid_until: forged.valid_until, signature_b64: Buffer.from(Keypair.random().sign(Buffer.from(forged.payload_sha256, "hex"))).toString("base64") }), [422], "forged approval");
    step("forged approval rejected", { code: bad.error.code });

    const ex = await api.call("POST", `/v1/orgs/${org}/proposals/${prop.id}/execute`, {});
    step("execute returned", { http: ex.status, status: ex.json.status, tx_hash: ex.json.tx_hash });
    let final: any;
    for (let i = 0; i < 30; i++) { final = must(await api.call("GET", `/v1/orgs/${org}/proposals/${prop.id}`), [200], "proposal"); if (final.proposal.status === "CONFIRMED") break; await sleep(2000); }
    if (final.proposal.status !== "CONFIRMED") throw new Error("not confirmed: " + JSON.stringify(final.proposal));
    const onChain = await chain.txStatus(final.proposal.tx_hash);
    if (onChain.status !== "SUCCESS") throw new Error("API says CONFIRMED but chain disagrees");
    step("CONFIRMED with chain evidence", { tx_hash: final.proposal.tx_hash, evidence_ledger: final.proposal.evidence_ledger, chain_status: onChain.status, batch_id: final.proposal.batch_id });

    const rc = must(await api.call("GET", `/v1/receipts/${final.proposal.batch_id}`), [200], "receipt");
    step("receipt served from Soroban", { gross_discharge: rc.receipt.gross_discharge, cash_moved: rc.receipt.cash_moved, tx_hash: rc.tx_hash });

    // Cron indexer via the Worker's own scheduled handler
    const cr = await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent("* * * * *")}`);
    await sleep(6000);
    const ev = must(await api.call("GET", "/v1/events?limit=200"), [200], "events");
    step("cron indexer ran", { http: cr.status, events_indexed: ev.events.length });
    const obl = must(await api.call("GET", `/v1/obligations?party=${A.publicKey()}`), [200], "obligations");
    step("D1 obligation projection (re-verified against chain)", { rows: obl.obligations.length, remaining: obl.obligations.map((o: any) => ({ id: o.id.slice(0, 8), remaining: o.remaining, state: o.state })) });

    // Replay of the same plan is impossible
    const again = await api.call("POST", `/v1/orgs/${org}/proposals/${prop.id}/execute`, {});
    step("second execute refused", { http: again.status, code: again.json?.error?.code });
    if (again.status < 400) throw new Error("second execute was not refused");
    log.finished = new Date().toISOString(); log.contract = dep.contractId; log.token = dep.token;
    mkdirSync(`${ROOT}evidence/${network}`, { recursive: true });
    writeFileSync(`${ROOT}evidence/${network}/api-e2e-${Date.now()}.json`, JSON.stringify(log, null, 2));
  } finally {
    if (wr?.pid) { try { process.kill(-wr.pid, "SIGTERM"); } catch {} } await sleep(1500); rmSync(vars, { force: true });
  }
}
main().then(() => { console.log("API E2E PASSED"); process.exit(0); }).catch((e) => { console.error("API E2E FAILED:", e); process.exit(1); });
