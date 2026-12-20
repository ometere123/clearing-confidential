/**
 * Trusted-opening bridge from a sealed Soroban inventory to Clearing's
 * canonical snapshot and optimizer. This verifies commitment openings and
 * exact accepted-record coverage; the caller sees every opening, so this is
 * not operator-private computation or a zero-knowledge clearing proof.
 */
import { hashCanonicalJson, verifyObligationCommitment, type ObligationCommitment } from "@clearing-confidential/privacy-core";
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
  obligations: ConfidentialOpening<ConfidentialObligationValue>[];
}

export interface CanonicalClearingStatementV1 {
  schema_version: 1;
  statement_type: "CC-CANONICAL-CLEARING-STATEMENT-V1";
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
  canonical: {
    status: "OPTIMAL" | "INFEASIBLE" | "FEASIBLE_ONLY";
    optimality_claimed: boolean;
    snapshot_hash: string;
    certificate_hash: string | null;
    weighted_discharge: string | null;
    total_discharged: string | null;
    cash_moved: string | null;
    residual: string | null;
    discharge: Array<{ obligation_id: string; amount: string; residual_liability: string }>;
    net_positions: Array<{ participant: string; net: string }>;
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

  const openingById = new Map<string, ConfidentialOpening<ConfidentialObligationValue>>();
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
 * Build a deterministic, versioned public statement from a complete accepted
 * inventory and its canonical verifier result. This is a signed/hashable input
 * for later proof and settlement work; it is not itself a proof and the process
 * still sees every opening.
 */
export function buildCanonicalClearingStatement(input: {
  binding: ConfidentialRoundBinding;
  inventory: ConfidentialSealedInventory;
  openings: AcceptedInventoryOpenings;
}): CanonicalClearingStatementV1 {
  const checked = solveAndVerifyAcceptedInventory(input);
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
  const certificateHash = checked.verification.certificateHash
    ?? (typeof result.certificate_hash === "string" ? result.certificate_hash : null);

  const discharge = status === "INFEASIBLE" ? [] : (() => {
    const raw = result.discharge;
    if (!Array.isArray(raw) || raw.length !== checked.snapshot.edges.length) {
      throw new Error("canonical discharge vector does not cover the accepted snapshot");
    }
    return checked.snapshot.edges.map((edge, index) => {
      const item = raw[index] as { id?: unknown; amount?: unknown };
      if (item.id !== edge.id || typeof item.amount !== "string" || !/^(0|[1-9][0-9]*)$/.test(item.amount)) {
        throw new Error(`canonical discharge entry ${index} is malformed or out of order`);
      }
      const amount = BigInt(item.amount);
      const remaining = BigInt(edge.amount) - amount;
      if (remaining < 0n) throw new Error(`canonical discharge exceeds obligation ${edge.id}`);
      return { obligation_id: edge.id, amount: amount.toString(), residual_liability: remaining.toString() };
    });
  })();
  const net = checked.snapshot.parties.map(() => 0n);
  if (status !== "INFEASIBLE") {
    checked.snapshot.edges.forEach((edge, index) => {
      const amount = BigInt(discharge[index]!.amount);
      const debtor = checked.snapshot.parties.findIndex((party) => party.address === edge.debtor);
      const creditor = checked.snapshot.parties.findIndex((party) => party.address === edge.creditor);
      if (debtor < 0 || creditor < 0) throw new Error(`canonical edge ${edge.id} has an unknown participant`);
      net[debtor] = net[debtor]! + amount;
      net[creditor] = net[creditor]! - amount;
    });
  }
  const netPositions = status === "INFEASIBLE" ? [] : checked.snapshot.parties.map((party, index) => ({
    participant: party.address,
    net: net[index]!.toString(),
  }));
  const transferEntries = status === "INFEASIBLE" ? [] : transferPlan(checked.snapshot.parties.map((party) => party.address), net);
  const transfers = transferEntries.map((item) => ({ from: item.from, to: item.to, amount: item.amount }));
  const weightedDischarge = status === "INFEASIBLE" ? null : checked.snapshot.edges.reduce(
    (sum, edge, index) => sum + BigInt(edge.weight) * BigInt(discharge[index]!.amount), 0n,
  ).toString();
  const totalDischarged = status === "INFEASIBLE" ? null : discharge.reduce((sum, item) => sum + BigInt(item.amount), 0n).toString();
  const cashMoved = status === "INFEASIBLE" ? null : transferEntries.reduce((sum, item) => sum + BigInt(item.amount), 0n).toString();
  const residual = status === "INFEASIBLE" ? null : discharge.reduce((sum, item) => sum + BigInt(item.residual_liability), 0n).toString();
  const computedTransfersHash = status === "INFEASIBLE" ? null : transfersHash(transferEntries);
  if (status === "OPTIMAL" && (result.W !== weightedDischarge || result.D !== totalDischarged
    || result.cash_moved !== cashMoved || result.residual !== residual
    || result.transfers_hash !== computedTransfersHash)) {
    throw new Error("independent canonical output reconstruction disagrees with the verified result");
  }
  const body = {
    schema_version: 1 as const,
    statement_type: "CC-CANONICAL-CLEARING-STATEMENT-V1" as const,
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
    canonical: {
      status,
      optimality_claimed: status === "OPTIMAL",
      snapshot_hash: checked.verification.snapshotHash,
      certificate_hash: certificateHash,
      weighted_discharge: weightedDischarge,
      total_discharged: totalDischarged,
      cash_moved: cashMoved,
      residual,
      discharge,
      net_positions: netPositions,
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
  statement: CanonicalClearingStatementV1;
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
