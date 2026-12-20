// Genuine rendered screenshots for design review: node qa/shots.cjs <outdir> [base]
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const out = process.argv[2]; const base = process.argv[3] || process.env.BASE || "http://localhost:3100";
const pages = { home: "/", demo: "/demo", app: "/app", docs: "/docs/introduction", api: "/developers/api/mathematics", dev: "/developers" };
const widths = (process.env.WIDTHS || "360,390,768,1024,1280,1440,1920").split(",").map(Number);
(async () => {
  require("fs").mkdirSync(out, { recursive: true });
  const b = await chromium.launch();
  for (const w of widths) { const ctx = await b.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1 });
    for (const [k, p] of Object.entries(pages)) { const pg = await ctx.newPage(); await pg.goto(base + p, { waitUntil: "networkidle" }); await pg.waitForTimeout(400); await pg.screenshot({ path: `${out}/${k}-${w}.png` }); await pg.close(); }
    await ctx.close(); }
  await b.close(); console.log("shots", widths.length * Object.keys(pages).length);
})();
