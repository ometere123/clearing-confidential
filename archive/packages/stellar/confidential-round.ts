import { hash, Keypair, StrKey } from "@stellar/stellar-sdk";
import {
  addr,
  bytes32,
  Chain,
  struct,
  u32,
  vec,
} from "./client";

export const CONFIDENTIAL_ROUND_INTERFACE_VERSION = 2 as const;
export const CONFIDENTIAL_OPENING_ATTESTATION_INTERFACE_VERSION = 2 as const;
export const CONFIDENTIAL_ROUND_MAX_PARTICIPANTS = 64;
export const CONFIDENTIAL_ROUND_MAX_INVENTORY_PAGE_SIZE = 32;
export const CONFIDENTIAL_ROUND_MAX_OBLIGATIONS = 512;

export interface ConfidentialParticipantPolicy {
  address: string;
  version: number;
  commitment: string;
}

export interface ConfidentialInventoryParticipant {
  address: string;
  version: number;
  commitment: Uint8Array;
}

export interface ConfidentialObligationRegistration {
  roundId: string;
  obligationId: string;
  debtor: string;
  creditor: string;
  commitment: string;
  ciphertextHash: string;
}

export interface ConfidentialInventoryPreview {
  inventory_root: Uint8Array;
  accepted_root: Uint8Array;
  declared_count: number;
  accepted_count: number;
  unresolved_count: number;
}

export interface ConfidentialObligationRecord {
  id: Uint8Array;
  debtor: string;
  creditor: string;
  commitment: Uint8Array;
  ciphertext_hash: Uint8Array;
  version: number;
  state: string | number;
}

export interface ConfidentialSealedInventory {
  round: {
    id: Uint8Array;
    state: string | number;
    participants: ConfidentialInventoryParticipant[];
    policy_root: Uint8Array;
    expires_ledger: number;
    inventory_root: Uint8Array | null;
    accepted_root: Uint8Array | null;
    declared_count: number;
    accepted_count: number;
  };
  records: ConfidentialObligationRecord[];
  computed_accepted_count: number;
  preview: ConfidentialInventoryPreview;
}

export interface ConfidentialOpeningAttestation {
  round_id: Uint8Array;
  id: Uint8Array;
  creditor: string;
  record_version: number;
  commitment: Uint8Array;
  ciphertext_hash: Uint8Array;
  digest: Uint8Array;
}

export interface ConfidentialOpeningAttestationRoot {
  round_id: Uint8Array;
  policy_root: Uint8Array;
  inventory_root: Uint8Array;
  accepted_root: Uint8Array;
  attestation_root: Uint8Array;
  expires_ledger: number;
  declared_count: number;
  accepted_count: number;
}

export interface ConfidentialBoundedOpeningAttestationRootV2 {
  encoding_version: 2;
  max_records: 4;
  round_id: Uint8Array;
  policy_root: Uint8Array;
  inventory_root: Uint8Array;
  accepted_root: Uint8Array;
  attestation_root: Uint8Array;
  expires_ledger: number;
  declared_count: number;
  accepted_count: number;
}

export interface ConfidentialOpeningRootPublicStatement {
  policyRoot: string;
  inventoryRoot: string;
  acceptedRoot: string;
  openingAttestationRoot: string;
  transferHigh: number;
  transferLow: number;
}

/** Public fields for the bounded inventory-root plus two-transfer experiment. */
export interface ConfidentialInventoryOutputPublicStatement {
  inventoryRoot: string;
  transferHigh: number;
  transferLow: number;
}

/** Public input ordering for the ten-field root-packed dual-certificate candidate. */
export const CONFIDENTIAL_ROOT_PACKED_DUAL_PUBLIC_INPUT_COUNT = 10 as const;

/** Decode the exact UltraHonk root-packed public input order without verifying its proof. */
export function decodeConfidentialRootPackedDualPublicInputs(
  publicInputs: readonly string[],
): ConfidentialOpeningRootPublicStatement {
  if (!Array.isArray(publicInputs) || publicInputs.length !== CONFIDENTIAL_ROOT_PACKED_DUAL_PUBLIC_INPUT_COUNT) {
    throw new TypeError("root-packed dual statement must contain exactly ten public fields");
  }
  const fields = publicInputs.map((value, index) => {
    if (typeof value !== "string" || !/^0x[0-9a-f]{64}$/.test(value)) {
      throw new TypeError(`root-packed public field ${index} must be canonical 32-byte lowercase hexadecimal`);
    }
    return Buffer.from(value.slice(2), "hex");
  });
  const root = (index: number, name: string) => {
    const high = fields[index]!;
    const low = fields[index + 1]!;
    if (high.subarray(0, 16).some((byte: number) => byte !== 0) || low.subarray(0, 16).some((byte: number) => byte !== 0)) {
      throw new RangeError(`${name} root limbs must be canonical zero-extended u128 values`);
    }
    return Buffer.concat([high.subarray(16), low.subarray(16)]).toString("hex");
  };
  const u16 = (index: number, name: string) => {
    const field = fields[index]!;
    if (field.subarray(0, 30).some((byte: number) => byte !== 0)) {
      throw new RangeError(`${name} must be a canonical u16 public field`);
    }
    return field.readUInt16BE(30);
  };
  return {
    policyRoot: root(0, "policy"),
    inventoryRoot: root(2, "inventory"),
    acceptedRoot: root(4, "accepted-set"),
    openingAttestationRoot: root(6, "opening-attestation"),
    transferHigh: u16(8, "transfer high"),
    transferLow: u16(9, "transfer low"),
  };
}

export interface ConfidentialOpeningRootStateBinding {
  status: "state_bound_proof_unverified";
  roundId: string;
  currentLedger: number;
  expiresLedger: number;
  transferHigh: number;
  transferLow: number;
}

export interface ConfidentialInventoryOutputStateBinding {
  status: "state_bound_proof_unverified";
  roundId: string;
  currentLedger: number;
  expiresLedger: number;
  inventoryRoot: string;
  transferHigh: number;
  transferLow: number;
}

