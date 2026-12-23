/**
 * Trusted-opening bridge from a sealed Soroban inventory to Clearing's
 * canonical snapshot and optimizer. This verifies commitment openings and
 * exact accepted-record coverage; the caller sees every opening, so this is
 * not operator-private computation or a zero-knowledge clearing proof.
 */
import { fingerprintRecipientEncryptionKey, hashCanonicalJson, verifyAuthenticatedRecipientEnvelope, verifyObligationCommitment, verifyRecipientKeyBinding, verifyRecipientOpeningAttestation, verifyRoundInventory, type AuthenticatedRecipientEnvelope, type ObligationCommitment, type RoundBinding, type SignedAcceptance, type SignedAcceptedSetInventory, type SignedRecipientKeyBinding, type SignedRecipientOpeningAttestation } from "@clearing-confidential/privacy-core";
import { StrKey } from "@stellar/stellar-sdk";
import {
  computeConfidentialInventoryRoots,
  computeConfidentialPolicyRoot,
  type ConfidentialSealedInventory,
} from "@clearing-confidential/soroban";
import { parseSnapshot, transferPlan, transfersHash, type Edge, type Party, type Snapshot } from "@clearing-confidential/schema";
import { solveAndVerifyCanonicalSnapshot, type CanonicalClearingResult } from "./canonical";

export interface ConfidentialRoundBinding {
  networkPassphrase: string;
  contractId: string;
  assetId: string;
  roundEpoch: string;
  ledger: number;
  objectiveVersion: number;
}

export interface ConfidentialPolicyValue extends Party {}

export interface ConfidentialObligationValue {
  schema_version: 1;
  obligation_id: string;
  debtor: string;
  creditor: string;
  asset_id: string;
  amount: string;
  /** Clearing's business obligation revision. */
  obligation_version: number;
  /** Inventory contract lifecycle version (2 after bilateral acceptance in v2). */
  inventory_record_version: number;
  weight: number;
  partial_allowed: boolean;
}

export interface ConfidentialOpening<T> {
  commitment: ObligationCommitment;
  value: T;
}

export interface AcceptedInventoryOpenings {
  policies: ConfidentialOpening<ConfidentialPolicyValue>[];
  obligations: Array<ConfidentialOpening<ConfidentialObligationValue> & {
    ciphertextEnvelope: AuthenticatedRecipientEnvelope;
    recipientEncryptionPublicKey: string;
    recipientKeyBinding: SignedRecipientKeyBinding;
    recipientOpeningAttestation: SignedRecipientOpeningAttestation;
  }>;
}

type AcceptedObligationOpening = AcceptedInventoryOpenings["obligations"][number];

export interface CanonicalClearingStatementV2 {
  schema_version: 2;
  statement_type: "CC-CANONICAL-CLEARING-STATEMENT-V2";
  privacy_mode: "trusted-openings";
  binding: {
    network_passphrase: string;
    contract_id: string;
    asset_id: string;
    round_id: string;
    round_epoch: string;
    ledger: number;
    expires_ledger: number;
    objective_version: number;
  };
  inventory: {
    policy_root: string;
    inventory_root: string;
    accepted_root: string;
    declared_count: number;
    accepted_count: number;
    participant_count: number;
  };
  local_verification: {
    status: "OPTIMAL" | "INFEASIBLE" | "FEASIBLE_ONLY";
    optimality_claimed_locally: boolean;
  };
  /** Only values that must be public to execute ordinary Stellar transfers. */
  public_settlement: {
    transfers: Array<{ from: string; to: string; amount: string }>;
    transfers_hash: string | null;
  };
  proof_status: "NOT_PROVEN";
  settlement_status: "NOT_SUBMITTED";
  statement_hash: string;
}

const POLICY_FIELDS = ["address", "balance", "max_debit", "min_receipt", "policy_version", "reserve"];
const OBLIGATION_FIELDS = ["amount", "asset_id", "creditor", "debtor", "inventory_record_version", "obligation_id", "obligation_version", "partial_allowed", "schema_version", "weight"];

