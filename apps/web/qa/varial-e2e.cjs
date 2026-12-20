// Genuine-extension end-to-end run against the hosted app: three separate Chromium profiles, each with its own Varial extension
// instance and its own disposable Testnet account. PHASE selects the stage so a run can resume.
const v = require("./varial.cjs"); const fs = require("fs");
const S = (process.env.QA_STATE_DIR || require("os").tmpdir() + "/clearing-qa") + "/varial/"; const base = process.env.BASE || "http://localhost:3000";
const STATE = S + "real-state.json"; const st = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : { addr: [], org: [] };
const save = () => fs.writeFileSync(STATE, JSON.stringify(st));
const names = ["Alder Foods", "Birch Trading", "Cedar Logistics"]; const L = (s) => console.log(s);
const profile = (i) => S + (i === 0 ? "profile" : `profile${i}`);
async function session(i, shots = "qa/varial") {
  const V = await v.launch(profile(i), S + "ext", { width: 1280, height: 900 });
  const first = !fs.existsSync(profile(i) + "/Default") ;
  L(`  [${i}] extension loaded ${V.id}`); await v.onboard(V); L(`  [${i}] extension ready (testnet)`);
  await V.ctx.clearCookies(); const p = await V.ctx.newPage(); (globalThis.__pages ||= []).push(p); await p.goto(base + "/app", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(3000);
  const cb = p.getByRole("button", { name: /connect wallet/i });
  if (await cb.count()) { await cb.click(); const a = await v.approvePopup(V, ["Connect"]); const b = await v.approvePopup(V, ["Confirm", "Approve", "Sign"]); L(`  [${i}] connect:${a?.action} sign:${b?.action}`); }
  await p.waitForTimeout(4000);
  const inp = p.locator("input").first();
  if (await inp.count() && await p.getByText("Set up your organisation").count()) { await inp.fill(names[i]); await p.getByRole("button", { name: /create organisation/i }).click(); await p.getByText("Action required").waitFor({ timeout: 30000 }); L(`  [${i}] org ${names[i]} created`); }
  await p.getByText("Action required").waitFor({ timeout: 30000 });
  { await p.goto(base + "/app"); await p.waitForTimeout(3500); st.addr[i] = (await p.locator("body").innerText()).match(/G[A-Z2-7]{55}/)?.[0]; save(); }
  return { V, p };
}
module.exports = { session, st, save, L, base, S, names };
if (require.main === module) (async () => {
  const phase = process.env.PHASE || "fund";
  if (phase === "fund") for (let i = 0; i < 3; i++) {
    const { V, p } = await session(i); L(`[${i}] address ${st.addr[i]}`);
    await p.goto(base + "/app/wallet"); await p.waitForTimeout(3500);
    const fb = p.getByRole("button", { name: /Fund with Friendbot/i }); if (await fb.count() && await fb.isEnabled()) { await fb.click(); await p.getByText(/funded with Testnet XLM/i).waitFor({ timeout: 60000 }); L(`[${i}] friendbot ok`); }
    await p.goto(base + "/app/wallet"); await p.waitForTimeout(3500);
    const tl = p.getByRole("button", { name: /Add .*trustline|trustline/i }).first();
    if (await tl.count() && await tl.isEnabled()) { await tl.click(); const r = await v.approvePopup(V, ["Confirm", "Approve", "Sign"]); L(`[${i}] trustline signed in extension: ${r?.route.slice(0, 20)} ${r?.action}`); await p.getByText(/trustline added/i).waitFor({ timeout: 90000 }); }
    await p.goto(base + "/app/wallet"); await p.waitForTimeout(3500);
    const dx = p.getByRole("button", { name: /DEX|Buy/i }).first(); if (await dx.count()) { await dx.click(); await p.waitForTimeout(800); await p.getByLabel(/to receive/i).fill("200"); await p.getByRole("button", { name: "Get quote" }).click(); await p.getByText(/Ceiling signed/).waitFor({ timeout: 30000 }); await p.getByRole("button", { name: /^Sign: spend/ }).click(); const r = await v.approvePopup(V, ["Confirm", "Approve", "Sign"]); L(`[${i}] dex buy signed: ${r?.route.slice(0, 20)} ${r?.action}`); await p.waitForTimeout(8000); }
    await p.goto(base + "/app/wallet"); await p.waitForTimeout(4000); await p.screenshot({ path: `qa/varial-wallet-${i}.png` }); L(`[${i}] ` + (await p.locator(".ws-stat, [class*=stat]").allInnerTexts()).join(" / ").replace(/\n/g, " ").slice(0, 300));
    await V.ctx.close();
  }
  L("PHASE DONE " + phase);
})().catch(async (e) => { for (const [k, pg] of (globalThis.__pages || []).entries()) try { await pg.screenshot({ path: `qa/varial-fail-${k}.png` }); } catch {} console.error("FAIL", e.message.split("\n").slice(0, 6).join("\n")); process.exit(1); });
