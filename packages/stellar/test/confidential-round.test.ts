import { describe, expect, it, vi } from "vitest";
import { hash, Keypair, scValToNative } from "@stellar/stellar-sdk";
import { addr, Chain } from "../src/client";
import {
  CONFIDENTIAL_ROUND_MAX_INVENTORY_PAGE_SIZE,
  CONFIDENTIAL_ROUND_INTERFACE_VERSION,
  decodeConfidentialRootPackedDualPublicInputs,
  ConfidentialRoundClient,
  assertConfidentialInventoryOutputStatementMatchesSealedState,
  assertConfidentialOpeningRootStatementMatchesSealedState,
  assertConfidentialOpeningRootRpcAgreement,
  computeConfidentialBoundedOpeningRootsV2,
  computeConfidentialOpeningAttestationRoot,
  computeConfidentialInventoryRoots,
  computeConfidentialPolicyRoot,
} from "../src/confidential-round";

const contractId = "CCHP6REGWBV3X2OJ26PBCLKRZTW2GWFGJU6NTAHJARZWBRNMIYKD6O4J";
const roundId = "ab".repeat(32);
const digest = "cd".repeat(32);
const passphrase = "Test SDF Network ; September 2015";

function sortedByRawAddress(pairs: Keypair[]) {
  return [...pairs].sort((left, right) => Buffer.compare(Buffer.from(left.rawPublicKey()), Buffer.from(right.rawPublicKey())));
}

function harness(participants: Keypair[] = []) {
  const invoke = vi.fn(async () => ({ txHash: "0".repeat(64), ledger: 123 }));
  const read = vi.fn(async (..._args: unknown[]): Promise<any> => ({ participants: sortedByRawAddress(participants).map((pair) => ({ address: pair.publicKey() })) }));
  const latestLedger = vi.fn(async () => 123);
  const chain = { invoke, read, latestLedger, cfg: { passphrase } } as unknown as Chain;
  return {
    client: new ConfidentialRoundClient(chain, contractId),
    invoke,
    read,
    latestLedger,
  };
}

function sealedRound(records: Array<{ id: Uint8Array; debtor: string; creditor: string; commitment: Uint8Array; ciphertext_hash: Uint8Array; version: number; state: number }>) {
  const participantAddresses = [...new Set(records.flatMap((record) => [record.debtor, record.creditor]))].sort();
  const participants = participantAddresses.map((address, index) => ({ address, version: 1, commitment: new Uint8Array(32).fill(index + 1) }));
  const policyRoot = computeConfidentialPolicyRoot({ contractId, networkPassphrase: passphrase, roundId, participants });
  const expiresLedger = 500;
  const roots = computeConfidentialInventoryRoots({ contractId, networkPassphrase: passphrase, roundId, policyRoot, expiresLedger, records });
  return {
    id: new Uint8Array(Buffer.from(roundId, "hex")), state: "Sealed",
    participants,
    policy_root: new Uint8Array(Buffer.from(policyRoot, "hex")), expires_ledger: expiresLedger,
    inventory_root: new Uint8Array(Buffer.from(roots.inventoryRoot, "hex")),
    accepted_root: new Uint8Array(Buffer.from(roots.acceptedRoot, "hex")),
    declared_count: records.length, accepted_count: records.filter((record) => record.state === 1).length,
  };
}

function previewFor(round: ReturnType<typeof sealedRound>) {
  return {
    inventory_root: round.inventory_root!, accepted_root: round.accepted_root!,
    declared_count: round.declared_count, accepted_count: round.accepted_count, unresolved_count: 0,
  };
}

function openingAttestationFor(round: ReturnType<typeof sealedRound>, record: {
  id: Uint8Array; creditor: string; commitment: Uint8Array; ciphertext_hash: Uint8Array; version: number;
}) {
  const version = Buffer.alloc(4);
  version.writeUInt32BE(record.version);
  const digestBytes = hash(Buffer.concat([
    Buffer.from("CC-RECIPIENT-OPENING-ATTESTATION-V2", "ascii"),
    Buffer.from(hash(Buffer.from(passphrase, "utf8"))),
    Buffer.from(addr(contractId).toXDR("raw")),
    Buffer.from(round.id),
    Buffer.from(record.id),
    Buffer.from(addr(record.creditor).toXDR("raw")),
    version,
    Buffer.from(record.commitment),
    Buffer.from(record.ciphertext_hash),
  ]));
  return {
    round_id: round.id,
    id: record.id,
    creditor: record.creditor,
    record_version: record.version,
    commitment: record.commitment,
    ciphertext_hash: record.ciphertext_hash,
    digest: new Uint8Array(digestBytes),
  };
}

