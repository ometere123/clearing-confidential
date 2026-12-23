import { describe, expect, it, vi } from "vitest";
import { Keypair, scValToNative } from "@stellar/stellar-sdk";
import { Chain } from "../src/client";
import {
  CONFIDENTIAL_PROOF_GATE_INTERFACE_VERSION,
  ConfidentialProofGateClient,
  type ConfidentialInventoryRoundForGate,
  type ConfidentialProofGateRound,
} from "../src/confidential-proof-gate";

const gateId = "CDGDQ47CLFVMFHUPZSSVOQPZOULT5U6TU3ZSM26SKHDJ7QXZ5SFUCBAT";
const inventoryId = "CCHP6REGWBV3X2OJ26PBCLKRZTW2GWFGJU6NTAHJARZWBRNMIYKD6O4J";
const roundId = "ab".repeat(32);
const domainTag = "01".repeat(32);
const participants = [Keypair.random(), Keypair.random(), Keypair.random()];
const sortedParticipants = [...participants].sort((left, right) => Buffer.compare(Buffer.from(left.rawPublicKey()), Buffer.from(right.rawPublicKey())));

function fakeGateRound(): ConfidentialProofGateRound {
  return {
    id: Buffer.from(roundId, "hex"),
    state: "Open",
    participants: sortedParticipants.map((pair) => pair.publicKey()),
    inventory_contract: inventoryId,
    inventory_round_id: Buffer.from("cd".repeat(32), "hex"),
    inventory_root: Buffer.from("de".repeat(32), "hex"),
    accepted_root: Buffer.from("ef".repeat(32), "hex"),
    policy_root: Buffer.from("12".repeat(32), "hex"),
    declared_count: 2,
    accepted_count: 2,
    expires_ledger: 500,
    domain_tag: Buffer.from(domainTag, "hex"),
  };
}

function harness() {
  const inventoryRound: ConfidentialInventoryRoundForGate = {
    id: Buffer.from("cd".repeat(32), "hex"),
    state: "Sealed",
    participants: sortedParticipants.map((pair) => ({ address: pair.publicKey() })),
  };
  const gateRound = fakeGateRound();
  const invoke = vi.fn(async () => ({ txHash: "0".repeat(64), ledger: 123 }));
  const read = vi.fn(async (_source: string, contract: string, method: string): Promise<any> => {
    if (contract === gateId && method === "inventory_contract") return inventoryId;
    if (contract === inventoryId && method === "get_round") return inventoryRound;
    if (contract === gateId && method === "get_round") return gateRound;
    throw new Error(`unexpected read ${contract}.${method}`);
  });
  return {
    client: new ConfidentialProofGateClient({ invoke, read } as unknown as Chain, gateId),
    invoke,
    read,
    gateRound,
  };
}

const proof = { a: "01".repeat(96), b: "02".repeat(192), c: "03".repeat(96) };
const statement = [domainTag, "11".repeat(32), "22".repeat(32), "00".repeat(32), "00".repeat(31) + "01"];

describe("ConfidentialProofGateClient v2", () => {
  it("opens only against the configured inventory contract with every listed participant", async () => {
    expect(CONFIDENTIAL_PROOF_GATE_INTERFACE_VERSION).toBe(2);
    const relayer = Keypair.random();
    const { client, invoke, read } = harness();
    await client.openRound(relayer, roundId, "cd".repeat(32), participants);
    expect(read).toHaveBeenCalledTimes(2);
    const call = invoke.mock.calls[0] as unknown as [Keypair, string, string, unknown[], Keypair[]];
    expect(call[2]).toBe("open_round");
    expect(call[3]).toHaveLength(2);
    expect(call[4].map((pair) => pair.publicKey()).sort()).toEqual(sortedParticipants.map((pair) => pair.publicKey()).sort());
  });

  it("encodes the exact candidate proof and public statement after checking the gate domain tag", async () => {
    const relayer = Keypair.random();
    const { client, invoke } = harness();
    await client.verifyRound(relayer, roundId, proof, statement, participants);
    const call = invoke.mock.calls[0] as unknown as [Keypair, string, string, any[], Keypair[]];
    expect(call[2]).toBe("verify_round");
    expect(call[3]).toHaveLength(3);
    const proofNative = scValToNative(call[3][1]);
    expect(Buffer.from(proofNative.a).toString("hex")).toBe(proof.a);
    expect(Buffer.from(proofNative.b).toString("hex")).toBe(proof.b);
    expect(Buffer.from(proofNative.c).toString("hex")).toBe(proof.c);
    const inputNative = scValToNative(call[3][2]) as Uint8Array[];
    expect(inputNative.map((value) => Buffer.from(value).toString("hex"))).toEqual(statement);
    expect(call[4]).toHaveLength(3);
  });

  it("rejects a wrong domain tag, wrong public-input count and missing participant before invoking", async () => {
    const relayer = Keypair.random();
    const { client, invoke } = harness();
    await expect(client.verifyRound(relayer, roundId, proof, ["ff".repeat(32), ...statement.slice(1)], participants)).rejects.toThrow(/domain tag/);
    await expect(client.verifyRound(relayer, roundId, proof, statement.slice(0, 4), participants)).rejects.toThrow(/exactly five/);
    await expect(client.verifyRound(relayer, roundId, proof, statement, participants.slice(0, 2))).rejects.toThrow(/exactly the listed participant signers/);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("requires a version-two round view to carry complete roots and consistent counts", async () => {
    const relayer = Keypair.random();
    const { client, invoke, read, gateRound } = harness();
    gateRound.inventory_root = new Uint8Array(31);
    await expect(client.verifyRound(relayer, roundId, proof, statement, participants)).rejects.toThrow(/inventory_root must be 32 bytes/);
    gateRound.inventory_root = Buffer.from("de".repeat(32), "hex");
    gateRound.accepted_count = 3;
    await expect(client.verifyRound(relayer, roundId, proof, statement, participants)).rejects.toThrow(/counts are inconsistent/);
    gateRound.declared_count = 513;
    gateRound.accepted_count = 2;
    await expect(client.verifyRound(relayer, roundId, proof, statement, participants)).rejects.toThrow(/counts are inconsistent/);
    expect(invoke).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("validates proof encodings and requires all participants for cancellation", async () => {
    const relayer = Keypair.random();
    const { client, invoke } = harness();
    await expect(client.verifyRound(relayer, roundId, { ...proof, a: "bad" }, statement, participants)).rejects.toThrow(/proof.a/);
    await expect(client.cancelRound(relayer, roundId, participants.slice(0, 2))).rejects.toThrow(/exactly the listed participant signers/);
    expect(invoke).not.toHaveBeenCalled();
    await client.cancelRound(relayer, roundId, participants);
    const call = invoke.mock.calls[0] as unknown as [Keypair, string, string];
    expect(call[2]).toBe("cancel_round");
  });
});
