import { describe, it, expect } from "vitest";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { existsSync } from "node:fs";
import { loadSolver, parseObligationCsv, verifyResult, ClearingClient, ClearingApiError,
  createObligationCommitment, createParticipantSigningKeyPair, createRecipientKeyPair, fingerprintRecipientEncryptionKey,
  signRecipientKeyBinding, signDisclosureConsent, sealSelectiveDisclosure, openSelectiveDisclosure,
  signObligationAcceptance, verifyBilateralAcceptance, signAcceptedSetInventory, verifyRoundInventory,
  signRecipientOpeningAttestation, verifyRecipientOpeningAttestation,
  solveAndVerifySignedAcceptedInventory, buildCanonicalStatementFromSignedAcceptedInventory,
  verifySignedAcceptedInventoryAgainstSealedRound, sealCommittedObligationForRecipient,
  openCommittedObligationForRecipient, attestAcceptedObligationOpening,
  splitSha256RootInto128BitFields, join128BitFieldsIntoSha256Root } from "../src/index";
import { fixtureToSnapshot, loadReferenceCases } from "@clearing-confidential/fixtures";

const WASM = new URL("../../../apps/api/src/solver/clearing_optimizer.wasm", import.meta.url).pathname;

describe("experimental local disclosure exports", () => {
  it("exposes a consented encrypted opening without sending it to the API", () => {
    const owners = [createParticipantSigningKeyPair(), createParticipantSigningKeyPair()];
    const auditor = createParticipantSigningKeyPair(), recipient = createRecipientKeyPair();
    const binding = { networkPassphrase: "synthetic", contractId: "contract", assetId: "asset", roundId: "ab".repeat(32),
      roundEpoch: "1", obligationVersion: 1, policyVersion: 1, validUntilLedger: 100 };
    const context = `${binding.networkPassphrase}/${binding.contractId}/${binding.roundId}/${binding.roundEpoch}`;
    const value = { amount: "123" }, commitment = createObligationCommitment(value, context);
    const statement = { version: 1 as const, ...binding, commitmentDigest: commitment.digest, commitmentContext: context,
      recipientKey: auditor.publicKey, recipientKeyFingerprint: fingerprintRecipientEncryptionKey(recipient.publicKeyPem),
      purpose: "synthetic audit", disclosureId: "cd".repeat(32) };
    const requiredOwners = owners.map((owner) => owner.publicKey);
    const consents = owners.map((owner) => signDisclosureConsent({ statement, ownerKey: owner.publicKey, privateSeed: owner.privateSeed }));
    const recipientKeyBinding = signRecipientKeyBinding({ binding, participantKey: auditor.publicKey, encryptionPublicKey: recipient.publicKeyPem, privateSeed: auditor.privateSeed });
    const packet = sealSelectiveDisclosure({ statement, consents, requiredOwners, currentLedger: 99, recipientPublicKey: recipient.publicKeyPem,
      recipientKeyBinding, ownerPrivateSeed: owners[0]!.privateSeed, value, commitment });
    expect(openSelectiveDisclosure({ packet, expectedStatement: statement, requiredOwners, currentLedger: 99, recipientPrivateKey: recipient.privateKeyPem }).value).toEqual(value);
    expect(JSON.stringify(packet)).not.toContain(commitment.salt);
  });
});

