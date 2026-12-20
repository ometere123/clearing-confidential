// Cancels one of two identical open receivables of org B (the creditor), using the isolated Testnet test signer.
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const { Keypair } = require("@stellar/stellar-sdk"); const fs = require("fs"); const shim = require("./freighter-shim.cjs");
const keys = JSON.parse(fs.readFileSync("../../.keys/journey-wallets.json", "utf8")).map((s) => Keypair.fromSecret(s));
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); const p = await ctx.newPage(); await shim.install(p, keys[1]);
  await p.goto("http://localhost:3000/app", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500); await p.getByRole("button", { name: /connect wallet/i }).click(); await p.getByText("Action required").waitFor({ timeout: 30000 });
  await p.goto("http://localhost:3000/app/obligations", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(3500);
  const rows = p.getByRole("row", { name: new RegExp(keys[0].publicKey().slice(0, 5) + ".*(Awaiting|Proposed)") });
  console.log("candidate rows", await rows.count());
  await rows.first().getByRole("button", { name: "Open", exact: true }).click(); await p.waitForTimeout(2000);
  console.log((await p.getByRole("button").allInnerTexts()).join(" | "));
  await p.getByRole("button", { name: /^Cancel registration/ }).first().click(); await p.waitForTimeout(45000); console.log((await p.locator("body").innerText()).match(/Cancel[^\n]*|Transaction[^\n]*|rejected[^\n]*|failed[^\n]*/gi)?.slice(0,6));
  console.log((await p.getByRole("button").allInnerTexts()).join(" | "));
  await p.screenshot({ path: "qa/cancel-stale.png" });
  await b.close();
})().catch((e) => { console.error("FAIL", e.message.split("\n")[0]); process.exit(1); });
