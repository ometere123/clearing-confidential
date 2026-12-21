import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { obligationCommitmentPreimage } from '../src/commitment-format.mjs';
import {
  createObligationCommitment,
  createRecipientKeyPair,
  openForRecipient,
  sealForRecipient,
  sealAuthenticatedForRecipient,
  openAuthenticatedForRecipient,
  verifyAuthenticatedRecipientEnvelope,
  createParticipantSigningKeyPair,
  signAcceptedSetInventory,
  signObligationAcceptance,
  verifyBilateralAcceptance,
  verifyObligationCommitment,
  verifyRoundInventory,
  hashCanonicalJson,
  fingerprintRecipientEncryptionKey,
  signRecipientKeyBinding,
  verifyRecipientKeyBinding,
  signRecipientOpeningAttestation,
  verifyRecipientOpeningAttestation,
  sealCommittedObligationForRecipient,
  openCommittedObligationForRecipient,
} from '../src/index.mjs';

const fixture = Object.freeze({
  amount: '125000000',
  asset: 'TEST:issuer-public-key',
  creditor: 'participant-b',
  debtor: 'participant-a',
  obligationId: 'synthetic-001',
  version: 2,
});

test('shared browser/Node commitment encoding has the documented byte layout', () => {
  const salt = Uint8Array.from({ length: 32 }, (_, index) => index);
  const value = { amount: '42', creditor: 'B', debtor: 'A' };
  const preimage = obligationCommitmentPreimage(value, 'testnet/round-1', salt);
  const expected = createHash('sha256')
    .update(Buffer.concat([
      Buffer.from('clearing-confidential/obligation-commitment/v1\0testnet/round-1\0', 'utf8'),
      Buffer.from(salt),
      Buffer.from('\0{"amount":"42","creditor":"B","debtor":"A"}', 'utf8'),
    ]))
    .digest('hex');
  assert.equal(createHash('sha256').update(preimage).digest('hex'), expected);
});

test('commitment opens only for the same value and context', () => {
  const c = createObligationCommitment(fixture, 'testnet/demo/round-1');
  assert.equal(verifyObligationCommitment(c, fixture), true);
  assert.equal(verifyObligationCommitment(c, { ...fixture, amount: '125000001' }), false);
  assert.equal(verifyObligationCommitment(c, fixture, 'testnet/demo/round-2'), false);
});

test('commitments are randomized and bind canonical object values', () => {
  const first = createObligationCommitment(fixture, 'testnet/demo/round-1');
  const reordered = createObligationCommitment({
    version: 2, obligationId: 'synthetic-001', debtor: 'participant-a', creditor: 'participant-b',
    asset: 'TEST:issuer-public-key', amount: '125000000',
  }, 'testnet/demo/round-1');
  assert.notEqual(first.salt, reordered.salt);
  assert.notEqual(first.digest, reordered.digest);
  assert.equal(verifyObligationCommitment(first, {
    version: 2, obligationId: 'synthetic-001', debtor: 'participant-a', creditor: 'participant-b',
    asset: 'TEST:issuer-public-key', amount: '125000000',
  }), true);
});

test('unsafe numbers and empty context are rejected', () => {
  assert.throws(() => createObligationCommitment({ amount: 1.5 }, 'demo'), /safe integers/);
  assert.throws(() => createObligationCommitment({ amount: '1' }, ''), /context/);
});

test('recipient envelope round-trips without exposing the payload in ciphertext', () => {
  const keys = createRecipientKeyPair();
  const envelope = sealForRecipient(fixture, keys.publicKeyPem, 'testnet/demo/round-1');
  assert.equal(JSON.stringify(envelope).includes(fixture.amount), false);
  assert.deepEqual(openForRecipient(envelope, keys.privateKeyPem, 'testnet/demo/round-1'), fixture);
  assert.throws(() => openForRecipient(envelope, keys.privateKeyPem), /context/);
});

