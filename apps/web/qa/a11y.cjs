// Automated accessibility audit (axe-core, WCAG 2.0/2.1 A + AA incl. colour contrast) on every public page at a phone and a desktop width.
// Automated checks find only a subset of issues; this is necessary, not sufficient. Fails on any violation.
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const { launchBrowser } = require("./browser.cjs");
const axeSrc = require("fs").readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const base = process.env.BASE || "http://localhost:3100";
const pages = ["/", "/demo", "/lab", "/private", "/docs/private-rounds", "/proof/latest", "/developers", "/docs", "/docs/introduction", "/docs/optimization", "/developers/api/mathematics", "/developers/api/organizations", "/developers/contract", "/developers/sdk", "/developers/cli", "/developers/errors", "/developers/playground", "/developers/verify", "/app", "/app/confidential"];
(async () => {
  const b = await launchBrowser(chromium); const out = [];
  for (const w of [390, 1280]) {
    const ctx = await b.newContext({ viewport: { width: w, height: 900 } });
    for (const path of pages) {
      const p = await ctx.newPage(); await p.goto(base + path, { waitUntil: path === "/app" ? "domcontentloaded" : "networkidle" }); if (path === "/app") await p.waitForTimeout(2500); await p.waitForTimeout(600);
      await p.evaluate(axeSrc);
      const r = await p.evaluate(() => axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } }));
      for (const v of r.violations) out.push(`${w} ${path}: [${v.impact}] ${v.id} — ${v.help} (${v.nodes.length} nodes) e.g. ${v.nodes[0].target.join(" ")} ${v.nodes[0].failureSummary?.split("\n")[1] ?? ""}`);
      await p.close();
    }
    await ctx.close();
  }
  await b.close();
  if (out.length) { console.error("A11Y VIOLATIONS:\n" + out.join("\n")); process.exit(1); }
  console.log("A11Y OK: no axe WCAG A/AA violations on", pages.length, "pages x 2 widths");
})().catch((e) => { console.error(e); process.exit(1); });
