// Captures genuine screenshots, a walkthrough video and a thumbnail from the RUNNING app. BASE=https://… node scripts/media.cjs
const { chromium } = require("playwright");
const fs = require("fs"); const path = require("path");
const BASE = process.env.BASE || "http://localhost:3000";
const OUT = path.join(__dirname, "..", "docs", "media"); fs.mkdirSync(OUT, { recursive: true });
const pages = [["home", "/"], ["demo", "/demo"], ["lab-baselines", "/lab"], ["proof", "/proof/latest"], ["developers", "/developers"], ["docs", "/docs"]];
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, recordVideo: { dir: OUT, size: { width: 1280, height: 800 } } });
  const p = await ctx.newPage();
  for (const [name, url] of pages) {
    await p.goto(BASE + url, { waitUntil: "networkidle" }); await p.waitForTimeout(1500);
    await p.screenshot({ path: path.join(OUT, `${name}.png`) });
    await p.evaluate(() => window.scrollTo({ top: 600, behavior: "smooth" })); await p.waitForTimeout(1500);
    await p.evaluate(() => window.scrollTo({ top: 0 })); await p.waitForTimeout(500);
  }
  // lab tabs
  await p.goto(BASE + "/lab", { waitUntil: "networkidle" });
  for (const t of ["Spend-cap frontier", "Certificate checker"]) { await p.getByRole("tab", { name: t }).click().catch(() => p.getByText(t).first().click()); await p.waitForTimeout(2500); await p.screenshot({ path: path.join(OUT, `lab-${t.split(" ")[0].toLowerCase()}.png`) }); }
  // mobile
  const m = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); const mp = await m.newPage();
  await mp.goto(BASE + "/demo", { waitUntil: "networkidle" }); await mp.waitForTimeout(1500); await mp.screenshot({ path: path.join(OUT, "demo-mobile.png") });
  // thumbnail 1200x630 from the home hero
  const t = await b.newContext({ viewport: { width: 1200, height: 630 } }); const tp = await t.newPage();
  await tp.goto(BASE + "/", { waitUntil: "networkidle" }); await tp.waitForTimeout(1500); await tp.screenshot({ path: path.join(OUT, "thumbnail.png") });
  const vid = p.video(); await ctx.close(); const vp = await vid.path(); fs.renameSync(vp, path.join(OUT, "walkthrough.webm"));
  await b.close(); console.log("media written to", OUT);
})();