export interface ConfidentialOpeningRootRpcObservation {
  endpoint: string;
  binding: ConfidentialOpeningRootStateBinding;
}

export interface ConfidentialOpeningRootRpcAgreement {
  status: "rpc_endpoints_agree_unverified";
  providerCount: number;
  endpointHosts: string[];
  observedLedgerMin: number;
  observedLedgerMax: number;
  roundId: string;
  expiresLedger: number;
  transferHigh: number;
  transferLow: number;
  administrativeIndependenceEstablished: false;
  ledgerInclusionAuthenticated: false;
}

/**
 * Require two or more distinct HTTPS RPC hosts to return a state binding for
 * the same statement. This detects disagreement and malformed endpoint
 * configuration; it is not a cryptographic ledger proof and does not prove
 * that the hosts have independent operators or infrastructure.
 */
export function assertConfidentialOpeningRootRpcAgreement(
  observations: ConfidentialOpeningRootRpcObservation[],
): ConfidentialOpeningRootRpcAgreement {
  if (observations.length < 2) throw new Error("opening-root RPC agreement requires at least two providers");
  const hosts = observations.map(({ endpoint }) => {
    let url: URL;
    try { url = new URL(endpoint); } catch { throw new TypeError("opening-root RPC endpoint must be an absolute HTTPS URL"); }
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password || url.search || url.hash) {
      throw new TypeError("opening-root RPC endpoint must use HTTPS without credentials, query or fragment");
    }
    return url.hostname.toLowerCase();
  });
  if (new Set(hosts).size !== hosts.length) throw new Error("opening-root RPC agreement requires distinct endpoint hosts");
  const first = observations[0]!.binding;
  if (first.status !== "state_bound_proof_unverified") throw new Error("RPC did not produce an explicit unverified state binding");
  for (const { binding } of observations) {
    if (binding.status !== "state_bound_proof_unverified"
      || binding.roundId !== first.roundId
      || binding.expiresLedger !== first.expiresLedger
      || binding.transferHigh !== first.transferHigh
      || binding.transferLow !== first.transferLow
      || !Number.isSafeInteger(binding.currentLedger) || binding.currentLedger < 1) {
      throw new Error("opening-root RPC providers disagree on round, expiry or public transfers");
    }
  }
  const ledgers = observations.map(({ binding }) => binding.currentLedger);
  return {
    status: "rpc_endpoints_agree_unverified",
    providerCount: observations.length,
    endpointHosts: hosts,
    observedLedgerMin: Math.min(...ledgers),
    observedLedgerMax: Math.max(...ledgers),
    roundId: first.roundId,
    expiresLedger: first.expiresLedger,
    transferHigh: first.transferHigh,
    transferLow: first.transferLow,
    administrativeIndependenceEstablished: false,
    ledgerInclusionAuthenticated: false,
  };
}

function validHex32(value: string, field: string): string {
  if (!/^[0-9a-f]{64}$/.test(value)) throw new TypeError(`${field} must be 32 lowercase hexadecimal bytes`);
  return value;
}

function validVersion(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > 0xffff_ffff) throw new TypeError(`${field} must be a positive u32`);
  return value;
}

function validLedger(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > 0xffff_ffff) throw new TypeError("expiresLedger must be a positive u32");
  return value;
}

function validU32(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0xffff_ffff) throw new TypeError(`${field} must be a u32`);
  return value;
}

function hex32(value: unknown, field: string): string {
  if (!(value instanceof Uint8Array) || value.length !== 32) throw new TypeError(`${field} must be 32 bytes`);
  return Buffer.from(value).toString("hex");
}

function sameBytes(left: unknown, right: unknown, field: string): boolean {
  return hex32(left, field) === hex32(right, field);
}

function u32be(value: number, field: string): Buffer {
  validU32(value, field);
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}

function recordStateCode(state: string | number): number {
  if (state === "Proposed" || state === 0 || state === "0") return 0;
  if (state === "Accepted" || state === 1 || state === "1") return 1;
  if (state === "Rejected" || state === 2 || state === "2") return 2;
  throw new TypeError("inventory record has an unknown state");
}

/** Recompute the published CC-ROUND-INVENTORY-V1 byte encoding from sealed state and page records. */
export function computeConfidentialInventoryRoots(input: {
  contractId: string;
  networkPassphrase: string;
  roundId: string;
  policyRoot: string;
  expiresLedger: number;
  records: ConfidentialObligationRecord[];
}): { inventoryRoot: string; acceptedRoot: string } {
  validHex32(input.roundId, "roundId");
  validHex32(input.policyRoot, "policyRoot");
  validLedger(input.expiresLedger);
  if (input.records.length > CONFIDENTIAL_ROUND_MAX_OBLIGATIONS) throw new RangeError("inventory exceeds the contract obligation bound");

  const header = Buffer.concat([
    Buffer.from("CC-ROUND-INVENTORY-V1", "ascii"),
    Buffer.from(hash(Buffer.from(input.networkPassphrase, "utf8"))),
    Buffer.from(addr(input.contractId).toXDR("raw")),
    Buffer.from(bytes32(input.roundId).toXDR("raw")),
    Buffer.from(input.policyRoot, "hex"),
    u32be(input.expiresLedger, "expiresLedger"),
    u32be(input.records.length, "record count"),
  ]);
  const allRecords: Buffer[] = [];
  const acceptedRecords: Buffer[] = [];
  const seen = new Set<string>();
  for (const record of input.records) {
    const id = hex32(record.id, "obligation id");
    const commitment = hex32(record.commitment, "obligation commitment");
    const ciphertextHash = hex32(record.ciphertext_hash, "ciphertext hash");
    validAccountAddress(record.debtor);
    validAccountAddress(record.creditor);
    if (record.debtor === record.creditor) throw new Error("inventory record has identical debtor and creditor");
    if (seen.has(id)) throw new Error("inventory has a duplicate obligation id");
    seen.add(id);
    const state = recordStateCode(record.state);
    const bytes = Buffer.concat([
      Buffer.from(id, "hex"),
      Buffer.from(addr(record.debtor).toXDR("raw")),
      Buffer.from(addr(record.creditor).toXDR("raw")),
      Buffer.from(commitment, "hex"),
      Buffer.from(ciphertextHash, "hex"),
      u32be(validVersion(record.version, "record version"), "record version"),
      u32be(state, "record state"),
    ]);
    allRecords.push(bytes);
    if (state === 1) acceptedRecords.push(bytes);
  }
  const acceptedHeader = Buffer.concat([header, Buffer.from("ACCEPTED", "ascii")]);
  return {
    inventoryRoot: Buffer.from(hash(Buffer.concat([header, ...allRecords]))).toString("hex"),
    acceptedRoot: Buffer.from(hash(Buffer.concat([acceptedHeader, ...acceptedRecords]))).toString("hex"),
  };
}