describe("experimental recipient-side obligation checks", () => {
  it("opens only the envelope whose round, commitment and ciphertext digest were independently pinned", () => {
    const debtor = createParticipantSigningKeyPair();
    const creditor = createRecipientKeyPair();
    const context = "Test SDF Network ; September 2015/contract/round/1";
    const value = { obligation_id: "ab".repeat(32), amount: "120", asset: "XLM" };
    const sealed = sealCommittedObligationForRecipient({
      value,
      recipientPublicKey: creditor.publicKeyPem,
      context,
      senderPrivateSeed: debtor.privateSeed,
    });
    const opened = openCommittedObligationForRecipient({
      envelope: sealed.envelope,
      recipientPrivateKey: creditor.privateKeyPem,
      expectedSenderPublicKey: debtor.publicKey,
      expectedContext: context,
      expectedCommitmentDigest: sealed.commitment.digest,
      expectedCiphertextHash: sealed.ciphertextHash,
    });
    expect(opened.value).toEqual(value);
    expect(() => openCommittedObligationForRecipient({
      envelope: sealed.envelope,
      recipientPrivateKey: creditor.privateKeyPem,
      expectedSenderPublicKey: debtor.publicKey,
      expectedContext: context,
      expectedCommitmentDigest: sealed.commitment.digest,
      expectedCiphertextHash: "00".repeat(32),
    })).toThrow(/ciphertext hash mismatch/);
  });

  it("attests only the exact accepted record after round-bound key and endpoint checks, returning no opening", () => {
    const debtor = Keypair.random(), creditor = Keypair.random();
    const debtorPrivateSeed = Buffer.from(debtor.rawSecretKey()).toString("base64url");
    const creditorPrivateSeed = Buffer.from(creditor.rawSecretKey()).toString("base64url");
    const debtorSigning = {
      publicKey: Buffer.from(StrKey.decodeEd25519PublicKey(debtor.publicKey())).toString("base64url"),
      privateSeed: debtorPrivateSeed,
    };
    const creditorSigning = {
      publicKey: Buffer.from(StrKey.decodeEd25519PublicKey(creditor.publicKey())).toString("base64url"),
      privateSeed: creditorPrivateSeed,
    };
    const recipientEncryptionKey = createRecipientKeyPair();
    const binding = { networkPassphrase: "Test SDF Network ; September 2015", contractId: Keypair.random().publicKey(), assetId: "CCLAB",
      roundId: "ab".repeat(32), roundEpoch: "7", obligationVersion: 2, policyVersion: 1, validUntilLedger: 500 };
    const id = "cd".repeat(32);
    const context = `${binding.networkPassphrase}/${binding.contractId}/${binding.roundId}/${binding.roundEpoch}`;
    const value = { obligation_id: id, debtor: debtor.publicKey(), creditor: creditor.publicKey(), asset_id: binding.assetId,
      obligation_version: binding.obligationVersion, inventory_record_version: 2, amount: "314159" };
    const sealed = sealCommittedObligationForRecipient({
      value, recipientPublicKey: recipientEncryptionKey.publicKeyPem, context, senderPrivateSeed: debtorSigning.privateSeed,
    });
    const record = {
      id: Buffer.from(id, "hex"), debtor: debtor.publicKey(), creditor: creditor.publicKey(),
      commitment: Buffer.from(sealed.commitment.digest, "hex"), ciphertext_hash: Buffer.from(sealed.ciphertextHash, "hex"),
      version: 2, state: "Accepted",
    };
    const recipientKeyBinding = signRecipientKeyBinding({
      binding, participantKey: creditorSigning.publicKey, encryptionPublicKey: recipientEncryptionKey.publicKeyPem,
      privateSeed: creditorSigning.privateSeed,
    });
    const attestation = attestAcceptedObligationOpening({
      binding, currentLedger: 499, record, envelope: sealed.envelope, recipientSigningKey: creditorSigning,
      recipientEncryptionKey, recipientKeyBinding,
    });
    expect(verifyRecipientOpeningAttestation({ signedAttestation: attestation, participantKey: creditorSigning.publicKey,
      encryptionPublicKey: recipientEncryptionKey.publicKeyPem, currentLedger: 499 })).toBe(true);
    expect(attestation.statement.version).toBe(2);
    expect(attestation.statement.inventoryRecordVersion).toBe(2);
    expect(JSON.stringify(attestation)).not.toContain("314159");
    expect(JSON.stringify(attestation)).not.toContain(recipientEncryptionKey.privateKeyPem);
    expect(() => attestAcceptedObligationOpening({ binding, currentLedger: 499, record: { ...record, state: "Rejected" },
      envelope: sealed.envelope, recipientSigningKey: creditorSigning, recipientEncryptionKey, recipientKeyBinding })).toThrow(/accepted obligation/);
    expect(() => attestAcceptedObligationOpening({ binding, currentLedger: 499, record: { ...record, version: 0 },
      envelope: sealed.envelope, recipientSigningKey: creditorSigning, recipientEncryptionKey, recipientKeyBinding })).toThrow(/record version/);
    expect(() => attestAcceptedObligationOpening({ binding, currentLedger: 499, record: { ...record, version: 3 },
      envelope: sealed.envelope, recipientSigningKey: creditorSigning, recipientEncryptionKey, recipientKeyBinding })).toThrow(/identity, asset, or version/);
    const otherRoundBinding = signRecipientKeyBinding({
      binding: { ...binding, roundEpoch: "8" }, participantKey: creditorSigning.publicKey,
      encryptionPublicKey: recipientEncryptionKey.publicKeyPem, privateSeed: creditorSigning.privateSeed,
    });
    expect(() => attestAcceptedObligationOpening({ binding, currentLedger: 499, record, envelope: sealed.envelope,
      recipientSigningKey: creditorSigning, recipientEncryptionKey, recipientKeyBinding: otherRoundBinding })).toThrow(/roundEpoch/);
    const otherCreditor = Keypair.random();
    const otherCreditorSigning = { publicKey: Buffer.from(otherCreditor.rawPublicKey()).toString("base64url"),
      privateSeed: Buffer.from(otherCreditor.rawSecretKey()).toString("base64url") };
    expect(() => attestAcceptedObligationOpening({ binding, currentLedger: 499, record, envelope: sealed.envelope,
      recipientSigningKey: otherCreditorSigning, recipientEncryptionKey, recipientKeyBinding })).toThrow(/not the sealed record creditor/);
    expect(() => attestAcceptedObligationOpening({ binding, currentLedger: 501, record, envelope: sealed.envelope,
      recipientSigningKey: creditorSigning, recipientEncryptionKey, recipientKeyBinding })).toThrow(/expired/);
    const wrongEndpoint = sealCommittedObligationForRecipient({
      value: { ...value, creditor: debtor.publicKey() }, recipientPublicKey: recipientEncryptionKey.publicKeyPem,
      context, senderPrivateSeed: debtorSigning.privateSeed,
    });
    expect(() => attestAcceptedObligationOpening({ binding, currentLedger: 499, record: { ...record,
      commitment: Buffer.from(wrongEndpoint.commitment.digest, "hex"), ciphertext_hash: Buffer.from(wrongEndpoint.ciphertextHash, "hex") },
      envelope: wrongEndpoint.envelope, recipientSigningKey: creditorSigning, recipientEncryptionKey, recipientKeyBinding })).toThrow(/endpoints/);
  });
});

