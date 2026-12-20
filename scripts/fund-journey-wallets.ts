// Generates three disposable Testnet wallets (secrets only in gitignored .keys/), funds them with Friendbot,
// adds a Circle USDC trustline and buys Testnet USDC on the Stellar Testnet DEX (strict-receive path payment).
import { Keypair, Horizon, TransactionBuilder, Operation, Asset, Networks, BASE_FEE } from "@stellar/stellar-sdk";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
const H = new Horizon.Server("https://horizon-testnet.stellar.org");
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const FILE = ".keys/journey-wallets.json";
async function main() {
  mkdirSync(".keys", { recursive: true, mode: 0o700 });
  const secrets: string[] = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : [0, 1, 2].map(() => Keypair.random().secret());
  if (!existsSync(FILE)) writeFileSync(FILE, JSON.stringify(secrets), { mode: 0o600 });
  for (const s of secrets) {
    const kp = Keypair.fromSecret(s); const pk = kp.publicKey();
    let acct;
    try { acct = await H.loadAccount(pk); } catch { const r = await fetch(`https://friendbot.stellar.org/?addr=${pk}`); if (!r.ok) throw new Error("friendbot " + r.status); acct = await H.loadAccount(pk); }
    const has = acct.balances.find((b: any) => b.asset_code === "USDC" && b.asset_issuer === USDC.issuer);
    if (!has) { const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).addOperation(Operation.changeTrust({ asset: USDC })).setTimeout(60).build(); tx.sign(kp); await H.submitTransaction(tx); acct = await H.loadAccount(pk); }
    const bal = Number((acct.balances.find((b: any) => b.asset_code === "USDC") as any)?.balance ?? 0);
    if (bal < 100) {
      const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: "400", destination: pk, destAsset: USDC, destAmount: "200" })).setTimeout(60).build(); tx.sign(kp);
      const r = await H.submitTransaction(tx); console.log(pk, "bought 200 USDC, tx", r.hash);
    }
    const a2 = await H.loadAccount(pk); console.log(pk, a2.balances.map((b: any) => `${b.asset_code ?? "XLM"}=${b.balance}`).join(" "));
  }
}
main().catch((e) => { console.error(e?.response?.data?.extras?.result_codes ?? e.message); process.exit(1); });