/** Recompute the V1 aggregate root from a sealed snapshot and every accepted record's assertion. */
export function computeConfidentialOpeningAttestationRoot(input: {
  contractId: string;
  networkPassphrase: string;
  inventory: ConfidentialSealedInventory;
  attestations: ConfidentialOpeningAttestation[];
}): string {
  const { contractId, networkPassphrase, inventory, attestations } = input;
  const { round, records } = inventory;
  if (round.state !== "Sealed" && round.state !== 1 && round.state !== "1") throw new Error("opening-attestation root requires a sealed round");
  if (!round.inventory_root || !round.accepted_root) throw new Error("sealed round is missing its inventory roots");
  const roundId = hex32(round.id, "round id");
  const policyRoot = hex32(round.policy_root, "policy root");
  const inventoryRoot = hex32(round.inventory_root, "inventory root");
  const acceptedRoot = hex32(round.accepted_root, "accepted root");
  if (computeConfidentialPolicyRoot({ contractId, networkPassphrase, roundId, participants: round.participants }) !== policyRoot) {
    throw new Error("opening-attestation root has a mismatched policy root");
  }
  const recomputedRoots = computeConfidentialInventoryRoots({
    contractId,
    networkPassphrase,
    roundId,
    policyRoot,
    expiresLedger: round.expires_ledger,
    records,
  });
  const acceptedRecords = records.filter((record) => recordStateCode(record.state) === 1);
  if (records.length !== round.declared_count
    || records.length !== inventory.preview.declared_count
    || acceptedRecords.length !== round.accepted_count
    || acceptedRecords.length !== inventory.preview.accepted_count
    || acceptedRecords.length !== inventory.computed_accepted_count
    || recomputedRoots.inventoryRoot !== inventoryRoot
    || recomputedRoots.acceptedRoot !== acceptedRoot
    || hex32(inventory.preview.inventory_root, "preview inventory root") !== inventoryRoot
    || hex32(inventory.preview.accepted_root, "preview accepted root") !== acceptedRoot) {
    throw new Error("opening-attestation root inventory does not match the sealed snapshot");
  }

  const byId = new Map<string, ConfidentialOpeningAttestation>();
  for (const attestation of attestations) {
    const id = hex32(attestation.id, "attested obligation id");
    if (byId.has(id)) throw new Error("opening-attestation root has duplicate record assertions");
    byId.set(id, attestation);
  }
  if (byId.size !== acceptedRecords.length) throw new Error("opening-attestation root requires exactly one assertion per accepted record");

  const networkId = Buffer.from(hash(Buffer.from(networkPassphrase, "utf8")));
  const attestationRecords = acceptedRecords.map((record) => {
    const id = hex32(record.id, "obligation id");
    const attestation = byId.get(id);
    if (!attestation) throw new Error("opening-attestation root is missing an accepted record assertion");
    const commitment = hex32(record.commitment, "obligation commitment");
    const ciphertextHash = hex32(record.ciphertext_hash, "ciphertext hash");
    const recordVersion = validVersion(record.version, "record version");
    if (hex32(attestation.round_id, "attestation round id") !== roundId
      || hex32(attestation.id, "attested obligation id") !== id
      || attestation.creditor !== record.creditor
      || validVersion(attestation.record_version, "attested record version") !== recordVersion
      || hex32(attestation.commitment, "attested commitment") !== commitment
      || hex32(attestation.ciphertext_hash, "attested ciphertext hash") !== ciphertextHash) {
      throw new Error("opening-attestation metadata does not match the accepted sealed record");
    }
    const digest = hex32(attestation.digest, "opening-attestation digest");
    const expectedDigest = Buffer.from(hash(Buffer.concat([
      Buffer.from("CC-RECIPIENT-OPENING-ATTESTATION-V2", "ascii"),
      networkId,
      Buffer.from(addr(contractId).toXDR("raw")),
      Buffer.from(roundId, "hex"),
      Buffer.from(id, "hex"),
      Buffer.from(addr(record.creditor).toXDR("raw")),
      u32be(recordVersion, "record version"),
      Buffer.from(commitment, "hex"),
      Buffer.from(ciphertextHash, "hex"),
    ]))).toString("hex");
    if (digest !== expectedDigest) throw new Error("opening-attestation digest does not match the contract encoding");
    return Buffer.concat([
      Buffer.from(id, "hex"),
      u32be(recordVersion, "record version"),
      Buffer.from(addr(record.creditor).toXDR("raw")),
      Buffer.from(commitment, "hex"),
      Buffer.from(ciphertextHash, "hex"),
      Buffer.from(digest, "hex"),
    ]);
  });
  const rootBytes = Buffer.concat([
    Buffer.from("CC-OPENING-ATTESTATION-ROOT-V1", "ascii"),
    networkId,
    Buffer.from(addr(contractId).toXDR("raw")),
    Buffer.from(roundId, "hex"),
    Buffer.from(policyRoot, "hex"),
    Buffer.from(inventoryRoot, "hex"),
    Buffer.from(acceptedRoot, "hex"),
    u32be(round.expires_ledger, "expires ledger"),
    u32be(round.declared_count, "declared count"),
    u32be(round.accepted_count, "accepted count"),
    ...attestationRecords,
  ]);
  return Buffer.from(hash(rootBytes)).toString("hex");
}