describe("experimental signed inventory SDK exports", () => {
  it("exposes participant acceptance, roster verification, and gated canonical solving", () => {
    expect(typeof signObligationAcceptance).toBe("function");
    expect(typeof verifyBilateralAcceptance).toBe("function");
    expect(typeof signRecipientOpeningAttestation).toBe("function");
    expect(typeof verifyRecipientOpeningAttestation).toBe("function");
    expect(typeof attestAcceptedObligationOpening).toBe("function");
    expect(typeof signAcceptedSetInventory).toBe("function");
    expect(typeof verifyRoundInventory).toBe("function");
    expect(typeof verifySignedAcceptedInventoryAgainstSealedRound).toBe("function");
    expect(typeof solveAndVerifySignedAcceptedInventory).toBe("function");
    expect(typeof buildCanonicalStatementFromSignedAcceptedInventory).toBe("function");
  });
});

describe("experimental root field encoding exports", () => {
  it("preserves a 32-byte SHA root as two canonical 128-bit field limbs", () => {
    const root = Uint8Array.from({ length: 32 }, (_, index) => (index * 29 + 7) & 255);
    const [high, low] = splitSha256RootInto128BitFields(root);
    expect(high.subarray(0, 16).every((byte) => byte === 0)).toBe(true);
    expect(low.subarray(0, 16).every((byte) => byte === 0)).toBe(true);
    expect(join128BitFieldsIntoSha256Root(high, low)).toEqual(root);
  });
});

