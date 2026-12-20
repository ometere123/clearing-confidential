import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { obligationCommitmentPreimage } from '../src/commitment-format.mjs';
import {
  createObligationCommitment,
  createRecipientKeyPair,
  openForRecipient,
  sealForRecipient,
  verifyObligationCommitment,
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
  assert.deepEqual(openForRecipient(envelope, keys.privateKeyPem), fixture);
});

test('context mismatch and ciphertext tampering fail closed', () => {
  const keys = createRecipientKeyPair();
  const envelope = sealForRecipient(fixture, keys.publicKeyPem, 'testnet/demo/round-1');
  assert.throws(() => openForRecipient(envelope, keys.privateKeyPem, 'testnet/demo/round-2'), /context mismatch/);
  const tampered = { ...envelope, ciphertext: Buffer.alloc(Buffer.from(envelope.ciphertext, 'base64').length, 0).toString('base64') };
  assert.throws(() => openForRecipient(tampered, keys.privateKeyPem));
});

test('wrong recipient and modified authenticated metadata are rejected', () => {
  const sender = createRecipientKeyPair();
  const other = createRecipientKeyPair();
  const envelope = sealForRecipient(fixture, sender.publicKeyPem, 'testnet/demo/round-1');
  assert.throws(() => openForRecipient(envelope, other.privateKeyPem));
  assert.throws(() => openForRecipient({ ...envelope, ephemeralPublicKey: other.publicKeyPem }, sender.privateKeyPem));
});