/**
 * Experimental bounded V2 root codec for at most four declared records.
 * Inventory V1 already commits every ordered record and its state. The V2
 * accepted root therefore commits the inventory root and accepted count,
 * while the attestation root hashes exactly four digest slots (zero padded).
 * This removes the 2^n accepted-subset hash fan-out used by the first circuit.
 */
export function computeConfidentialBoundedOpeningRootsV2(input: {
  contractId: string;
  networkPassphrase: string;
  inventory: ConfidentialSealedInventory;
  attestations: ConfidentialOpeningAttestation[];
}): {
  encodingVersion: 2;
  maxRecords: 4;
  acceptedRoot: string;
  attestationRoot: string;
} {
  const { contractId, networkPassphrase, inventory, attestations } = input;
  const { round, records } = inventory;
  if (records.length > 4) throw new RangeError("bounded opening root V2 accepts at most four records");
  // Reuse the V1 checker to validate the complete sealed inventory, exact
  // accepted-record assertion set, and each creditor digest before encoding.
  computeConfidentialOpeningAttestationRoot(input);
  const roundId = hex32(round.id, "round id");
  const policyRoot = hex32(round.policy_root, "policy root");
  const inventoryRoot = hex32(round.inventory_root!, "inventory root");
  const acceptedCount = records.filter((record) => recordStateCode(record.state) === 1).length;
  const networkId = Buffer.from(hash(Buffer.from(networkPassphrase, "utf8")));
  const contractXdr = Buffer.from(addr(contractId).toXDR("raw"));
  const acceptedRoot = Buffer.from(hash(Buffer.concat([
    Buffer.from("CC-ROUND-ACCEPTED-SET-V2-BOUNDED4", "ascii"),
    networkId,
    contractXdr,
    Buffer.from(roundId, "hex"),
    Buffer.from(policyRoot, "hex"),
    Buffer.from(inventoryRoot, "hex"),
    u32be(round.expires_ledger, "expires ledger"),
    u32be(records.length, "declared count"),
    u32be(acceptedCount, "accepted count"),
  ]))).toString("hex");
  const byId = new Map(attestations.map((attestation) => [hex32(attestation.id, "attested obligation id"), attestation]));
  const slots = records.map((record) => {
    if (recordStateCode(record.state) !== 1) return Buffer.alloc(32);
    const attestation = byId.get(hex32(record.id, "obligation id"));
    if (!attestation) throw new Error("bounded opening root V2 is missing an accepted assertion");
    return Buffer.from(hex32(attestation.digest, "opening-attestation digest"), "hex");
  });
  while (slots.length < 4) slots.push(Buffer.alloc(32));
  const attestationRoot = Buffer.from(hash(Buffer.concat([
    Buffer.from("CC-OPENING-ATTESTATION-ROOT-V2-BOUNDED4", "ascii"),
    networkId,
    contractXdr,
    Buffer.from(roundId, "hex"),
    Buffer.from(policyRoot, "hex"),
    Buffer.from(inventoryRoot, "hex"),
    Buffer.from(acceptedRoot, "hex"),
    u32be(round.expires_ledger, "expires ledger"),
    u32be(records.length, "declared count"),
    u32be(acceptedCount, "accepted count"),
    ...slots,
  ]))).toString("hex");
  return { encodingVersion: 2, maxRecords: 4, acceptedRoot, attestationRoot };
}

/**
 * Bind a verifier-decoded public statement to a freshly fetched V3 snapshot.
 * This checks state/root freshness only; callers must separately verify the
 * proof and authenticate the source of the contract snapshot.
 */
export function assertConfidentialOpeningRootStatementMatchesSealedState(input: {
  contractId: string;
  networkPassphrase: string;
  currentLedger: number;
  inventory: ConfidentialSealedInventory;
  attestations: ConfidentialOpeningAttestation[];
  onChainRoot: ConfidentialOpeningAttestationRoot;
  statement: ConfidentialOpeningRootPublicStatement;
}): ConfidentialOpeningRootStateBinding {
  const { contractId, networkPassphrase, currentLedger, inventory, attestations, onChainRoot, statement } = input;
  if (!Number.isSafeInteger(currentLedger) || currentLedger < 1 || currentLedger > 0xffff_ffff) {
    throw new TypeError("current ledger must be a positive u32");
  }
  const round = inventory.round;
  if (round.state !== "Sealed" && round.state !== 1 && round.state !== "1") {
    throw new Error("confidential proof statement requires an active sealed round");
  }
  const roundId = hex32(round.id, "round id");
  const policyRoot = hex32(round.policy_root, "policy root");
  const inventoryRoot = hex32(round.inventory_root, "inventory root");
  const acceptedRoot = hex32(round.accepted_root, "accepted root");
  const expiresLedger = validLedger(round.expires_ledger);
  if (currentLedger > expiresLedger) throw new Error("confidential proof statement is bound to an expired round");

  if (hex32(onChainRoot.round_id, "on-chain opening root round id") !== roundId
    || hex32(onChainRoot.policy_root, "on-chain opening root policy root") !== policyRoot
    || hex32(onChainRoot.inventory_root, "on-chain opening root inventory root") !== inventoryRoot
    || hex32(onChainRoot.accepted_root, "on-chain opening root accepted root") !== acceptedRoot
    || validLedger(onChainRoot.expires_ledger) !== expiresLedger
    || validU32(onChainRoot.declared_count, "on-chain opening root declared count") !== round.declared_count
    || validU32(onChainRoot.accepted_count, "on-chain opening root accepted count") !== round.accepted_count) {
    throw new Error("on-chain opening root metadata does not match the sealed inventory snapshot");
  }

  const recomputedOpeningRoot = computeConfidentialOpeningAttestationRoot({
    contractId,
    networkPassphrase,
    inventory,
    attestations,
  });
  if (recomputedOpeningRoot !== hex32(onChainRoot.attestation_root, "on-chain opening attestation root")) {
    throw new Error("recomputed opening-attestation root differs from current contract state");
  }
  if (validHex32(statement.policyRoot, "statement policy root") !== policyRoot
    || validHex32(statement.inventoryRoot, "statement inventory root") !== inventoryRoot
    || validHex32(statement.acceptedRoot, "statement accepted root") !== acceptedRoot
    || validHex32(statement.openingAttestationRoot, "statement opening attestation root") !== recomputedOpeningRoot) {
    throw new Error("public proof statement roots do not match the fresh sealed inventory");
  }
  if (!Number.isSafeInteger(statement.transferHigh) || statement.transferHigh < 0 || statement.transferHigh > 0xffff
    || !Number.isSafeInteger(statement.transferLow) || statement.transferLow < 0 || statement.transferLow > 0xffff) {
    throw new TypeError("public proof transfers must be canonical u16 integers");
  }

  return {
    status: "state_bound_proof_unverified",
    roundId,
    currentLedger,
    expiresLedger,
    transferHigh: statement.transferHigh,
    transferLow: statement.transferLow,
  };
}

