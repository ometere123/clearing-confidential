"use client";
// Trust anchor for signing. Everything here runs in the browser and deliberately ignores what the API says about
// the network, the contract or the token: the product-specific deployment is PINNED in the bundle and all
// chain facts are read straight from a public Soroban RPC. A compromised API can therefore make signing fail, but cannot
// make the browser sign something it did not independently derive.
import { Account, Address, Contract, Keypair, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { parseSnapshot, deadlineWeight, referenceDay, type Snapshot } from "@clearing-confidential/schema";
import { AuthRejection, TESTNET_PASSPHRASE, assertObligationMatches, assertSnapshotFresh, assertPlansEqual, assertSnapshotMatchesDeployment, buildPlan, buildReview, verifyAuthorizationRequest, type AuthRequestInput, type Plan, type PlanReview, type TrustedDeployment } from "@clearing-confidential/soroban";
import manifest from "../../../deployments/clearing-confidential-testnet.json";
import { solveAndVerify } from "./solver";

export const PINNED: TrustedDeployment & { rpcUrl: string; wasmSha256: string } = {
  passphrase: TESTNET_PASSPHRASE,
  contractId: manifest.contract_id,
  tokenId: manifest.settlement_token_contract,
  rpcUrl: "https://soroban-testnet.stellar.org",
  wasmSha256: manifest.wasm_sha256,
};

const server = () => new rpc.Server(PINNED.rpcUrl);
const reader = () => new Account(Keypair.random().publicKey(), "0"); // read-only simulation needs no funded account
const bytes32 = (hex: string) => xdr.ScVal.scvBytes(Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16))) as any);

async function sim(contractId: string, method: string, args: xdr.ScVal[]): Promise<{ value: any; ledger: number }> {
  const tx = new TransactionBuilder(reader(), { fee: "100", networkPassphrase: PINNED.passphrase }).addOperation(new Contract(contractId).call(method, ...args)).setTimeout(30).build();
  const r: any = await server().simulateTransaction(tx);
  if (rpc.Api.isSimulationError(r)) throw new Error(`${method}: ${r.error}`);
  return { value: scValToNative(r.result.retval), ledger: r.latestLedger };
}
export const trustedLatestLedger = async (): Promise<number> => (await server().getLatestLedger()).sequence;

/** The code actually deployed at the pinned contract id must be the code this application was built for. */
export async function assertDeployedCodeIsPinned(): Promise<void> {
  if (!PINNED.contractId || !PINNED.tokenId || !PINNED.wasmSha256) throw new AuthRejection("DEPLOYMENT_MISMATCH", "no independent Clearing Confidential settlement deployment is configured");
  const wasm = await server().getContractWasmByContractId(PINNED.contractId);
  const h = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(wasm)))).map((b) => b.toString(16).padStart(2, "0")).join("");
  if (h !== PINNED.wasmSha256) throw new AuthRejection("DEPLOYMENT_MISMATCH", "the contract code deployed at the pinned address is not the audited build this application pins");
}

const STATE = ["Proposed", "Accepted", "Disputed", "Rejected", "Cancelled", "Settled"];
const stateName = (s: unknown) => (Array.isArray(s) ? String(s[0]) : typeof s === "number" ? STATE[s] : String(s));

