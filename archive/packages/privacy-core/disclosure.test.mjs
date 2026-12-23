import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createObligationCommitment, createParticipantSigningKeyPair, createRecipientKeyPair,
  fingerprintRecipientEncryptionKey, signRecipientKeyBinding, signDisclosureConsent, verifyDisclosureConsents,
  sealSelectiveDisclosure, openSelectiveDisclosure,
} from '../src/index.mjs';

function setup() {
  const owners = [createParticipantSigningKeyPair(), createParticipantSigningKeyPair()];
  const auditor = createParticipantSigningKeyPair();
  const recipient = createRecipientKeyPair();
  const binding = { networkPassphrase: 'test network', contractId: 'synthetic-contract', assetId: 'synthetic-asset',
    roundId: 'ab'.repeat(32), roundEpoch: '1', obligationVersion: 1, policyVersion: 1, validUntilLedger: 100 };
  const context = `${binding.networkPassphrase}/${binding.contractId}/${binding.roundId}/${binding.roundEpoch}`;
  const value = { invoice: 'synthetic private invoice', amount: '123' };
  const commitment = createObligationCommitment(value, context);
  const statement = { version: 1, ...binding, commitmentDigest: commitment.digest, commitmentContext: context,
    recipientKey: auditor.publicKey, recipientKeyFingerprint: fingerprintRecipientEncryptionKey(recipient.publicKeyPem),
    purpose: 'synthetic audit', disclosureId: 'cd'.repeat(32) };
  const consents = owners.map(owner => signDisclosureConsent({ statement, ownerKey: owner.publicKey, privateSeed: owner.privateSeed }));
  const recipientKeyBinding = signRecipientKeyBinding({ binding, participantKey: auditor.publicKey,
    encryptionPublicKey: recipient.publicKeyPem, privateSeed: auditor.privateSeed });
  const requiredOwners = owners.map(owner => owner.publicKey);
  const issue = { statement, consents, requiredOwners, currentLedger: 99, recipientPublicKey: recipient.publicKeyPem,
    recipientKeyBinding, ownerPrivateSeed: owners[0].privateSeed, value, commitment };
  return { owners, auditor, recipient, binding, statement, consents, requiredOwners, issue, value, commitment };
}

test('bilaterally consented opening is encrypted to the bound auditor and independently checked', () => {
  const s = setup();
  assert.equal(verifyDisclosureConsents({ ...s, currentLedger: 99 }), true);
  const packet = sealSelectiveDisclosure(s.issue);
  const serialized = JSON.stringify(packet);
  for (const secret of [s.value.invoice, s.commitment.salt, s.owners[0].privateSeed, s.owners[1].privateSeed,
    s.auditor.privateSeed, s.recipient.privateKeyPem]) assert.equal(serialized.includes(secret), false);
  const opened = openSelectiveDisclosure({ packet, expectedStatement: s.statement, requiredOwners: s.requiredOwners,
    currentLedger: 99, recipientPrivateKey: s.recipient.privateKeyPem });
  assert.deepEqual(opened.value, s.value);
  assert.deepEqual(opened.commitment, s.commitment);
  // Node's PEM parser accepts trailing text. It must not be copied to a packet.
  const sanitized = sealSelectiveDisclosure({ ...s.issue, recipientPublicKey: `${s.recipient.publicKeyPem}do-not-copy-this` });
  assert.equal(sanitized.recipientPublicKey, s.recipient.publicKeyPem);
  assert.equal(JSON.stringify(sanitized).includes('do-not-copy-this'), false);
});

test('missing, duplicate, modified, expired, or unrelated owner consents are rejected', () => {
  const s = setup();
  const verify = (consents, statement = s.statement, currentLedger = 99, requiredOwners = s.requiredOwners) =>
    verifyDisclosureConsents({ statement, consents, currentLedger, requiredOwners });
  assert.equal(verify(s.consents.slice(0, 1)), false);
  assert.equal(verify([s.consents[0], s.consents[0]]), false);
  assert.equal(verify(s.consents, { ...s.statement, purpose: 'another purpose' }), false);
  assert.equal(verify(s.consents, s.statement, 101), false);
  assert.equal(verify(s.consents, s.statement, 99, [s.owners[0].publicKey, s.auditor.publicKey]), false);
  const forged = structuredClone(s.consents); forged[0].signature = forged[1].signature;
  assert.equal(verify(forged), false);
  assert.throws(() => signDisclosureConsent({ statement: s.statement, ownerKey: s.owners[0].publicKey, privateSeed: s.owners[1].privateSeed }));
  assert.throws(() => sealSelectiveDisclosure({ ...s.issue, consents: s.consents.slice(0, 1) }), /consents/);
});

test('recipient, context, opening, and sender substitutions fail closed', () => {
  const s = setup(); const outsider = createRecipientKeyPair(); const outsiderSigner = createParticipantSigningKeyPair();
  assert.throws(() => sealSelectiveDisclosure({ ...s.issue, recipientPublicKey: outsider.publicKeyPem }), /recipient/);
  assert.throws(() => sealSelectiveDisclosure({ ...s.issue, recipientKeyBinding: { ...s.issue.recipientKeyBinding, unexpected: 'private' } }), /recipient/);
  assert.throws(() => sealSelectiveDisclosure({ ...s.issue, ownerPrivateSeed: outsiderSigner.privateSeed }), /authorized owner/);
  assert.throws(() => sealSelectiveDisclosure({ ...s.issue, value: { ...s.value, amount: '124' } }), /commitment/);
  const packet = sealSelectiveDisclosure(s.issue);
  const args = { packet, expectedStatement: s.statement, requiredOwners: s.requiredOwners, currentLedger: 99, recipientPrivateKey: s.recipient.privateKeyPem };
  assert.throws(() => openSelectiveDisclosure({ ...args, recipientPrivateKey: outsider.privateKeyPem }));
  assert.throws(() => openSelectiveDisclosure({ ...args, expectedStatement: { ...s.statement, disclosureId: 'ef'.repeat(32) } }), /statement/);
  assert.throws(() => openSelectiveDisclosure({ ...args, currentLedger: 101 }), /consents/);
  const changed = structuredClone(packet); changed.envelope.envelope.context += 'x';
  assert.throws(() => openSelectiveDisclosure({ ...args, packet: changed }));
  const bindingChanged = structuredClone(packet); bindingChanged.recipientKeyBinding.statement.participantKey = outsiderSigner.publicKey;
  assert.throws(() => openSelectiveDisclosure({ ...args, packet: bindingChanged }), /recipient binding/);
  const pemChanged = structuredClone(packet); pemChanged.recipientPublicKey += 'do-not-accept-this';
  assert.throws(() => openSelectiveDisclosure({ ...args, packet: pemChanged }), /recipient binding/);
  const ciphertextChanged = structuredClone(packet);
  const ciphertext = ciphertextChanged.envelope.envelope.ciphertext;
  ciphertextChanged.envelope.envelope.ciphertext = `${ciphertext[0] === 'A' ? 'B' : 'A'}${ciphertext.slice(1)}`;
  assert.throws(() => openSelectiveDisclosure({ ...args, packet: ciphertextChanged }));
  assert.throws(() => openSelectiveDisclosure({ ...args, requiredOwners: [s.owners[0].publicKey, s.auditor.publicKey] }), /consents/);
});
