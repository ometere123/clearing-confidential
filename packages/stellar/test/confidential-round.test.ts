import { describe, expect, it, vi } from "vitest";
import { Keypair, scValToNative } from "@stellar/stellar-sdk";
import { Chain } from "../src/client";
import {
  CONFIDENTIAL_ROUND_MAX_INVENTORY_PAGE_SIZE,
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

describe("ConfidentialRoundClient v2", () => {
  it("opens a round with participant policies in the contract's canonical address order", async () => {
    expect(CONFIDENTIAL_ROUND_INTERFACE_VERSION).toBe(2);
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

  it("reads a bounded inventory page and rejects oversized page requests locally", async () => {
    const { client, read } = harness();
    const records = [{
      id: new Uint8Array(32).fill(1), debtor: Keypair.random().publicKey(), creditor: Keypair.random().publicKey(),
      commitment: new Uint8Array(32).fill(2), ciphertext_hash: new Uint8Array(32).fill(3), version: 2, state: 1,
    }];
    read.mockResolvedValueOnce(records);
    await expect(client.getInventoryPage(Keypair.random().publicKey(), roundId, 0, 1)).resolves.toEqual(records);
    expect(read.mock.calls[0]?.[2]).toBe("get_inventory_page");
    await expect(client.getInventoryPage(Keypair.random().publicKey(), roundId, 0, CONFIDENTIAL_ROUND_MAX_INVENTORY_PAGE_SIZE + 1)).rejects.toThrow(/page limit/);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reads all sealed inventory pages and checks exact count and stored roots", async () => {
    const { client, read } = harness();
    const inventoryRoot = new Uint8Array(32).fill(4);
    const acceptedRoot = new Uint8Array(32).fill(5);
    const record = {
      id: new Uint8Array(32).fill(1), debtor: Keypair.random().publicKey(), creditor: Keypair.random().publicKey(),
      commitment: new Uint8Array(32).fill(2), ciphertext_hash: new Uint8Array(32).fill(3), version: 2, state: 1,
    };
    const round = {
      id: new Uint8Array(Buffer.from(roundId, "hex")), state: "Sealed", inventory_root: inventoryRoot, accepted_root: acceptedRoot,
      declared_count: 1, accepted_count: 1,
    };
    const preview = {
      inventory_root: new Uint8Array(inventoryRoot), accepted_root: new Uint8Array(acceptedRoot),
      declared_count: 1, accepted_count: 1, unresolved_count: 0,
    };
    read.mockResolvedValueOnce(round).mockResolvedValueOnce([record]).mockResolvedValueOnce(preview);
    const snapshot = await client.getSealedInventory(Keypair.random().publicKey(), roundId);
    expect(snapshot.records).toEqual([record]);
    expect(snapshot.computed_accepted_count).toBe(1);
    expect(snapshot.preview).toEqual(preview);
    expect(read.mock.calls.map((call) => call[2])).toEqual(["get_round", "get_inventory_page", "preview_roots"]);
  });

  it("fetches every page across the 32-record boundary without skipping entries", async () => {
    const { client, read } = harness();
    const participants = [Keypair.random(), Keypair.random()];
    const records = Array.from({ length: 33 }, (_, index) => ({
      id: new Uint8Array(32).fill(index + 1), debtor: participants[0]!.publicKey(), creditor: participants[1]!.publicKey(),
      commitment: new Uint8Array(32).fill(index + 60), ciphertext_hash: new Uint8Array(32).fill(index + 100), version: 2, state: 1,
    }));
    const inventoryRoot = new Uint8Array(32).fill(4);
    const acceptedRoot = new Uint8Array(32).fill(5);
    const round = {
      id: new Uint8Array(Buffer.from(roundId, "hex")), state: "Sealed", inventory_root: inventoryRoot, accepted_root: acceptedRoot,
      declared_count: 33, accepted_count: 33,
    };
    const preview = {
      inventory_root: new Uint8Array(inventoryRoot), accepted_root: new Uint8Array(acceptedRoot),
      declared_count: 33, accepted_count: 33, unresolved_count: 0,
    };
    read.mockResolvedValueOnce(round).mockResolvedValueOnce(records.slice(0, 32)).mockResolvedValueOnce(records.slice(32)).mockResolvedValueOnce(preview);
    const snapshot = await client.getSealedInventory(Keypair.random().publicKey(), roundId);
    expect(snapshot.records).toEqual(records);
    expect(snapshot.computed_accepted_count).toBe(33);
    expect(read.mock.calls.map((call) => call[2])).toEqual(["get_round", "get_inventory_page", "get_inventory_page", "preview_roots"]);
    const firstPageArgs = read.mock.calls[1]?.[3] as any[];
    const secondPageArgs = read.mock.calls[2]?.[3] as any[];
    expect(scValToNative(firstPageArgs[1])).toBe(0);
    expect(scValToNative(firstPageArgs[2])).toBe(32);
    expect(scValToNative(secondPageArgs[1])).toBe(32);
    expect(scValToNative(secondPageArgs[2])).toBe(1);
  });

  it("rejects inconsistent sealed inventory counts and root mismatches", async () => {
    const { client, read } = harness();
    const inventoryRoot = new Uint8Array(32).fill(4);
    const acceptedRoot = new Uint8Array(32).fill(5);
    const round = {
      id: new Uint8Array(Buffer.from(roundId, "hex")), state: "Sealed", inventory_root: inventoryRoot, accepted_root: acceptedRoot,
      declared_count: 1, accepted_count: 1,
    };
    const record = {
      id: new Uint8Array(32).fill(1), debtor: Keypair.random().publicKey(), creditor: Keypair.random().publicKey(),
      commitment: new Uint8Array(32).fill(2), ciphertext_hash: new Uint8Array(32).fill(3), version: 2, state: 1,
    };
    const mismatch = {
      inventory_root: new Uint8Array(32).fill(9), accepted_root: new Uint8Array(acceptedRoot),
      declared_count: 1, accepted_count: 1, unresolved_count: 0,
    };
    read.mockResolvedValueOnce({ ...round, accepted_count: 2 });
    await expect(client.getSealedInventory(Keypair.random().publicKey(), roundId)).rejects.toThrow(/count/);
    read.mockResolvedValueOnce(round).mockResolvedValueOnce([record]).mockResolvedValueOnce(mismatch);
    await expect(client.getSealedInventory(Keypair.random().publicKey(), roundId)).rejects.toThrow(/roots disagree/);
  });

  it("rejects duplicate records across a sealed inventory page", async () => {
    const { client, read } = harness();
    const round = {
      id: new Uint8Array(Buffer.from(roundId, "hex")), state: "Sealed", inventory_root: new Uint8Array(32).fill(4),
      accepted_root: new Uint8Array(32).fill(5), declared_count: 2, accepted_count: 2,
    };
    const record = {
      id: new Uint8Array(32).fill(1), debtor: Keypair.random().publicKey(), creditor: Keypair.random().publicKey(),
      commitment: new Uint8Array(32).fill(2), ciphertext_hash: new Uint8Array(32).fill(3), version: 2, state: 1,
    };
    read.mockResolvedValueOnce(round).mockResolvedValueOnce([record, record]);
    await expect(client.getSealedInventory(Keypair.random().publicKey(), roundId)).rejects.toThrow(/duplicate/);
  });

  it("rejects a sealed count that disagrees with record states or contains an unresolved record", async () => {
    const { client, read } = harness();
    const root = new Uint8Array(32).fill(4);
    const round = {
      id: new Uint8Array(Buffer.from(roundId, "hex")), state: "Sealed", inventory_root: root, accepted_root: root,
      declared_count: 1, accepted_count: 0,
    };
    const record = {
      id: new Uint8Array(32).fill(1), debtor: Keypair.random().publicKey(), creditor: Keypair.random().publicKey(),
      commitment: new Uint8Array(32).fill(2), ciphertext_hash: new Uint8Array(32).fill(3), version: 2, state: 1,
    };
    read.mockResolvedValueOnce(round).mockResolvedValueOnce([record]);
    await expect(client.getSealedInventory(Keypair.random().publicKey(), roundId)).rejects.toThrow(/record states/);
    read.mockResolvedValueOnce({ ...round, accepted_count: 0 }).mockResolvedValueOnce([{ ...record, state: 0 }]);
    await expect(client.getSealedInventory(Keypair.random().publicKey(), roundId)).rejects.toThrow(/unresolved obligations/);
  });
});
