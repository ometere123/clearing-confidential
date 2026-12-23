// Error states a person can meet: expired round, wrong link, and proving files that do not match the contract.
const fs = require("node:fs"); const { Keypair } = require("@stellar/stellar-sdk"); const { chromium, BASE, say, check, LONG, title, button, press, settledOrError, axe } = require("./private-round-lib.cjs");
const code = (page, c) => page.locator(`[data-code=${c}]`).first().waitFor(LONG);
async function expired(browser) {
  const { Chain } = await import("../features/private-round/lib/chain.ts"); const { PrivateRound } = await import("../features/private-round/lib/round.ts"); const core = await import("@clearing-confidential/privacy-core/private-round");
  const d = JSON.parse(fs.readFileSync(`${__dirname}/../features/private-round/deployment.json`, "utf8")); const chain = new Chain(); const relay = Keypair.random(); await chain.fund(relay.publicKey());
  const r = new PrivateRound(chain, d, PrivateRound.newId()); await r.open(relay, core.createEncryptionKey().public, d.testToken, [0, 1, 2].map(() => Keypair.random().publicKey()), (await chain.ledger()) + 4);
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); await page.goto(`${BASE}/private?round=${r.roundId}`); await page.getByText("This round has expired.").waitFor(LONG); check(await button(page, "Connect wallet to this round").count() === 0, "an expired round says so and offers no action"); await axe(page, "expired");
}
async function missing(browser) { const page = await (await browser.newContext()).newPage(); await page.goto(`${BASE}/private?round=${"ab".repeat(32)}`); await code(page, "ROUND_MISSING"); check(true, "a wrong link says the round is not on Testnet"); }
async function tampered(browser) {
  const context = await browser.newContext(); const page = await context.newPage(); await context.route("**/private-round/proving_key.zkey", (r) => r.fulfill({ body: Buffer.from("not the key") }));
  await page.goto(`${BASE}/private`); await press(page, "Start with throwaway keys"); for (const [h, b] of [["Enter the debts", "Enter the debts"], ["Accept the debts", "Accept all 3"], ["Set limits", "Set limits"], ["Make the proof", "Make the proof"]]) { await settledOrError(page, title(page, h)); await press(page, b); }
  await page.getByText("does not match the deployed contract").waitFor(LONG); check(true, "a swapped proving key stops the round before a proof is made");
}
(async () => { const browser = await chromium.launch(); await Promise.all([expired, missing, tampered].map((f) => f(browser))); await browser.close(); say("PASS"); })().catch((e) => { console.error(e.message); process.exit(1); });
