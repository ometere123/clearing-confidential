// Genuine-extension CSV recovery: first row signed, second row declined in the wallet (import stops), page reloaded (draft restored), Resume registers the rest
// without re-signing the first. Also exports the ledger as CSV and records the invoice history and reconciliation views.
const ve = require("./varial-e2e.cjs"); const vl = require("./varial.cjs"); const fs = require("fs");
const keys = ve.st.addr; const base = ve.base; const L = (s) => console.log(s); const res = {}; const counters = {};
const go = async (p, path) => { await p.goto(base + "/app" + path, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(2500); };
(async () => {
  const { V, p } = await ve.session(0); const ap = vl.autoApprove(V, counters);
  const tag = "CSV" + Date.now().toString(36).slice(-4).toUpperCase();
  const csv = ["ref,debtor,creditor,amount", `${tag}-1,${keys[2]},${keys[0]},10000000`, `${tag}-2,${keys[2]},${keys[0]},20000000`, `${tag}-3,${keys[2]},${keys[0]},30000000`].join("\n");
  await go(p, "/obligations"); await p.getByRole("button", { name: "Import CSV" }).click(); await p.locator("textarea").fill(csv); await p.getByRole("button", { name: "Validate" }).click();
  await p.getByText(/All 3 rows are valid/).waitFor({ timeout: 15000 });
  await p.getByRole("dialog").getByRole("button", { name: /^Register/ }).click();
  // first row signs; as soon as it is registered, switch the wallet to decline the next signature
  const rowOf = (n) => p.locator("tr", { hasText: `${tag}-${n}` });
  for (let k = 0; k < 90 && !(await rowOf(1).getByText(/registered/i).count()); k++) await p.waitForTimeout(1000);
  ap.setMode("reject"); await p.getByText(/The import stopped on a failed row/).waitFor({ timeout: 120000 });
  res.stopped_after_decline = { row1: (await rowOf(1).innerText()).replace(/\s+/g, " "), row2: (await rowOf(2).innerText()).replace(/\s+/g, " "), row3: (await rowOf(3).innerText()).replace(/\s+/g, " "), popup_approved: counters["/sign-transaction"] || 0, popup_rejected: counters["/sign-transaction:reject"] || 0 };
  L("stopped: " + JSON.stringify(res.stopped_after_decline)); await p.screenshot({ path: "../../docs/screenshots/app/csv-import-stopped.png" });
  // the browser draft survives a reload; Resume continues without re-signing row 1
  ap.setMode("approve"); await p.reload({ waitUntil: "domcontentloaded" }); await p.waitForTimeout(3000); await p.getByRole("button", { name: "Import CSV" }).click(); await p.waitForTimeout(1500);
  res.draft_restored = (await p.locator("textarea").inputValue()).includes(`${tag}-1`); L("draft restored: " + res.draft_restored);
  const before = counters["/sign-transaction"] || 0; await p.getByRole("dialog").getByRole("button", { name: /^Resume/ }).click();
  for (let k = 0; k < 150 && !((await rowOf(2).getByText(/registered/i).count()) && (await rowOf(3).getByText(/registered/i).count())); k++) await p.waitForTimeout(1000);
  res.resume = { row1: (await rowOf(1).innerText()).replace(/\s+/g, " "), row2: (await rowOf(2).innerText()).replace(/\s+/g, " "), row3: (await rowOf(3).innerText()).replace(/\s+/g, " "), additional_signatures: (counters["/sign-transaction"] || 0) - before }; L("resume: " + JSON.stringify(res.resume));
  await p.screenshot({ path: "../../docs/screenshots/app/csv-import-resumed.png" });
  // export
  await p.keyboard.press("Escape"); await go(p, "/obligations"); const [dl] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "Export CSV" }).click()]);
  await dl.saveAs((process.env.QA_STATE_DIR || require("os").tmpdir() + "/clearing-qa") + "/export.csv"); const exp = fs.readFileSync((process.env.QA_STATE_DIR || require("os").tmpdir() + "/clearing-qa") + "/export.csv", "utf8"); res.export = { file: dl.suggestedFilename(), header: exp.split("\n")[0], rows: exp.trim().split("\n").length - 1, includes_csv_rows: [1, 2, 3].every((n) => exp.includes(`${tag}-${n}`)) || null }; L("export: " + JSON.stringify(res.export));
  // history + reconciliation
  await go(p, "/obligations"); await p.getByRole("row").filter({ hasText: "Settled" }).first().getByRole("button", { name: "Open", exact: true }).click(); await p.waitForTimeout(2500); const t = await p.locator("body").innerText(); res.history_dialog = t.slice(t.indexOf("History"), t.indexOf("History") + 400).replace(/\s+/g, " "); await p.screenshot({ path: "../../docs/screenshots/app/invoice-history.png" }); L("history: " + res.history_dialog);
  await p.keyboard.press("Escape"); await go(p, "/reconciliation"); await p.waitForTimeout(2000); res.reconciliation = (await p.locator("main, body").first().innerText()).replace(/\s+/g, " ").slice(0, 600); await p.screenshot({ path: "../../docs/screenshots/app/reconciliation.png" }); L("reconciliation: " + res.reconciliation);
  fs.writeFileSync(ve.S + "csv-results.json", JSON.stringify({ tag, ...res }, null, 1)); L("DONE"); ap.stop(); await V.ctx.close(); process.exit(0);
})().catch(async (e) => { console.error("CSV FAIL", e.message.split("\n").slice(0, 5).join("\n")); process.exit(1); });
