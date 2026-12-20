// Browser regression for the API playground's mutation safety, against a CONTROLLED API: /v1 is served by a recording mock
// (authenticated session, CSRF token, delayed and failing responses). It is not live Testnet; the live-network playground call
// is covered by docs-ui.cjs and the hosted acceptance run.
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require("@playwright/test")); }
const { launchBrowser } = require("./browser.cjs");
const base = process.env.BASE || "http://localhost:3100";
const fail = []; const ok = (c, m) => { console.log(c ? "ok  " : "FAIL", m); if (!c) fail.push(m); };
const ADDR = "GBIEKELX4IRFBJJ3WQZCCV465AQY3TOXIFQGBWHXXH2ZRJBQW53IWTBI";
(async () => {
  const b = await launchBrowser(chromium); const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); const p = await ctx.newPage();
  await p.addInitScript(() => sessionStorage.setItem("clearing_csrf", "tok123"));
  const calls = []; let mode = "ok", delay = 0;
  await p.route("**/v1/**", async (route) => {
    const r = route.request(); const u = new URL(r.url());
    if (u.pathname === "/v1/session") return route.fulfill({ json: { authenticated: true, address: ADDR, orgs: [{ id: "org_a", name: "A", role: "owner" }] } });
    if (u.pathname === "/v1/config") return route.fulfill({ json: { network: "testnet", capabilities: {}, release: {} } });
    if (r.method() === "POST" && /\/snapshots$/.test(u.pathname)) {
      calls.push({ path: u.pathname, key: r.headers()["idempotency-key"], csrf: r.headers()["x-csrf-token"], body: r.postData() });
      if (mode === "abort") return route.abort("failed");
      if (delay) await new Promise((res) => setTimeout(res, delay));
      return route.fulfill({ status: 200, json: { snapshot_id: "snap_" + calls.length } });
    }
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "mock" } } });
  });
  await p.goto(base + "/developers/playground", { waitUntil: "networkidle" }); await p.waitForTimeout(800);
  await p.locator("select").first().selectOption("createSnapshot");
  const send = p.getByRole("button", { name: /^send/i }); const confirm = p.getByRole("checkbox"); const body = p.locator("textarea.pg-body");
  const setBody = async (t) => { await body.fill(t); };
  await p.getByLabel(/^org/).fill("org_a");
  await setBody('{\n  "obligation_ids": ["aa"],\n  "note": "North Wind"\n}');
  ok(await send.isDisabled(), "a state-changing request cannot be sent before confirmation");
  await confirm.check(); ok(await send.isEnabled(), "confirmation enables sending");
  await send.click(); await p.waitForFunction(() => /HTTP 200/.test(document.querySelector(".pg-out")?.textContent ?? ""));
  ok(calls.length === 1 && calls[0].csrf === "tok123", "first send carries the session CSRF token");
  const k1 = calls[0].key; ok(/^playground-/.test(k1 ?? ""), "an Idempotency-Key is sent");
  await send.click(); await p.waitForFunction(() => document.querySelectorAll(".pg-out .chip").length > 0); await p.waitForTimeout(400);
  ok(calls.length === 2 && calls[1].key === k1, "a genuine retry of the same request reuses the idempotency key");
  await setBody('{"note":"North Wind","obligation_ids":["aa"]}');
  ok(await send.isEnabled(), "re-formatting JSON (whitespace between tokens, key order) keeps the confirmation");
  await setBody('{"obligation_ids":["aa"],"note":"NorthWind"}');
  ok(await send.isDisabled(), "removing a space INSIDE a JSON string invalidates the confirmation");
  ok(await p.getByText(/confirmation no longer applies/i).count() > 0, "the user is told the confirmation no longer applies");
  ok(await p.getByText(/earlier version of the request/i).count() > 0, "the earlier response is marked stale");
  await confirm.check(); await send.click(); await p.waitForTimeout(600);
  ok(calls.length === 3 && calls[2].key !== k1, "a materially different request gets a NEW idempotency key");
  const k3 = calls[2].key;
  await setBody('{"obligation_ids":["aa"],"note":"NorthWind","amount":"1000000"}'); ok(await send.isDisabled(), "a changed financial value invalidates the confirmation");
  await confirm.check(); await send.click(); await p.waitForTimeout(600);
  const k4 = calls[3].key; ok(calls.length === 4 && k4 !== k3, "a changed financial value is a new operation with its own key");
  await p.getByRole("button", { name: /start a new operation/i }).click(); await send.click(); await p.waitForTimeout(600);
  ok(calls.length === 5 && calls[4].key !== k4, "'Start a new operation' generates a new key for the same request");
  await p.getByLabel(/^org/).fill("org_b"); ok(await send.isDisabled(), "a changed organisation invalidates the confirmation");
  await p.getByLabel(/^org/).fill("org_a"); ok(await send.isDisabled(), "restoring the old values does not silently revive a stale confirmation");
  // network interruption and recovery
  await confirm.check(); mode = "abort"; await send.click(); await p.waitForFunction(() => /Network error/.test(document.querySelector(".pg-out")?.textContent ?? ""));
  ok(true, "a network interruption is reported");
  const kAbort = calls[calls.length - 1].key; mode = "ok"; await send.click(); await p.waitForFunction(() => /HTTP 200/.test(document.querySelector(".pg-out")?.textContent ?? ""));
  ok(calls[calls.length - 1].key === kAbort, "after a network failure the retry reuses the same idempotency key (cannot apply twice)");
  // endpoint switch while a request is in flight
  delay = 2500; await send.click(); await p.waitForTimeout(300);
  await p.locator("select").first().selectOption("getConfig"); await p.waitForTimeout(300);
  ok(await p.getByRole("button", { name: /send request/i }).isEnabled(), "switching endpoint during an active request does not leave the button busy");
  await p.waitForTimeout(3000);
  ok(!/snap_/.test(await p.locator(".pg-out").innerText()), "the superseded response is not shown against the new endpoint");
  ok(!(await p.locator("input[type=checkbox]").count()), "the new (read-only) endpoint does not inherit the mutation confirmation");
  await b.close();
  if (fail.length) { console.error("PLAYGROUND MUTATION FAILURES:\n" + fail.join("\n")); process.exit(1); }
  console.log("PLAYGROUND MUTATION OK");
})().catch((e) => { console.error(e); process.exit(2); });