/**
 * Match an inventory-root/output-only proof statement to a freshly reconstructed
 * sealed inventory. This adapter authenticates neither the RPC response nor the
 * proof itself; the proof and ledger state remain separate caller duties.
 */
export function assertConfidentialInventoryOutputStatementMatchesSealedState(input: {
  currentLedger: number;
  inventory: ConfidentialSealedInventory;
  statement: ConfidentialInventoryOutputPublicStatement;
}): ConfidentialInventoryOutputStateBinding {
  const { currentLedger, inventory, statement } = input;
  if (!Number.isSafeInteger(currentLedger) || currentLedger < 1 || currentLedger > 0xffff_ffff) {
    throw new TypeError("current ledger must be a positive u32");
  }
  const round = inventory.round;
  if (round.state !== "Sealed" && round.state !== 1 && round.state !== "1") {
    throw new Error("inventory output proof statement requires an active sealed round");
  }
  const roundId = hex32(round.id, "round id");
  const expiresLedger = validLedger(round.expires_ledger);
  if (currentLedger > expiresLedger) throw new Error("inventory output proof statement is bound to an expired round");
  const inventoryRoot = hex32(round.inventory_root, "inventory root");
  if (validHex32(statement.inventoryRoot, "statement inventory root") !== inventoryRoot) {
    throw new Error("inventory output proof root does not match the freshly reconstructed sealed inventory");
  }
  if (!Number.isSafeInteger(statement.transferHigh) || statement.transferHigh < 0 || statement.transferHigh > 0xffff
    || !Number.isSafeInteger(statement.transferLow) || statement.transferLow < 0 || statement.transferLow > 0xffff) {
    throw new TypeError("public proof transfers must be canonical u16 integers");
  }
  return {
    status: "state_bound_proof_unverified",
    roundId,
    currentLedger,
    expiresLedger,
    inventoryRoot,
    transferHigh: statement.transferHigh,
    transferLow: statement.transferLow,
  };
}

/** Recompute the contract's CC-POLICY-ROOT-V1 encoding from the returned participant commitments. */
export function computeConfidentialPolicyRoot(input: {
  contractId: string;
  networkPassphrase: string;
  roundId: string;
  participants: ConfidentialInventoryParticipant[];
}): string {
  validHex32(input.roundId, "roundId");
  if (input.participants.length < 2 || input.participants.length > CONFIDENTIAL_ROUND_MAX_PARTICIPANTS) {
    throw new RangeError("participant count must be between 2 and 64");
  }
  const seen = new Set<string>();
  const body = input.participants.map((participant) => {
    validAccountAddress(participant.address);
    if (seen.has(participant.address)) throw new Error("policy commitments contain a duplicate participant");
    seen.add(participant.address);
    return Buffer.concat([
      Buffer.from(addr(participant.address).toXDR("raw")),
      u32be(validVersion(participant.version, "policy version"), "policy version"),
      Buffer.from(hex32(participant.commitment, "policy commitment"), "hex"),
    ]);
  });
  const preimage = Buffer.concat([
    Buffer.from("CC-POLICY-ROOT-V1", "ascii"),
    Buffer.from(hash(Buffer.from(input.networkPassphrase, "utf8"))),
    Buffer.from(addr(input.contractId).toXDR("raw")),
    Buffer.from(input.roundId, "hex"),
    u32be(input.participants.length, "participant count"),
    ...body,
  ]);
  return Buffer.from(hash(preimage)).toString("hex");
}

function validAccountAddress(value: string): string {
  if (!/^G[A-Z2-7]{55}$/.test(value)) throw new TypeError("participant address must be a Stellar account address");
  StrKey.decodeEd25519PublicKey(value);
  return value;
}

function compareAccountAddresses(left: string, right: string): number {
  const a = Buffer.from(StrKey.decodeEd25519PublicKey(left));
  const b = Buffer.from(StrKey.decodeEd25519PublicKey(right));
  return Buffer.compare(a, b);
}

function sameUniqueAddresses(addresses: string[], count: number): boolean {
  return addresses.length === count && new Set(addresses).size === count;
}

/** Versioned client for the inventory-only confidential-round Soroban ABI. */
export class ConfidentialRoundClient {
  constructor(readonly chain: Chain, readonly contractId: string) {
    // Fail locally before constructing an operation for a malformed contract address.
    addr(contractId);
  }