test('context mismatch and ciphertext tampering fail closed', () => {
  const keys = createRecipientKeyPair();
  const envelope = sealForRecipient(fixture, keys.publicKeyPem, 'testnet/demo/round-1');
  assert.throws(() => openForRecipient(envelope, keys.privateKeyPem, 'testnet/demo/round-2'), /context mismatch/);
  const tampered = { ...envelope, ciphertext: Buffer.alloc(Buffer.from(envelope.ciphertext, 'base64').length, 0).toString('base64') };
  assert.throws(() => openForRecipient(tampered, keys.privateKeyPem, 'testnet/demo/round-1'));
});

test('wrong recipient and modified authenticated metadata are rejected', () => {
  const sender = createRecipientKeyPair();
  const other = createRecipientKeyPair();
  const envelope = sealForRecipient(fixture, sender.publicKeyPem, 'testnet/demo/round-1');
  assert.throws(() => openForRecipient(envelope, other.privateKeyPem, 'testnet/demo/round-1'));
  assert.throws(() => openForRecipient({ ...envelope, ephemeralPublicKey: other.publicKeyPem }, sender.privateKeyPem, 'testnet/demo/round-1'));
  assert.throws(() => openForRecipient({ ...envelope, extra: true }, sender.privateKeyPem, 'testnet/demo/round-1'), /unsupported envelope/);
});

test('recipient encryption keys are authenticated by the participant for one exact round', () => {
  const participant = createParticipantSigningKeyPair();
  const recipient = createRecipientKeyPair();
  const otherRecipient = createRecipientKeyPair();
  const signedBinding = signRecipientKeyBinding({
    binding: round,
    participantKey: participant.publicKey,
    encryptionPublicKey: recipient.publicKeyPem,
    privateSeed: participant.privateSeed,
  });
  assert.equal(verifyRecipientKeyBinding({ signedBinding, encryptionPublicKey: recipient.publicKeyPem, currentLedger: 800 }), true);
  assert.equal(verifyRecipientKeyBinding({ signedBinding, encryptionPublicKey: otherRecipient.publicKeyPem, currentLedger: 800 }), false);
  assert.equal(verifyRecipientKeyBinding({ signedBinding, encryptionPublicKey: recipient.publicKeyPem, currentLedger: 901 }), false);
  assert.equal(verifyRecipientKeyBinding({
    signedBinding: { ...signedBinding, statement: { ...signedBinding.statement, policyVersion: round.policyVersion + 1 } },
    encryptionPublicKey: recipient.publicKeyPem,
    currentLedger: 800,
  }), false);
  assert.throws(() => signRecipientKeyBinding({
    binding: round,
    participantKey: participant.publicKey,
    encryptionPublicKey: recipient.publicKeyPem,
    privateSeed: createParticipantSigningKeyPair().privateSeed,
  }), /does not match/);
});

test('canonical artifact hashes are stable across object key insertion order', () => {
  assert.equal(hashCanonicalJson({ b: 2, a: 1 }), hashCanonicalJson({ a: 1, b: 2 }));
  assert.throws(() => hashCanonicalJson({ amount: 1.5 }), /safe integers/);
});

