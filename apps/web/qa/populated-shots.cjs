// Authenticated, populated screenshots of the hosted app (wallet 0 of the journey) at the seven required widths.
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const { Keypair } = require("@stellar/stellar-sdk"); const fs = require("fs"); const shim = require("./freighter-shim.cjs");
const base = process.env.BASE || "http://localhost:3000"; const out = process.env.OUT || "qa/pop";
const widths = (process.env.WIDTHS || "390,430,768,1024,1280,1440,1920").split(",").map(Number);
const settle = fs.readFileSync((process.env.QA_STATE_DIR || require("os").tmpdir() + "/clearing-qa") + "/settle-url.txt", "utf8").trim().replace("http://localhost:3000", "");
const kp = Keypair.fromSecret(JSON.parse(fs.readFileSync("../../.keys/journey-wallets.json", "utf8"))[0]);
(async () => {
  const b = await chromium.launch(); const bad = [];
  for (const w of widths) {
    const ctx = await b.newContext({ viewport: { width: w, height: 900 } }); const p = await ctx.newPage(); await shim.install(p, kp);
    await p.goto(base + "/app", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500); await p.getByRole("button", { name: /connect wallet/i }).click(); await p.getByText("Action required").waitFor({ timeout: 30000 });
    const pages = [["overview", "/app"], ["obligations", "/app/obligations"], ["liquidity", "/app/liquidity"], ["networks", "/app/networks"], ["engine", "/app/engine"], ["settlements", "/app/settlements"], ["settlement", settle], ["inbox", "/app/inbox"], ["reconciliation", "/app/reconciliation"], ["team", "/app/team"], ["wallet", "/app/wallet"]];
    for (const [n, path] of pages) {
      await p.goto(base + path, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(3500);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); if (over > 1) bad.push(`${w} ${n} overflow ${over}`);
      await p.screenshot({ path: `${out}-${n}-${w}.png`, fullPage: n === "settlement" });
    }
    // dialogs
    await p.goto(base + "/app/obligations", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(3000); await p.getByRole("button", { name: "Register obligation" }).first().click(); await p.waitForTimeout(500); await p.getByLabel("Debtor address").fill("GBAD"); await p.screenshot({ path: `${out}-dialog-register-${w}.png` });
    await ctx.close();
  }
  await b.close(); console.log(bad.length ? "OVERFLOW:\n" + bad.join("\n") : "no overflow");
})().catch((e) => { console.error(e.message.split("\n").slice(0, 4).join("\n")); process.exit(1); });
