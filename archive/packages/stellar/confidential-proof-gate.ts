import { Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { addr, bytes32, Chain, vec } from "./client";

export const CONFIDENTIAL_PROOF_GATE_INTERFACE_VERSION = 2 as const;
export const CONFIDENTIAL_PROOF_GATE_PUBLIC_INPUTS = 5;
const MAX_GATE_OBLIGATIONS = 512;

export interface CandidateGroth16ProofBls381 {
  /** Uncompressed 96-byte G1 point as lowercase hex. */
  a: string;
  /** Uncompressed 192-byte G2 point as lowercase hex. */
  b: string;
  /** Uncompressed 96-byte G1 point as lowercase hex. */
  c: string;
}

export interface ConfidentialProofGateRound {
  id: Uint8Array;
  state: unknown;
  participants: string[];
  inventory_contract: string;
  inventory_round_id: Uint8Array;
  inventory_root: Uint8Array;
  accepted_root: Uint8Array;
  policy_root: Uint8Array;
  declared_count: number;
  accepted_count: number;
  expires_ledger: number;
  domain_tag: Uint8Array;
  statement_hash?: Uint8Array;
  nullifier?: Uint8Array;
}

export interface ConfidentialInventoryRoundForGate {
  id: Uint8Array;
  state: unknown;
  participants: Array<{ address: string }>;
}

function validHex(value: string, bytes: number, field: string): string {
  if (typeof value !== "string" || !new RegExp(`^[0-9a-f]{${bytes * 2}}$`).test(value)) {
    throw new TypeError(`${field} must be ${bytes} lowercase hexadecimal bytes`);
  }
  return value;
}

function bytesToHex(value: Uint8Array): string {
  return Buffer.from(value).toString("hex");
}

function accountAddress(value: string): string {
  if (!/^G[A-Z2-7]{55}$/.test(value)) throw new TypeError("participant address must be a Stellar account address");
  StrKey.decodeEd25519PublicKey(value);
  return value;
}

function compareAddresses(left: string, right: string): number {
  return Buffer.compare(Buffer.from(StrKey.decodeEd25519PublicKey(left)), Buffer.from(StrKey.decodeEd25519PublicKey(right)));
}

function exactParticipantSigners(participants: string[], signers: Keypair[], action: string): void {
  const required = participants.map(accountAddress).sort(compareAddresses);
  const supplied = signers.map((pair) => pair.publicKey()).sort(compareAddresses);
  if (required.length < 2 || required.length > 64 || supplied.length !== required.length
    || new Set(supplied).size !== supplied.length
    || supplied.some((address, index) => address !== required[index])) {
    throw new Error(`${action} requires exactly the listed participant signers`);
  }
}

function assertGateRoundV2(round: ConfidentialProofGateRound): void {
  for (const [field, bytes] of [
    ["inventory_root", round.inventory_root],
    ["accepted_root", round.accepted_root],
    ["policy_root", round.policy_root],
  ] as const) {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength !== 32) throw new TypeError(`gate round ${field} must be 32 bytes`);
  }
  if (!Number.isSafeInteger(round.declared_count) || round.declared_count < 0
    || !Number.isSafeInteger(round.accepted_count) || round.accepted_count < 0
    || round.declared_count > MAX_GATE_OBLIGATIONS
    || round.accepted_count > round.declared_count) {
    throw new TypeError("gate round inventory counts are inconsistent");
  }
}

function proofScVal(proof: CandidateGroth16ProofBls381): xdr.ScVal {
  const pointA = Buffer.from(validHex(proof.a, 96, "proof.a"), "hex");
  const pointB = Buffer.from(validHex(proof.b, 192, "proof.b"), "hex");
  const pointC = Buffer.from(validHex(proof.c, 96, "proof.c"), "hex");
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("a"), val: xdr.ScVal.scvBytes(pointA) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("b"), val: xdr.ScVal.scvBytes(pointB) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("c"), val: xdr.ScVal.scvBytes(pointC) }),
  ]);
}

/** Versioned client for the experimental stateful verifier-authorization gate.
 * It does not imply that the candidate proof is a general Clearing proof or that
 * an authorized proof has settled assets.
 */
export class ConfidentialProofGateClient {
  constructor(readonly chain: Chain, readonly contractId: string) {
    addr(contractId);
  }

  async openRound(relayer: Keypair, gateRoundId: string, inventoryRoundId: string, signers: Keypair[]) {
    validHex(gateRoundId, 32, "gateRoundId");
    validHex(inventoryRoundId, 32, "inventoryRoundId");
    const inventoryContract = await this.chain.read<string>(relayer.publicKey(), this.contractId, "inventory_contract", []);
    addr(inventoryContract);
    const inventoryRound = await this.chain.read<ConfidentialInventoryRoundForGate>(relayer.publicKey(), inventoryContract, "get_round", [bytes32(inventoryRoundId)]);
    if (bytesToHex(inventoryRound.id) !== inventoryRoundId) throw new Error("inventory response round id mismatch");
    const participants = inventoryRound.participants.map(({ address }) => accountAddress(address));
    exactParticipantSigners(participants, signers, "openRound");
    return this.chain.invoke(relayer, this.contractId, "open_round", [bytes32(gateRoundId), bytes32(inventoryRoundId)], signers);
  }

  async verifyRound(
    relayer: Keypair,
    gateRoundId: string,
    proof: CandidateGroth16ProofBls381,
    publicInputs: string[],
    signers: Keypair[],
  ) {
    validHex(gateRoundId, 32, "gateRoundId");
    if (publicInputs.length !== CONFIDENTIAL_PROOF_GATE_PUBLIC_INPUTS) throw new RangeError("candidate statement must contain exactly five public inputs");
    const normalized = publicInputs.map((value, index) => validHex(value, 32, `publicInputs[${index}]`));
    const round = await this.getRound<ConfidentialProofGateRound>(relayer.publicKey(), gateRoundId);
    assertGateRoundV2(round);
    if (bytesToHex(round.domain_tag) !== normalized[0]) throw new Error("public input zero does not match the gate's context-derived domain tag");
    exactParticipantSigners(round.participants, signers, "verifyRound");
    const encodedInputs = vec(normalized.map((value) => xdr.ScVal.scvBytes(Buffer.from(value, "hex"))));
    return this.chain.invoke(relayer, this.contractId, "verify_round", [bytes32(gateRoundId), proofScVal(proof), encodedInputs], signers);
  }

  async cancelRound(relayer: Keypair, gateRoundId: string, signers: Keypair[]) {
    validHex(gateRoundId, 32, "gateRoundId");
    const round = await this.getRound<ConfidentialProofGateRound>(relayer.publicKey(), gateRoundId);
    exactParticipantSigners(round.participants, signers, "cancelRound");
    return this.chain.invoke(relayer, this.contractId, "cancel_round", [bytes32(gateRoundId)], signers);
  }

  async expireRound(relayer: Keypair, gateRoundId: string) {
    validHex(gateRoundId, 32, "gateRoundId");
    return this.chain.invoke(relayer, this.contractId, "expire_round", [bytes32(gateRoundId)]);
  }

  async getRound<T = unknown>(source: string, gateRoundId: string): Promise<T> {
    validHex(gateRoundId, 32, "gateRoundId");
    return this.chain.read<T>(source, this.contractId, "get_round", [bytes32(gateRoundId)]);
  }
}