test('signed recipient envelopes authenticate the sender before disclosing plaintext', () => {
  const recipient = createRecipientKeyPair();
  const sender = createParticipantSigningKeyPair();
  const otherSender = createParticipantSigningKeyPair();
  const context = 'testnet/demo/round-1/obligation-001';
  const envelope = sealAuthenticatedForRecipient({
    value: fixture, recipientPublicKey: recipient.publicKeyPem, context, senderPrivateSeed: sender.privateSeed,
  });
  assert.equal(JSON.stringify(envelope).includes(fixture.amount), false);
  assert.equal(verifyAuthenticatedRecipientEnvelope(envelope, sender.publicKey, context), true);
  assert.equal(verifyAuthenticatedRecipientEnvelope({ ...envelope, signature: Buffer.alloc(64, 0).toString('base64url') }, sender.publicKey, context), false);
  assert.deepEqual(openAuthenticatedForRecipient(envelope, recipient.privateKeyPem, sender.publicKey, context), fixture);
  assert.throws(() => openAuthenticatedForRecipient(envelope, recipient.privateKeyPem, sender.publicKey), /context/);
  assert.throws(() => openAuthenticatedForRecipient(envelope, createRecipientKeyPair().privateKeyPem, sender.publicKey, context), /recipient mismatch/);
  assert.throws(() => openAuthenticatedForRecipient(envelope, recipient.privateKeyPem, otherSender.publicKey, context), /sender mismatch/);
  assert.throws(() => openAuthenticatedForRecipient(envelope, recipient.privateKeyPem, sender.publicKey, 'testnet/demo/round-2'), /context mismatch/);
  const changedCiphertext = {
    ...envelope,
    envelope: { ...envelope.envelope, ciphertext: Buffer.alloc(4, 0).toString('base64') },
  };
  assert.throws(() => openAuthenticatedForRecipient(changedCiphertext, recipient.privateKeyPem, sender.publicKey, context), /signature is invalid/);
  assert.throws(() => openAuthenticatedForRecipient({ ...envelope, recipientKeyFingerprint: '00'.repeat(32) }, recipient.privateKeyPem, sender.publicKey, context), /signature is invalid/);
  const changedSignature = { ...envelope, signature: Buffer.alloc(64, 0).toString('base64url') };
  assert.throws(() => openAuthenticatedForRecipient(changedSignature, recipient.privateKeyPem, sender.publicKey, context), /signature is invalid/);
  assert.throws(() => openAuthenticatedForRecipient({ ...envelope, extra: true }, recipient.privateKeyPem, sender.publicKey, context), /malformed/);
});

test('recipient checks encrypted opening against independently supplied commitment and ciphertext hashes', () => {
  const recipient = createRecipientKeyPair();
  const sender = createParticipantSigningKeyPair();
  const context = 'testnet/round/obligation';
  const sealed = sealCommittedObligationForRecipient({ value: fixture, recipientPublicKey: recipient.publicKeyPem, context, senderPrivateSeed: sender.privateSeed });
  assert.equal('salt' in sealed.commitment, false);
  assert.equal(JSON.stringify(sealed).includes(fixture.amount), false);
  const input = { envelope: sealed.envelope, recipientPrivateKey: recipient.privateKeyPem, expectedSenderPublicKey: sender.publicKey,
    expectedContext: context, expectedCommitmentDigest: sealed.commitment.digest, expectedCiphertextHash: sealed.ciphertextHash };
  const opened = openCommittedObligationForRecipient(input);
  assert.deepEqual(opened.value, fixture);
  assert.equal(verifyObligationCommitment(opened.commitment, fixture, context), true);
  assert.throws(() => openCommittedObligationForRecipient({ ...input, expectedCommitmentDigest: '00'.repeat(32) }), /commitment opening mismatch/);
  assert.throws(() => openCommittedObligationForRecipient({ ...input, expectedCiphertextHash: '00'.repeat(32) }), /ciphertext hash mismatch/);
  assert.throws(() => openCommittedObligationForRecipient({ ...input, expectedContext: 'different-round' }), /context mismatch/);
  assert.throws(() => openCommittedObligationForRecipient({ ...input, expectedSenderPublicKey: createParticipantSigningKeyPair().publicKey }), /sender mismatch/);
  assert.throws(() => openCommittedObligationForRecipient({ ...input, recipientPrivateKey: createRecipientKeyPair().privateKeyPem }), /recipient mismatch/);
  const forged = sealAuthenticatedForRecipient({ value: { version: 1, value: fixture, salt: Buffer.alloc(32).toString('base64') }, recipientPublicKey: recipient.publicKeyPem, context, senderPrivateSeed: sender.privateSeed });
  assert.throws(() => openCommittedObligationForRecipient({ ...input, envelope: forged, expectedCiphertextHash: hashCanonicalJson(forged) }), /commitment opening mismatch/);
});

