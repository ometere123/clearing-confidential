import { Keypair, StrKey } from "@stellar/stellar-sdk";
import {
  addr,
  bytes32,
  Chain,
  struct,
  u32,
  vec,
} from "./client";

export const CONFIDENTIAL_ROUND_INTERFACE_VERSION = 2 as const;
export const CONFIDENTIAL_ROUND_MAX_PARTICIPANTS = 64;
export const CONFIDENTIAL_ROUND_MAX_INVENTORY_PAGE_SIZE = 32;
export const CONFIDENTIAL_ROUND_MAX_OBLIGATIONS = 512;

export interface ConfidentialParticipantPolicy {
  address: string;
  version: number;
  commitment: string;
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
    inventory_root: Uint8Array | null;
    accepted_root: Uint8Array | null;
    declared_count: number;
    accepted_count: number;
  };
  records: ConfidentialObligationRecord[];
  computed_accepted_count: number;
  preview: ConfidentialInventoryPreview;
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
   * Read every registered record from a sealed round and cross-check page
   * coverage/counts and the roots returned by the inventory contract. The
   * preview root is computed by that same contract and is a consistency check,
   * not an independent proof of the off-chain obligation witnesses.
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

    const preview = await this.previewRoots(source, roundId);
    if (preview.declared_count !== declared || preview.accepted_count !== accepted || preview.unresolved_count !== 0) {
      throw new Error("preview counts disagree with the sealed inventory");
    }
    if (!round.inventory_root || !round.accepted_root
      || !sameBytes(preview.inventory_root, round.inventory_root, "inventory root")
      || !sameBytes(preview.accepted_root, round.accepted_root, "accepted root")) {
      throw new Error("preview roots disagree with the sealed inventory");
    }
    return { round, records, computed_accepted_count: computedAccepted, preview };
  }
}
