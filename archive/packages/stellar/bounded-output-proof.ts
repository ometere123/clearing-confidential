import { createHash } from "node:crypto";
import { Address, Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { bytes32, Chain, vec } from "./client";

/** Fixed four-record BN254 experimental relation. This SDK surface preserves
 * the exact field ordering expected by the provisional Soroban gate. It is not
 * a production-ready clearing protocol or a settlement client.
 */
export const BOUNDED_OUTPUT_PUBLIC_INPUTS = 18 as const;
export const BOUNDED_OUTPUT_NET_OFFSET = 16n;
/** Local experimental V2 gate response includes the sealed creditor-assertion roots. */
export const BOUNDED_OUTPUT_GATE_INTERFACE_VERSION = 2 as const;
const BN254_FR = BigInt("0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001");

export interface BoundedOutputParticipant {
  address: string;
  policyVersion: number;
}

export interface BoundedOutputDomainInput {
  networkId: string;
  gateContract: string;
  verifierContract: string;
  inventoryContract: string;
  inventoryRoundId: string;
  gateRoundId: string;
  expiresLedger: number;
  participants: BoundedOutputParticipant[];
}

export interface BoundedOutputRecord {
  id: string;
  commitment: string;
}

export interface BoundedOutputStatement {
  domainTag: string;
  records: BoundedOutputRecord[];
  policyCommitments: string[];
  weightedDischarge: bigint;
  totalDischarge: bigint;
  cashMoved: bigint;
  netPositions: [bigint, bigint, bigint];
}

export interface Bn254Groth16Proof {
  /** Uncompressed 64-byte G1 point as lowercase hex. */
  a: string;
  /** Uncompressed 128-byte G2 point as lowercase hex. */
  b: string;
  /** Uncompressed 64-byte G1 point as lowercase hex. */
  c: string;
}

export interface BoundedOutputRoundView {
  id: Uint8Array;
  state: unknown;
  participants: string[];
  inventory_contract: string;
  inventory_round_id: Uint8Array;
  inventory_root: Uint8Array;
  accepted_root: Uint8Array;
  policy_root: Uint8Array;
  opening_accepted_root: Uint8Array;
  opening_attestation_root: Uint8Array;
  expires_ledger: number;
  domain_tag: Uint8Array;
  statement_hash?: Uint8Array;
  nullifier?: Uint8Array;
}

/** Stellar's network ID is SHA-256 of the exact network passphrase. */
export function stellarNetworkIdFromPassphrase(passphrase: string): string {
  if (typeof passphrase !== "string" || passphrase.length === 0) throw new TypeError("network passphrase is required");
  return createHash("sha256").update(passphrase, "utf8").digest("hex");
}

function validHex(value: string, bytes: number, field: string): string {
  if (typeof value !== "string" || !new RegExp(`^[0-9a-f]{${bytes * 2}}$`).test(value)) {
    throw new TypeError(`${field} must be ${bytes} lowercase hexadecimal bytes`);
  }
  return value;
}

function u32be(value: number, field: string): Buffer {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0xffff_ffff) throw new RangeError(`${field} must be an unsigned 32-bit integer`);
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}

function addressXdr(address: string, field: string): Buffer {
  accountOrContractAddress(address, field);
  // Soroban's `Address::to_xdr(env)` serializes the Address as a ScVal, not
  // the inner ScAddress discriminant alone. Keep the 4-byte ScVal tag.
  return Buffer.from(new Address(address).toScVal().toXDR("raw"));
}

function accountOrContractAddress(value: string, field: string): void {
  if (!/^[GC][A-Z2-7]{55}$/.test(value)) throw new TypeError(`${field} must be a Stellar account or contract address`);
  if (value[0] === "G") StrKey.decodeEd25519PublicKey(value);
  else StrKey.decodeContract(value);
}

function scalarHex(value: string, field: string): string {
  validHex(value, 32, field);
  if (BigInt(`0x${value}`) >= BN254_FR) throw new RangeError(`${field} is not a canonical BN254 scalar`);
  return value;
}

function hashToBn254Scalar(label: string, context: Buffer): string {
  let digest = createHash("sha256").update(label, "utf8").update(context).digest();
  if (BigInt(`0x${digest.toString("hex")}`) < BN254_FR) return digest.toString("hex");
  for (let counter = 1; counter <= 32; counter++) {
    const retry = Buffer.concat([Buffer.from("CC-BN254-FR-RETRY-V1", "utf8"), digest, u32be(counter, "retry counter")]);
    digest = createHash("sha256").update(retry).digest();
    if (BigInt(`0x${digest.toString("hex")}`) < BN254_FR) return digest.toString("hex");
  }
  throw new Error("BN254 scalar rejection sampling exhausted");
}

