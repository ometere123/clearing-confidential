"use client";
// Testnet funding helpers for a user's own wallet: Friendbot (XLM), a USDC trustline, and an OPTIONAL, explicitly confirmed Testnet-DEX
// purchase with a hard maximum XLM input. Nothing here touches mainnet; transactions are signed by the user's wallet.
import { Asset, Horizon, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { signTransaction } from "@stellar/varial-sdk";
import { WalletError, walletPassphrase, assertActiveAccount } from "./wallet";

export const HORIZON = "https://horizon-testnet.stellar.org";
export const FRIENDBOT = "https://friendbot.stellar.org";
export const CIRCLE_FAUCET = "https://faucet.circle.com";
const h = () => new Horizon.Server(HORIZON);

export interface Balances { exists: boolean; xlm: string | null; asset: string | null; hasTrustline: boolean }
export async function loadBalances(address: string, code: string, issuer: string | null): Promise<Balances> {
  try {
    const a = await h().loadAccount(address);
    const xlm = a.balances.find((b: any) => b.asset_type === "native")?.balance ?? null;
    const line: any = issuer ? a.balances.find((b: any) => b.asset_code === code && b.asset_issuer === issuer) : undefined;
    return { exists: true, xlm, asset: line?.balance ?? null, hasTrustline: !!line };
  } catch (e: any) { if (e?.response?.status === 404) return { exists: false, xlm: null, asset: null, hasTrustline: false }; throw e; }
}
export async function friendbot(address: string): Promise<void> {
  const r = await fetch(`${FRIENDBOT}?addr=${encodeURIComponent(address)}`);
  if (!r.ok && r.status !== 400) throw new Error(`Friendbot responded ${r.status}. It is rate limited; wait a minute and retry, or use another funded Testnet account.`);
  if (r.status === 400) { const t = await r.text(); if (!/already funded|createAccountAlreadyExist/i.test(t)) throw new Error("Friendbot refused this address."); }
}
async function signSend(address: string, build: (acct: Horizon.AccountResponse) => TransactionBuilder): Promise<string> {
  if ((await walletPassphrase()) !== Networks.TESTNET) throw new WalletError("WRONG_NETWORK", "Your wallet is not on Stellar Testnet. Nothing was signed.");
  const acct = await h().loadAccount(address);
  const tx = build(acct).setTimeout(120).build();
  await assertActiveAccount(address);
  const r = await signTransaction(tx.toXDR(), { networkPassphrase: Networks.TESTNET, address });
  if (r.error || !r.signedTxXdr) throw new WalletError("REFUSED", "The transaction was declined in your wallet.");
  const res = await h().submitTransaction(TransactionBuilder.fromXDR(r.signedTxXdr, Networks.TESTNET) as any);
  return res.hash;
}
export const addTrustline = (address: string, code: string, issuer: string) =>
  signSend(address, (a) => new TransactionBuilder(a, { fee: "100000", networkPassphrase: Networks.TESTNET }).addOperation(Operation.changeTrust({ asset: new Asset(code, issuer) })));

export interface DexQuote { destAmount: string; sendMax: string; path: string[]; sourceAmount: string }
/** Read-only quote from Horizon's pathfinder: how much XLM would be needed to receive `destAmount` of the asset right now. */
export async function quoteDex(code: string, issuer: string, destAmount: string): Promise<DexQuote | null> {
  const r = await h().strictReceivePaths([Asset.native()], new Asset(code, issuer), destAmount).call();
  const best = r.records.sort((a: any, b: any) => Number(a.source_amount) - Number(b.source_amount))[0] as any;
  if (!best) return null;
  return { destAmount, sourceAmount: best.source_amount, sendMax: (Number(best.source_amount) * 1.05).toFixed(7), path: (best.path ?? []).map((p: any) => p.asset_code ?? "XLM") };
}
/** Path payment with a hard XLM ceiling (`sendMax`): the network rejects the transaction rather than spend more. */
export const buyOnDex = (address: string, code: string, issuer: string, destAmount: string, sendMax: string) =>
  signSend(address, (a) => new TransactionBuilder(a, { fee: "100000", networkPassphrase: Networks.TESTNET }).addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax, destination: address, destAsset: new Asset(code, issuer), destAmount })));
