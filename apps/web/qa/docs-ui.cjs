// Functional UI checks for /docs and /developers: search, deep links, single header, mobile nav, no horizontal overflow, copy, live playground call.
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const { launchBrowser } = require("./browser.cjs");
const base = process.env.BASE || "http://localhost:3100";
// Standalone Next rewrites are not a reliable proxy test from locked-down
// developer environments. Keep layout checks local, and test the real same-origin
// API path on the hosted app unless a preview URL is explicitly supplied.
const liveBase = process.env.LIVE_BASE || (base.startsWith("http://localhost") ? "http://localhost:3000" : base);
const fail = []; const ok = (c, m) => { if (!c) fail.push(m); };
(async () => {
  const b = await launchBrowser(chromium);
  // desktop
  let ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); await ctx.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  let p = await ctx.newPage();
  await p.goto(base + "/developers/api/mathematics#solve", { waitUntil: "networkidle" });
  ok(await p.locator("#solve").count() === 1, "deep link target #solve missing");
  ok((await p.locator(".ep-ex .tabs [role=tab]").count()) >= 4, "language tabs missing (cURL/TypeScript/JavaScript/Python)");
  await p.keyboard.press("/"); await p.waitForSelector("[role=dialog] input");
  await p.fill("[role=dialog] input", "frontier"); await p.waitForSelector("[role=option]");
  ok((await p.locator("[role=option]").count()) > 0, "search: no results for 'frontier'");
  await p.keyboard.press("Enter"); await p.waitForTimeout(800);
  ok(/frontier/i.test(p.url()) || (await p.locator("body").innerText()).toLowerCase().includes("frontier"), "search result did not navigate");
  await p.goto(base + "/developers/api/mathematics", { waitUntil: "networkidle" });
  await p.keyboard.press("Control+k"); await p.fill("[role=dialog] input", "BatchReceipt"); await p.waitForSelector("[role=option]"); await p.keyboard.press("Escape");
  ok(await p.locator("[role=dialog]").count() === 0, "Escape did not close search");
  ok((await p.locator("header").count()) === 1 && (await p.locator(".site-header").count()) === 0, "docs must render exactly one header and no global site header");
  ok((await p.locator("footer.footer").count()) === 0, "docs must not render the marketing footer");
  ok((await p.getByRole("button", { name: /dark|light/i }).count()) === 0, "docs must not carry a separate theme toggle");
  ok(await p.locator(".dx-crumbs").count() > 0, "breadcrumbs missing");
  // playground: real public call
  await p.goto(liveBase + "/developers/playground", { waitUntil: "networkidle" });
  await p.getByRole("button", { name: /^send request$/i }).click();
  await p.waitForFunction(() => { const o = document.querySelector(".pg-out"); return o && !/Waiting for the API/.test(o.textContent); }, null, { timeout: 20000 }).catch(() => fail.push("playground: no response panel"));
  const out = await p.locator(".pg-out").first().innerText().catch(() => "");
  ok(/200/.test(out) && /deployment|contract|network/i.test(out), "playground: expected a live 200 /v1/config response, got: " + out.slice(0, 120));
  await ctx.close();
  // mobile
  ctx = await b.newContext({ viewport: { width: 390, height: 800 } }); p = await ctx.newPage();
  for (const path of ["/docs", "/docs/optimization", "/developers", "/developers/api/organizations", "/developers/contract", "/developers/sdk"]) {
    await p.goto(base + path, { waitUntil: "networkidle" });
    const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(over <= 1, `${path}: horizontal overflow ${over}px at 390px`);
  }
  await p.goto(base + "/docs/optimization", { waitUntil: "networkidle" });
  ok(!(await p.locator("#dx-nav").isVisible()), "mobile nav should be collapsed");
  await p.getByRole("button", { name: /^contents$/i }).first().click(); ok(await p.locator("#dx-nav").isVisible(), "mobile nav drawer did not open");
  // overflow sweep at the seven review widths plus 1010 (1024 minus a classic 14px scrollbar, which CI exposed)
  for (const w of [360, 390, 768, 1010, 1024, 1280, 1440, 1920]) { const c = await b.newContext({ viewport: { width: w, height: 900 } }); const q = await c.newPage();
    for (const path of ["/docs", "/docs/introduction", "/developers", "/developers/api/mathematics", "/developers/sdk", "/developers/playground"]) { await q.goto(base + path, { waitUntil: "networkidle" }); const over = await q.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); ok(over <= 0, `${w} ${path}: horizontal overflow ${over}px`); }
    await c.close(); }
  await b.close();
  if (fail.length) { console.error("DOCS UI FAILURES:\n- " + fail.join("\n- ")); process.exit(1); }
  console.log("DOCS UI OK");
})().catch((e) => { console.error(e); process.exit(1); });
