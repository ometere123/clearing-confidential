// Hosted two-party workflows: mutual cancellation of an accepted obligation, and dispute -> mutual resolution -> cancel.
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const { Keypair } = require("@stellar/stellar-sdk"); const fs = require("fs"); const shim = require("./freighter-shim.cjs");
const base = process.env.BASE || "http://localhost:3000"; const shots = "qa/mutual";
const keys = JSON.parse(fs.readFileSync("../../.keys/journey-wallets.json", "utf8")).map((s) => Keypair.fromSecret(s));
const L = (s) => console.log(s);
(async () => {
  const b = await chromium.launch(); const P = [];
  for (const k of [keys[0], keys[1]]) { const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); await shim.install(p, k); P.push(p); }
  const go = async (p, path) => { await p.goto(base + "/app" + path, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500); };
  for (const p of P) { await go(p, ""); await p.getByRole("button", { name: /connect wallet/i }).click(); await p.getByText("Action required").waitFor({ timeout: 30000 }); }
  const ref = "INV-MUTUAL-" + Date.now().toString(36);
  const RESUME = !!process.env.RESUME;
  if (!RESUME) {
  // B (index 1) is creditor, A (index 0) debtor
  await go(P[1], "/obligations"); await P[1].getByRole("button", { name: "Register obligation" }).first().click();
  await P[1].getByLabel("Debtor address").fill(keys[0].publicKey()); await P[1].getByLabel("Reference").fill(ref); await P[1].getByLabel(/^Amount/).fill("25");
  await P[1].locator("button[form=reg-form]").click(); await P[1].getByText(/Registered INV/).waitFor({ timeout: 90000 }); L("registered " + ref);
  }
  const key1 = keys[1].publicKey().slice(0, 5);
  const openRow = async (p, re) => { for (let k = 0; k < 9 && !(await p.getByRole("row", { name: re }).count()); k++) { await p.waitForTimeout(10000); await go(p, "/obligations"); } await p.getByRole("row", { name: re }).getByRole("button", { name: "Open", exact: true }).click(); };
  if (!RESUME) {
  await go(P[0], "/obligations"); await openRow(P[0], new RegExp(key1 + ".*Needs your acceptance")); await P[0].getByRole("button", { name: "Accept", exact: true }).click(); await P[0].getByText(/ccepted/).first().waitFor({ timeout: 90000 }); await P[0].waitForTimeout(2000); L("accepted by debtor");
  // dispute, then mutual resolution, then mutual cancel
  const reopen = async (p, re) => { await go(p, "/obligations"); await openRow(p, re); };
  await reopen(P[0], new RegExp(key1 + ".*25.*Accepted")); await P[0].getByRole("button", { name: "Dispute", exact: true }).click(); await P[0].getByText(/Disputed/).first().waitFor({ timeout: 90000 }); await P[0].waitForTimeout(1500); L("disputed by debtor"); }
  await go(P[0], "/obligations"); await openRow(P[0], new RegExp(key1 + ".*Disputed"));
  await P[0].getByRole("button", { name: "Resolve dispute" }).click(); await P[0].getByText(/started: your authorisation is signed/).waitFor({ timeout: 90000 }); await P[0].screenshot({ path: `${shots}-resolve-started.png` }); L("resolve_dispute started by debtor (1 of 2 signatures)");
  await go(P[1], "/inbox"); await P[1].getByRole("button", { name: "Review & sign" }).first().waitFor({ timeout: 60000 }); await P[1].screenshot({ path: `${shots}-inbox-needs-signature.png` }); await P[1].getByRole("button", { name: "Review & sign" }).first().click(); await P[1].getByText(/Both parties authori/).waitFor({ timeout: 120000 }); L("resolve_dispute second signature; relayer submitted");
  await P[1].waitForTimeout(8000); await go(P[1], "/obligations"); await P[1].screenshot({ path: `${shots}-after-resolve.png` });
  // now mutual cancellation of the (re-accepted) obligation
  await openRow(P[1], new RegExp(keys[0].publicKey().slice(0, 5) + ".*25.*Accepted")); await P[1].getByRole("button", { name: "Cancel by mutual agreement" }).click(); await P[1].getByText(/started: your authorisation is signed/).waitFor({ timeout: 90000 }); L("mutual cancel started by creditor");
  await go(P[0], "/inbox"); await P[0].getByRole("button", { name: "Review & sign" }).first().waitFor({ timeout: 60000 }); await P[0].getByRole("button", { name: "Review & sign" }).first().click(); await P[0].getByText(/Both parties authori/).waitFor({ timeout: 120000 }); L("mutual cancel second signature; relayer submitted");
  await P[0].waitForTimeout(8000); await go(P[0], "/obligations"); await P[0].screenshot({ path: `${shots}-after-cancel.png` }); L("MUTUAL DONE");
  await b.close();
})().catch(async (e) => { console.error("MUTUAL FAIL", e.message.split("\n").slice(0, 5).join("\n")); process.exit(1); });
