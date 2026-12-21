// @clearing-confidential/sdk: typed client for the Clearing API, a local WASM solver, and the independent verifier — one import for integrators.
import { loadSolver as loadOptimizer } from "@clearing-confidential/optimizer";
import { readFileSync } from "node:fs";
import { StrKey } from "@stellar/stellar-sdk";
import { parseSnapshot, snapshotHash, type Snapshot } from "@clearing-confidential/schema";
import { verifyResult, type Verdict } from "@clearing-confidential/verifier";
import {
  signRecipientOpeningAttestation as signRecipientOpeningAttestationCore,
  verifyRecipientKeyBinding as verifyRecipientKeyBindingCore,
} from "@clearing-confidential/privacy-core";
import type {
  AuthenticatedRecipientEnvelope,
  ParticipantSigningKeyPair,
  RecipientKeyPair,
  RoundBinding,
  SignedRecipientKeyBinding,
  SignedRecipientOpeningAttestation,
} from "@clearing-confidential/privacy-core";
import type { ConfidentialObligationRecord } from "@clearing-confidential/soroban";

export { parseSnapshot, snapshotHash, verifyResult };
export type { Snapshot, Verdict };
export { buildPlan, obligationId, planId, Chain, TESTNET } from "@clearing-confidential/soroban";
export { ConfidentialRoundClient, CONFIDENTIAL_ROUND_INTERFACE_VERSION, CONFIDENTIAL_OPENING_ATTESTATION_INTERFACE_VERSION, assertConfidentialOpeningRootStatementMatchesSealedState } from "@clearing-confidential/soroban";
export type { ConfidentialParticipantPolicy, ConfidentialInventoryParticipant, ConfidentialObligationRegistration, ConfidentialInventoryPreview, ConfidentialSealedInventory, ConfidentialOpeningAttestation, ConfidentialOpeningAttestationRoot, ConfidentialOpeningRootPublicStatement, ConfidentialOpeningRootStateBinding } from "@clearing-confidential/soroban";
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
// Versioned byte-to-field encoding for binding public SHA-256 state roots into
// proof systems that accept canonical BN254/BLS12-381 field scalars.
export {
  splitSha256RootInto128BitFields,
  join128BitFieldsIntoSha256Root,
} from "@clearing-confidential/privacy-core/proof-field-encoding";
export {
  buildCanonicalSnapshotFromAcceptedInventory,
  confidentialPolicyCommitmentContext,
  solveAndVerifyAcceptedInventory,
  solveAndVerifySignedAcceptedInventory,
  buildCanonicalStatementFromSignedAcceptedInventory,
  verifySignedAcceptedInventoryAgainstSealedRound,
} from "@clearing-confidential/clearing-math-reference/confidential";

const roundBindingFields = [
  "networkPassphrase", "contractId", "assetId", "roundId", "roundEpoch",
  "obligationVersion", "policyVersion", "validUntilLedger",
] as const;

function ed25519KeyFromAccount(address: string, field: string): string {
  try {
    return Buffer.from(StrKey.decodeEd25519PublicKey(address)).toString("base64url");
  } catch {
    throw new TypeError(`${field} must be a Stellar Ed25519 account address`);
  }
}

function requireSameRoundBinding(expected: RoundBinding, actual: RoundBinding): void {
  for (const field of roundBindingFields) {
    if (expected[field] !== actual[field]) throw new Error(`recipient key binding ${field} differs from the clearing round`);
  }
}

/**
 * Open an exact accepted on-chain record locally and return only the
 * creditor-signed attestation. The caller must authenticate the RPC snapshot
 * and its participant/account mapping. The attestation is an identity-bound
 * participant assertion; it is not a zero-knowledge decryption proof and does
 * not make the caller's machine operator-private.
 */
export function attestAcceptedObligationOpening(input: {
  binding: RoundBinding;
  currentLedger: number;
  record: ConfidentialObligationRecord;
  envelope: AuthenticatedRecipientEnvelope;
  recipientSigningKey: ParticipantSigningKeyPair;
  recipientEncryptionKey: RecipientKeyPair;
  recipientKeyBinding: SignedRecipientKeyBinding;
}): SignedRecipientOpeningAttestation {
  const { binding, record, recipientSigningKey, recipientEncryptionKey, recipientKeyBinding } = input;
  if (!(record.id instanceof Uint8Array) || record.id.length !== 32
    || !(record.commitment instanceof Uint8Array) || record.commitment.length !== 32
    || !(record.ciphertext_hash instanceof Uint8Array) || record.ciphertext_hash.length !== 32) {
    throw new TypeError("sealed obligation record digests must each contain 32 bytes");
  }
  if (!(record.state === "Accepted" || record.state === 1 || record.state === "1")) {
    throw new Error("recipient opening can only attest a currently accepted obligation record");
  }
  if (!Number.isSafeInteger(record.version) || record.version < 1 || record.version > 0xffff_ffff) {
    throw new TypeError("sealed obligation record version must be a positive u32");
  }
  if (!Number.isSafeInteger(input.currentLedger) || input.currentLedger < 1 || input.currentLedger > binding.validUntilLedger) {
    throw new Error("clearing round is expired or current ledger is invalid");
  }

  const debtorKey = ed25519KeyFromAccount(record.debtor, "record.debtor");
  const creditorKey = ed25519KeyFromAccount(record.creditor, "record.creditor");
  if (recipientSigningKey.publicKey !== creditorKey) throw new Error("recipient signing key is not the sealed record creditor");
  if (recipientKeyBinding.statement.participantKey !== creditorKey) throw new Error("recipient key binding is not signed by the sealed record creditor");
  requireSameRoundBinding(binding, recipientKeyBinding.statement);
  if (!verifyRecipientKeyBindingCore({
    signedBinding: recipientKeyBinding,
    encryptionPublicKey: recipientEncryptionKey.publicKeyPem,
    currentLedger: input.currentLedger,
  })) throw new Error("recipient encryption key binding is invalid or expired");

  return signRecipientOpeningAttestationCore({
    binding,
    participantKey: creditorKey,
    encryptionPublicKey: recipientEncryptionKey.publicKeyPem,
    privateSeed: recipientSigningKey.privateSeed,
    envelope: input.envelope,
    expectedSenderPublicKey: debtorKey,
    obligationId: Buffer.from(record.id).toString("hex"),
    inventoryRecordVersion: record.version,
    commitmentDigest: Buffer.from(record.commitment).toString("hex"),
    ciphertextHash: Buffer.from(record.ciphertext_hash).toString("hex"),
    recipientPrivateKey: recipientEncryptionKey.privateKeyPem,
    expectedDebtorAddress: record.debtor,
    expectedCreditorAddress: record.creditor,
  });
}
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
