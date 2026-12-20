// Downloads an explicitly selected CCC Standard-mode proof bundle. It does not assert confidential settlement.
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const { Keypair } = require("@stellar/stellar-sdk"); const fs = require("fs"); const shim = require("./freighter-shim.cjs");
const keys = JSON.parse(fs.readFileSync("../../.keys/journey-wallets.json", "utf8")).map((s) => Keypair.fromSecret(s));
const URL_ = process.env.SETTLE_URL;
if (!URL_) throw new Error("Set SETTLE_URL to a Clearing Confidential Standard-mode settlement route from your own Testnet workspace.");
if (/clearing-web\.vercel\.app|clearing-api\.delealufejoel\.workers\.dev/i.test(URL_)) throw new Error("Refusing to use Standard Clearing's hosted infrastructure.");
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }); const p = await ctx.newPage(); await shim.install(p, keys[0]);
  const base = process.env.BASE || "http://localhost:3000";
  await p.goto(base + "/app", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500); await p.getByRole("button", { name: /connect wallet/i }).click(); await p.getByText("Action required").waitFor({ timeout: 30000 });
  await p.goto(URL_, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(4000);
  const [dl] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "Download proof bundle" }).click()]);
  await dl.saveAs("../../evidence/testnet/standard-mode-proof-bundle.json"); console.log("downloaded", dl.suggestedFilename());
  await p.getByRole("button", { name: /Verify in this browser/ }).click(); await p.waitForTimeout(15000);
  const t = await p.locator("body").innerText(); const i = t.indexOf("Proof bundle"); console.log(t.slice(i, i + 900));
  await p.screenshot({ path: "../../docs/screenshots/app/standard-mode-proof-verified.png", fullPage: true }); await b.close();
})().catch((e) => { console.error("FAIL", e.message.split("\n")[0]); process.exit(1); });