describe("local WASM solver", () => {
  it.skipIf(!existsSync(WASM))("solves every reference fixture and the independent verifier accepts", () => {
    const solve = loadSolver(WASM);
    for (const c of loadReferenceCases()) { const s = fixtureToSnapshot(c); expect(verifyResult(s, solve(s)).verified, c.name).toBe(true); }
  });
});
describe("CSV import", () => {
  const a = Keypair.random().publicKey(), b = Keypair.random().publicKey();
  it("accepts canonical rows and rejects bad ones with line numbers", () => {
    const ok = parseObligationCsv(`ref,debtor,creditor,amount,weight,partial\ninv1,${a},${b},1000,2,false\n`);
    expect(ok.errors).toEqual([]); expect(ok.rows[0]).toMatchObject({ amount: "1000", weight: 2, partial_allowed: false });
    const bad = parseObligationCsv(`ref,debtor,creditor,amount\ninv1,${a},${b},10.5\ninv2,${a},${a},5\ninv3,${a},${b},1e3\ninv1,${a},${b},7\n,${a},${b},1\ninv9,X,${b},1\n`);
    expect(bad.rows).toHaveLength(1); // only the duplicate-checked first-seen row can survive; here inv1 (10.5) is invalid so the later inv1 is the first valid one
    expect(bad.errors.map((e) => e.line)).toEqual([2, 3, 4, 6, 7]);
  });
  it("requires the mandatory columns", () => { expect(parseObligationCsv("ref,debtor\n").errors[0]!.message).toMatch(/missing column/); });
  it("reads quoted fields, escaped quotes, a BOM, and CRLF rows without shifting columns", () => {
    const csv = `\uFEFFref,debtor,creditor,amount,weight,partial\r\n"invoice, ""late""",${a},${b},1000,2,false\r\n`;
    const result = parseObligationCsv(csv);
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([{ ref: 'invoice, "late"', debtor: a, creditor: b, amount: "1000", weight: 2, partial_allowed: false }]);
  });
  it("preserves valid invoice due dates and rejects impossible or ambiguous dates", () => {
    const result = parseObligationCsv(`ref,debtor,creditor,amount,due\ninv-leap,${a},${b},1000,2028-02-29\ninv-no-date,${a},${b},500,\n`);
    expect(result.errors).toEqual([]);
    expect(result.rows[0]!.dueUnix).toBe(BigInt(Date.UTC(2028, 1, 29) / 1000));
    expect(result.rows[1]!.dueUnix).toBeUndefined();
    const bad = parseObligationCsv(`ref,debtor,creditor,amount,due\ninv-impossible,${a},${b},1000,2026-02-29\ninv-ambiguous,${a},${b},500,03/04/2027\n`);
    expect(bad.rows).toEqual([]);
    expect(bad.errors.map((e) => e.message)).toEqual([
      "due must be a valid YYYY-MM-DD date (UTC)",
      "due must be a valid YYYY-MM-DD date (UTC)",
    ]);
  });
  it("rejects malformed quoting, duplicate headings, and rows with missing or extra columns", () => {
    expect(parseObligationCsv(`ref,debtor,creditor,amount\n"open,${a},${b},1`).errors).toEqual([{ line: 2, message: "unterminated quoted field" }]);
    expect(parseObligationCsv(`ref,ref,debtor,creditor,amount\nx,x,${a},${b},1`).errors).toEqual([{ line: 1, message: "duplicate column name" }]);
    expect(parseObligationCsv(`ref,debtor,creditor,amount\nx,${a},${b}\ny,${a},${b},1,extra`).errors.map((e) => e.message)).toEqual(["expected 4 columns, got 3", "expected 4 columns, got 5"]);
  });
  it("rejects line breaks in references even when correctly quoted", () => {
    const result = parseObligationCsv(`ref,debtor,creditor,amount\n"two\nlines",${a},${b},1`);
    expect(result.rows).toEqual([]); expect(result.errors).toEqual([{ line: 2, message: "ref cannot contain control characters" }]);
  });
});
describe("API client", () => {
  it("maps typed API errors", async () => {
    const f = (async () => new Response(JSON.stringify({ error: { code: "INFEASIBLE", message: "nope" } }), { status: 422 })) as unknown as typeof fetch;
    await expect(new ClearingClient({ baseUrl: "http://x", fetch: f }).solve({} as any)).rejects.toMatchObject({ code: "INFEASIBLE", status: 422 });
    void ClearingApiError;
  });
});