test('recipient opening attestation signs only an authenticated commitment opening for the exact ciphertext and round', () => {
  const recipient = createRecipientKeyPair();
  const creditor = createParticipantSigningKeyPair();
  const debtor = createParticipantSigningKeyPair();
  const obligationId = 'a7'.repeat(32);
  const value = { ...fixture, obligation_id: obligationId, obligation_version: round.obligationVersion, inventory_record_version: 2, asset_id: round.assetId };
  const context = `${round.networkPassphrase}/${round.contractId}/${round.roundId}/${round.roundEpoch}`;
  const sealed = sealCommittedObligationForRecipient({
    value,
    recipientPublicKey: recipient.publicKeyPem,
    context,
    senderPrivateSeed: debtor.privateSeed,
  });
  const signedAttestation = signRecipientOpeningAttestation({
    binding: round,
    participantKey: creditor.publicKey,
    encryptionPublicKey: recipient.publicKeyPem,
    privateSeed: creditor.privateSeed,
    envelope: sealed.envelope,
    expectedSenderPublicKey: debtor.publicKey,
    obligationId,
    inventoryRecordVersion: 2,
    commitmentDigest: sealed.commitment.digest,
    ciphertextHash: sealed.ciphertextHash,
    recipientPrivateKey: recipient.privateKeyPem,
  });
  assert.equal(verifyRecipientOpeningAttestation({
    signedAttestation,
    participantKey: creditor.publicKey,
    encryptionPublicKey: recipient.publicKeyPem,
    currentLedger: 800,
  }), true);
  assert.equal(verifyRecipientOpeningAttestation({
    signedAttestation,
    participantKey: creditor.publicKey,
    encryptionPublicKey: recipient.publicKeyPem,
    currentLedger: 901,
  }), false);
  assert.equal(verifyRecipientOpeningAttestation({
    signedAttestation,
    participantKey: debtor.publicKey,
    encryptionPublicKey: recipient.publicKeyPem,
    currentLedger: 800,
  }), false);
  assert.throws(() => signRecipientOpeningAttestation({
    binding: round,
    participantKey: creditor.publicKey,
    encryptionPublicKey: recipient.publicKeyPem,
    privateSeed: creditor.privateSeed,
    envelope: sealed.envelope,
    expectedSenderPublicKey: debtor.publicKey,
    obligationId,
    inventoryRecordVersion: 2,
    commitmentDigest: '00'.repeat(32),
    ciphertextHash: sealed.ciphertextHash,
    recipientPrivateKey: recipient.privateKeyPem,
  }), /commitment opening mismatch/);
  assert.equal(verifyRecipientOpeningAttestation({
    signedAttestation: { ...signedAttestation, statement: { ...signedAttestation.statement, ciphertextHash: '00'.repeat(32) } },
    participantKey: creditor.publicKey,
    encryptionPublicKey: recipient.publicKeyPem,
    currentLedger: 800,
  }), false);
  assert.equal(verifyRecipientOpeningAttestation({
    signedAttestation: { ...signedAttestation, statement: { ...signedAttestation.statement, inventoryRecordVersion: 3 } },
    participantKey: creditor.publicKey,
    encryptionPublicKey: recipient.publicKeyPem,
    currentLedger: 800,
  }), false);
});

const round = Object.freeze({
  networkPassphrase: 'Test SDF Network ; September 2015',
  contractId: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4',
  assetId: 'CCLAB:CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4',
  roundId: 'ab'.repeat(32),
  roundEpoch: '7',
  obligationVersion: 2,
  policyVersion: 3,
  validUntilLedger: 900,
});

function makeAcceptedObligation(value, debtor, creditor, idSuffix, binding = round) {
  const context = `${binding.networkPassphrase}/${binding.contractId}/${binding.roundId}/${binding.roundEpoch}`;
  const commitment = createObligationCommitment({ ...value, idSuffix }, context);
  return {
    debtor: signObligationAcceptance({
      commitment, binding, participantKey: debtor.publicKey, counterpartyKey: creditor.publicKey,
      role: 'debtor', privateSeed: debtor.privateSeed,
    }),
    creditor: signObligationAcceptance({
      commitment, binding, participantKey: creditor.publicKey, counterpartyKey: debtor.publicKey,
      role: 'creditor', privateSeed: creditor.privateSeed,
    }),
  };
}