/** Mirrors `derive_bounded_output_domain_tag` in the stateful Soroban gate.
 * `networkId` is the 32-byte SHA-256 network ID, not the human passphrase.
 * Participants must be in the inventory contract's canonical address order.
 */
export function deriveBoundedOutputDomainTag(input: BoundedOutputDomainInput): string {
  validHex(input.networkId, 32, "networkId");
  validHex(input.inventoryRoundId, 32, "inventoryRoundId");
  validHex(input.gateRoundId, 32, "gateRoundId");
  if (input.participants.length !== 3) throw new RangeError("bounded output profile requires exactly three participants");
  const participants = input.participants.map((participant, index) => {
    accountOrContractAddress(participant.address, `participants[${index}].address`);
    if (!participant.address.startsWith("G")) throw new TypeError("participant addresses must be Stellar accounts");
    return { ...participant, raw: Buffer.from(StrKey.decodeEd25519PublicKey(participant.address)) };
  });
  for (let index = 1; index < participants.length; index++) {
    if (Buffer.compare(participants[index - 1]!.raw, participants[index]!.raw) >= 0) {
      throw new RangeError("participants must be unique and in canonical byte order");
    }
  }
  const context = Buffer.concat([
    Buffer.from("CC-BOUNDED-OUTPUT-CONTEXT-V1", "utf8"),
    Buffer.from(input.networkId, "hex"),
    addressXdr(input.gateContract, "gateContract"),
    addressXdr(input.verifierContract, "verifierContract"),
    addressXdr(input.inventoryContract, "inventoryContract"),
    Buffer.from(input.inventoryRoundId, "hex"),
    Buffer.from(input.gateRoundId, "hex"),
    u32be(input.expiresLedger, "expiresLedger"),
    u32be(participants.length, "participant count"),
    ...participants.flatMap((participant) => [addressXdr(participant.address, "participant address"), u32be(participant.policyVersion, "policyVersion")]),
  ]);
  return hashToBn254Scalar("CC-BOUNDED-OUTPUT-DOMAIN-V1", context);
}

/** Mirrors the gate's domain-separated record-ID conversion. */
export function boundedOutputRecordIdScalar(domainTag: string, recordId: string): string {
  scalarHex(domainTag, "domainTag");
  validHex(recordId, 32, "recordId");
  return hashToBn254Scalar("CC-BOUNDED-OUTPUT-RECORD-ID-V1", Buffer.concat([Buffer.from(domainTag, "hex"), Buffer.from(recordId, "hex")]));
}

/** Encode the complete fixed profile public statement in circuit order. */
export function encodeBoundedOutputPublicInputs(statement: BoundedOutputStatement): string[] {
  const domainTag = scalarHex(statement.domainTag, "domainTag");
  if (statement.records.length !== 4 || statement.policyCommitments.length !== 3) {
    throw new RangeError("bounded output statement requires four records and three policy commitments");
  }
  const recordIds = statement.records.map((record, index) => boundedOutputRecordIdScalar(domainTag, validHex(record.id, 32, `records[${index}].id`)));
  const commitments = statement.records.map((record, index) => scalarHex(record.commitment, `records[${index}].commitment`));
  const policies = statement.policyCommitments.map((commitment, index) => scalarHex(commitment, `policyCommitments[${index}]`));
  const asScalar = (value: bigint, field: string): string => {
    if (value < 0n || value >= BN254_FR) throw new RangeError(`${field} must be a canonical nonnegative BN254 scalar`);
    return value.toString(16).padStart(64, "0");
  };
  const nets = statement.netPositions.map((value, index) => {
    const encoded = value + BOUNDED_OUTPUT_NET_OFFSET;
    if (encoded < 0n || encoded >= 32n) throw new RangeError(`netPositions[${index}] is outside the supported [-16, 15] interval`);
    return asScalar(encoded, `netPositions[${index}]`);
  });
  return [
    domainTag,
    ...recordIds,
    ...commitments,
    ...policies,
    asScalar(statement.weightedDischarge, "weightedDischarge"),
    asScalar(statement.totalDischarge, "totalDischarge"),
    asScalar(statement.cashMoved, "cashMoved"),
    ...nets,
  ];
}

