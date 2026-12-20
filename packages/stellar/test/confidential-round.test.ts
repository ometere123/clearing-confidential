import { describe, expect, it, vi } from "vitest";
import { Keypair, scValToNative } from "@stellar/stellar-sdk";
import { Chain } from "../src/client";
import {
  CONFIDENTIAL_ROUND_INTERFACE_VERSION,
  ConfidentialRoundClient,
} from "../src/confidential-round";

const contractId = "CCHP6REGWBV3X2OJ26PBCLKRZTW2GWFGJU6NTAHJARZWBRNMIYKD6O4J";
const roundId = "ab".repeat(32);
const digest = "cd".repeat(32);

function sortedByRawAddress(pairs: Keypair[]) {
  return [...pairs].sort((left, right) => Buffer.compare(Buffer.from(left.rawPublicKey()), Buffer.from(right.rawPublicKey())));
}

function harness(participants: Keypair[] = []) {
  const invoke = vi.fn(async () => ({ txHash: "0".repeat(64), ledger: 123 }));
  const read = vi.fn(async (..._args: unknown[]): Promise<any> => ({ participants: sortedByRawAddress(participants).map((pair) => ({ address: pair.publicKey() })) }));
  return {
    client: new ConfidentialRoundClient({ invoke, read } as unknown as Chain, contractId),
    invoke,
    read,
  };
}

describe("ConfidentialRoundClient v1", () => {
  it("opens a round with participant policies in the contract's canonical address order", async () => {
    expect(CONFIDENTIAL_ROUND_INTERFACE_VERSION).toBe(1);
    const relayer = Keypair.random();
    const participants = [Keypair.random(), Keypair.random(), Keypair.random()];
    const { client, invoke } = harness(participants);
    const policies = participants.map((pair, i) => ({ address: pair.publicKey(), version: 1, commitment: `${i.toString(16).padStart(2, "0")}`.repeat(32) }));
    await client.openRound(relayer, roundId, policies, 500, participants);
    const call = invoke.mock.calls[0] as unknown as [Keypair, string, string, unknown[], Keypair[]];
    expect(call[2]).toBe("open_round");
    const decoded = scValToNative(call[3][1] as any) as Array<{ address: string }>;
    expect(decoded.map((entry) => entry.address)).toEqual(sortedByRawAddress(participants).map((pair) => pair.publicKey()));
    expect(call[4]).toHaveLength(3);
  });

  it("rejects nonparticipants and malformed digests before constructing calls", async () => {
    const relayer = Keypair.random();
    const debtor = Keypair.random();
    const creditor = Keypair.random();
    const other = Keypair.random();
    const { client, invoke } = harness();
    await expect(client.openRound(relayer, roundId, [
      { address: debtor.publicKey(), version: 1, commitment: digest },
      { address: creditor.publicKey(), version: 1, commitment: digest },
    ], 500, [debtor, other])).rejects.toThrow(/exactly the listed participant signers/);
    await expect(client.registerObligation(relayer, {
      roundId, obligationId: "not-a-digest", debtor: debtor.publicKey(), creditor: creditor.publicKey(), commitment: digest, ciphertextHash: digest,
    }, debtor)).rejects.toThrow(/obligationId/);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("requires exact participants before sealing and invokes only the sealed public statement", async () => {
    const relayer = Keypair.random();
    const participants = [Keypair.random(), Keypair.random(), Keypair.random()];
    const { client, invoke } = harness(participants);
    await expect(client.sealRound(relayer, roundId, digest, digest, participants.slice(0, 2))).rejects.toThrow(/exactly the listed participant signers/);
    expect(invoke).not.toHaveBeenCalled();
    await client.sealRound(relayer, roundId, digest, "ef".repeat(32), participants.reverse());
    const call = invoke.mock.calls[0] as unknown as [Keypair, string, string, unknown[], Keypair[]];
    expect(call[2]).toBe("seal_round");
    expect(call[3]).toHaveLength(3);
    expect(call[4]).toHaveLength(3);
  });

  it("delegates acceptance to the named creditor auth path and previews only roots/counts", async () => {
    const relayer = Keypair.random();
    const creditor = Keypair.random();
    const { client, invoke, read } = harness();
    await client.acceptObligation(relayer, roundId, digest, 1, creditor);
    const call = invoke.mock.calls[0] as unknown as [Keypair, string, string, unknown[], Keypair[]];
    expect(call[2]).toBe("accept_obligation");
    expect(call[4]).toEqual([creditor]);
    const preview = { inventory_root: new Uint8Array(32), accepted_root: new Uint8Array(32), declared_count: 1, accepted_count: 1, unresolved_count: 0 };
    read.mockResolvedValueOnce(preview);
    await expect(client.previewRoots(relayer.publicKey(), roundId)).resolves.toEqual(preview);
  });
});