function exactObjectFields(value: unknown, fields: string[], label: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${label} must be an object`);
  const actual = Object.keys(value).sort();
  const expected = [...fields].sort();
  if (actual.length !== expected.length || actual.some((field, index) => field !== expected[index])) {
    throw new TypeError(`${label} has missing or unexpected fields`);
  }
}

function bytesToHex(value: unknown, label: string): string {
  if (!(value instanceof Uint8Array) || value.length !== 32) throw new TypeError(`${label} must be 32 bytes`);
  return Buffer.from(value).toString("hex");
}

function requireDigest(value: string, label: string): string {
  if (!/^[0-9a-f]{64}$/.test(value)) throw new TypeError(`${label} must be 32 lowercase hexadecimal bytes`);
  return value;
}

function requiredText(value: string, label: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new TypeError(`${label} must be non-empty`);
  return value;
}

/**
 * Verify participant-origin accepted-set declarations against one locally
 * supplied sealed Soroban snapshot. This bridge supports one uniform
 * obligation/policy version per round; callers must authenticate the snapshot
 * and bind participant signing keys to the expected Stellar identities before
 * using the result.
 */
export function verifySignedAcceptedInventoryAgainstSealedRound(input: {
  binding: ConfidentialRoundBinding;
  inventory: ConfidentialSealedInventory;
  obligationVersion: number;
  policyVersion: number;
  acceptances: Array<{ debtor: SignedAcceptance; creditor: SignedAcceptance }>;
  inventories: SignedAcceptedSetInventory[];
}): boolean {
  try {
    const { binding, inventory, obligationVersion, policyVersion, acceptances, inventories } = input;
    if (!Number.isSafeInteger(obligationVersion) || obligationVersion < 1
      || !Number.isSafeInteger(policyVersion) || policyVersion < 1) return false;
    if (!Number.isSafeInteger(binding.ledger) || binding.ledger < 1
      || inventory.round.state !== "Sealed" && inventory.round.state !== 1 && inventory.round.state !== "1"
      || binding.ledger > inventory.round.expires_ledger) return false;

    const roundId = bytesToHex(inventory.round.id, "round id");
    if (inventory.round.participants.some((participant) => participant.version !== policyVersion)) return false;
    const policyRoot = computeConfidentialPolicyRoot({
      contractId: binding.contractId,
      networkPassphrase: binding.networkPassphrase,
      roundId,
      participants: inventory.round.participants,
    });
    if (policyRoot !== bytesToHex(inventory.round.policy_root, "policy root")) return false;

    const roots = computeConfidentialInventoryRoots({
      contractId: binding.contractId,
      networkPassphrase: binding.networkPassphrase,
      roundId,
      policyRoot,
      expiresLedger: inventory.round.expires_ledger,
      records: inventory.records,
    });
    if (roots.inventoryRoot !== bytesToHex(inventory.round.inventory_root, "inventory root")
      || roots.acceptedRoot !== bytesToHex(inventory.round.accepted_root, "accepted root")
      || roots.inventoryRoot !== bytesToHex(inventory.preview.inventory_root, "preview inventory root")
      || roots.acceptedRoot !== bytesToHex(inventory.preview.accepted_root, "preview accepted root")
      || inventory.records.length !== inventory.round.declared_count
      || inventory.records.length !== inventory.preview.declared_count
      || inventory.round.accepted_count !== inventory.preview.accepted_count
      || inventory.preview.unresolved_count !== 0) return false;

    const participantAddresses = new Set(inventory.round.participants.map((participant) => participant.address));
    if (participantAddresses.size !== inventory.round.participants.length
      || inventory.records.some((record) => !participantAddresses.has(record.debtor) || !participantAddresses.has(record.creditor))) return false;
    const recordIds = inventory.records.map((record) => bytesToHex(record.id, "obligation record ID"));
    if (new Set(recordIds).size !== recordIds.length
      || inventory.records.some((record) => !(
        record.state === "Accepted" || record.state === 1 || record.state === "1"
        || record.state === "Rejected" || record.state === 2 || record.state === "2"
      ))) return false;

    const acceptedRecords = inventory.records.filter((record) => record.state === "Accepted" || record.state === 1 || record.state === "1");
    if (acceptedRecords.length !== inventory.round.accepted_count
      || acceptedRecords.length !== inventory.preview.accepted_count
      || acceptedRecords.length !== inventory.computed_accepted_count) return false;
    const acceptedByDigest = new Map(acceptedRecords.map((record) => [
      bytesToHex(record.commitment, "accepted commitment digest"),
      record,
    ]));
    if (acceptedByDigest.size !== acceptedRecords.length || acceptances.length !== acceptedRecords.length) return false;
    const signedDigests: string[] = [];
    for (const pair of acceptances) {
      const digest = pair.debtor.statement.commitment.digest;
      const record = acceptedByDigest.get(digest);
      if (!record) return false;
      const debtorKey = Buffer.from(StrKey.decodeEd25519PublicKey(record.debtor)).toString("base64url");
      const creditorKey = Buffer.from(StrKey.decodeEd25519PublicKey(record.creditor)).toString("base64url");
      if (pair.debtor.statement.participantKey !== debtorKey
        || pair.debtor.statement.counterpartyKey !== creditorKey
        || pair.creditor.statement.participantKey !== creditorKey
        || pair.creditor.statement.counterpartyKey !== debtorKey) return false;
      signedDigests.push(digest);
    }
    const chainDigests = [...acceptedByDigest.keys()].sort();
    signedDigests.sort();
    if (JSON.stringify(chainDigests) !== JSON.stringify(signedDigests)) return false;

    const participantKeys = inventory.round.participants.map((participant) =>
      Buffer.from(StrKey.decodeEd25519PublicKey(participant.address)).toString("base64url"));
    const roundBinding: RoundBinding = {
      networkPassphrase: binding.networkPassphrase,
      contractId: binding.contractId,
      assetId: binding.assetId,
      roundId,
      roundEpoch: binding.roundEpoch,
      obligationVersion,
      policyVersion,
      validUntilLedger: inventory.round.expires_ledger,
    };
    return verifyRoundInventory({
      acceptances,
      inventories,
      participantKeys,
      binding: roundBinding,
      currentLedger: binding.ledger,
    });
  } catch {
    return false;
  }
}

/** Versioned context for the policy commitment opening used by this adapter. */
export function confidentialPolicyCommitmentContext(
  binding: ConfidentialRoundBinding,
  roundId: string,
  participant: string,
  policyVersion: number,
): string {
  requireDigest(roundId, "roundId");
  if (!Number.isSafeInteger(policyVersion) || policyVersion < 1 || policyVersion > 0xffff_ffff) {
    throw new TypeError("policyVersion must be a positive u32");
  }
  return `CC-POLICY-COMMITMENT-V1/${hashCanonicalJson({
    networkPassphrase: requiredText(binding.networkPassphrase, "networkPassphrase"),
    contractId: requiredText(binding.contractId, "contractId"),
    assetId: requiredText(binding.assetId, "assetId"),
    roundId,
    roundEpoch: requiredText(binding.roundEpoch, "roundEpoch"),
    participant: requiredText(participant, "participant"),
    policyVersion,
  })}`;
}

/**
 * Open and validate every accepted obligation and every participant policy,
 * then construct the canonical Clearing snapshot. Rejected inventory records
 * are deliberately excluded from the clearing edge set.
 */
export function buildCanonicalSnapshotFromAcceptedInventory(input: {
  binding: ConfidentialRoundBinding;
  inventory: ConfidentialSealedInventory;
  openings: AcceptedInventoryOpenings;
}): Snapshot {
  const { binding, inventory, openings } = input;
  for (const [value, label] of [
    [binding.networkPassphrase, "networkPassphrase"],
    [binding.contractId, "contractId"],
    [binding.assetId, "assetId"],
    [binding.roundEpoch, "roundEpoch"],
  ] as const) requiredText(value, label);
  if (!/^(0|[1-9][0-9]*)$/.test(binding.roundEpoch)) throw new TypeError("roundEpoch must be a canonical unsigned decimal string");
  if (!Number.isSafeInteger(binding.ledger) || binding.ledger < 1) throw new TypeError("ledger must be a positive safe integer");
  if (!Number.isSafeInteger(binding.objectiveVersion) || binding.objectiveVersion < 1) throw new TypeError("objectiveVersion must be a positive safe integer");
  if (inventory.round.state !== "Sealed" && inventory.round.state !== 1 && inventory.round.state !== "1") {
    throw new Error("confidential round is not sealed");
  }
  if (binding.ledger > inventory.round.expires_ledger) throw new Error("confidential round has expired at the bound ledger");

  const roundId = bytesToHex(inventory.round.id, "round id");
  const policyRoot = computeConfidentialPolicyRoot({
    contractId: binding.contractId,
    networkPassphrase: binding.networkPassphrase,
    roundId,
    participants: inventory.round.participants,
  });
  if (policyRoot !== bytesToHex(inventory.round.policy_root, "policy root")) {
    throw new Error("participant policies do not reconstruct the sealed policy root");
  }
  const root = computeConfidentialInventoryRoots({
    contractId: binding.contractId,
    networkPassphrase: binding.networkPassphrase,
    roundId,
    policyRoot,
    expiresLedger: inventory.round.expires_ledger,
    records: inventory.records,
  });
  if (root.inventoryRoot !== bytesToHex(inventory.round.inventory_root, "inventory root")
    || root.acceptedRoot !== bytesToHex(inventory.round.accepted_root, "accepted root")) {
    throw new Error("inventory record pages do not reconstruct the sealed roots");
  }
  if (root.inventoryRoot !== bytesToHex(inventory.preview.inventory_root, "preview inventory root")
    || root.acceptedRoot !== bytesToHex(inventory.preview.accepted_root, "preview accepted root")) {
    throw new Error("inventory record pages do not match the contract preview roots");
  }
  if (inventory.records.length !== inventory.round.declared_count
    || inventory.records.length !== inventory.preview.declared_count
    || inventory.round.accepted_count !== inventory.preview.accepted_count
    || inventory.preview.unresolved_count !== 0) {
    throw new Error("inventory pages and sealed/preview counts disagree");
  }
  const unknownState = inventory.records.some((record) => !(
    record.state === "Accepted" || record.state === 1 || record.state === "1"
    || record.state === "Rejected" || record.state === 2 || record.state === "2"
  ));
  const acceptedRecords = inventory.records.filter((record) => record.state === "Accepted" || record.state === 1 || record.state === "1");
  const unresolved = inventory.records.some((record) => record.state === "Proposed" || record.state === 0 || record.state === "0");
  if (unknownState || unresolved || acceptedRecords.length !== inventory.round.accepted_count
    || acceptedRecords.length !== inventory.computed_accepted_count
    || acceptedRecords.length !== inventory.preview.accepted_count) {
    throw new Error("sealed inventory contains unresolved records or a mismatched accepted count");
  }

  const policyByAddress = new Map<string, ConfidentialPolicyValue>();
  if (openings.policies.length !== inventory.round.participants.length) throw new Error("policy openings do not cover exactly every round participant");
  for (const opening of openings.policies) {
    exactObjectFields(opening.value, POLICY_FIELDS, "policy opening");
    const value = opening.value as ConfidentialPolicyValue;
    if (policyByAddress.has(value.address)) throw new Error("policy openings contain a duplicate participant");
    const committed = inventory.round.participants.find((participant) => participant.address === value.address);
    if (!committed || committed.version !== Number(value.policy_version)
      || bytesToHex(committed.commitment, "participant policy commitment") !== opening.commitment.digest) {
      throw new Error(`policy opening does not match the sealed participant commitment: ${value.address}`);
    }
    const context = confidentialPolicyCommitmentContext(binding, roundId, value.address, committed.version);
    if (!verifyObligationCommitment(opening.commitment, value, context)) throw new Error(`policy commitment opening failed: ${value.address}`);
    policyByAddress.set(value.address, value);
  }
  if (policyByAddress.size !== inventory.round.participants.length) throw new Error("policy openings do not cover every round participant");
  const parties = inventory.round.participants.map((participant) => {
    const value = policyByAddress.get(participant.address);
    if (!value) throw new Error(`missing private policy opening for ${participant.address}`);
    return { ...value };
  });

  const openingById = new Map<string, AcceptedObligationOpening>();
  for (const opening of openings.obligations) {
    exactObjectFields(opening.value, OBLIGATION_FIELDS, "obligation opening");
    const value = opening.value as ConfidentialObligationValue;
    requireDigest(value.obligation_id, "obligation_id");
    if (openingById.has(value.obligation_id)) throw new Error("obligation openings contain a duplicate ID");
    openingById.set(value.obligation_id, opening);
  }
  if (openingById.size !== acceptedRecords.length) throw new Error("obligation openings do not cover exactly every accepted record");

  const edges: Edge[] = acceptedRecords.map((record) => {
    const id = bytesToHex(record.id, "obligation record ID");
    const opening = openingById.get(id);
    if (!opening) throw new Error(`missing private opening for accepted obligation ${id}`);
    const value = opening.value;
    if (value.schema_version !== 1 || value.obligation_id !== id || value.inventory_record_version !== record.version
      || value.debtor !== record.debtor
      || value.creditor !== record.creditor || value.asset_id !== binding.assetId
      || opening.commitment.digest !== bytesToHex(record.commitment, "obligation commitment")) {
      throw new Error(`accepted obligation opening is not bound to its on-chain record version, parties, asset and commitment: ${id}`);
    }
    if (!Number.isSafeInteger(value.obligation_version) || value.obligation_version < 1
      || !Number.isSafeInteger(value.inventory_record_version) || value.inventory_record_version < 1
      || !Number.isSafeInteger(value.weight) || value.weight < 0 || value.weight > 1_000_000
      || typeof value.partial_allowed !== "boolean") {
      throw new TypeError(`accepted obligation fields are outside canonical Clearing bounds: ${id}`);
    }
    const obligationContext = `${binding.networkPassphrase}/${binding.contractId}/${roundId}/${binding.roundEpoch}`;
    if (!verifyObligationCommitment(opening.commitment, value, obligationContext)) {
      throw new Error(`accepted obligation commitment opening failed: ${id}`);
    }
    const senderPublicKey = Buffer.from(StrKey.decodeEd25519PublicKey(value.debtor)).toString("base64url");
    const creditorPublicKey = Buffer.from(StrKey.decodeEd25519PublicKey(value.creditor)).toString("base64url");
    const creditorPolicy = inventory.round.participants.find((participant) => participant.address === value.creditor);
    if (!creditorPolicy) throw new Error(`accepted obligation creditor is missing from the sealed participant roster: ${id}`);
    const recipientStatement = opening.recipientKeyBinding.statement;
    if (recipientStatement.participantKey !== creditorPublicKey
      || recipientStatement.networkPassphrase !== binding.networkPassphrase
      || recipientStatement.contractId !== binding.contractId
      || recipientStatement.assetId !== binding.assetId
      || recipientStatement.roundId !== roundId
      || recipientStatement.roundEpoch !== binding.roundEpoch
      || recipientStatement.obligationVersion !== value.obligation_version
      || recipientStatement.policyVersion !== creditorPolicy.version
      || recipientStatement.validUntilLedger !== inventory.round.expires_ledger
      || opening.ciphertextEnvelope.recipientKeyFingerprint !== fingerprintRecipientEncryptionKey(opening.recipientEncryptionPublicKey)
      || !verifyRecipientKeyBinding({
        signedBinding: opening.recipientKeyBinding,
        encryptionPublicKey: opening.recipientEncryptionPublicKey,
        currentLedger: binding.ledger,
      })) {
      throw new Error(`accepted obligation recipient key is not bound by its creditor to this round: ${id}`);
    }
    const ciphertextHash = bytesToHex(record.ciphertext_hash, "ciphertext hash");
    if (!verifyAuthenticatedRecipientEnvelope(opening.ciphertextEnvelope, senderPublicKey, obligationContext)
      || hashCanonicalJson(opening.ciphertextEnvelope) !== ciphertextHash) {
      throw new Error("accepted obligation ciphertext is not authenticated or does not match its sealed hash");
    }
    const openingAttestation = opening.recipientOpeningAttestation.statement;
    if (openingAttestation.participantKey !== creditorPublicKey
      || openingAttestation.networkPassphrase !== binding.networkPassphrase
      || openingAttestation.contractId !== binding.contractId
      || openingAttestation.assetId !== binding.assetId
      || openingAttestation.roundId !== roundId
      || openingAttestation.roundEpoch !== binding.roundEpoch
      || openingAttestation.obligationVersion !== value.obligation_version
      || openingAttestation.inventoryRecordVersion !== record.version
      || openingAttestation.policyVersion !== creditorPolicy.version
      || openingAttestation.validUntilLedger !== inventory.round.expires_ledger
      || openingAttestation.obligationId !== id
      || openingAttestation.commitmentDigest !== bytesToHex(record.commitment, "obligation commitment")
      || openingAttestation.ciphertextHash !== ciphertextHash
      || openingAttestation.recipientKeyFingerprint !== fingerprintRecipientEncryptionKey(opening.recipientEncryptionPublicKey)
      || !verifyRecipientOpeningAttestation({
        signedAttestation: opening.recipientOpeningAttestation,
        participantKey: creditorPublicKey,
        encryptionPublicKey: opening.recipientEncryptionPublicKey,
        currentLedger: binding.ledger,
      })) {
      throw new Error(`accepted obligation lacks a creditor-authenticated ciphertext opening for this round: ${id}`);
    }
    return {
      id,
      debtor: value.debtor,
      creditor: value.creditor,
      amount: value.amount,
      version: value.obligation_version,
      weight: value.weight,
      partial_allowed: value.partial_allowed,
    };
  });

  const snapshot: Snapshot = {
    network: binding.networkPassphrase,
    contract_id: binding.contractId,
    token_id: binding.assetId,
    ledger: binding.ledger,
    objective_version: binding.objectiveVersion,
    parties,
    edges,
  };
  parseSnapshot(snapshot);
  return snapshot;
}

/** Run the inherited canonical optimizer and independent verifier over the opened inventory. */
export function solveAndVerifyAcceptedInventory(input: {
  binding: ConfidentialRoundBinding;
  inventory: ConfidentialSealedInventory;
  openings: AcceptedInventoryOpenings;
}): CanonicalClearingResult & { snapshot: Snapshot; privacy_mode: "trusted-openings" } {
  const snapshot = buildCanonicalSnapshotFromAcceptedInventory(input);
  const result = solveAndVerifyCanonicalSnapshot(snapshot);
  return { ...result, snapshot, privacy_mode: "trusted-openings" };
}

/**
 * Verify participant-signed accepted inventories against the supplied sealed
 * snapshot before passing the trusted openings to the inherited optimizer.
 * This composes off-chain authorization checks with canonical computation; it
 * does not prove either relation in zero knowledge or authenticate the RPC.
 */
export function solveAndVerifySignedAcceptedInventory(input: {
  binding: ConfidentialRoundBinding;
  inventory: ConfidentialSealedInventory;
  openings: AcceptedInventoryOpenings;
  obligationVersion: number;
  policyVersion: number;
  acceptances: Array<{ debtor: SignedAcceptance; creditor: SignedAcceptance }>;
  inventories: SignedAcceptedSetInventory[];
}): CanonicalClearingResult & {
  snapshot: Snapshot;
  privacy_mode: "trusted-openings";
  participant_inventory_status: "VERIFIED";
} {
  if (!verifySignedAcceptedInventoryAgainstSealedRound(input)) {
    throw new Error("participant-signed inventories do not match the supplied sealed accepted records");
  }
  return {
    ...solveAndVerifyAcceptedInventory(input),
    participant_inventory_status: "VERIFIED",
  };
}

/**
 * Build a deterministic, versioned public statement from a complete accepted
 * inventory and its canonical verifier result. This is a signed/hashable input
 * for later proof and settlement work; it is not itself a proof and the process
 * still sees every opening.
 */
export function buildCanonicalClearingStatement(input: {
  binding: ConfidentialRoundBinding;
  inventory: ConfidentialSealedInventory;
  openings: AcceptedInventoryOpenings;
}): CanonicalClearingStatementV2 {
  return buildCanonicalClearingStatementFromResult(input, solveAndVerifyAcceptedInventory(input));
}

/**
 * Build the same public canonical statement only after the off-chain signed
 * inventory check succeeds. The statement contains roots/counts and public
 * transfer outputs, but not the signatures or proof; it is not self-authenticating.
 */
export function buildCanonicalStatementFromSignedAcceptedInventory(input: {
  binding: ConfidentialRoundBinding;
  inventory: ConfidentialSealedInventory;
  openings: AcceptedInventoryOpenings;
  obligationVersion: number;
  policyVersion: number;
  acceptances: Array<{ debtor: SignedAcceptance; creditor: SignedAcceptance }>;
  inventories: SignedAcceptedSetInventory[];
}): CanonicalClearingStatementV2 {
  return buildCanonicalClearingStatementFromResult(input, solveAndVerifySignedAcceptedInventory(input));
}

function buildCanonicalClearingStatementFromResult(input: {
  binding: ConfidentialRoundBinding;
  inventory: ConfidentialSealedInventory;
  openings: AcceptedInventoryOpenings;
}, checked: CanonicalClearingResult & { snapshot: Snapshot; privacy_mode: "trusted-openings" }): CanonicalClearingStatementV2 {
  if (!checked.verification.verified || !checked.verification.snapshotHash) {
    throw new Error("canonical verifier did not verify the accepted-inventory result");
  }
  const status = checked.verification.status;
  if (status !== "OPTIMAL" && status !== "INFEASIBLE" && status !== "FEASIBLE_ONLY") {
    throw new Error(`unsupported canonical verifier status: ${status}`);
  }
  const roundId = bytesToHex(input.inventory.round.id, "round id");
  const policyRoot = bytesToHex(input.inventory.round.policy_root, "policy root");
  const inventoryRoot = bytesToHex(input.inventory.round.inventory_root, "inventory root");
  const acceptedRoot = bytesToHex(input.inventory.round.accepted_root, "accepted root");
  const result = checked.result as Record<string, unknown>;
  const transfers = status === "INFEASIBLE" ? [] : (() => {
    const raw = result.discharge;
    if (!Array.isArray(raw) || raw.length !== checked.snapshot.edges.length) {
      throw new Error("canonical discharge vector does not cover the accepted snapshot");
    }
    const net = checked.snapshot.parties.map(() => 0n);
    checked.snapshot.edges.forEach((edge, index) => {
      const item = raw[index] as { id?: unknown; amount?: unknown };
      if (item.id !== edge.id || typeof item.amount !== "string" || !/^(0|[1-9][0-9]*)$/.test(item.amount)) {
        throw new Error(`canonical discharge entry ${index} is malformed or out of order`);
      }
      const amount = BigInt(item.amount);
      if (amount < 0n || amount > BigInt(edge.amount)) throw new Error(`canonical discharge exceeds obligation ${edge.id}`);
      const debtor = checked.snapshot.parties.findIndex((party) => party.address === edge.debtor);
      const creditor = checked.snapshot.parties.findIndex((party) => party.address === edge.creditor);
      if (debtor < 0 || creditor < 0) throw new Error(`canonical edge ${edge.id} has an unknown participant`);
      net[debtor] = net[debtor]! + amount;
      net[creditor] = net[creditor]! - amount;
    });
    return transferPlan(checked.snapshot.parties.map((party) => party.address), net)
      .map((item) => ({ from: item.from, to: item.to, amount: item.amount }));
  })();
  const computedTransfersHash = status === "INFEASIBLE" ? null : transfersHash(transfers);
  if (status === "OPTIMAL" && result.transfers_hash !== computedTransfersHash) {
    throw new Error("independent canonical transfer reconstruction disagrees with the verified result");
  }
  const body = {
    schema_version: 2 as const,
    statement_type: "CC-CANONICAL-CLEARING-STATEMENT-V2" as const,
    privacy_mode: "trusted-openings" as const,
    binding: {
      network_passphrase: input.binding.networkPassphrase,
      contract_id: input.binding.contractId,
      asset_id: input.binding.assetId,
      round_id: roundId,
      round_epoch: input.binding.roundEpoch,
      ledger: input.binding.ledger,
      expires_ledger: input.inventory.round.expires_ledger,
      objective_version: input.binding.objectiveVersion,
    },
    inventory: {
      policy_root: policyRoot,
      inventory_root: inventoryRoot,
      accepted_root: acceptedRoot,
      declared_count: input.inventory.round.declared_count,
      accepted_count: input.inventory.round.accepted_count,
      participant_count: input.inventory.round.participants.length,
    },
    local_verification: {
      status,
      optimality_claimed_locally: status === "OPTIMAL",
    },
    public_settlement: {
      transfers,
      transfers_hash: computedTransfersHash,
    },
    proof_status: "NOT_PROVEN" as const,
    settlement_status: "NOT_SUBMITTED" as const,
  };
  return { ...body, statement_hash: hashCanonicalJson(body) };
}

/** Rebuild and compare a statement against the sealed inventory and its openings. */
export function verifyCanonicalClearingStatement(input: {
  binding: ConfidentialRoundBinding;
  inventory: ConfidentialSealedInventory;
  openings: AcceptedInventoryOpenings;
  statement: CanonicalClearingStatementV2;
}): { verified: true; statement_hash: string; privacy_mode: "trusted-openings" } {
  if (!input.statement || typeof input.statement !== "object" || Array.isArray(input.statement)) {
    throw new TypeError("canonical clearing statement must be an object");
  }
  const { statement_hash: submittedHash, ...body } = input.statement;
  if (typeof submittedHash !== "string" || hashCanonicalJson(body) !== submittedHash) {
    throw new Error("canonical clearing statement hash does not match its fields");
  }
  const expected = buildCanonicalClearingStatement(input);
  if (expected.statement_hash !== submittedHash) {
    throw new Error("canonical clearing statement does not match the sealed inventory and independently verified result");
  }
  return { verified: true, statement_hash: submittedHash, privacy_mode: "trusted-openings" };
}