  async openRound(
    relayer: Keypair,
    roundId: string,
    participants: ConfidentialParticipantPolicy[],
    expiresLedger: number,
    participantSigners: Keypair[],
  ) {
    validHex32(roundId, "roundId");
    validLedger(expiresLedger);
    if (participants.length < 2 || participants.length > CONFIDENTIAL_ROUND_MAX_PARTICIPANTS) {
      throw new RangeError("participant count must be between 2 and 64");
    }
    const normalized = participants.map((entry) => {
      validAccountAddress(entry.address);
      validVersion(entry.version, "policy version");
      validHex32(entry.commitment, "policy commitment");
      return { ...entry };
    }).sort((left, right) => compareAccountAddresses(left.address, right.address));
    const required = normalized.map(({ address }) => address);
    const supplied = participantSigners.map((pair) => pair.publicKey()).sort(compareAccountAddresses);
    if (!sameUniqueAddresses(supplied, required.length) || supplied.some((value, index) => value !== required[index])) {
      throw new Error("openRound requires exactly the listed participant signers");
    }
    const participantSet = vec(normalized.map((entry) => struct({
      address: addr(entry.address),
      version: u32(entry.version),
      commitment: bytes32(entry.commitment),
    })));
    return this.chain.invoke(relayer, this.contractId, "open_round", [bytes32(roundId), participantSet, u32(expiresLedger)], participantSigners);
  }

  async registerObligation(relayer: Keypair, record: ConfidentialObligationRegistration, debtorSigner: Keypair) {
    validHex32(record.roundId, "roundId");
    validHex32(record.obligationId, "obligationId");
    validHex32(record.commitment, "commitment");
    validHex32(record.ciphertextHash, "ciphertextHash");
    validAccountAddress(record.debtor);
    validAccountAddress(record.creditor);
    if (record.debtor === record.creditor) throw new Error("debtor and creditor must differ");
    if (debtorSigner.publicKey() !== record.debtor) throw new Error("registerObligation requires the named debtor signer");
    return this.chain.invoke(relayer, this.contractId, "register_obligation", [
      bytes32(record.roundId),
      bytes32(record.obligationId),
      addr(record.debtor),
      addr(record.creditor),
      bytes32(record.commitment),
      bytes32(record.ciphertextHash),
    ], [debtorSigner]);
  }

  async acceptObligation(relayer: Keypair, roundId: string, obligationId: string, expectedVersion: number, creditorSigner: Keypair) {
    validHex32(roundId, "roundId");
    validHex32(obligationId, "obligationId");
    validVersion(expectedVersion, "expectedVersion");
    return this.chain.invoke(relayer, this.contractId, "accept_obligation", [
      bytes32(roundId), bytes32(obligationId), u32(expectedVersion),
    ], [creditorSigner]);
  }

  async rejectObligation(relayer: Keypair, roundId: string, obligationId: string, expectedVersion: number, creditorSigner: Keypair) {
    validHex32(roundId, "roundId");
    validHex32(obligationId, "obligationId");
    validVersion(expectedVersion, "expectedVersion");
    return this.chain.invoke(relayer, this.contractId, "reject_obligation", [
      bytes32(roundId), bytes32(obligationId), u32(expectedVersion),
    ], [creditorSigner]);
  }

  async previewRoots(source: string, roundId: string) {
    validHex32(roundId, "roundId");
    return this.chain.read<ConfidentialInventoryPreview>(source, this.contractId, "preview_roots", [bytes32(roundId)]);
  }

  async sealRound(relayer: Keypair, roundId: string, inventoryRoot: string, acceptedRoot: string, participantSigners: Keypair[]) {
    validHex32(roundId, "roundId");
    validHex32(inventoryRoot, "inventoryRoot");
    validHex32(acceptedRoot, "acceptedRoot");
    const liveRound = await this.getRound<{ participants: Array<{ address: string }> }>(relayer.publicKey(), roundId);
    const expected = liveRound.participants.map(({ address }) => address).sort(compareAccountAddresses);
    const signers = participantSigners.map((pair) => pair.publicKey()).sort(compareAccountAddresses);
    if (expected.length < 2 || expected.length > CONFIDENTIAL_ROUND_MAX_PARTICIPANTS
      || signers.length !== expected.length || signers.some((address, index) => address !== expected[index])) {
      throw new Error("sealRound requires exactly the listed participant signers");
    }
    return this.chain.invoke(relayer, this.contractId, "seal_round", [
      bytes32(roundId), bytes32(inventoryRoot), bytes32(acceptedRoot),
    ], participantSigners);
  }

  /**
   * Record a creditor's on-chain assertion for one exact accepted record.
   * Call this only after that creditor has independently opened and checked its
   * encrypted envelope. The contract authenticates the creditor and binds the
   * public record metadata; it cannot prove decryption or commitment opening.
   */
  async submitCreditorOpeningAttestation(relayer: Keypair, roundId: string, obligationId: string, creditorSigner: Keypair) {
    validHex32(roundId, "roundId");
    validHex32(obligationId, "obligationId");
    const sealed = await this.getSealedInventory(relayer.publicKey(), roundId);
    const record = sealed.records.find((candidate) => hex32(candidate.id, "obligation id") === obligationId);
    if (!record || recordStateCode(record.state) !== 1) throw new Error("opening attestation requires an accepted sealed record");
    if (record.creditor !== creditorSigner.publicKey()) throw new Error("opening attestation requires the accepted record's creditor signer");
    return this.chain.invoke(relayer, this.contractId, "attest_accepted_opening", [
      bytes32(roundId),
      bytes32(obligationId),
      u32(validVersion(record.version, "record version")),
      bytes32(hex32(record.commitment, "commitment")),
      bytes32(hex32(record.ciphertext_hash, "ciphertext hash")),
    ], [creditorSigner]);
  }

