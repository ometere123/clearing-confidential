// Shared by the private round browser tests. They settle real rounds on Stellar Testnet.
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const fs = require("node:fs"); const path = require("node:path");
const BASE = process.env.BASE || "http://localhost:3000";
const out = process.env.OUT || path.join(require("node:os").tmpdir(), "private-round-qa"); fs.mkdirSync(out, { recursive: true });
const started = Date.now(); const say = (m) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s  ${m}`);
const check = (ok, what) => { if (!ok) throw new Error(`CHECK FAILED: ${what}`); say(`ok  ${what}`); };
const LONG = { timeout: 90_000 };
const title = (page, text) => page.getByRole("heading", { level: 2, name: text }).waitFor(LONG);
const button = (page, name) => page.getByRole("button", { name, exact: true });
/** Clicks once the previous step has finished, and fails with the page's own error text. */
async function press(page, name) { await button(page, name).click(LONG); }
async function settledOrError(page, waitFor) {
  const error = page.locator('[role="alert"][data-code]'); const first = await Promise.race([waitFor.then(() => null), error.first().waitFor(LONG).then(() => error.first().innerText())]);
  if (first) throw new Error(`page said: ${first}`);
}
async function noSidewaysScroll(page, where) { const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); check(over <= 0, `no sideways scroll at ${page.viewportSize().width}px (${where})`); }
async function axe(page, where) {
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  const bad = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`));
  check(bad.length === 0, `accessibility check (${where}) ${bad.join(" | ")}`);
}
module.exports = { chromium, BASE, out, say, check, LONG, title, button, press, settledOrError, noSidewaysScroll, axe };