function proofScVal(proof: Bn254Groth16Proof): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("a"), val: xdr.ScVal.scvBytes(Buffer.from(validHex(proof.a, 64, "proof.a"), "hex")) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("b"), val: xdr.ScVal.scvBytes(Buffer.from(validHex(proof.b, 128, "proof.b"), "hex")) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("c"), val: xdr.ScVal.scvBytes(Buffer.from(validHex(proof.c, 64, "proof.c"), "hex")) }),
  ]);
}

function exactParticipants(participants: string[], signers: Keypair[], operation: string): void {
  const required = participants.map((address, index) => {
    accountOrContractAddress(address, `participants[${index}]`);
    if (!address.startsWith("G")) throw new TypeError("participant addresses must be Stellar accounts");
    return address;
  }).sort((a, b) => Buffer.compare(Buffer.from(StrKey.decodeEd25519PublicKey(a)), Buffer.from(StrKey.decodeEd25519PublicKey(b))));
  const supplied = signers.map((signer) => signer.publicKey()).sort((a, b) => Buffer.compare(Buffer.from(StrKey.decodeEd25519PublicKey(a)), Buffer.from(StrKey.decodeEd25519PublicKey(b))));
  if (required.length !== 3 || new Set(required).size !== required.length || supplied.length !== required.length
    || supplied.some((address, index) => address !== required[index])) {
    throw new Error(`${operation} requires exactly the three listed participant signers`);
  }
}

/** Client for the provisional, no-transfer bounded-output gate entrypoints. */
export class BoundedOutputProofGateClient {
  constructor(readonly chain: Chain, readonly contractId: string) { accountOrContractAddress(contractId, "contractId"); }

  async openRound(relayer: Keypair, gateRoundId: string, inventoryRoundId: string, signers: Keypair[]) {
    validHex(gateRoundId, 32, "gateRoundId");
    validHex(inventoryRoundId, 32, "inventoryRoundId");
    const inventoryContract = await this.chain.read<string>(relayer.publicKey(), this.contractId, "inventory_contract", []);
    accountOrContractAddress(inventoryContract, "inventoryContract");
    const inventory = await this.chain.read<{ participants: Array<{ address: string }> }>(relayer.publicKey(), inventoryContract, "get_round", [bytes32(inventoryRoundId)]);
    const participants = inventory.participants.map(({ address }) => address);
    exactParticipants(participants, signers, "openBoundedOutputRound");
    return this.chain.invoke(relayer, this.contractId, "open_bounded_output_round", [bytes32(gateRoundId), bytes32(inventoryRoundId)], signers);
  }

  async verifyRound(relayer: Keypair, gateRoundId: string, proof: Bn254Groth16Proof, publicInputs: string[], signers: Keypair[]) {
    validHex(gateRoundId, 32, "gateRoundId");
    if (publicInputs.length !== BOUNDED_OUTPUT_PUBLIC_INPUTS) throw new RangeError("bounded output statement must contain exactly 18 public inputs");
    const normalized = publicInputs.map((value, index) => scalarHex(value, `publicInputs[${index}]`));
    const round = await this.chain.read<BoundedOutputRoundView>(relayer.publicKey(), this.contractId, "get_bounded_output_round", [bytes32(gateRoundId)]);
    if (Buffer.from(round.id).toString("hex") !== gateRoundId) throw new Error("gate response round id mismatch");
    for (const [field, value] of [
      ["opening_accepted_root", round.opening_accepted_root],
      ["opening_attestation_root", round.opening_attestation_root],
    ] as const) {
      if (!(value instanceof Uint8Array) || value.byteLength !== 32) throw new TypeError(`gate response ${field} must be 32 bytes`);
    }
    if (Buffer.from(round.domain_tag).toString("hex") !== normalized[0]) throw new Error("public input zero does not match the gate's context-derived domain tag");
    exactParticipants(round.participants, signers, "verifyBoundedOutputRound");
    const encodedInputs = vec(normalized.map((value) => xdr.ScVal.scvBytes(Buffer.from(value, "hex"))));
    return this.chain.invoke(relayer, this.contractId, "verify_bounded_output_round", [bytes32(gateRoundId), proofScVal(proof), encodedInputs], signers);
  }

  async cancelRound(relayer: Keypair, gateRoundId: string, signers: Keypair[]) {
    validHex(gateRoundId, 32, "gateRoundId");
    const round = await this.chain.read<BoundedOutputRoundView>(relayer.publicKey(), this.contractId, "get_bounded_output_round", [bytes32(gateRoundId)]);
    exactParticipants(round.participants, signers, "cancelBoundedOutputRound");
    return this.chain.invoke(relayer, this.contractId, "cancel_bounded_output_round", [bytes32(gateRoundId)], signers);
  }
}
