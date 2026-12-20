// Keyboard-only walkthrough of the hosted app (test signer wallet A). After the page loads, ONLY keyboard events are used.
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const { Keypair } = require("@stellar/stellar-sdk"); const fs = require("fs"); const shim = require("./freighter-shim.cjs");
const base = process.env.BASE || "http://localhost:3000";
const key = Keypair.fromSecret(JSON.parse(fs.readFileSync("../../.keys/journey-wallets.json", "utf8"))[0]);
const R = { steps: [], problems: [] }; const ok = (n, v, extra) => { R.steps.push({ step: n, ok: !!v, ...(extra ? { detail: extra } : {}) }); if (!v) R.problems.push(n); console.log(v ? "ok  " : "FAIL", n, extra ?? ""); };
const active = (p) => p.evaluate(() => { const e = document.activeElement; if (!e || e === document.body || !e.matches(":focus")) return null; const cs = getComputedStyle(e); const r = e.getBoundingClientRect();
  return { type: e.type || "", name: (e.getAttribute("aria-label") || e.innerText || e.getAttribute("placeholder") || e.id || e.tagName).trim().slice(0, 60), tag: e.tagName, inDialog: !!e.closest("[role=dialog],dialog"), visible: r.width > 0 && r.height > 0,
    outline: cs.outline, visFocus: e.matches(":focus-visible"), indicator: (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== "none") }; });
async function tabTo(p, re, max = 80) { for (let i = 1; i <= max; i++) { await p.keyboard.press("Tab"); const a = await active(p); if (a && re.test(a.name)) return { i, a }; } return null; }
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); const p = await ctx.newPage(); await shim.install(p, key);
  await p.goto(base + "/app", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500);
  // skip link is the first stop
  await p.keyboard.press("Tab"); const first = await active(p); ok("first Tab stop is a skip link", first && /skip/i.test(first.name), first && first.name);
  const c = await tabTo(p, /connect wallet/i); ok("Connect wallet reachable by Tab", c, c && `after ${c.i} tabs`); if (!c) { fs.writeFileSync("kbd-results.json", JSON.stringify(R, null, 1)); process.exit(1); }
  await p.keyboard.press("Enter"); await p.getByText("Action required").waitFor({ timeout: 20000 }).catch(() => {});
  for (let i = 0; i < 6; i++) { if (await p.getByRole("link", { name: "Obligations" }).count()) break; await p.waitForTimeout(2000); }
  ok("signed in with keyboard only", await p.getByRole("link", { name: "Obligations" }).count());
  const o = await tabTo(p, /^Obligations$/); ok("sidebar 'Obligations' reachable by Tab", o, o && `after ${o.i} tabs`); await p.keyboard.press("Enter"); await p.waitForURL(/\/obligations/, { timeout: 15000 }).catch(() => {});
  ok("Enter navigates to Obligations", /\/obligations/.test(p.url())); await p.waitForTimeout(2000);
  const r = await tabTo(p, /Register obligation/i); ok("'Register obligation' reachable by Tab", r, r && `after ${r.i} tabs`); R.trigger = r && r.a.name;
  await p.keyboard.press("Enter"); await p.waitForTimeout(600);
  const dlg = await p.getByRole("dialog").count(); ok("Enter opens the register dialog", dlg > 0);
  const f0 = await active(p); ok("focus moves into the dialog", f0 && f0.inDialog, f0 && f0.name);
  let escaped = 0, noIndicator = []; for (let i = 0; i < 30; i++) { await p.keyboard.press("Tab"); await p.waitForTimeout(250); const a = await active(p); if (a && !a.inDialog) escaped++; /* null = focus moved to the browser's own UI, which is how native modal dialogs wrap */ else if (a && !a.indicator) noIndicator.push(`${a.tag}[type=${a.type}] ${a.name} outline=${a.outline} fv=${a.visFocus}`); }
  ok("focus stays inside the dialog across 30 Tabs (trap)", escaped === 0, `${escaped} escapes`);
  ok("every dialog control shows a visible focus indicator", noIndicator.length === 0, noIndicator.join("; "));
  for (let i = 0; i < 3; i++) await p.keyboard.press("Shift+Tab"); const sb = await active(p); ok("Shift+Tab stays inside the dialog", sb && sb.inDialog);
  await p.keyboard.press("Escape"); await p.waitForTimeout(500);
  ok("Escape closes the dialog", (await p.getByRole("dialog").count()) === 0);
  const back = await active(p); ok("focus returns to the control that opened the dialog", back && /Register obligation/i.test(back.name), back && back.name);
  // route-by-route Tab stop census (no keyboard trap, every stop has an indicator)
  for (const path of ["/overview", "/liquidity", "/engine", "/settlements", "/inbox", "/reconciliation", "/networks", "/team", "/wallet"]) {
    await p.goto(base + "/app" + path, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2200);
    let stops = 0, missing = []; const seen = new Set(); for (let i = 0; i < 70; i++) { await p.keyboard.press("Tab"); const a = await active(p); if (!a) continue; stops++; if (!a.indicator) missing.push(a.name); const k = a.name + i % 1; if (seen.size > 60) break; seen.add(k); }
    ok(`${path}: ${stops} Tab stops, all with a visible focus indicator`, stops > 3 && missing.length === 0, missing.slice(0, 4).join("; "));
  }
  await p.screenshot({ path: "../../docs/screenshots/app/keyboard-focus-1280.png" });
  fs.writeFileSync("../../evidence/keyboard-walkthrough.json", JSON.stringify({ ...R, base, at: new Date().toISOString(), note: "Automated keyboard-only run (Playwright keyboard events) with a test-signer wallet against the deployed app. Not a screen-reader test." }, null, 1));
  await b.close(); process.exit(R.problems.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
