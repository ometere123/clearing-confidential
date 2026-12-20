// Genuine-extension edge cases on the hosted app (Varial, formerly Freighter): declined classic signature, declined auth-entry signature,
// and an authorization that expires before it is submitted. PHASE=setup|plan|expire. State file carries the proposal URL between phases.
const ve = require("./varial-e2e.cjs"); const vl = require("./varial.cjs"); const fs = require("fs");
const SF = ve.S + "edge-state.json"; const es = fs.existsSync(SF) ? JSON.parse(fs.readFileSync(SF, "utf8")) : { results: {} }; const saveE = () => fs.writeFileSync(SF, JSON.stringify(es, null, 1));
const keys = ve.st.addr; const L = (s) => console.log(s); const base = ve.base;
const go = async (p, path) => { await p.goto(base + "/app" + path, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500); };
async function open3() { const P = [], A = [], VS = []; for (let i = 0; i < 3; i++) { const { V, p } = await ve.session(i); A.push(vl.autoApprove(V, es.counters ||= {})); P.push(p); VS.push(V); } return { P, A, VS }; }
async function register(p, cred, deb, ref, amt) { await go(p, "/obligations"); await p.getByRole("button", { name: "Register obligation" }).first().click(); await p.getByLabel("Debtor address").fill(keys[deb]); await p.getByLabel("Reference").fill(ref); await p.getByLabel(/^Amount/).fill(amt); await p.locator("button[form=reg-form]").click(); }
async function accept(p, cred) { await go(p, "/obligations"); for (let k = 0; k < 10 && !(await p.getByRole("row", { name: new RegExp(keys[cred].slice(0, 5) + ".*Needs your acceptance") }).count()); k++) { await p.waitForTimeout(6000); await go(p, "/obligations"); }
  const o = p.getByRole("row", { name: new RegExp(keys[cred].slice(0, 5) + ".*Needs your acceptance") }).getByRole("button", { name: "Open", exact: true }); if ((await o.count()) !== 1) throw new Error("acceptance rows: " + (await o.count())); await o.click(); await p.getByRole("button", { name: "Accept", exact: true }).click(); await p.getByText(/Accepted|accepted/).first().waitFor({ timeout: 90000 }); await p.waitForTimeout(1500); }
