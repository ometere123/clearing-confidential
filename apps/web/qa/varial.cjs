// Drives the REAL Varial (formerly Freighter) browser extension in a dedicated Chromium profile with disposable Testnet accounts.
// The extension package is downloaded from the Chrome Web Store id published on docs.varialwallet.com and checked against the
// maintained source (github.com/stellar/freighter extension/package.json version) by scripts/fetch-varial.sh. Nothing here is loaded into the app.
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const PASS = "Testnet-only-pass-1!";
async function launch(profile, extDir, viewport = { width: 1280, height: 900 }) {
  const ctx = await chromium.launchPersistentContext(profile, { headless: false, args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, "--headless=new"], viewport, ...(process.env.REC_DIR ? { recordVideo: { dir: process.env.REC_DIR + "/" + profile.split("/").pop(), size: viewport } } : {}) });
  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker", { timeout: 30000 }));
  const id = sw.url().split("/")[2];
  const popups = []; ctx.on("page", (pg) => { if (pg.url().startsWith("chrome-extension://") || pg.url() === "about:blank") popups.push(pg); });
  return { ctx, id, popups, ext: (h) => `chrome-extension://${id}/index.html#${h}` };
}
async function onboard(v) {
  const p = await v.ctx.newPage(); await p.goto(v.ext("/account")); await p.waitForTimeout(2500);
  // An existing wallet shows the unlock screen or the account view; only a pristine profile is onboarded (never overwrite an account).
  const existing = (await p.getByRole("button", { name: "Unlock" }).count()) || (await p.getByText(/Account 1|Add at least 2 XLM|Tokens/).count());
  if (!existing) { await p.goto(v.ext("/welcome")); await p.waitForTimeout(2500); }
  if (!existing && await p.getByText("Create new wallet").count()) {
    await p.getByText("Create new wallet").click(); await p.waitForTimeout(1200);
    const ins = p.locator("input"); await ins.nth(0).fill(PASS); await ins.nth(1).fill(PASS);
    await p.locator("input[type=checkbox], label:has-text('Terms')").first().click({ force: true }); await p.getByRole("button", { name: "Confirm" }).click(); await p.waitForTimeout(2500);
    await p.getByRole("button", { name: "Do this later" }).click(); await p.waitForTimeout(2500);
  }
  await unlock(v, p); await setTestnet(v, p); await p.close();
}
async function unlock(v, p) {
  await p.goto(v.ext("/account")); await p.waitForTimeout(2500);
  if (await p.getByRole("button", { name: "Unlock" }).count()) { await p.locator("input").first().fill(PASS); await p.getByRole("button", { name: "Unlock" }).click(); await p.waitForTimeout(3000); }
}
async function setTestnet(v, p) {
  await p.goto(v.ext("/manage-network/network-settings")); await p.waitForTimeout(1500);
  await p.locator("[data-testid=network-settings-select]").first().selectOption("Test Net"); await p.waitForTimeout(1000);
}
// Resolve the next extension popup window (connection / signing approval) and click the named action.
async function approvePopup(v, labels, { timeout = 30000 } = {}) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    for (const pg of v.ctx.pages()) {
      if (!pg.url().startsWith(`chrome-extension://${v.id}/`) || pg.url().includes("#/account") && !pg.url().includes("grant")) continue;
      const route = pg.url().split("#")[1] ?? "";
      if (/^\/(grant-access|sign-transaction|sign-message|sign-auth-entry|add-token)/.test(route)) {
        await pg.waitForTimeout(800);
        if (labels === "reject") { const b = pg.getByRole("button", { name: /^(cancel|reject)/i }); if (await b.count()) { await b.first().click(); return { route, action: "reject", page: pg }; } }
        const re = Array.isArray(labels) ? new RegExp("^(" + labels.join("|") + ")", "i") : /^(connect|confirm|approve|sign)/i;
        const b = pg.getByRole("button", { name: re }); if (await b.count()) { const txt = await b.first().innerText(); const w0 = Date.now(); while (!(await b.first().isEnabled()) && Date.now() - w0 < 60000) await pg.waitForTimeout(500); if (!(await b.first().isEnabled())) { await pg.screenshot({ path: "qa/varial-popup-disabled.png" }); console.log("POPUP TEXT", (await pg.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 700)); } await b.first().click({ timeout: 5000 }); return { route, action: txt, page: pg }; }
        return { route, action: null, page: pg };
      }
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}
// Background approver for the REAL extension's signing popups. Counts each approval per route so the run can report exactly what the wallet signed.
function autoApprove(V, counters, mode = "approve") {
  let stop = false; const done = new WeakSet();
  (async () => { while (!stop) {
    for (const pg of V.ctx.pages()) {
      if (done.has(pg) || !pg.url().startsWith(`chrome-extension://${V.id}/`)) continue;
      const route = (pg.url().split("#")[1] ?? "").split("?")[0];
      if (!/^\/(sign-transaction|sign-auth-entry|sign-message|grant-access)/.test(route)) continue;
      done.add(pg);
      try {
        await pg.waitForTimeout(700);
        if (mode === "reject") { await pg.getByRole("button", { name: /^(cancel|reject)/i }).first().click({ timeout: 8000 }); counters[route + ":reject"] = (counters[route + ":reject"] || 0) + 1; continue; }
        const b = pg.getByRole("button", { name: /^(connect|confirm|approve|sign)/i }).first(); const w0 = Date.now();
        while (!(await b.isEnabled()) && Date.now() - w0 < 60000) await pg.waitForTimeout(400);
        await b.click({ timeout: 8000 }); counters[route] = (counters[route] || 0) + 1;
      } catch (e) { counters["error:" + route] = (counters["error:" + route] || 0) + 1; }
    }
    await new Promise((r) => setTimeout(r, 400));
  } })();
  return { stop: () => { stop = true; }, setMode: (m) => { mode = m; } };
}
module.exports = { autoApprove, launch, onboard, unlock, setTestnet, approvePopup, PASS };
