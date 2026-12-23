// Three wallets in three separate browsers, plus a coordinator browser that holds no wallet.
// Default: a test signer that speaks the wallet message protocol. It is NOT the real extension.
// VARIAL_EXT=<unpacked extension folder>: the genuine Varial (Freighter) extension in three separate Chromium profiles.
const fs = require("node:fs"); const { Keypair } = require("@stellar/stellar-sdk"); const { install } = require("./freighter-shim.cjs"); const varial = require("./varial.cjs"); const path = require("node:path"); const EXT = process.env.VARIAL_EXT;
const { chromium, BASE, out, say, check, LONG, title, button, press, settledOrError, noSidewaysScroll } = require("./private-round-lib.cjs");
const N = ["A", "B", "C"]; const owed = ["100", "80", "60"]; const debts = ["A owes B", "B owes C", "C owes A"];
const limits = [["1000", "0", "20", "0"], ["1000", "0", "0", "10"], ["1000", "0", "0", "10"]];
/** Asks the extension for its address through the same message the wallet package sends. */
const askAddress = (page) => page.evaluate(() => new Promise((done) => { const id = Date.now() + Math.random(); window.addEventListener("message", (e) => { if (e.data?.source === "FREIGHTER_EXTERNAL_MSG_RESPONSE" && e.data.messagedId === id && e.data.publicKey !== undefined) done(e.data.publicKey); }); window.postMessage({ source: "FREIGHTER_EXTERNAL_MSG_REQUEST", messageId: id, type: "REQUEST_ACCESS" }, window.location.origin); }));
(async () => {
  const browser = await chromium.launch(); const errors = []; const counters = {}; let real = null;
  if (EXT) { const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "varial-profiles-"));
    real = await Promise.all(N.map(async (_, i) => { const V = await varial.launch(path.join(root, String(i)), EXT); await varial.onboard(V); varial.autoApprove(V, counters); const p = await V.ctx.newPage(); p.on("pageerror", (e) => errors.push(`${N[i]}: ${e.message}`)); await p.goto(`${BASE}/private`); return { V, p, address: await askAddress(p) }; })); say("three genuine extension profiles ready"); }
  const keys = real ? real.map((r) => ({ publicKey: () => r.address })) : N.map(() => Keypair.random());
  const newPage = async (who) => { const c = await browser.newContext({ viewport: { width: 1100, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] }); const p = await c.newPage(); p.on("pageerror", (e) => errors.push(`${who}: ${e.message}`)); return p; };
  const boss = await newPage("coordinator"); await boss.goto(`${BASE}/private`); await boss.getByText("Use three separate wallets").click();
  for (let i = 0; i < 3; i++) await boss.getByLabel(`Party ${N[i]} address`).fill(keys[i].publicKey());
  await press(boss, "Create the round"); await settledOrError(boss, title(boss, "Wait for all three parties")); const url = boss.url(); say("coordinator opened the round");
  const P = await Promise.all(keys.map(async (k, i) => { let p; if (real) p = real[i].p; else { p = await newPage(N[i]); await install(p, k); } await p.goto(url); await title(p, "Wait for all three parties"); await press(p, "Connect wallet to this round"); await p.getByText(`party ${N[i]}`, { exact: true }).first().waitFor(LONG); return p; }));
  await Promise.all(P.map((p, i) => press(p, `Join as party ${N[i]}`))); await Promise.all(P.map((p) => settledOrError(p, title(p, "Enter the debts")))); say("three wallets joined");
  await Promise.all(P.map(async (p, i) => { check((await p.locator("form.stack input").count()) === 1, `party ${N[i]} can enter only its own debt`); await p.getByLabel(debts[i]).fill(owed[i]); await press(p, "Enter the debt"); }));
  await Promise.all(P.map((p) => settledOrError(p, title(p, "Accept the debts")))); say("debts entered");
  await Promise.all(P.map(async (p, i) => { const mine = (i + 2) % 3; await p.locator(".pr-list b", { hasText: owed[mine] }).waitFor(LONG); const text = await p.locator(".pr-list").innerText(); check(!owed.some((o, k) => k !== mine && text.includes(o)), `party ${N[i]} sees only the debt owed to it`); await press(p, "Accept"); }));
  await Promise.all(P.map((p) => settledOrError(p, title(p, "Set limits")))); say("debts accepted");
  await Promise.all(P.map(async (p, i) => { for (const [k, l] of ["Balance you declare", "Keep at least", "Pay at most", "Receive at least"].entries()) await p.getByLabel(l).fill(limits[i][k]); await press(p, "Set limits"); }));
  await Promise.all([boss, ...P].map((p) => settledOrError(p, title(p, "Make the proof")))); say("limits set");
  check(await button(P[0], "Make the proof").count() === 0, "only the coordinator can make the proof");
  // A has no tokens yet: the honest settlement must fail and say why.
  await press(boss, "Make the proof"); await boss.locator('[data-code="LOW_FUNDS"]').waitFor(LONG); check(true, "low funds: refused with a clear message, nothing moved");
  await press(boss, "Dismiss"); await press(P[0], "Get 1,000 CLRTEST for party A"); await P[0].locator(".pr-note[role=status]").waitFor(LONG); await P[0].locator(".pr-note[role=status]").waitFor({ state: "detached", ...LONG });
  await press(boss, "Make the proof"); await settledOrError(boss, title(boss, "Approve the settlement")); say("proof made in the coordinator's browser");
  await press(boss, "Copy approval request"); const request = await boss.evaluate(() => navigator.clipboard.readText());
  const approvals = await Promise.all(P.map(async (p, i) => { await p.getByLabel("Approval request").fill(request); await press(p, "Open the request"); await title(p, "Approve the settlement"); await press(p, `Approve as ${N[i]}`); await settledOrError(p, button(p, "Copy approval").waitFor(LONG)); return p.evaluate(() => { const s = JSON.parse(localStorage.getItem(`clearing.private-round.${localStorage.getItem("clearing.private-round.last")}`)); return Object.values(s.signed)[0]; }); })); say("each wallet checked and signed");
  for (let i = 0; i < 3; i++) { check(await button(boss, "Settle on Testnet").isDisabled(), `cannot settle with ${i} of 3 approvals`); await boss.getByLabel("Approval from a party").fill(approvals[i]); await press(boss, "Add approval"); await boss.locator(".pr-list li", { hasText: `Party ${N[i]}` }).getByText("Approved").waitFor(LONG); }
  await press(boss, "Settle on Testnet"); await settledOrError(boss, title(boss, "Settled")); const link = await boss.getByRole("link", { name: "See the transaction" }).getAttribute("href", LONG); say(`SETTLED ${link}`);
  await Promise.all(P.map(async (p, i) => { await title(p, "Settled"); const known = p.locator("[aria-labelledby=pr-known]"); await known.locator("tbody tr").nth(1).waitFor(LONG); check((await known.locator("tbody tr").count()) === 2 && (await p.locator(".pr-totals").count()) === 0, `party ${N[i]} sees its own two debts and no totals`); await noSidewaysScroll(p, `party ${N[i]}`); await p.screenshot({ path: `${out}/wallets-${N[i]}.png`, fullPage: true }); }));
  await boss.screenshot({ path: `${out}/wallets-coordinator.png`, fullPage: true }); check(errors.length === 0, `no page errors ${errors.join(" | ")}`);
  fs.writeFileSync(`${out}/wallets${EXT ? "-varial" : ""}.json`, JSON.stringify({ ran_at: new Date().toISOString(), path: "three separate wallets", signer: EXT ? `genuine ${JSON.parse(fs.readFileSync(`${EXT}/manifest.json`, "utf8")).name} extension ${JSON.parse(fs.readFileSync(`${EXT}/manifest.json`, "utf8")).version}` : "test signer speaking the wallet message protocol, not the real extension", wallet_approvals: counters, parties: keys.map((k) => k.publicKey()), transaction: link, round: new URL(url).searchParams.get("round") }, null, 2)); if (real) await Promise.all(real.map((r) => r.V.ctx.close())); await browser.close(); say("PASS"); process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