function rootPackedInputs(roots: [string, string, string, string], transfers: [number, number]) {
  const rootFields = roots.flatMap((root) => [root.slice(0, 32), root.slice(32)]);
  const rootLimb = (half: string) => `0x${"00".repeat(16)}${half}`;
  const u16Field = (amount: number) => `0x${"00".repeat(30)}${amount.toString(16).padStart(4, "0")}`;
  return [...rootFields.map(rootLimb), ...transfers.map(u16Field)];
}

describe("ConfidentialRoundClient v2", () => {
  it("reports matching distinct RPC hosts without overstating trust", () => {
    const binding = {
      status: "state_bound_proof_unverified" as const,
      roundId,
      currentLedger: 400,
      expiresLedger: 500,
      transferHigh: 1,
      transferLow: 3,
    };
    expect(assertConfidentialOpeningRootRpcAgreement([
      { endpoint: "https://soroban-testnet.stellar.org", binding: { ...binding, currentLedger: 400 } },
      { endpoint: "https://rpc.ankr.com/stellar_testnet_soroban", binding: { ...binding, currentLedger: 402 } },
    ])).toEqual({
      status: "rpc_endpoints_agree_unverified",
      providerCount: 2,
      endpointHosts: ["soroban-testnet.stellar.org", "rpc.ankr.com"],
      observedLedgerMin: 400,
      observedLedgerMax: 402,
      roundId,
      expiresLedger: 500,
      transferHigh: 1,
      transferLow: 3,
      administrativeIndependenceEstablished: false,
      ledgerInclusionAuthenticated: false,
    });
    expect(() => assertConfidentialOpeningRootRpcAgreement([
      { endpoint: "https://soroban-testnet.stellar.org", binding },
    ])).toThrow(/at least two providers/);
    expect(() => assertConfidentialOpeningRootRpcAgreement([
      { endpoint: "https://soroban-testnet.stellar.org", binding },
      { endpoint: "https://SOROBAN-TESTNET.STELLAR.ORG/rpc", binding },
    ])).toThrow(/distinct endpoint hosts/);
    expect(() => assertConfidentialOpeningRootRpcAgreement([
      { endpoint: "http://localhost:8000/rpc", binding },
      { endpoint: "https://rpc.ankr.com/stellar_testnet_soroban", binding },
    ])).toThrow(/must use HTTPS/);
    expect(() => assertConfidentialOpeningRootRpcAgreement([
      { endpoint: "https://soroban-testnet.stellar.org", binding },
      { endpoint: "https://rpc.ankr.com/stellar_testnet_soroban", binding: { ...binding, transferLow: 4 } },
    ])).toThrow(/disagree/);
    expect(() => assertConfidentialOpeningRootRpcAgreement([
      { endpoint: "https://user:pass@soroban-testnet.stellar.org", binding },
      { endpoint: "https://rpc.ankr.com/stellar_testnet_soroban", binding },
    ])).toThrow(/credentials/);
  });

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
    const record = {
      id: new Uint8Array(32).fill(1), debtor: Keypair.random().publicKey(), creditor: Keypair.random().publicKey(),
      commitment: new Uint8Array(32).fill(2), ciphertext_hash: new Uint8Array(32).fill(3), version: 2, state: 1,
    };
    const round = sealedRound([record]);
    const preview = previewFor(round);
    read.mockResolvedValueOnce(round).mockResolvedValueOnce([record]).mockResolvedValueOnce(preview);
    const snapshot = await client.getSealedInventory(Keypair.random().publicKey(), roundId);
    expect(snapshot.records).toEqual([record]);
    expect(snapshot.computed_accepted_count).toBe(1);
    expect(snapshot.preview).toEqual(preview);
    expect(read.mock.calls.map((call) => call[2])).toEqual(["get_round", "get_inventory_page", "preview_roots"]);
  });

  it("submits a creditor-only assertion from a freshly verified accepted inventory record", async () => {
    const relayer = Keypair.random();
    const debtor = Keypair.random();
    const creditor = Keypair.random();
    const { client, invoke, read } = harness();
    const record = {
      id: new Uint8Array(Buffer.from(digest, "hex")), debtor: debtor.publicKey(), creditor: creditor.publicKey(),
      commitment: new Uint8Array(Buffer.from("ab".repeat(32), "hex")),
      ciphertext_hash: new Uint8Array(Buffer.from("ef".repeat(32), "hex")), version: 2, state: 1,
    };
    const round = sealedRound([record]);
    read.mockResolvedValueOnce(round).mockResolvedValueOnce([record]).mockResolvedValueOnce(previewFor(round));
    await client.submitCreditorOpeningAttestation(relayer, roundId, digest, creditor);
    const call = invoke.mock.calls[0] as unknown as [Keypair, string, string, unknown[], Keypair[]];
    expect(call[2]).toBe("attest_accepted_opening");
    expect(call[4]).toEqual([creditor]);
    expect(call[3]).toHaveLength(5);
    expect(scValToNative(call[3][2] as any)).toBe(2);
    expect(Buffer.from(scValToNative(call[3][3] as any))).toEqual(Buffer.from("ab".repeat(32), "hex"));
    expect(Buffer.from(scValToNative(call[3][4] as any))).toEqual(Buffer.from("ef".repeat(32), "hex"));
  });

  it("refuses a non-creditor attestation and requires every participant for root sealing", async () => {
    const relayer = Keypair.random();
    const debtor = Keypair.random();
    const creditor = Keypair.random();
    const other = Keypair.random();
    const { client, invoke, read } = harness();
    const record = {
      id: new Uint8Array(Buffer.from(digest, "hex")), debtor: debtor.publicKey(), creditor: creditor.publicKey(),
      commitment: new Uint8Array(Buffer.from("ab".repeat(32), "hex")),
      ciphertext_hash: new Uint8Array(Buffer.from("ef".repeat(32), "hex")), version: 2, state: 1,
    };
    const round = sealedRound([record]);
    read.mockResolvedValueOnce(round).mockResolvedValueOnce([record]).mockResolvedValueOnce(previewFor(round));
    await expect(client.submitCreditorOpeningAttestation(relayer, roundId, digest, other)).rejects.toThrow(/creditor signer/);
    expect(invoke).not.toHaveBeenCalled();

    const participants = round.participants.map((entry) => entry.address);
    const signers = participants.map((address) => [debtor, creditor].find((pair) => pair.publicKey() === address)!);
    read.mockResolvedValueOnce(round).mockResolvedValueOnce([record]).mockResolvedValueOnce(previewFor(round));
    await expect(client.sealOpeningAttestations(relayer, roundId, signers.slice(0, 1))).rejects.toThrow(/exactly the listed participant signers/);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("independently recomputes the creditor assertion root and rejects stale or altered records", () => {
    const debtor = Keypair.random();
    const creditor = Keypair.random();
    const record = {
      id: new Uint8Array(Buffer.from(digest, "hex")),
      debtor: debtor.publicKey(),
      creditor: creditor.publicKey(),
      commitment: new Uint8Array(Buffer.from("ab".repeat(32), "hex")),
      ciphertext_hash: new Uint8Array(Buffer.from("ef".repeat(32), "hex")),
      version: 2,
      state: 1,
    };
    const round = sealedRound([record]);
    const inventory = { round, records: [record], computed_accepted_count: 1, preview: previewFor(round) };
    const attestation = openingAttestationFor(round, record);
    const root = computeConfidentialOpeningAttestationRoot({
      contractId,
      networkPassphrase: passphrase,
      inventory,
      attestations: [attestation],
    });
    expect(root).toMatch(/^[0-9a-f]{64}$/);
    expect(() => computeConfidentialOpeningAttestationRoot({
      contractId, networkPassphrase: passphrase, inventory, attestations: [],
    })).toThrow(/exactly one assertion/);
    expect(() => computeConfidentialOpeningAttestationRoot({
      contractId,
      networkPassphrase: passphrase,
      inventory,
      attestations: [{ ...attestation, record_version: 1 }],
    })).toThrow(/metadata does not match/);
    expect(() => computeConfidentialOpeningAttestationRoot({
      contractId,
      networkPassphrase: passphrase,
      inventory,
      attestations: [{ ...attestation, digest: new Uint8Array(32).fill(9) }],
    })).toThrow(/digest does not match/);
    expect(() => computeConfidentialOpeningAttestationRoot({
      contractId,
      networkPassphrase: passphrase,
      inventory,
      attestations: [attestation, attestation],
    })).toThrow(/duplicate record assertions/);
  });

  it("computes the fixed-slot bounded V2 roots with contract-matching order and padding", () => {
    const a = Keypair.random();
    const b = Keypair.random();
    const c = Keypair.random();
    const records = [
      { id: new Uint8Array(Buffer.from("51".repeat(32), "hex")), debtor: a.publicKey(), creditor: b.publicKey(), commitment: new Uint8Array(Buffer.from("61".repeat(32), "hex")), ciphertext_hash: new Uint8Array(Buffer.from("71".repeat(32), "hex")), version: 2, state: 1 },
      { id: new Uint8Array(Buffer.from("52".repeat(32), "hex")), debtor: b.publicKey(), creditor: c.publicKey(), commitment: new Uint8Array(Buffer.from("62".repeat(32), "hex")), ciphertext_hash: new Uint8Array(Buffer.from("72".repeat(32), "hex")), version: 2, state: 2 },
      { id: new Uint8Array(Buffer.from("53".repeat(32), "hex")), debtor: c.publicKey(), creditor: a.publicKey(), commitment: new Uint8Array(Buffer.from("63".repeat(32), "hex")), ciphertext_hash: new Uint8Array(Buffer.from("73".repeat(32), "hex")), version: 2, state: 1 },
    ];
    const round = sealedRound(records);
    const inventory = { round, records, computed_accepted_count: 2, preview: previewFor(round) };
    const attestations = [openingAttestationFor(round, records[0]!), openingAttestationFor(round, records[2]!)];
    const roots = computeConfidentialBoundedOpeningRootsV2({
      contractId, networkPassphrase: passphrase, inventory, attestations,
    });
    const u32 = (value: number) => {
      const out = Buffer.alloc(4);
      out.writeUInt32BE(value);
      return out;
    };
    const networkId = Buffer.from(hash(Buffer.from(passphrase, "utf8")));
    const contractXdr = Buffer.from(addr(contractId).toXDR("raw"));
    const inventoryRoot = Buffer.from(round.inventory_root!);
    const policyRoot = Buffer.from(round.policy_root);
    const expectedAccepted = Buffer.from(hash(Buffer.concat([
      Buffer.from("CC-ROUND-ACCEPTED-SET-V2-BOUNDED4", "ascii"),
      networkId, contractXdr, Buffer.from(roundId, "hex"), policyRoot, inventoryRoot,
      u32(round.expires_ledger), u32(3), u32(2),
    ]))).toString("hex");
    const expectedOpening = Buffer.from(hash(Buffer.concat([
      Buffer.from("CC-OPENING-ATTESTATION-ROOT-V2-BOUNDED4", "ascii"),
      networkId, contractXdr, Buffer.from(roundId, "hex"), policyRoot, inventoryRoot,
      Buffer.from(expectedAccepted, "hex"), u32(round.expires_ledger), u32(3), u32(2),
      Buffer.from(attestations[0]!.digest), Buffer.alloc(32), Buffer.from(attestations[1]!.digest), Buffer.alloc(32),
    ]))).toString("hex");
    expect(roots).toEqual({
      encodingVersion: 2, maxRecords: 4,
      acceptedRoot: expectedAccepted,
      attestationRoot: expectedOpening,
    });
    expect(() => computeConfidentialBoundedOpeningRootsV2({
      contractId, networkPassphrase: passphrase,
      inventory: {
        ...inventory,
        records: [...records, { ...records[0]!, id: new Uint8Array(Buffer.from("54".repeat(32), "hex")) },
          { ...records[0]!, id: new Uint8Array(Buffer.from("55".repeat(32), "hex")) }],
      },
      attestations,
    })).toThrow(/at most four records/);
  });

  it("binds public proof roots to the exact fresh sealed state and labels the proof unverified", () => {
    const a = Keypair.random();
    const b = Keypair.random();
    const c = Keypair.random();
    const records = [
      { id: new Uint8Array(Buffer.from("11".repeat(32), "hex")), debtor: a.publicKey(), creditor: b.publicKey(), commitment: new Uint8Array(Buffer.from("21".repeat(32), "hex")), ciphertext_hash: new Uint8Array(Buffer.from("31".repeat(32), "hex")), version: 2, state: 1 },
      { id: new Uint8Array(Buffer.from("12".repeat(32), "hex")), debtor: b.publicKey(), creditor: c.publicKey(), commitment: new Uint8Array(Buffer.from("22".repeat(32), "hex")), ciphertext_hash: new Uint8Array(Buffer.from("32".repeat(32), "hex")), version: 2, state: 1 },
    ];
    const round = sealedRound(records);
    const inventory = { round, records, computed_accepted_count: 2, preview: previewFor(round) };
    const attestations = records.map((record) => openingAttestationFor(round, record));
    const openingRoot = computeConfidentialOpeningAttestationRoot({ contractId, networkPassphrase: passphrase, inventory, attestations });
    const onChainRoot = {
      round_id: round.id,
      policy_root: round.policy_root,
      inventory_root: round.inventory_root!,
      accepted_root: round.accepted_root!,
      attestation_root: new Uint8Array(Buffer.from(openingRoot, "hex")),
      expires_ledger: round.expires_ledger,
      declared_count: round.declared_count,
      accepted_count: round.accepted_count,
    };
    const statement = {
      policyRoot: Buffer.from(round.policy_root).toString("hex"),
      inventoryRoot: Buffer.from(round.inventory_root!).toString("hex"),
      acceptedRoot: Buffer.from(round.accepted_root!).toString("hex"),
      openingAttestationRoot: openingRoot,
      transferHigh: 1,
      transferLow: 3,
    };
    expect(assertConfidentialOpeningRootStatementMatchesSealedState({
      contractId, networkPassphrase: passphrase, currentLedger: 400, inventory, attestations, onChainRoot, statement,
    })).toEqual({
      status: "state_bound_proof_unverified",
      roundId,
      currentLedger: 400,
      expiresLedger: 500,
      transferHigh: 1,
      transferLow: 3,
    });
    expect(() => assertConfidentialOpeningRootStatementMatchesSealedState({
      contractId, networkPassphrase: passphrase, currentLedger: 400, inventory, attestations, onChainRoot,
      statement: { ...statement, acceptedRoot: "ff".repeat(32) },
    })).toThrow(/public proof statement roots/);
    expect(() => assertConfidentialOpeningRootStatementMatchesSealedState({
      contractId, networkPassphrase: passphrase, currentLedger: 501, inventory, attestations, onChainRoot, statement,
    })).toThrow(/expired round/);
    for (const state of ["Open", 0, "Cancelled", 2, "Expired", 3]) {
      expect(() => assertConfidentialOpeningRootStatementMatchesSealedState({
        contractId, networkPassphrase: passphrase, currentLedger: 400,
        inventory: { ...inventory, round: { ...round, state } },
        attestations, onChainRoot, statement,
      })).toThrow(/active sealed round/);
    }
    expect(() => assertConfidentialOpeningRootStatementMatchesSealedState({
      contractId, networkPassphrase: passphrase, currentLedger: 400, inventory, attestations: attestations.slice(0, 1), onChainRoot, statement,
    })).toThrow(/exactly one assertion/);
    expect(() => assertConfidentialOpeningRootStatementMatchesSealedState({
      contractId, networkPassphrase: passphrase, currentLedger: 400, inventory, attestations,
      onChainRoot: { ...onChainRoot, inventory_root: new Uint8Array(32).fill(9) }, statement,
    })).toThrow(/metadata does not match/);
    expect(() => assertConfidentialOpeningRootStatementMatchesSealedState({
      contractId, networkPassphrase: passphrase, currentLedger: 400, inventory, attestations, onChainRoot,
      statement: { ...statement, policyRoot: statement.policyRoot.toUpperCase() },
    })).toThrow(/lowercase hexadecimal/);
    expect(() => assertConfidentialOpeningRootStatementMatchesSealedState({
      contractId, networkPassphrase: passphrase, currentLedger: 400, inventory, attestations, onChainRoot,
      statement: { ...statement, transferLow: 0x1_0000 },
    })).toThrow(/canonical u16/);
    expect(() => assertConfidentialOpeningRootStatementMatchesSealedState({
      contractId, networkPassphrase: passphrase, currentLedger: 0, inventory, attestations, onChainRoot, statement,
    })).toThrow(/current ledger must be a positive u32/);
  });

  it("decodes only canonical ten-field root-packed public statements", () => {
    const roots: [string, string, string, string] = ["11".repeat(32), "22".repeat(32), "33".repeat(32), "44".repeat(32)];
    const fields = rootPackedInputs(roots, [513, 65535]);
    expect(decodeConfidentialRootPackedDualPublicInputs(fields)).toEqual({
      policyRoot: roots[0], inventoryRoot: roots[1], acceptedRoot: roots[2],
      openingAttestationRoot: roots[3], transferHigh: 513, transferLow: 65535,
    });
    expect(() => decodeConfidentialRootPackedDualPublicInputs(fields.slice(0, 9))).toThrow(/exactly ten/);
    expect(() => decodeConfidentialRootPackedDualPublicInputs(fields.map((field, index) => index === 2 ? field.replace("0x", "0X") : field)))
      .toThrow(/canonical 32-byte/);
    expect(() => decodeConfidentialRootPackedDualPublicInputs(fields.map((field, index) => index === 4 ? `0x01${field.slice(4)}` : field)))
      .toThrow(/zero-extended u128/);
    expect(() => decodeConfidentialRootPackedDualPublicInputs(fields.map((field, index) => index === 8 ? `0x${"00".repeat(29)}01${"00".repeat(2)}` : field)))
      .toThrow(/canonical u16/);
  });

  it("fetches the complete V3 sealed state before returning an unverified binding", async () => {
    const a = Keypair.random();
    const b = Keypair.random();
    const c = Keypair.random();
    const records = [
      { id: new Uint8Array(Buffer.from("41".repeat(32), "hex")), debtor: a.publicKey(), creditor: b.publicKey(), commitment: new Uint8Array(Buffer.from("51".repeat(32), "hex")), ciphertext_hash: new Uint8Array(Buffer.from("61".repeat(32), "hex")), version: 2, state: 1 },
      { id: new Uint8Array(Buffer.from("42".repeat(32), "hex")), debtor: b.publicKey(), creditor: c.publicKey(), commitment: new Uint8Array(Buffer.from("52".repeat(32), "hex")), ciphertext_hash: new Uint8Array(Buffer.from("62".repeat(32), "hex")), version: 2, state: 1 },
    ];
    const round = sealedRound(records);
    const inventory = { round, records, computed_accepted_count: 2, preview: previewFor(round) };
    const attestations = records.map((record) => openingAttestationFor(round, record));
    const openingRoot = computeConfidentialOpeningAttestationRoot({ contractId, networkPassphrase: passphrase, inventory, attestations });
    const onChainRoot = {
      round_id: round.id,
      policy_root: round.policy_root,
      inventory_root: round.inventory_root!,
      accepted_root: round.accepted_root!,
      attestation_root: new Uint8Array(Buffer.from(openingRoot, "hex")),
      expires_ledger: round.expires_ledger,
      declared_count: round.declared_count,
      accepted_count: round.accepted_count,
    };
    const { client, read, latestLedger } = harness();
    read.mockResolvedValueOnce(round)
      .mockResolvedValueOnce(records)
      .mockResolvedValueOnce(inventory.preview)
      .mockResolvedValueOnce(onChainRoot)
      .mockResolvedValueOnce(attestations[0])
      .mockResolvedValueOnce(attestations[1]);
    const result = await client.bindRootPackedDualStatementToCurrentState(
      Keypair.random().publicKey(),
      roundId,
      rootPackedInputs([
        Buffer.from(round.policy_root).toString("hex"),
        Buffer.from(round.inventory_root!).toString("hex"),
        Buffer.from(round.accepted_root!).toString("hex"),
        openingRoot,
      ], [1, 3]),
    );
    expect(result.status).toBe("state_bound_proof_unverified");
    expect(latestLedger).toHaveBeenCalledOnce();
    expect(read.mock.calls.map((call) => call[2])).toEqual([
      "get_round", "get_inventory_page", "preview_roots", "get_opening_attestation_root",
      "get_opening_attestation", "get_opening_attestation",
    ]);
  });

  it("binds output-only proof fields to the complete fresh inventory and rejects stale or altered state", () => {
    const debtor = Keypair.random();
    const creditor = Keypair.random();
    const records = [{
      id: new Uint8Array(Buffer.from("71".repeat(32), "hex")), debtor: debtor.publicKey(), creditor: creditor.publicKey(),
      commitment: new Uint8Array(Buffer.from("72".repeat(32), "hex")), ciphertext_hash: new Uint8Array(Buffer.from("73".repeat(32), "hex")), version: 2, state: 1,
    }];
    const round = sealedRound(records);
    const inventory = { round, records, computed_accepted_count: 1, preview: previewFor(round) };
    const statement = { inventoryRoot: Buffer.from(round.inventory_root!).toString("hex"), transferHigh: 2, transferLow: 1 };
    expect(assertConfidentialInventoryOutputStatementMatchesSealedState({
      currentLedger: 400, inventory, statement,
    })).toEqual({
      status: "state_bound_proof_unverified", roundId, currentLedger: 400, expiresLedger: 500,
      inventoryRoot: statement.inventoryRoot, transferHigh: 2, transferLow: 1,
    });
    expect(() => assertConfidentialInventoryOutputStatementMatchesSealedState({
      currentLedger: 400, inventory, statement: { ...statement, inventoryRoot: "ff".repeat(32) },
    })).toThrow(/does not match/);
    expect(() => assertConfidentialInventoryOutputStatementMatchesSealedState({
      currentLedger: 501, inventory, statement,
    })).toThrow(/expired round/);
    expect(() => assertConfidentialInventoryOutputStatementMatchesSealedState({
      currentLedger: 400, inventory: { ...inventory, round: { ...round, state: "Cancelled" } }, statement,
    })).toThrow(/active sealed round/);
    expect(() => assertConfidentialInventoryOutputStatementMatchesSealedState({
      currentLedger: 400, inventory, statement: { ...statement, transferLow: 0x1_0000 },
    })).toThrow(/canonical u16/);
  });

  it("reconstructs every declared record before returning the output-only state binding", async () => {
    const debtor = Keypair.random();
    const creditor = Keypair.random();
    const records = [{
      id: new Uint8Array(Buffer.from("81".repeat(32), "hex")), debtor: debtor.publicKey(), creditor: creditor.publicKey(),
      commitment: new Uint8Array(Buffer.from("82".repeat(32), "hex")), ciphertext_hash: new Uint8Array(Buffer.from("83".repeat(32), "hex")), version: 2, state: 1,
    }];
    const round = sealedRound(records);
    const { client, read, latestLedger } = harness();
    read.mockResolvedValueOnce(round).mockResolvedValueOnce(records).mockResolvedValueOnce(previewFor(round));
    const result = await client.bindInventoryOutputStatementToCurrentState(Keypair.random().publicKey(), roundId, {
      inventoryRoot: Buffer.from(round.inventory_root!).toString("hex"), transferHigh: 2, transferLow: 1,
    });
    expect(result.status).toBe("state_bound_proof_unverified");
    expect(latestLedger).toHaveBeenCalledOnce();
    expect(read.mock.calls.map((call) => call[2])).toEqual(["get_round", "get_inventory_page", "preview_roots"]);
  });

  it("fetches every page across the 32-record boundary without skipping entries", async () => {
    const { client, read } = harness();
    const participants = [Keypair.random(), Keypair.random()];
    const records = Array.from({ length: 33 }, (_, index) => ({
      id: new Uint8Array(32).fill(index + 1), debtor: participants[0]!.publicKey(), creditor: participants[1]!.publicKey(),
      commitment: new Uint8Array(32).fill(index + 60), ciphertext_hash: new Uint8Array(32).fill(index + 100), version: 2, state: 1,
    }));
    const round = sealedRound(records);
    const preview = previewFor(round);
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
    const record = {
      id: new Uint8Array(32).fill(1), debtor: Keypair.random().publicKey(), creditor: Keypair.random().publicKey(),
      commitment: new Uint8Array(32).fill(2), ciphertext_hash: new Uint8Array(32).fill(3), version: 2, state: 1,
    };
    const round = sealedRound([record]);
    const mismatch = { ...previewFor(round), inventory_root: new Uint8Array(32).fill(9) };
    read.mockResolvedValueOnce({ ...round, accepted_count: 2 });
    await expect(client.getSealedInventory(Keypair.random().publicKey(), roundId)).rejects.toThrow(/count/);
    read.mockResolvedValueOnce({ ...round, policy_root: new Uint8Array(32).fill(9) });
    await expect(client.getSealedInventory(Keypair.random().publicKey(), roundId)).rejects.toThrow(/sealed policy root/);
    read.mockResolvedValueOnce(round).mockResolvedValueOnce([record]).mockResolvedValueOnce(mismatch);
    await expect(client.getSealedInventory(Keypair.random().publicKey(), roundId)).rejects.toThrow(/roots disagree/);
  });

  it("rejects a manipulated page record against independently recomputed sealed roots", async () => {
    const { client, read } = harness();
    const record = {
      id: new Uint8Array(32).fill(1), debtor: Keypair.random().publicKey(), creditor: Keypair.random().publicKey(),
      commitment: new Uint8Array(32).fill(2), ciphertext_hash: new Uint8Array(32).fill(3), version: 2, state: 1,
    };
    const round = sealedRound([record]);
    const manipulated = { ...record, commitment: new Uint8Array(32).fill(9) };
    read.mockResolvedValueOnce(round).mockResolvedValueOnce([manipulated]);
    await expect(client.getSealedInventory(Keypair.random().publicKey(), roundId)).rejects.toThrow(/locally recomputed inventory roots/);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("rejects duplicate records across a sealed inventory page", async () => {
    const { client, read } = harness();
    const record = {
      id: new Uint8Array(32).fill(1), debtor: Keypair.random().publicKey(), creditor: Keypair.random().publicKey(),
      commitment: new Uint8Array(32).fill(2), ciphertext_hash: new Uint8Array(32).fill(3), version: 2, state: 1,
    };
    const round = { ...sealedRound([record]), declared_count: 2, accepted_count: 2 };
    read.mockResolvedValueOnce(round).mockResolvedValueOnce([record, record]);
    await expect(client.getSealedInventory(Keypair.random().publicKey(), roundId)).rejects.toThrow(/duplicate/);
  });

  it("rejects a sealed count that disagrees with record states or contains an unresolved record", async () => {
    const { client, read } = harness();
    const record = {
      id: new Uint8Array(32).fill(1), debtor: Keypair.random().publicKey(), creditor: Keypair.random().publicKey(),
      commitment: new Uint8Array(32).fill(2), ciphertext_hash: new Uint8Array(32).fill(3), version: 2, state: 1,
    };
    const round = { ...sealedRound([record]), accepted_count: 0 };
    read.mockResolvedValueOnce(round).mockResolvedValueOnce([record]);
    await expect(client.getSealedInventory(Keypair.random().publicKey(), roundId)).rejects.toThrow(/record states/);
    const proposed = { ...record, state: 0 };
    read.mockResolvedValueOnce(sealedRound([proposed])).mockResolvedValueOnce([proposed]);
    await expect(client.getSealedInventory(Keypair.random().publicKey(), roundId)).rejects.toThrow(/unresolved obligations/);
  });
});