test('bilateral acceptance signatures bind both parties, commitment, and exact round', () => {
  const debtor = createParticipantSigningKeyPair();
  const creditor = createParticipantSigningKeyPair();
  const pair = makeAcceptedObligation(fixture, debtor, creditor, 'a');
  assert.equal(verifyBilateralAcceptance({ ...pair, currentLedger: 800 }), true);
  assert.equal(verifyBilateralAcceptance({ ...pair, currentLedger: 901 }), false);
  const changedAmount = { ...pair, creditor: { ...pair.creditor, statement: { ...pair.creditor.statement, assetId: 'OTHER' } } };
  assert.equal(verifyBilateralAcceptance({ ...changedAmount, currentLedger: 800 }), false);
  const changedSignature = { ...pair, debtor: { ...pair.debtor, signature: creditor.privateSeed } };
  assert.equal(verifyBilateralAcceptance({ ...changedSignature, currentLedger: 800 }), false);
  assert.throws(() => signObligationAcceptance({
    commitment: createObligationCommitment(fixture, `${round.networkPassphrase}/${round.contractId}/${round.roundId}/${round.roundEpoch}`),
    binding: round, participantKey: debtor.publicKey, counterpartyKey: creditor.publicKey,
    role: 'debtor', privateSeed: creditor.privateSeed,
  }), /does not match/);
});

test('signed participant inventories cover exactly the accepted obligations in one round', () => {
  const alice = createParticipantSigningKeyPair();
  const bob = createParticipantSigningKeyPair();
  const carol = createParticipantSigningKeyPair();
  const first = makeAcceptedObligation({ amount: '17', asset: 'CCLAB', debtor: 'alice', creditor: 'bob' }, alice, bob, 'first');
  const second = makeAcceptedObligation({ amount: '8', asset: 'CCLAB', debtor: 'carol', creditor: 'alice' }, carol, alice, 'second');
  const firstDigest = first.debtor.statement.commitment.digest;
  const secondDigest = second.debtor.statement.commitment.digest;
  const inventories = [
    signAcceptedSetInventory({ binding: round, participantKey: alice.publicKey, obligationCommitmentDigests: [firstDigest, secondDigest], privateSeed: alice.privateSeed }),
    signAcceptedSetInventory({ binding: round, participantKey: bob.publicKey, obligationCommitmentDigests: [firstDigest], privateSeed: bob.privateSeed }),
    signAcceptedSetInventory({ binding: round, participantKey: carol.publicKey, obligationCommitmentDigests: [secondDigest], privateSeed: carol.privateSeed }),
  ];
  const acceptances = [first, second];
  const participantKeys = [alice.publicKey, bob.publicKey, carol.publicKey];
  assert.equal(verifyRoundInventory({ acceptances, inventories, participantKeys, binding: round, currentLedger: 800 }), true);
  assert.equal(verifyRoundInventory({ acceptances: [first], inventories, participantKeys, binding: round, currentLedger: 800 }), false);
  const otherRound = Object.freeze({ ...round, roundId: 'cd'.repeat(32), roundEpoch: '8' });
  const crossRound = makeAcceptedObligation({ amount: '1', asset: 'CCLAB', debtor: 'bob', creditor: 'carol' }, bob, carol, 'cross-round', otherRound);
  assert.equal(verifyRoundInventory({ acceptances: [first, crossRound], inventories, participantKeys, binding: round, currentLedger: 800 }), false);
  assert.equal(verifyRoundInventory({ acceptances, inventories: inventories.slice(1), participantKeys, binding: round, currentLedger: 800 }), false);
  assert.equal(verifyRoundInventory({ acceptances, inventories: [inventories[0], inventories[1], { ...inventories[2], statement: { ...inventories[2].statement, root: '00'.repeat(32) } }], participantKeys, binding: round, currentLedger: 800 }), false);
  assert.equal(verifyRoundInventory({ acceptances: [first, first, second], inventories, participantKeys, binding: round, currentLedger: 800 }), false);
  assert.equal(verifyRoundInventory({ acceptances, inventories, participantKeys: participantKeys.slice(0, 2), binding: round, currentLedger: 800 }), false);
  assert.equal(verifyRoundInventory({ acceptances, inventories, participantKeys: [...participantKeys, createParticipantSigningKeyPair().publicKey], binding: round, currentLedger: 800 }), false);
  assert.equal(verifyRoundInventory({ acceptances, inventories, participantKeys: [alice.publicKey, alice.publicKey, carol.publicKey], binding: round, currentLedger: 800 }), false);
  assert.equal(verifyRoundInventory({ acceptances, inventories, participantKeys, binding: otherRound, currentLedger: 800 }), false);
  const altered = { ...inventories[0], statement: { ...inventories[0].statement, obligationCommitmentDigests: [firstDigest] } };
  assert.equal(verifyRoundInventory({ acceptances, inventories: [altered, ...inventories.slice(1)], participantKeys, binding: round, currentLedger: 800 }), false);
  assert.throws(() => signAcceptedSetInventory({ binding: round, participantKey: alice.publicKey, obligationCommitmentDigests: [firstDigest, firstDigest], privateSeed: alice.privateSeed }), /duplicate/);
});

