// Step 1: sign in as wallet A (test signer), export the obligations CSV through the real UI and save it. Verified by scripts/verify-export.ts.
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const { Keypair } = require("@stellar/stellar-sdk"); const fs = require("fs"); const shim = require("./freighter-shim.cjs");
const base = process.env.BASE || "http://localhost:3000"; const out = process.argv[2];
(async () => {
  const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })).newPage();
  const key = Keypair.fromSecret(JSON.parse(fs.readFileSync("../../.keys/journey-wallets.json", "utf8"))[0]); await shim.install(p, key);
  await p.goto(base + "/app", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500); await p.getByRole("button", { name: /connect wallet/i }).click();
  await p.getByRole("link", { name: "Obligations" }).waitFor({ timeout: 30000 }); await p.goto(base + "/app/obligations", { waitUntil: "domcontentloaded" });
  await p.locator("tbody tr").first().waitFor({ timeout: 30000 }); await p.waitForTimeout(1500);
  const [d] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "Export CSV" }).click()]);
  await d.saveAs(out); fs.writeFileSync(out + ".meta.json", JSON.stringify({ filename: d.suggestedFilename(), party: key.publicKey(), ui_rows: await p.locator("tbody tr").count() }));
  await b.close(); console.log("saved", d.suggestedFilename());
})().catch((e) => { console.error(e); process.exit(1); });
