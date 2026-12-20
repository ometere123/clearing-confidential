// Reads each org's obligations table after settlement (isolated Testnet test signer).
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const { Keypair } = require("@stellar/stellar-sdk"); const fs = require("fs"); const shim = require("./freighter-shim.cjs");
const keys = JSON.parse(fs.readFileSync("../../.keys/journey-wallets.json", "utf8")).map((s) => Keypair.fromSecret(s));
(async () => {
  const b = await chromium.launch(); const out = [];
  for (let i = 0; i < 3; i++) {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); const p = await ctx.newPage(); await shim.install(p, keys[i]);
    await p.goto("http://localhost:3000/app", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500); await p.getByRole("button", { name: /connect wallet/i }).click(); await p.getByText("Action required").waitFor({ timeout: 30000 });
    await p.goto("http://localhost:3000/app/obligations", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(4000);
    const rows = await p.locator("tbody tr").allInnerTexts(); out.push({ org: i, address: keys[i].publicKey(), rows: rows.map((r) => r.replace(/\s+/g, " ")) });
    if (i === 0) await p.screenshot({ path: "../../docs/screenshots/app/flagship-obligations-after.png" });
  }
  fs.writeFileSync((process.env.QA_STATE_DIR || require("os").tmpdir() + "/clearing-qa") + "/residual.json", JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1)); await b.close();
})().catch((e) => { console.error("FAIL", e.message.split("\n")[0]); process.exit(1); });
