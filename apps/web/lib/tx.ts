"use client";
// Browser-built, wallet-signed contract calls. The transaction is assembled HERE against the PINNED deployment (never from API
// output), simulated on a public Soroban RPC, shown to the wallet, signed by the user and submitted straight to the RPC. The user's
// own account is the transaction source and fee payer, and the contract's `require_auth` binds every call to that same wallet.
import { Account, Keypair, Contract, TransactionBuilder, rpc, scValToNative, xdr, nativeToScVal, Address } from "@stellar/stellar-sdk";
import { signTransaction } from "@stellar/varial-sdk";
import { sha256Hex } from "@clearing-confidential/schema";
import { PINNED } from "./trust";
import { WalletError, walletPassphrase, assertActiveAccount } from "./wallet";

const server = () => new rpc.Server(PINNED.rpcUrl);
const reader = () => new Account(Keypair.random().publicKey(), "0");
const addr = (a: string) => new Address(a).toScVal();
const u32 = (n: number) => nativeToScVal(n, { type: "u32" });
const u64 = (n: bigint) => nativeToScVal(n, { type: "u64" });
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const bytes32 = (hex: string) => xdr.ScVal.scvBytes(Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16))) as any);
const sha = (s: string) => sha256Hex(new TextEncoder().encode(s));

/** "12.5" -> 125000000n for 7 decimals. Strings only, never floats; rejects anything that is not a plain positive decimal. */
export function parseUnits(text: string, decimals = 7): bigint {
  const m = /^(0|[1-9][0-9]{0,29})(?:\.([0-9]{1,7}))?$/.exec(text.trim());
  if (!m) throw new Error("Enter a positive amount with at most 7 decimals (for example 125.50).");
  const v = BigInt(m[1]!) * 10n ** BigInt(decimals) + BigInt((m[2] ?? "").padEnd(decimals, "0") || "0");
  if (v <= 0n) throw new Error("Amount must be greater than zero.");
  return v;
}

export interface TxOutcome { hash: string; ledger: number; returnValue?: unknown }

/** Build → simulate → wallet signature → submit → wait for a final status. Throws with the contract's own error when it rejects the call. */
export async function invokeAs(signer: string, method: string, args: xdr.ScVal[]): Promise<TxOutcome> {
  const wp = await walletPassphrase();
  if (wp !== PINNED.passphrase) throw new WalletError("WRONG_NETWORK", "Your wallet is not on Stellar Testnet (or its network could not be read). Nothing was signed.");
  const s = server();
  let account: Account;
  try { account = await s.getAccount(signer); }
  catch { throw new Error("This Testnet account does not exist yet. Fund it with Friendbot first, then retry."); }
  const raw = new TransactionBuilder(account, { fee: "1000000", networkPassphrase: PINNED.passphrase }).addOperation(new Contract(PINNED.contractId).call(method, ...args)).setTimeout(120).build();
  const prepared = await s.prepareTransaction(raw).catch((e) => { throw new Error(`The contract rejected this call in simulation: ${e?.message ?? e}`); });
  await assertActiveAccount(signer);
  const r = await signTransaction(prepared.toXDR(), { networkPassphrase: PINNED.passphrase, address: signer });
  if (r.error || !r.signedTxXdr) throw new WalletError("REFUSED", "The transaction was declined in your wallet.");
  const sent = await s.sendTransaction(TransactionBuilder.fromXDR(r.signedTxXdr, PINNED.passphrase));
  if (sent.status === "ERROR") throw new Error("The network refused the transaction.");
  const done = await s.pollTransaction(sent.hash, { attempts: 30, sleepStrategy: () => 1000 });
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`Transaction ${sent.hash.slice(0, 10)}… did not succeed (${done.status}).`);
  return { hash: sent.hash, ledger: done.ledger, returnValue: done.returnValue ? scValToNative(done.returnValue) : undefined };
}

export const registerObligation = (creditor: string, p: { debtor: string; ref: string; amount: bigint; dueUnix?: bigint; partial: boolean; priority: number; documentText?: string; docCommitment?: string }) =>
  invokeAs(creditor, "register", [addr(creditor), addr(p.debtor), bytes32(sha(p.ref)), i128(p.amount), u64(p.dueUnix ?? 0n), xdr.ScVal.scvBool(p.partial), u32(p.priority), bytes32(p.docCommitment ?? (p.documentText ? sha(p.documentText) : "00".repeat(32)))]);