  /** Seal creditor assertions against a freshly checked live inventory snapshot. */
  async sealOpeningAttestations(relayer: Keypair, roundId: string, participantSigners: Keypair[]) {
    validHex32(roundId, "roundId");
    const sealed = await this.getSealedInventory(relayer.publicKey(), roundId);
    const expected = sealed.round.participants.map(({ address }) => address).sort(compareAccountAddresses);
    const supplied = participantSigners.map((pair) => pair.publicKey()).sort(compareAccountAddresses);
    if (expected.length < 2 || expected.length > CONFIDENTIAL_ROUND_MAX_PARTICIPANTS
      || supplied.length !== expected.length || supplied.some((address, index) => address !== expected[index])) {
      throw new Error("sealOpeningAttestations requires exactly the listed participant signers");
    }
    if (!sealed.round.inventory_root || !sealed.round.accepted_root) throw new Error("sealed inventory roots are unavailable");
    return this.chain.invoke(relayer, this.contractId, "seal_opening_attestations", [
      bytes32(roundId),
      bytes32(hex32(sealed.round.inventory_root, "inventory root")),
      bytes32(hex32(sealed.round.accepted_root, "accepted root")),
    ], participantSigners);
  }

  /** Seal the versioned fixed-four-slot proof-circuit root candidate. */
  async sealOpeningAttestationsV2Bounded4(relayer: Keypair, roundId: string, participantSigners: Keypair[]) {
    validHex32(roundId, "roundId");
    const sealed = await this.getSealedInventory(relayer.publicKey(), roundId);
    if (sealed.records.length > 4) throw new RangeError("V2 bounded opening root supports at most four records");
    const expected = sealed.round.participants.map(({ address }) => address).sort(compareAccountAddresses);
    const supplied = participantSigners.map((pair) => pair.publicKey()).sort(compareAccountAddresses);
    if (expected.length < 2 || expected.length > CONFIDENTIAL_ROUND_MAX_PARTICIPANTS
      || supplied.length !== expected.length || supplied.some((address, index) => address !== expected[index])) {
      throw new Error("sealOpeningAttestationsV2Bounded4 requires exactly the listed participant signers");
    }
    if (!sealed.round.inventory_root) throw new Error("sealed inventory root is unavailable");
    return this.chain.invoke(relayer, this.contractId, "seal_opening_v2_bounded4", [
      bytes32(roundId),
      bytes32(hex32(sealed.round.inventory_root, "inventory root")),
    ], participantSigners);
  }

  async getOpeningAttestation(source: string, roundId: string, obligationId: string) {
    validHex32(roundId, "roundId");
    validHex32(obligationId, "obligationId");
    return this.chain.read<ConfidentialOpeningAttestation>(source, this.contractId, "get_opening_attestation", [
      bytes32(roundId), bytes32(obligationId),
    ]);
  }

  async getOpeningAttestationRoot(source: string, roundId: string) {
    validHex32(roundId, "roundId");
    return this.chain.read<ConfidentialOpeningAttestationRoot>(source, this.contractId, "get_opening_attestation_root", [bytes32(roundId)]);
  }

  async getOpeningAttestationRootV2Bounded4(source: string, roundId: string) {
    validHex32(roundId, "roundId");
    return this.chain.read<ConfidentialBoundedOpeningAttestationRootV2>(
      source,
      this.contractId,
      "get_opening_root_v2_bounded4",
      [bytes32(roundId)],
    );
  }

  /**
   * Fetch sealed V3 state and bind a decoded proof statement to its roots.
   * The result is still explicitly unverified: this does not verify the proof,
   * authenticate the RPC provider, or authorize settlement.
   */
  async bindOpeningRootStatementToCurrentState(
    source: string,
    roundId: string,
    statement: ConfidentialOpeningRootPublicStatement,
  ): Promise<ConfidentialOpeningRootStateBinding> {
    validHex32(roundId, "roundId");
    const inventory = await this.getSealedInventory(source, roundId);
    if (hex32(inventory.round.id, "returned round id") !== roundId) {
      throw new Error("RPC returned a different confidential round");
    }
    const [onChainRoot, attestations] = await Promise.all([
      this.getOpeningAttestationRoot(source, roundId),
      Promise.all(inventory.records
        .filter((record) => recordStateCode(record.state) === 1)
        .map((record) => this.getOpeningAttestation(
          source,
          roundId,
          hex32(record.id, "accepted obligation id"),
        ))),
    ]);
    return assertConfidentialOpeningRootStatementMatchesSealedState({
      contractId: this.contractId,
      networkPassphrase: this.chain.cfg.passphrase,
      currentLedger: await this.chain.latestLedger(),
      inventory,
      attestations,
      onChainRoot,
      statement,
    });
  }

  /**
   * Decode the experimental ten-field UltraHonk statement and bind its four
   * roots and two public transfers to fresh sealed state. This still does not
   * verify the proof or authenticate the RPC snapshot.
   */
  async bindRootPackedDualStatementToCurrentState(
    source: string,
    roundId: string,
    publicInputs: readonly string[],
  ): Promise<ConfidentialOpeningRootStateBinding> {
    return this.bindOpeningRootStatementToCurrentState(
      source,
      roundId,
      decodeConfidentialRootPackedDualPublicInputs(publicInputs),
    );
  }

  /**
   * Reconstruct a complete sealed inventory before binding the bounded
   * inventory-root/output statement. The returned status deliberately says
   * the proof is unverified; callers must still verify it separately.
   */
  async bindInventoryOutputStatementToCurrentState(
    source: string,
    roundId: string,
    statement: ConfidentialInventoryOutputPublicStatement,
  ): Promise<ConfidentialInventoryOutputStateBinding> {
    validHex32(roundId, "roundId");
    const inventory = await this.getSealedInventory(source, roundId);
    if (hex32(inventory.round.id, "returned round id") !== roundId) {
      throw new Error("RPC returned a different confidential round");
    }
    return assertConfidentialInventoryOutputStatementMatchesSealedState({
      currentLedger: await this.chain.latestLedger(),
      inventory,
      statement,
    });
  }

