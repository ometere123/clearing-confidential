import { describe, expect, it, vi } from "vitest";
import { Keypair, StrKey, scValToNative } from "@stellar/stellar-sdk";
import { Chain } from "../src/client";
import {
  BOUNDED_OUTPUT_PUBLIC_INPUTS,
  BoundedOutputProofGateClient,
  boundedOutputRecordIdScalar,
  deriveBoundedOutputDomainTag,
  encodeBoundedOutputPublicInputs,
  stellarNetworkIdFromPassphrase,
  type BoundedOutputRoundView,
} from "../src/bounded-output-proof";

const gateId = "CDGDQ47CLFVMFHUPZSSVOQPZOULT5U6TU3ZSM26SKHDJ7QXZ5SFUCBAT";
const inventoryId = "CCHP6REGWBV3X2OJ26PBCLKRZTW2GWFGJU6NTAHJARZWBRNMIYKD6O4J";
const verifierId = StrKey.encodeContract(Buffer.alloc(32, 7));
const roundId = "ab".repeat(32);
const inventoryRoundId = "cd".repeat(32);
const participants = [Keypair.random(), Keypair.random(), Keypair.random()].sort((a, b) => Buffer.compare(Buffer.from(a.rawPublicKey()), Buffer.from(b.rawPublicKey())));
const participantAddresses = participants.map((pair) => pair.publicKey());
const vectorParticipants = [1, 2, 3].map((byte) => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, byte)));

function round(domainTag: string): BoundedOutputRoundView {
  return {
    id: Buffer.from(roundId, "hex"),
    state: "Open",
    participants: participantAddresses,
    inventory_contract: inventoryId,
    inventory_round_id: Buffer.from(inventoryRoundId, "hex"),
    inventory_root: Buffer.from("de".repeat(32), "hex"),
    accepted_root: Buffer.from("ef".repeat(32), "hex"),
    policy_root: Buffer.from("12".repeat(32), "hex"),
    opening_accepted_root: Buffer.from("34".repeat(32), "hex"),
    opening_attestation_root: Buffer.from("56".repeat(32), "hex"),
    expires_ledger: 500,
    domain_tag: Buffer.from(domainTag, "hex"),
  };
}

function harness(domainTag: string) {
  const view = round(domainTag);
  const invoke = vi.fn(async () => ({ txHash: "0".repeat(64), ledger: 123 }));
  const read = vi.fn(async (_source: string, contract: string, method: string): Promise<any> => {
    if (contract === gateId && method === "get_bounded_output_round") return view;
    throw new Error(`unexpected read ${contract}.${method}`);
  });
  return { client: new BoundedOutputProofGateClient({ invoke, read } as unknown as Chain, gateId), invoke, read };
}

const gateDomainInput = {
  networkId: "00".repeat(32),
  gateContract: gateId,
  verifierContract: verifierId,
  inventoryContract: inventoryId,
  inventoryRoundId,
  gateRoundId: roundId,
  expiresLedger: 500,
  participants: participantAddresses.map((address, index) => ({ address, policyVersion: index + 1 })),
};