async function policy(p, cap, minr) { await go(p, "/liquidity"); await p.getByRole("button", { name: /Create policy|Replace policy/ }).first().click(); const f = p.locator("#pol-form"); await f.getByLabel(/Per-settlement cap/).fill(cap); await f.getByLabel("Protected reserve").fill("0"); await f.getByLabel("Minimum net receipt").fill(minr); await f.getByLabel(/Valid for/).fill("30"); await p.locator("button[form=pol-form]").click(); await p.getByText(/Current on-chain policy/).waitFor(); await p.getByText(/Per-settlement/).first().waitFor({ timeout: 90000 }); await p.waitForTimeout(2000); }
(async () => {
  const phase = process.env.PHASE || "setup"; const { P, A, VS } = await open3();
  if (phase === "setup") {
    // (a) declined classic transaction signature: the wallet rejects, the app must say so and nothing may be registered
    A[0].setMode("reject"); await register(P[0], 0, 2, "EDGE-DECLINED", "5");
    await P[0].getByText(/declined in your wallet/i).first().waitFor({ timeout: 60000 }); es.results.declined_classic = { ui_message: (await P[0].getByText(/declined in your wallet/i).first().innerText()).slice(0, 200), popup_rejects: es.counters["/sign-transaction:reject"] || 0 }; L("declined classic signature: " + es.results.declined_classic.ui_message);
    A[0].setMode("approve"); await go(P[0], "/obligations"); es.results.declined_classic.row_created = (await P[0].locator("tbody tr").allInnerTexts()).some((r) => /EDGE-DECLINED/.test(r)); saveE();
    // (b) policies that allow a cash-moving plan, then one more obligation: C owes A 15 so that A->B 20, B->C 10, C->A 15 clears with cash
    await policy(P[0], "100", "0"); await policy(P[1], "150", "0"); await policy(P[2], "150", "0"); L("policies replaced");
    await register(P[0], 0, 2, "RV2-C-A-15", "15"); await P[0].getByText(/Registered \w+-/).waitFor({ timeout: 90000 }); await accept(P[2], 0); L("RV2 obligation C owes A 15 registered and accepted");
  }
  if (phase === "plan") {
    const p = P[0]; await go(p, "/engine"); await p.getByLabel("Scope").selectOption({ index: 1 }); await p.waitForTimeout(3000);
    for (let k = 0; k < 20 && (await p.locator("tbody tr").count()) < 3; k++) { await p.waitForTimeout(8000); await go(p, "/engine"); await p.getByLabel("Scope").selectOption({ index: 1 }); await p.waitForTimeout(3000); }
    await p.getByRole("button", { name: "Select all" }).click(); await p.getByRole("button", { name: /Build plan from/ }).click(); await p.waitForURL(/settlements\/.+/, { timeout: 90000 }); es.url = p.url(); saveE(); await p.waitForTimeout(3000); L("plan " + es.url);
    await p.getByRole("button", { name: "Share", exact: true }).click(); await p.waitForTimeout(3000);
    // participant 0: prepare, verify, then DECLINE in the wallet, then approve
    for (const i of [0, 2, 1]) {
      const q = P[i]; if (i === 0) { await q.goto(es.url, { waitUntil: "domcontentloaded" }); } else { await go(q, "/inbox"); await q.getByRole("link", { name: /Review/ }).first().click(); await q.waitForURL(/room=/); }
      await q.waitForTimeout(3000); { const pb = q.getByRole("button", { name: "Prepare approvals" }); if (await pb.count()) { await pb.click(); await q.waitForTimeout(3000); } }
      for (let k = 0; k < 10 && !(await q.getByRole("button", { name: /Verify independently/ }).count()); k++) { const lb = q.getByRole("button", { name: "Load my approval request" }); if (await lb.count()) await lb.click(); await q.waitForTimeout(6000); }
      await q.getByRole("button", { name: /Verify independently/ }).click({ timeout: 60000 }); await q.getByText(/Independently verified in this browser/).waitFor({ timeout: 60000 }); await q.getByRole("checkbox").check();
      if (i === 0) { A[0].setMode("reject"); await q.getByRole("button", { name: "Approve in wallet" }).click(); await q.getByText(/declined in your wallet/i).first().waitFor({ timeout: 60000 }); es.results.declined_auth_entry = { ui_message: (await q.getByText(/declined in your wallet/i).first().innerText()).slice(0, 200), popup_rejects: es.counters["/sign-auth-entry:reject"] || 0, approvals_after_decline: (await q.locator("body").innerText()).match(/\d of \d approvals collected/)?.[0] }; saveE(); L("declined auth entry: " + JSON.stringify(es.results.declined_auth_entry)); A[0].setMode("approve"); await q.waitForTimeout(1500); }
      if (i === 1) { es.prepared_at = Date.now(); es.b_url = q.url(); saveE(); L("participant B left unapproved; authorization will be allowed to expire"); continue; }
      await q.getByRole("button", { name: "Approve in wallet" }).click(); await q.getByText("You approved").waitFor({ timeout: 90000 }); L(`participant ${i} approved after prepare`);
    }
  }
  if (phase === "expire") {
    const q = P[1]; await q.goto(es.b_url, { waitUntil: "domcontentloaded" }); await q.waitForTimeout(4000);
    const body0 = await q.locator("body").innerText(); const m = body0.match(/expiry ledger (\d+)/);
    const lr = await (await fetch("https://horizon-testnet.stellar.org/")).json(); es.results.expired = { expiry_ledger_in_ui: m?.[1] ?? null, current_ledger: lr.history_latest_ledger };
    for (let k = 0; k < 10 && !(await q.getByRole("button", { name: /Verify independently/ }).count()); k++) { const pb = q.getByRole("button", { name: "Prepare approvals" }); if (await pb.count()) await pb.click(); const lb = q.getByRole("button", { name: "Load my approval request" }); if (await lb.count()) await lb.click(); await q.waitForTimeout(6000); }
    es.results.expired.text_after_load = (await q.locator("body").innerText()).replace(/\s+/g, " ").match(/(expired|expire)[^.]{0,160}/i)?.[0] ?? null; saveE(); L("expired: " + JSON.stringify(es.results.expired)); await q.screenshot({ path: "../../docs/screenshots/app/varial-expired-authorization.png", fullPage: true });
  }
  if (phase === "replace") {
    // stale attempts against the expired proposal (B's authenticated session), then a replacement proposal approved by all three and settled
    const q = P[1]; const oldUrl = es.url; const oldId = oldUrl.split("/").pop(); const orgB = new URL(es.b_url).searchParams.get("org");
    await q.goto(base + "/app", { waitUntil: "domcontentloaded" }); await q.waitForTimeout(2500);
    const stale = await q.evaluate(async ({ api, org, id }) => {
      const t = (await (await fetch(api + "/v1/session/csrf", { method: "POST", credentials: "include" })).json()).csrf_token;
      const out = {};
      for (const [name, path, body] of [["prepare_auth", "prepare-auth", {}], ["execute", "execute", {}], ["approvals", "approvals", { signed_auth_entries: [] }]]) {
        const r = await fetch(api + `/v1/orgs/${org}/proposals/${id}/${path}`, { method: "POST", credentials: "include", headers: { "content-type": "application/json", "x-csrf-token": t, "idempotency-key": "stale-" + name + "-" + Date.now() }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({})); out[name] = { http: r.status, code: j.error?.code ?? j.code ?? null, message: String(j.error?.message ?? j.message ?? "").slice(0, 160) };
      } return out; }, { api: base, org: orgB, id: oldId });
    es.results.stale_attempts = stale; saveE(); L("stale attempts " + JSON.stringify(stale));
    const p = P[0]; await go(p, "/engine"); await p.getByLabel("Scope").selectOption({ index: 1 }); await p.waitForTimeout(3000);
    for (let k = 0; k < 20 && (await p.locator("tbody tr").count()) < 3; k++) { await p.waitForTimeout(8000); await go(p, "/engine"); await p.getByLabel("Scope").selectOption({ index: 1 }); await p.waitForTimeout(3000); }
    es.results.replacement_rows = await p.locator("tbody tr").count();
    await p.getByRole("button", { name: "Select all" }).click(); await p.getByRole("button", { name: /Build plan from/ }).click(); await p.waitForURL(/settlements\/.+/, { timeout: 90000 }); es.new_url = p.url(); saveE(); L("replacement plan " + es.new_url);
    await p.getByRole("button", { name: "Share", exact: true }).click(); await p.waitForTimeout(3000);
    for (const i of [0, 1, 2]) {
      const w = P[i]; if (i === 0) await w.goto(es.new_url, { waitUntil: "domcontentloaded" }); else { await go(w, "/inbox"); const lk = w.getByRole("link", { name: /Review/ }); for (let k = 0; k < 10 && !(await lk.count()); k++) { await w.waitForTimeout(6000); await go(w, "/inbox"); } await lk.first().click(); await w.waitForURL(/room=/); }
      await w.waitForTimeout(3000); { const pb = w.getByRole("button", { name: "Prepare approvals" }); if (await pb.count()) { await pb.click(); await w.waitForTimeout(3000); } }
      for (let k = 0; k < 10 && !(await w.getByRole("button", { name: /Verify independently/ }).count()); k++) { const lb = w.getByRole("button", { name: "Load my approval request" }); if (await lb.count()) await lb.click(); await w.waitForTimeout(6000); }
      await w.getByRole("button", { name: /Verify independently/ }).click({ timeout: 60000 }); await w.getByText(/Independently verified in this browser/).waitFor({ timeout: 60000 }); await w.getByRole("checkbox").check();
      await w.getByRole("button", { name: "Approve in wallet" }).click(); await w.getByText("You approved").waitFor({ timeout: 90000 }); L(`replacement: participant ${i} approved`);
    }
    await p.goto(es.new_url, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(3000); await p.getByRole("button", { name: /Submit settlement/ }).click(); await p.getByText(/Confirmed|CONFIRMED/).first().waitFor({ timeout: 150000 }); await p.waitForTimeout(2000);
    es.results.replacement_text = (await p.locator("body").innerText()).replace(/\s+/g, " ").match(/Confirmed on chain[^.]{0,120}/)?.[0] ?? null;
    es.results.replacement_tx = (await p.locator("body").innerText()).match(/[0-9a-f]{64}/)?.[0] ?? null; saveE(); L("replacement settled " + JSON.stringify([es.results.replacement_tx, es.results.replacement_text]));
    // the old entries must stay unusable now that the replacement settled
    await q.goto(oldUrl, { waitUntil: "domcontentloaded" }).catch(() => {}); await p.screenshot({ path: "../../docs/screenshots/app/varial-replacement-settled.png", fullPage: true });
  }
  es.counters = es.counters || {}; saveE(); L("PHASE DONE " + phase + " " + JSON.stringify(es.counters)); for (const V of VS) await V.ctx.close(); process.exit(0);
})().catch(async (e) => { console.error("EDGE FAIL", e.message.split("\n").slice(0, 5).join("\n")); process.exit(1); });