/** Re-read every obligation, policy and balance the snapshot depends on from Soroban itself and require agreement. */
export async function verifySnapshotAgainstChain(snapshot: Snapshot, plan: Plan): Promise<{ ledger: number }> {
  const p = parseSnapshot(snapshot);
  let ledger = 0;
  for (const e of snapshot.edges) {
    const { value: o, ledger: l } = await sim(PINNED.contractId, "get_obligation", [bytes32(e.id)]); ledger = Math.max(ledger, l);
    assertObligationMatches(e, { state: stateName(o.state) ?? "", debtor: String(o.debtor), creditor: String(o.creditor), original_amount: o.original_amount, remaining: o.remaining, version: o.version, partial_allowed: o.partial_allowed });
    // priority weights are derived inputs: on-chain priority × deadline urgency ("deadline-v1"); accept the reference day ±1 for clock skew
    const nowS = Math.floor(Date.now() / 1000);
    if (![-86400, 0, 86400].some((dx) => deadlineWeight(Number(o.priority), o.due, referenceDay(nowS + dx)) === e.weight))
      throw new AuthRejection("SNAPSHOT_MISMATCH", `priority weight of obligation ${e.id.slice(0, 8)}… is not derived from its on-chain priority and due date`);
  }
  for (const [i, party] of snapshot.parties.entries()) {
    const { value: pol } = await sim(PINNED.contractId, "get_policy", [new Address(party.address).toScVal()]);
    // The cap the solver may use is the per-settlement limit bounded by what is left of the cumulative budget (the contract enforces both).
    let cap = BigInt(pol.max_debit);
    if (BigInt(pol.period_budget ?? 0) > 0n) {
      const { value: b } = await sim(PINNED.contractId, "get_budget", [new Address(party.address).toScVal()]);
      if (b && BigInt(b.remaining) < cap) cap = BigInt(b.remaining);
    }
    if (!pol.enabled || Number(pol.valid_until_ledger) <= ledger || Number(pol.version) !== Number(party.policy_version) || String(cap) !== String(party.max_debit) || String(pol.min_balance) !== String(party.reserve) || String(pol.min_receipt) !== String(party.min_receipt))
      throw new AuthRejection("SNAPSHOT_MISMATCH", `policy of ${party.address.slice(0, 6)}… on chain differs from the snapshot`);
    const { value: bal } = await sim(PINNED.tokenId, "balance", [new Address(party.address).toScVal()]);
    const idx = plan.participants.findIndex((x: { address: string }) => x.address === party.address);
    const net = idx >= 0 ? plan.expected_net[idx]! : 0n;
    if (BigInt(bal) - net < BigInt(party.reserve)) throw new AuthRejection("SNAPSHOT_MISMATCH", `${party.address.slice(0, 6)}… no longer has enough balance above its protected reserve`);
    void p; void i;
  }
  return { ledger };
}

export interface SigningDossier { review: PlanReview; plan: Plan; chainLedger: number; localSolveMs: number; verifiedAuth: ReturnType<typeof verifyAuthorizationRequest> }

/**
 * The whole pre-signature pipeline. Throws AuthRejection (or Error) on ANY discrepancy; a wallet prompt may only be opened
 * with the returned dossier.preimage. Inputs from the API are untrusted claims that are compared against local derivations.
 */
export async function prepareForSigning(i: { apiConfig: { passphrase: string; contract_id: string; settlement_token_id: string }; snapshot: Snapshot; serverPlan: Plan; req: AuthRequestInput; signer: string; walletPassphrase: string | null }): Promise<SigningDossier> {
  if (!PINNED.contractId || !PINNED.tokenId || !PINNED.wasmSha256) throw new AuthRejection("DEPLOYMENT_MISMATCH", "no independent Clearing Confidential settlement deployment is configured");
  // 1. the API must agree with the pinned deployment; the wallet must be on Testnet; unknown wallet network fails closed
  if (i.apiConfig.passphrase !== PINNED.passphrase || i.apiConfig.contract_id !== PINNED.contractId || i.apiConfig.settlement_token_id !== PINNED.tokenId)
    throw new AuthRejection("DEPLOYMENT_MISMATCH", "the API describes a deployment that is not the one pinned in this application");
  if (i.walletPassphrase !== PINNED.passphrase) throw new AuthRejection("NETWORK_MISMATCH", i.walletPassphrase ? "your wallet is not on Stellar Testnet" : "your wallet's network could not be verified");
  // 2. the snapshot, re-derived plan and chain facts
  assertSnapshotMatchesDeployment(i.snapshot, PINNED);
  const t0 = performance.now();
  const solved = await solveAndVerify(i.snapshot);
  if (solved.result.status !== "OPTIMAL" || !solved.verdict.verified) throw new AuthRejection("PLAN_MISMATCH", `local solve is ${solved.result.status}: the browser will not sign a plan it cannot certify`);
  const local = buildPlan({ snapshot: i.snapshot, result: solved.result, contractId: PINNED.contractId, token: PINNED.tokenId, expiresLedger: i.serverPlan.expires_ledger }).plan;
  assertPlansEqual(local, i.serverPlan, PINNED.contractId);
  const latest = await trustedLatestLedger();
  assertSnapshotFresh(i.snapshot, PINNED.passphrase, latest);
  await assertDeployedCodeIsPinned();
  const chain = await verifySnapshotAgainstChain(i.snapshot, local);
  // 3. the exact authorization entry and preimage
  const verifiedAuth = verifyAuthorizationRequest({ req: i.req, plan: local, trusted: PINNED, latestLedger: latest, signer: i.signer });
  return { review: buildReview(i.snapshot, local), plan: local, chainLedger: chain.ledger, localSolveMs: performance.now() - t0, verifiedAuth };
}
export { AuthRejection };