describe("bounded output statement codec", () => {
  it("derives the context scalar deterministically and derives record IDs in the same field", () => {
    const domain = deriveBoundedOutputDomainTag(gateDomainInput);
    expect(domain).toMatch(/^[0-9a-f]{64}$/);
    expect(BigInt(`0x${domain}`)).toBeLessThan(BigInt("0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001"));
    expect(deriveBoundedOutputDomainTag(gateDomainInput)).toBe(domain);
    expect(boundedOutputRecordIdScalar(domain, "01".repeat(32))).toMatch(/^[0-9a-f]{64}$/);
    expect(() => deriveBoundedOutputDomainTag({ ...gateDomainInput, participants: [...gateDomainInput.participants].reverse() })).toThrow(/canonical byte order/);
  });

  it("matches the fixed Rust/Soroban domain and record-ID codec vector", () => {
    const domain = deriveBoundedOutputDomainTag({
      networkId: "00".repeat(32),
      gateContract: gateId,
      verifierContract: verifierId,
      inventoryContract: inventoryId,
      inventoryRoundId,
      gateRoundId: roundId,
      expiresLedger: 500,
      participants: vectorParticipants.map((address, index) => ({ address, policyVersion: index + 1 })),
    });
    expect(domain).toBe("2d2d2ebbdcf366e8470d2bc3beb7f1c312d597a7f8f882d8fa3bf2afc941078f");
    expect(boundedOutputRecordIdScalar(domain, "01".repeat(32))).toBe("1a0fe609fff97a798a4540fd82cb502a8439f11ec10850ee591e85d4dc095b21");
  });

  it("derives the Stellar Testnet network ID from its exact passphrase", () => {
    expect(stellarNetworkIdFromPassphrase("Test SDF Network ; September 2015")).toBe("cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472");
  });

  it("encodes four authenticated records, three policies and public objectives in circuit order", () => {
    const domainTag = deriveBoundedOutputDomainTag(gateDomainInput);
    const inputs = encodeBoundedOutputPublicInputs({
      domainTag,
      records: [1, 2, 3, 4].map((id) => ({ id: id.toString(16).padStart(64, "0"), commitment: id.toString(16).padStart(64, "0") })),
      policyCommitments: ["11", "12", "13"].map((value) => value.padStart(64, "0")),
      weightedDischarge: 19n,
      totalDischarge: 10n,
      cashMoved: 3n,
      netPositions: [3n, -2n, -1n],
    });
    expect(inputs).toHaveLength(BOUNDED_OUTPUT_PUBLIC_INPUTS);
    expect(inputs[0]).toBe(domainTag);
    expect(inputs.slice(1, 5)).toEqual([1, 2, 3, 4].map((id) => boundedOutputRecordIdScalar(domainTag, id.toString(16).padStart(64, "0"))));
    expect(inputs.slice(5, 9)).toEqual([1, 2, 3, 4].map((id) => id.toString(16).padStart(64, "0")));
    expect(inputs.slice(9, 12)).toEqual(["11", "12", "13"].map((value) => value.padStart(64, "0")));
    expect(inputs.slice(12).map((value) => BigInt(`0x${value}`))).toEqual([19n, 10n, 3n, 19n, 14n, 15n]);
  });

  it("rejects unsupported shapes, noncanonical field elements and out-of-range net outputs", () => {
    const domainTag = deriveBoundedOutputDomainTag(gateDomainInput);
    const statement = {
      domainTag,
      records: [1, 2, 3, 4].map((id) => ({ id: id.toString(16).padStart(64, "0"), commitment: id.toString(16).padStart(64, "0") })),
      policyCommitments: ["11", "12", "13"].map((value) => value.padStart(64, "0")),
      weightedDischarge: 19n,
      totalDischarge: 10n,
      cashMoved: 3n,
      netPositions: [3n, -2n, -1n] as [bigint, bigint, bigint],
    };
    expect(() => encodeBoundedOutputPublicInputs({ ...statement, records: statement.records.slice(1) })).toThrow(/four records/);
    expect(() => encodeBoundedOutputPublicInputs({ ...statement, netPositions: [16n, -2n, -1n] })).toThrow(/supported/);
    expect(() => encodeBoundedOutputPublicInputs({ ...statement, records: [{ ...statement.records[0]!, commitment: "ff".repeat(32) }, ...statement.records.slice(1)] })).toThrow(/canonical BN254 scalar/);
    expect(() => deriveBoundedOutputDomainTag({ ...gateDomainInput, expiresLedger: -1 })).toThrow(/unsigned 32-bit/);
  });
});

describe("BoundedOutputProofGateClient", () => {
  const proof = { a: "01".repeat(64), b: "02".repeat(128), c: "03".repeat(64) };

  it("encodes the exact 18-input proof statement and requires all three signers", async () => {
    const domainTag = deriveBoundedOutputDomainTag(gateDomainInput);
    const { client, invoke, read } = harness(domainTag);
    const publicInputs = encodeBoundedOutputPublicInputs({
      domainTag,
      records: [1, 2, 3, 4].map((id) => ({ id: id.toString(16).padStart(64, "0"), commitment: id.toString(16).padStart(64, "0") })),
      policyCommitments: ["11", "12", "13"].map((value) => value.padStart(64, "0")),
      weightedDischarge: 19n,
      totalDischarge: 10n,
      cashMoved: 3n,
      netPositions: [3n, -2n, -1n],
    });
    await client.verifyRound(Keypair.random(), roundId, proof, publicInputs, participants);
    expect(read).toHaveBeenCalledOnce();
    const call = invoke.mock.calls[0] as unknown as [Keypair, string, string, any[], Keypair[]];
    expect(call[2]).toBe("verify_bounded_output_round");
    const proofNative = scValToNative(call[3][1]);
    expect(Buffer.from(proofNative.a).toString("hex")).toBe(proof.a);
    const inputNative = scValToNative(call[3][2]) as Uint8Array[];
    expect(inputNative.map((value) => Buffer.from(value).toString("hex"))).toEqual(publicInputs);
    expect(call[4]).toHaveLength(3);
  });

  it("rejects a stale domain, malformed proof or incomplete authorization before transaction submission", async () => {
    const domainTag = deriveBoundedOutputDomainTag(gateDomainInput);
    const { client, invoke } = harness(domainTag);
    const statement = [domainTag, ...Array.from({ length: 17 }, () => "00".repeat(32))];
    await expect(client.verifyRound(Keypair.random(), roundId, proof, ["00".repeat(32), ...statement.slice(1)], participants)).rejects.toThrow(/domain tag/);
    await expect(client.verifyRound(Keypair.random(), roundId, { ...proof, a: "01" }, statement, participants)).rejects.toThrow(/proof.a/);
    await expect(client.verifyRound(Keypair.random(), roundId, proof, statement, participants.slice(0, 2))).rejects.toThrow(/exactly the three listed/);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("rejects a malformed creditor-attestation root from the gate before transaction submission", async () => {
    const domainTag = deriveBoundedOutputDomainTag(gateDomainInput);
    const { client, invoke, read } = harness(domainTag);
    read.mockResolvedValueOnce({
      ...round(domainTag),
      opening_attestation_root: new Uint8Array(31),
    });
    const statement = [domainTag, ...Array.from({ length: 17 }, () => "00".repeat(32))];
    await expect(client.verifyRound(Keypair.random(), roundId, proof, statement, participants)).rejects.toThrow(/opening_attestation_root must be 32 bytes/);
    expect(invoke).not.toHaveBeenCalled();
  });
});
