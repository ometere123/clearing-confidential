// Hosted 12-step business journey with three independently controlled disposable Testnet wallets (Freighter-protocol test signer).
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const { Keypair } = require("@stellar/stellar-sdk"); const fs = require("fs");
const shim = require("./freighter-shim.cjs");
const base = process.env.BASE || "http://localhost:3000";
const shots = process.env.SHOTS || "qa/journey"; const W = Number(process.env.W || 1280);
const keys = JSON.parse(fs.readFileSync("../../.keys/journey-wallets.json", "utf8")).map((s) => Keypair.fromSecret(s));
const names = ["Northwind Logistics Ltd", "Harbor Freight Co", "Summit Supply Inc"];
const START = Number(process.env.START || 1); const log = []; const L = (s) => { console.log(s); log.push(s); };
(async () => {
  const b = await chromium.launch(); const P = []; globalThis.__P = P;
  for (let i = 0; i < 3; i++) { const ctx = await b.newContext({ viewport: { width: W, height: 900 } }); const p = await ctx.newPage(); await shim.install(p, keys[i]); p.on("pageerror", (e) => L(`pageerror[${i}] ${e.message}`)); P.push(p); }
  const go = async (p, path) => { await p.goto(base + "/app" + path, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500); };
  const shot = (p, n) => p.screenshot({ path: `${shots}-${n}-${W}.png` });
  const toast = async (p) => { await p.waitForTimeout(1500); };
  // 1 onboarding
  for (let i = 0; i < 3; i++) { const p = P[i]; await go(p, ""); if (START > 1) { await p.getByRole("button", { name: /connect wallet/i }).click(); await p.getByText("Action required").waitFor({ timeout: 20000 }); continue; } await p.getByRole("button", { name: /connect wallet/i }).click(); const inp = p.locator("input").first(); await inp.waitFor({ timeout: 20000 }); await inp.fill(names[i]); await p.getByRole("button", { name: /create organisation/i }).click(); await p.getByText("Action required").waitFor({ timeout: 20000 }); L(`1 onboarding: org ${names[i]} for ${keys[i].publicKey()}`); }
  if (START <= 1) await shot(P[0], "01-overview");
  // 2 network
  const orgIds = []; for (let i = 0; i < 3; i++) { await go(P[i], "/networks"); orgIds.push((await P[i].locator("code").first().innerText()).trim()); }
  if (START <= 2) {
  await P[0].getByRole("button", { name: "Create network" }).first().click(); await P[0].locator("#net-form input").fill("Northwind trade network"); await P[0].locator("button[form=net-form]").click(); await P[0].waitForTimeout(3000);
  for (const j of [1, 2]) { await P[0].getByLabel("Invite an organisation by id").fill(orgIds[j]); await P[0].getByRole("button", { name: "Invite", exact: true }).click(); await P[0].waitForTimeout(2500); }
  await shot(P[0], "02-network-invited");
  for (const j of [1, 2]) { await go(P[j], "/networks"); await P[j].getByRole("button", { name: "Accept" }).first().click(); await P[j].waitForTimeout(2500); await shot(P[j], `02-network-accept-${j}`); }
  L("2 network: created by org 0, orgs 1 and 2 invited and accepted"); }
  fs.writeFileSync((process.env.QA_STATE_DIR || require("os").tmpdir() + "/clearing-qa") + "/journey-state.json", JSON.stringify({ orgIds }));
  // 3 obligations: creditor registers debtor owes. cycle: B owed 100 by A; C owed 80 by B; A owed 60 by C
  const FLAG = process.env.SCEN === "flagship"; const tag = process.env.TAG || (FLAG ? "FLG" : "INV");
  const defs = [[1, 0, `${tag}-B-A-100`, "100"], [2, 1, `${tag}-C-B-80`, "80"], [0, 2, `${tag}-A-C-60`, "60"]];
  if (START <= 3) for (const [cred, deb, ref, amt] of defs.filter((_, ix) => !process.env.ONLY || process.env.ONLY.split(",").includes(String(ix)))) {
    const p = P[cred]; await go(p, "/obligations"); await p.getByRole("button", { name: "Register obligation" }).first().click();
    await p.getByLabel("Debtor address").fill(keys[deb].publicKey()); await p.getByLabel("Reference").fill(ref); await p.getByLabel(/^Amount/).fill(amt);
    await shot(p, `03-register-${ref}`);
    await p.locator("button[form=reg-form]").click(); await p.getByText(/Registered \w+-/).waitFor({ timeout: 90000 }); L(`3 registered ${ref} ${amt} USDC by org ${cred}: ${(await p.getByText(/Registered \w+-/).first().innerText()).slice(0, 160)}`);
  }
  // 4 acceptance
  if (START <= 4) for (const [cred, deb, ref] of defs) {
    const p = P[deb]; await go(p, "/obligations"); for (let k = 0; k < 8 && !(await p.getByRole("row", { name: new RegExp(keys[cred].publicKey().slice(0,5) + ".*Needs your acceptance") }).count()); k++) { await p.waitForTimeout(10000); await go(p, "/obligations"); }
    { const opens = p.getByRole("row", { name: new RegExp(keys[cred].publicKey().slice(0,5) + ".*Needs your acceptance") }).getByRole("button", { name: "Open", exact: true }); const n = await opens.count(); L(`4 rows awaiting acceptance from ${keys[cred].publicKey().slice(0,5)}: ${n}`); if (n !== 1) throw new Error("expected exactly one acceptance row for " + ref + ", found " + n); await opens.first().click(); }
    await p.getByRole("button", { name: "Accept", exact: true }).click();
    await p.getByText(/Accepted|accepted/).first().waitFor({ timeout: 90000 }); await p.waitForTimeout(1500); L(`4 accepted ${ref} by debtor org ${deb}`);
  }
  await shot(P[0], "04-obligations-accepted");

  // 5 liquidity policies
  if (START <= 5) for (let i = 0; i < 3; i++) {
    const p = P[i]; await go(p, "/liquidity"); await p.getByRole("button", { name: /Create policy|Replace policy/ }).first().click();
    await p.locator("#pol-form").getByLabel(/Per-settlement cap/).fill(FLAG ? (i === 0 ? "20" : "150") : "150"); await p.locator("#pol-form").getByLabel("Protected reserve").fill("0"); await p.locator("#pol-form").getByLabel("Minimum net receipt").fill(FLAG && i > 0 ? "10" : "0"); await p.locator("#pol-form").getByLabel(/Valid for/).fill("30");
    await shot(p, `05-policy-dialog-${i}`); await p.locator("button[form=pol-form]").click(); await p.getByText(/Current on-chain policy/).waitFor(); await p.getByText(/Per-settlement/).first().waitFor({ timeout: 90000 }); await p.waitForTimeout(2000);
    L(`5 liquidity policy set by org ${i}`); await shot(p, `05-policy-${i}`);
  }
  // 6-7 discovery and optimisation (network scope)
  let settleUrl = process.env.SETTLE_URL;
  if (START <= 7) {
    const p = P[0]; await go(p, "/engine"); await p.getByLabel("Scope").selectOption({ index: 1 }); await p.waitForTimeout(3000);
    for (let k = 0; k < 8 && !(await p.getByRole("button", { name: "Select all" }).isEnabled()); k++) { await p.waitForTimeout(8000); await go(p, "/engine"); await p.getByLabel("Scope").selectOption({ index: 1 }); await p.waitForTimeout(3000); }
    // wait until the indexer has listed all three obligations (Select all enables as soon as the first appears)
    for (let k = 0; k < 20 && (await p.locator("tbody tr").count()) < 3; k++) { await p.waitForTimeout(8000); await go(p, "/engine"); await p.getByLabel("Scope").selectOption({ index: 1 }); await p.waitForTimeout(3000); }
    if ((await p.locator("tbody tr").count()) < 3) throw new Error("engine lists fewer than 3 obligations");
    await p.getByRole("button", { name: "Select all" }).click(); await shot(p, "06-engine-network-selected"); L("6 network-wide discovery: engine lists network obligations");
    await p.getByRole("button", { name: /Build plan from/ }).click(); await p.waitForURL(/settlements\/.+/, { timeout: 90000 }); settleUrl = p.url(); await p.waitForTimeout(3000); await shot(p, "07-settlement-plan"); L("7 optimisation: " + settleUrl);
    fs.writeFileSync((process.env.QA_STATE_DIR || require("os").tmpdir() + "/clearing-qa") + "/settle-url.txt", settleUrl);
  }
  // 8-9 participant review and independent authorisation
  if (START <= 9) for (let i = Number(process.env.FROM || 0); i < 3; i++) {
    const p = P[i]; if (i === 0) { await p.goto(settleUrl, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(3000); await p.getByRole("button", { name: "Share", exact: true }).click(); await p.waitForTimeout(3000); L("8 proposal shared with the network"); }
    // participants 1 and 2 reach the proposal through their own approval inbox
    if (i > 0) { await go(p, "/inbox"); await shot(p, `08-inbox-${i}`); }
    if (i > 0) { await p.getByRole("link", { name: /Review/ }).first().click(); await p.waitForURL(/room=/); await p.waitForTimeout(3000); } else { await p.goto(settleUrl, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(3000); }
    { const pb = p.getByRole("button", { name: "Prepare approvals" }); if (await pb.count()) { await pb.click(); await p.waitForTimeout(3000); } }
    { const lb = p.getByRole("button", { name: "Load my approval request" }); if (await lb.count()) { await lb.click(); await p.waitForTimeout(3000); } }
    for (let k = 0; k < 10 && !(await p.getByRole("button", { name: /Verify independently/ }).count()); k++) { const lb2 = p.getByRole("button", { name: "Load my approval request" }); if (await lb2.count()) await lb2.click(); await p.waitForTimeout(6000); }
    await p.getByRole("button", { name: /Verify independently/ }).click({ timeout: 60000 }); await p.getByText(/Independently verified in this browser/).waitFor({ timeout: 60000 }); await shot(p, `08-review-${i}`);
    await p.getByRole("checkbox").check(); await p.getByRole("button", { name: "Approve in wallet" }).click(); await p.getByText("You approved").waitFor({ timeout: 90000 }); L(`9 participant ${i} approved independently`); await shot(p, `09-approved-${i}`);
  }
  // 10 atomic settlement
  if (START <= 10) {
    const p = P[0]; await p.goto(settleUrl, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(3000); await p.getByRole("button", { name: /Submit settlement/ }).click(); await p.getByText(/Confirmed|CONFIRMED/).first().waitFor({ timeout: 120000 }); await p.waitForTimeout(2000); await shot(p, "10-settled"); L("10 atomic USDC settlement confirmed: " + (await p.locator("body").innerText()).match(/[0-9a-f]{64}/)?.[0]);
  }
  console.log("PHASE1 DONE"); fs.writeFileSync("qa/journey-log.txt", log.join("\n"));
  await b.close();
})().catch(async (e) => { try { for (const [i, p] of (globalThis.__P || []).entries()) { await p.screenshot({ path: `qa/journey-fail-${i}.png` }); if (i === 1) { const t = await p.locator("body").innerText(); console.log("TAIL", t.slice(-1400)); } } } catch {} console.error("JOURNEY FAIL", e.message.split("\n").slice(0, 6).join("\n")); process.exit(1); });
