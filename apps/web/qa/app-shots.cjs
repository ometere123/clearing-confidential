let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const { Keypair } = require("@stellar/stellar-sdk");
const shim = require("./freighter-shim.cjs");
const base = process.env.BASE || "http://localhost:3100";
const widths = (process.env.WIDTHS || "390,430,768,1024,1280,1440,1920").split(",").map(Number);
const out = process.env.OUT || "qa/app";
(async () => {
  const b = await chromium.launch(); const kp = Keypair.random();
  for (const w of widths) {
    const ctx = await b.newContext({ viewport: { width: w, height: 900 } });
    const p = await ctx.newPage(); await shim.install(p, kp);
    const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(base + "/app", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500);
    await p.screenshot({ path: `${out}-signin-${w}.png` });
    const btn = p.getByRole("button", { name: /connect wallet/i }).first();
    if (await btn.count()) { await btn.click(); await p.waitForTimeout(2500); }
    await p.screenshot({ path: `${out}-after-signin-${w}.png` });
    await p.locator("input").first().waitFor({timeout:15000}); await p.locator("input").first().fill("Northwind Logistics Ltd"); await p.getByRole("button", { name: /create organisation/i }).click(); await p.waitForTimeout(3000);
    for (const pg of ["", "/obligations", "/liquidity", "/networks", "/engine", "/settlements", "/inbox", "/reconciliation", "/team", "/wallet"]) {
      await p.goto(base + "/app" + pg, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (over > 1) console.log("OVERFLOW", w, pg, over);
      await p.screenshot({ path: `${out}-${pg.slice(1) || "overview"}-${w}.png` });
    }
    console.log(w, "errs", errs.slice(0, 3));
    await ctx.close();
  }
  await b.close();
})();
