// @clearing-confidential/sdk: typed client for the Clearing API, a local WASM solver, and the independent verifier — one import for integrators.
import { loadSolver as loadOptimizer } from "@clearing-confidential/optimizer";
import { readFileSync } from "node:fs";
import { parseSnapshot, snapshotHash, type Snapshot } from "@clearing-confidential/schema";
import { verifyResult, type Verdict } from "@clearing-confidential/verifier";

export { parseSnapshot, snapshotHash, verifyResult };
export type { Snapshot, Verdict };
export { buildPlan, obligationId, planId, Chain, TESTNET } from "@clearing-confidential/soroban";
export { ConfidentialRoundClient, CONFIDENTIAL_ROUND_INTERFACE_VERSION } from "@clearing-confidential/soroban";
export type { ConfidentialParticipantPolicy, ConfidentialInventoryParticipant, ConfidentialObligationRegistration, ConfidentialInventoryPreview, ConfidentialSealedInventory } from "@clearing-confidential/soroban";
export { ConfidentialProofGateClient, CONFIDENTIAL_PROOF_GATE_INTERFACE_VERSION, CONFIDENTIAL_PROOF_GATE_PUBLIC_INPUTS } from "@clearing-confidential/soroban";
export type { CandidateGroth16ProofBls381, ConfidentialProofGateRound, ConfidentialInventoryRoundForGate } from "@clearing-confidential/soroban";
// Experimental off-chain primitives only. Callers must authenticate identities,
// current state and ledger; these functions do not authorize settlement.
export {
  createObligationCommitment, createParticipantSigningKeyPair, createRecipientKeyPair, fingerprintRecipientEncryptionKey,
  signRecipientKeyBinding, signDisclosureConsent, verifyDisclosureConsents, sealSelectiveDisclosure, openSelectiveDisclosure,
  signObligationAcceptance, verifyBilateralAcceptance, signAcceptedSetInventory, verifyRoundInventory,
  signRecipientOpeningAttestation, verifyRecipientOpeningAttestation,
  sealCommittedObligationForRecipient, openCommittedObligationForRecipient, openAuthenticatedForRecipient,
  verifyAuthenticatedRecipientEnvelope, verifyRecipientKeyBinding,
} from "@clearing-confidential/privacy-core";
export type {
  DisclosureStatement, SignedDisclosureConsent, SelectiveDisclosurePacket, SignedRecipientKeyBinding,
  ObligationCommitment, ParticipantSigningKeyPair, RecipientKeyPair, RoundBinding, SignedAcceptance, SignedAcceptedSetInventory,
  AuthenticatedRecipientEnvelope, SignedRecipientOpeningAttestation,
} from "@clearing-confidential/privacy-core";
export {
  buildCanonicalSnapshotFromAcceptedInventory,
  confidentialPolicyCommitmentContext,
  solveAndVerifyAcceptedInventory,
  solveAndVerifySignedAcceptedInventory,
  buildCanonicalStatementFromSignedAcceptedInventory,
  verifySignedAcceptedInventoryAgainstSealedRound,
} from "@clearing-confidential/clearing-math-reference/confidential";
export type {
  AcceptedInventoryOpenings,
  ConfidentialObligationValue,
  ConfidentialOpening,
  ConfidentialPolicyValue,
  ConfidentialRoundBinding,
} from "@clearing-confidential/clearing-math-reference/confidential";

export class ClearingApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) { super(message); }
}

export interface ClientOptions { baseUrl: string; fetch?: typeof fetch; cookie?: string; csrfToken?: string }

/** Thin typed wrapper over the public HTTP API. Authenticated org routes need a session cookie + CSRF token + Idempotency-Key per mutation. */
export class ClearingClient {
  constructor(private o: ClientOptions) {}
  private async call<T>(method: string, path: string, body?: unknown, idemKey?: string): Promise<T> {
    const h: Record<string, string> = { "content-type": "application/json" };
    if (this.o.cookie) h.cookie = this.o.cookie;
    if (method !== "GET") { if (this.o.csrfToken) h["x-csrf-token"] = this.o.csrfToken; if (idemKey) h["idempotency-key"] = idemKey; }
    const r = await (this.o.fetch ?? fetch)(this.o.baseUrl.replace(/\/$/, "") + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new ClearingApiError(r.status, j?.error?.code ?? "UNKNOWN", j?.error?.message ?? r.statusText, j?.error?.details);
    return j as T;
  }
  health() { return this.call<any>("GET", "/v1/health"); }
  config() { return this.call<any>("GET", "/v1/config"); }
  solve(snapshot: Snapshot) { return this.call<{ result: any; verdict: Verdict }>("POST", "/v1/solve", { snapshot }); }
  verifyCertificate(snapshot: Snapshot, result: unknown) { return this.call<{ verdict: Verdict }>("POST", "/v1/verify", { kind: "certificate", snapshot, result }); }
  verifyReceipt(batchId: string) { return this.call<any>("POST", "/v1/verify", { kind: "receipt", batch_id: batchId }); }
  frontier(snapshot: Snapshot, party: string, caps: string[]) { return this.call<any>("POST", "/v1/frontier", { snapshot, party, caps }); }
  receipt(batchId: string) { return this.call<any>("GET", `/v1/receipts/${batchId}`); }
  transaction(hash: string) { return this.call<any>("GET", `/v1/transactions/${hash}`); }
  events(after = "", limit = 50) { return this.call<any>("GET", `/v1/events?after=${encodeURIComponent(after)}&limit=${limit}`); }
  obligations(party: string) { return this.call<any>("GET", `/v1/obligations?party=${party}`); }
  // org-scoped (session required)
  createSnapshot(org: string, obligationIds: string[], key: string) { return this.call<any>("POST", `/v1/orgs/${org}/snapshots`, { obligation_ids: obligationIds }, key); }
  createProposal(org: string, snapshotId: string, key: string) { return this.call<any>("POST", `/v1/orgs/${org}/proposals`, { snapshot_id: snapshotId }, key); }
  proposal(org: string, id: string) { return this.call<any>("GET", `/v1/orgs/${org}/proposals/${id}`); }
  prepareAuth(org: string, id: string, key: string) { return this.call<any>("POST", `/v1/orgs/${org}/proposals/${id}/prepare-auth`, {}, key); }
  approve(org: string, id: string, a: { address: string; entry_xdr: string; valid_until: number; signature_b64: string }, key: string) { return this.call<any>("POST", `/v1/orgs/${org}/proposals/${id}/approvals`, a, key); }
  execute(org: string, id: string, key: string) { return this.call<any>("POST", `/v1/orgs/${org}/proposals/${id}/execute`, {}, key); }
}

// ---- local solver: the same Rust optimizer the Worker runs, as WASM, no server needed.
export { SolverInputError } from "@clearing-confidential/optimizer";
/** Compile the optimizer from WASM bytes or a file path. Use `loadBundledSolver()` for the binary shipped with `@clearing-confidential/optimizer`. */
export function loadSolver(wasm: Uint8Array | string) { return loadOptimizer(typeof wasm === "string" ? readFileSync(wasm) : wasm); }
/** The exact optimizer backed by the WASM binary that ships inside `@clearing-confidential/optimizer` (Node.js). */
export { bundledSolver as loadBundledSolver, wasmPath as optimizerWasmPath, wasmSha256 as optimizerWasmSha256 } from "@clearing-confidential/optimizer/node";

export * from "./csv";
