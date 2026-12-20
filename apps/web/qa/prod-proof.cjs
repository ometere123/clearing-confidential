// Downloads a Standard-mode proof bundle through an explicitly configured CCC Testnet session. Not confidential-settlement evidence.
const ve = require("./varial-e2e.cjs"); const fs = require("fs");
const url = process.env.SETTLE_URL; const out = process.env.OUT || "../../evidence/testnet/standard-mode-proof-bundle.json";
if (!url) throw new Error("Set SETTLE_URL to a Clearing Confidential Standard-mode settlement route.");
if (/clearing-web\.vercel\.app|clearing-api\.delealufejoel\.workers\.dev/i.test(url)) throw new Error("Refusing to use Standard Clearing's hosted infrastructure.");
(async () => {
  const { V, p } = await ve.session(0);
  await p.goto(url, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(4500);
  const [dl] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "Download proof bundle" }).click()]);
  await dl.saveAs(out); console.log("downloaded", dl.suggestedFilename());
  await p.getByRole("button", { name: /Verify in this browser/ }).click(); await p.waitForTimeout(15000);
  const t = await p.locator("body").innerText(); const i = t.indexOf("Proof bundle"); console.log(t.slice(i, i + 900));
  await p.screenshot({ path: "../../docs/screenshots/prod-final/prod-11-proof-verified-1280.png", fullPage: true }); await V.ctx.close();
})().catch((e) => { console.error("FAIL", e.message.split("\n")[0]); process.exit(1); });