  async cancelRound(relayer: Keypair, roundId: string, participantSigners: Keypair[]) {
    validHex32(roundId, "roundId");
    const liveRound = await this.getRound<{ participants: Array<{ address: string }> }>(relayer.publicKey(), roundId);
    const expected = liveRound.participants.map(({ address }) => address).sort(compareAccountAddresses);
    const signers = participantSigners.map((pair) => pair.publicKey()).sort(compareAccountAddresses);
    if (expected.length < 2 || expected.length > CONFIDENTIAL_ROUND_MAX_PARTICIPANTS
      || signers.length !== expected.length || signers.some((address, index) => address !== expected[index])) {
      throw new Error("cancelRound requires exactly the listed participant signers");
    }
    return this.chain.invoke(relayer, this.contractId, "cancel_round", [bytes32(roundId)], participantSigners);
  }

  async expireRound(relayer: Keypair, roundId: string) {
    validHex32(roundId, "roundId");
    return this.chain.invoke(relayer, this.contractId, "expire_round", [bytes32(roundId)]);
  }

  async getRound<T = unknown>(source: string, roundId: string): Promise<T> {
    validHex32(roundId, "roundId");
    return this.chain.read<T>(source, this.contractId, "get_round", [bytes32(roundId)]);
  }

  async getInventoryPage(source: string, roundId: string, offset: number, limit = CONFIDENTIAL_ROUND_MAX_INVENTORY_PAGE_SIZE) {
    validHex32(roundId, "roundId");
    validU32(offset, "offset");
    validU32(limit, "limit");
    if (limit < 1 || limit > CONFIDENTIAL_ROUND_MAX_INVENTORY_PAGE_SIZE) {
      throw new RangeError(`inventory page limit must be between 1 and ${CONFIDENTIAL_ROUND_MAX_INVENTORY_PAGE_SIZE}`);
    }
    return this.chain.read<ConfidentialObligationRecord[]>(source, this.contractId, "get_inventory_page", [
      bytes32(roundId), u32(offset), u32(limit),
    ]);
  }

  /**
   * Read every registered record from a sealed round, reconstruct the
   * participant-policy, inventory and accepted roots from returned state, and
   * compare them with sealed values and the contract preview. This checks
   * public record integrity, not private witness openings.
   */
  async getSealedInventory(source: string, roundId: string): Promise<ConfidentialSealedInventory> {
    validHex32(roundId, "roundId");
    const round = await this.getRound<ConfidentialSealedInventory["round"]>(source, roundId);
    if (round.state !== "Sealed" && round.state !== 1 && round.state !== "1") {
      throw new Error("inventory round is not sealed");
    }
    const declared = validU32(round.declared_count, "declared_count");
    const accepted = validU32(round.accepted_count, "accepted_count");
    if (declared > CONFIDENTIAL_ROUND_MAX_OBLIGATIONS || accepted > declared) {
      throw new Error("sealed inventory counts are outside the contract bounds");
    }
    const localPolicyRoot = computeConfidentialPolicyRoot({
      contractId: this.contractId,
      networkPassphrase: this.chain.cfg.passphrase,
      roundId,
      participants: round.participants,
    });
    if (localPolicyRoot !== hex32(round.policy_root, "policy_root")) throw new Error("participant policies do not reconstruct the sealed policy root");

    const records: ConfidentialObligationRecord[] = [];
    const seen = new Set<string>();
    for (let offset = 0; offset < declared; offset += CONFIDENTIAL_ROUND_MAX_INVENTORY_PAGE_SIZE) {
      const limit = Math.min(CONFIDENTIAL_ROUND_MAX_INVENTORY_PAGE_SIZE, declared - offset);
      const page = await this.getInventoryPage(source, roundId, offset, limit);
      if (page.length !== limit) throw new Error("inventory page coverage does not match the sealed declared count");
      for (const record of page) {
        const id = hex32(record.id, "obligation id");
        hex32(record.commitment, "obligation commitment");
        hex32(record.ciphertext_hash, "ciphertext hash");
        if (seen.has(id)) throw new Error("sealed inventory contains a duplicate obligation id");
        seen.add(id);
        records.push(record);
      }
    }
    if (records.length !== declared) throw new Error("inventory pages do not cover every declared obligation");

    const isAccepted = (state: string | number) => state === "Accepted" || state === 1 || state === "1";
    const isUnresolved = (state: string | number) => state === "Proposed" || state === 0 || state === "0";
    if (records.some((record) => !isAccepted(record.state) && !isUnresolved(record.state)
      && record.state !== "Rejected" && record.state !== 2 && record.state !== "2")) {
      throw new Error("sealed inventory contains an unknown obligation state");
    }
    const computedAccepted = records.filter((record) => isAccepted(record.state)).length;
    if (computedAccepted !== accepted || records.some((record) => isUnresolved(record.state))) {
      throw new Error("record states disagree with sealed accepted counts or include unresolved obligations");
    }

    const locallyComputed = computeConfidentialInventoryRoots({
      contractId: this.contractId,
      networkPassphrase: this.chain.cfg.passphrase,
      roundId,
      policyRoot: hex32(round.policy_root, "policy_root"),
      expiresLedger: validLedger(round.expires_ledger),
      records,
    });
    if (!round.inventory_root || !round.accepted_root
      || locallyComputed.inventoryRoot !== hex32(round.inventory_root, "inventory_root")
      || locallyComputed.acceptedRoot !== hex32(round.accepted_root, "accepted_root")) {
      throw new Error("locally recomputed inventory roots disagree with the sealed inventory");
    }

    const preview = await this.previewRoots(source, roundId);
    if (preview.declared_count !== declared || preview.accepted_count !== accepted || preview.unresolved_count !== 0) {
      throw new Error("preview counts disagree with the sealed inventory");
    }
    if (!sameBytes(preview.inventory_root, round.inventory_root, "inventory root")
      || !sameBytes(preview.accepted_root, round.accepted_root, "accepted root")) {
      throw new Error("preview roots disagree with the sealed inventory");
    }
    return { round, records, computed_accepted_count: computedAccepted, preview };
  }
}