test('explicit roster inventories include a participant with no accepted records and allow an empty accepted set', () => {
  const alice = createParticipantSigningKeyPair();
  const bob = createParticipantSigningKeyPair();
  const carol = createParticipantSigningKeyPair();
  const participantKeys = [alice.publicKey, bob.publicKey, carol.publicKey];
  const accepted = makeAcceptedObligation({ amount: '17', asset: 'CCLAB', debtor: 'alice', creditor: 'bob' }, alice, bob, 'one-accepted');
  const acceptedDigest = accepted.debtor.statement.commitment.digest;
  const inventories = participantKeys.map((participantKey, index) => signAcceptedSetInventory({
    binding: round,
    participantKey,
    obligationCommitmentDigests: index === 0 || index === 1 ? [acceptedDigest] : [],
    privateSeed: [alice.privateSeed, bob.privateSeed, carol.privateSeed][index],
  }));
  assert.equal(verifyRoundInventory({ acceptances: [accepted], inventories, participantKeys, binding: round, currentLedger: 800 }), true);
  assert.equal(verifyRoundInventory({ acceptances: [accepted], inventories: inventories.slice(0, 2), participantKeys, binding: round, currentLedger: 800 }), false);
  // An empty accepted set cannot contain a participant digest. Each roster member
  // must sign the exact empty inventory for this round.
  const emptyInventories = participantKeys.map((participantKey, index) => signAcceptedSetInventory({
    binding: round,
    participantKey,
    obligationCommitmentDigests: [],
    privateSeed: [alice.privateSeed, bob.privateSeed, carol.privateSeed][index],
  }));
  assert.equal(emptyInventories[0].statement.count, 0);
  assert.equal(emptyInventories[0].statement.root, createHash('sha256').update('clearing-confidential/inventory-empty/v1\0').digest('hex'));
  assert.equal(verifyRoundInventory({ acceptances: [], inventories: emptyInventories, participantKeys, binding: round, currentLedger: 800 }), true);
  assert.equal(verifyRoundInventory({ acceptances: [], inventories: emptyInventories.slice(0, 2), participantKeys, binding: round, currentLedger: 800 }), false);
  const alteredEmptyRoot = { ...emptyInventories[2], statement: { ...emptyInventories[2].statement, root: '00'.repeat(32) } };
  assert.equal(verifyRoundInventory({ acceptances: [], inventories: [...emptyInventories.slice(0, 2), alteredEmptyRoot], participantKeys, binding: round, currentLedger: 800 }), false);
  const outsider = createParticipantSigningKeyPair();
  const outsiderInventory = signAcceptedSetInventory({ binding: round, participantKey: outsider.publicKey, obligationCommitmentDigests: [], privateSeed: outsider.privateSeed });
  assert.equal(verifyRoundInventory({ acceptances: [], inventories: [...emptyInventories, outsiderInventory], participantKeys, binding: round, currentLedger: 800 }), false);
});