/** SHA-256 of a file chosen in the browser; the file never leaves the device, only this 32-byte commitment goes on-chain. */
export async function hashFile(file: File): Promise<string> { return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()))).map((b) => b.toString(16).padStart(2, "0")).join(""); }
export const acceptObligation = (debtor: string, id: string, version: number) => invokeAs(debtor, "accept", [bytes32(id), u32(version)]);
export const rejectObligation = (debtor: string, id: string, version: number) => invokeAs(debtor, "reject", [bytes32(id), u32(version)]);
export const cancelObligation = (creditor: string, id: string, version: number) => invokeAs(creditor, "cancel", [bytes32(id), u32(version)]);
export const disputeObligation = (party: string, id: string, version: number) => invokeAs(party, "dispute", [bytes32(id), u32(version), addr(party)]);
export const payDirect = (debtor: string, id: string, version: number, amount: bigint) => invokeAs(debtor, "pay_direct", [bytes32(id), u32(version), i128(amount)]);
export const setPolicyV2 = (owner: string, p: { expectedVersion: number; maxDebit: bigint; minBalance: bigint; minReceipt: bigint; validUntilLedger: number; periodBudget: bigint; periodLedgers: number }) =>
  invokeAs(owner, "set_policy_v2", [addr(owner), u32(p.expectedVersion), i128(p.maxDebit), i128(p.minBalance), i128(p.minReceipt), u32(p.validUntilLedger), i128(p.periodBudget), u32(p.periodLedgers)]);
export const revokePolicy = (owner: string, expectedVersion: number) => invokeAs(owner, "revoke_policy", [addr(owner), u32(expectedVersion)]);

/** Live obligation straight from Soroban (the indexer may lag by up to a minute). */
export async function readObligation(id: string) {
  const tx = new TransactionBuilder(reader(), { fee: "100", networkPassphrase: PINNED.passphrase }).addOperation(new Contract(PINNED.contractId).call("get_obligation", bytes32(id))).setTimeout(30).build();
  const r: any = await server().simulateTransaction(tx);
  if (rpc.Api.isSimulationError(r)) throw new Error(r.error);
  return scValToNative(r.result.retval);
}
export const obligationIdFor = async (creditor: string, ref: string): Promise<string | null> => {
  const tx = new TransactionBuilder(reader(), { fee: "100", networkPassphrase: PINNED.passphrase }).addOperation(new Contract(PINNED.contractId).call("obligation_id", addr(creditor), bytes32(sha(ref)))).setTimeout(30).build();
  const r: any = await server().simulateTransaction(tx);
  if (rpc.Api.isSimulationError(r)) return null;
  const v = scValToNative(r.result.retval);
  return v ? Buffer.from(v).toString("hex") : null;
};

// ---- scoped delegation (contract v2). Scopes: register=1, accept=2, dispute=4. A delegate never gains spending authority.
export const SCOPES = { register: 1, accept: 2, dispute: 4 } as const;
export const grantDelegate = (owner: string, delegate: string, scope: number, expiresLedger: number) => invokeAs(owner, "grant_delegate", [addr(owner), addr(delegate), u32(scope), u32(expiresLedger)]);
export const revokeDelegate = (owner: string, delegate: string) => invokeAs(owner, "revoke_delegate", [addr(owner), addr(delegate)]);
export async function readDelegation(owner: string, delegate: string): Promise<{ scope: number; expires_ledger: number; version: number } | null> {
  const tx = new TransactionBuilder(reader(), { fee: "100", networkPassphrase: PINNED.passphrase }).addOperation(new Contract(PINNED.contractId).call("get_delegation", addr(owner), addr(delegate))).setTimeout(30).build();
  const r: any = await server().simulateTransaction(tx);
  if (rpc.Api.isSimulationError(r)) throw new Error(r.error);
  const v: any = r.result?.retval ? scValToNative(r.result.retval) : null;
  return v ? { scope: Number(v.scope), expires_ledger: Number(v.expires_ledger), version: Number(v.version) } : null;
}

// ---- acting as a delegate: the SIGNER is the delegate's wallet, the contract checks the owner's on-chain grant, scope and expiry.
export const registerAs = (actor: string, creditor: string, p: { debtor: string; ref: string; amount: bigint; dueUnix?: bigint; partial: boolean; priority: number; documentText?: string }) =>
  invokeAs(actor, "register_as", [addr(actor), addr(creditor), addr(p.debtor), bytes32(sha(p.ref)), i128(p.amount), u64(p.dueUnix ?? 0n), xdr.ScVal.scvBool(p.partial), u32(p.priority), bytes32(p.documentText ? sha(p.documentText) : "00".repeat(32))]);
export const acceptAs = (actor: string, id: string, version: number) => invokeAs(actor, "accept_as", [addr(actor), bytes32(id), u32(version)]);
export const disputeAs = (actor: string, owner: string, id: string, version: number) => invokeAs(actor, "dispute_as", [addr(actor), bytes32(id), u32(version), addr(owner)]);

/** Live settlement-token balance of an address, read straight from the pinned token contract on a public Soroban RPC (base units). */
export async function readTokenBalance(holder: string): Promise<bigint | null> {
  try {
    const tx = new TransactionBuilder(reader(), { fee: "100", networkPassphrase: PINNED.passphrase }).addOperation(new Contract(PINNED.tokenId).call("balance", addr(holder))).setTimeout(30).build();
    const r: any = await server().simulateTransaction(tx);
    if (rpc.Api.isSimulationError(r)) return null;
    return BigInt(scValToNative(r.result.retval));
  } catch { return null; }
}
