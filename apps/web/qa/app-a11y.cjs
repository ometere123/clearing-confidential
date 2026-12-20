// axe (WCAG 2.0/2.1 A+AA, incl. contrast) on the authenticated business app, populated state. Necessary, not sufficient.
const { chromium } = require("playwright"); const { Keypair } = require("@stellar/stellar-sdk"); const shim = require("./freighter-shim.cjs"); const fs = require("fs");
const axeSrc = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8"); const base = process.env.BASE || "http://localhost:3000";
const kp = Keypair.fromSecret(JSON.parse(fs.readFileSync("../../.keys/journey-wallets.json", "utf8"))[0]);
const settle = fs.readFileSync((process.env.QA_STATE_DIR || require("os").tmpdir() + "/clearing-qa") + "/settle-url.txt", "utf8").trim().replace("http://localhost:3000", "");
(async () => {
  const b = await chromium.launch(); const out = [];
  for (const w of [390, 1280]) {
    const p = await (await b.newContext({ viewport: { width: w, height: 900 } })).newPage(); await shim.install(p, kp);
    await p.goto(base + "/app", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500); await p.getByRole("button", { name: /connect wallet/i }).click(); await p.getByText("Action required").waitFor({ timeout: 30000 });
    for (const path of ["/app", "/app/obligations", "/app/liquidity", "/app/networks", "/app/engine", "/app/settlements", settle, "/app/inbox", "/app/reconciliation", "/app/team", "/app/wallet"]) {
      await p.goto(base + path, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(3500); await p.evaluate(axeSrc);
      const r = await p.evaluate(() => axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } }));
      for (const v of r.violations) out.push(`${w} ${path.slice(0, 30)}: [${v.impact}] ${v.id} (${v.nodes.length}) e.g. ${v.nodes[0].target.join(" ")} ${v.nodes[0].failureSummary?.split("\n")[1] ?? ""}`);
    }
  }
  await b.close(); if (out.length) { console.error("APP A11Y VIOLATIONS:\n" + out.join("\n")); process.exit(1); } console.log("APP A11Y OK");
})();
