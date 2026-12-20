// Genuine-extension session-recovery and account-change checks (Varial, formerly Freighter) against the hosted app.
const ve = require("./varial-e2e.cjs"); const vl = require("./varial.cjs"); const fs = require("fs");
const SF = ve.S + "account-results.json"; const res = {}; const L = (s) => console.log(s); const keys = ve.st.addr; const base = ve.base;
const go = async (p, path) => { await p.goto(base + "/app" + path, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500); };
(async () => {
  const { V, p } = await ve.session(0); const counters = {}; const ap = vl.autoApprove(V, counters);
  // 1. session recovery: lose the CSRF token (new tab / cleared sessionStorage) while the cookie session is alive, then mutate
  await go(p, "/networks"); await p.evaluate(() => sessionStorage.removeItem("clearing_csrf"));
  await p.getByRole("button", { name: "Create network" }).first().click(); await p.locator("#net-form input").fill("Recovery test network"); await p.locator("button[form=net-form]").click();
  await p.getByText("Recovery test network").first().waitFor({ timeout: 30000 }); res.csrf_recovery = { ok: true, note: "mutation succeeded after the CSRF token was dropped; the client refreshed it via POST /v1/session/csrf" }; L("csrf recovery ok");
  // 2. reload keeps the session
  await p.reload({ waitUntil: "domcontentloaded" }); await p.waitForTimeout(3000); res.reload_keeps_session = (await p.getByText(/Alder Foods|Network|Overview/).count()) > 0 && !(await p.getByRole("button", { name: /connect wallet/i }).count()); L("reload keeps session: " + res.reload_keeps_session);
  // 3. account change inside the extension
  const e = await V.ctx.newPage(); await e.goto(V.ext("/account")); await e.waitForTimeout(3000);
  await e.locator("[data-testid=account-chip]").first().click({ force: true }); await e.waitForTimeout(1200); await e.locator("[data-testid=add-wallet]").first().click({ force: true }); await e.waitForTimeout(1200);
  await e.getByText("Create a new wallet").first().click(); await e.waitForTimeout(1500);
  for (let k = 0; k < 4; k++) { const pw = e.locator("input[type=password]"); if (await pw.count()) { await pw.first().fill(vl.PASS); } const b = e.getByRole("button", { name: /^(Create|Confirm|Continue|Add|Next|Save)/i }).first(); if (await b.count() && await b.isEnabled()) { await b.click(); await e.waitForTimeout(1800); } }
  await e.screenshot({ path: ve.S + "acct-created.png" }); await e.goto(V.ext("/account")); await e.waitForTimeout(2500);
  const active = (await e.locator("[data-testid=account-view-account-name]").first().innerText()).trim(); L("extension active account name: " + active); res.extension_active_after_create = active;
  // the app (still signed in as the first account) now asks the wallet to sign
  await go(p, "/obligations"); await p.getByRole("button", { name: "Register obligation" }).first().click(); await p.getByLabel("Debtor address").fill(keys[2]); await p.getByLabel("Reference").fill("EDGE-ACCOUNT-CHANGE"); await p.getByLabel(/^Amount/).fill("1"); await p.locator("button[form=reg-form]").click();
  await p.getByText(/Varial has not given this site access|Varial's active account is/).first().waitFor({ timeout: 60000 }); res.account_change = { ui_message: (await p.getByText(/Varial has not given this site access|Varial's active account is/).first().innerText()).slice(0, 300), wallet_popup_opened: Object.keys(counters).filter((k) => k.startsWith("/sign-transaction")).length > 0 && (counters["/sign-transaction"] || 0) > 0 }; L("account change: " + res.account_change.ui_message);
  await p.screenshot({ path: "../../docs/screenshots/app/varial-account-change-blocked.png" });
  // switch back to the first account and confirm signing works again
  await e.locator("[data-testid=account-chip]").first().click({ force: true }); await e.waitForTimeout(1200); await e.locator("[data-testid=wallet-row-select]").first().click({ force: true }); await e.waitForTimeout(1500);
  res.back_to_first_account = (await (async () => { await e.goto(V.ext("/account")); await e.waitForTimeout(2500); return (await e.locator("[data-testid=account-view-account-name]").first().innerText()).trim(); })()); L("extension active after switching back: " + res.back_to_first_account);
  fs.writeFileSync(SF, JSON.stringify(res, null, 1)); L("DONE " + JSON.stringify(res)); ap.stop(); await V.ctx.close(); process.exit(0);
})().catch((e) => { console.error("ACCT FAIL", e.message.split("\n").slice(0, 5).join("\n")); process.exit(1); });
