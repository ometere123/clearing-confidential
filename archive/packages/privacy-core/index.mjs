import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign as signBytes,
  verify as verifyBytes,
  timingSafeEqual,
} from 'node:crypto';
import { canonicalizeJson, obligationCommitmentPreimage } from './commitment-format.mjs';

const ENVELOPE_DOMAIN = 'clearing-confidential/recipient-envelope/v1';
const AUTHENTICATED_ENVELOPE_DOMAIN = 'clearing-confidential/authenticated-recipient-envelope/v1';
const SIGNING_DOMAIN = 'clearing-confidential/accepted-obligation/v1';
const INVENTORY_DOMAIN = 'clearing-confidential/accepted-set-inventory/v1';
const OPENING_ATTESTATION_DOMAIN = 'clearing-confidential/recipient-opening-attestation/v2';
const DISCLOSURE_DOMAIN = 'clearing-confidential/selective-disclosure-consent/v1';
const ED25519_PRIVATE_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const ED25519_PUBLIC_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const MAX_CONTEXT_BYTES = 256;

function validateContext(context) {
  if (typeof context !== 'string' || context.trim() === '' || Buffer.byteLength(context, 'utf8') > MAX_CONTEXT_BYTES) {
    throw new TypeError(`context must be a non-empty string of at most ${MAX_CONTEXT_BYTES} UTF-8 bytes`);
  }
  return context;
}

function digest(preimage) {
  return createHash('sha256').update(preimage).digest('hex');
}

function decodeBase64(value, name, expectedLength) {
  if (typeof value !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new TypeError(`${name} must be canonical base64`);
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value || (expectedLength !== undefined && bytes.length !== expectedLength)) {
    throw new TypeError(`${name} has invalid encoding or length`);
  }
  return bytes;
}

function decodeBase64Url(value, name, expectedLength) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) throw new TypeError(`${name} must be canonical base64url`);
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.toString('base64url') !== value || (expectedLength !== undefined && bytes.length !== expectedLength)) {
    throw new TypeError(`${name} has invalid encoding or length`);
  }
  return bytes;
}

function decodeHex(value, name, expectedBytes = 32) {
  if (typeof value !== 'string' || value.length !== expectedBytes * 2 || !/^[0-9a-f]+$/.test(value)) {
    throw new TypeError(`${name} must be ${expectedBytes} lowercase hexadecimal bytes`);
  }
  return Buffer.from(value, 'hex');
}

function signingKeyFromSeed(seed) {
  return createPrivateKey({ key: Buffer.concat([ED25519_PRIVATE_PREFIX, seed]), format: 'der', type: 'pkcs8' });
}

function publicKeyFromSeed(seed) {
  const publicDer = createPublicKey(signingKeyFromSeed(seed)).export({ type: 'spki', format: 'der' });
  return publicDer.subarray(-32).toString('base64url');
}

function publicSigningKey(rawKey) {
  return createPublicKey({ key: Buffer.concat([ED25519_PUBLIC_PREFIX, rawKey]), format: 'der', type: 'spki' });
}

function validateRoundBinding(binding) {
  if (!binding || typeof binding !== 'object') throw new TypeError('round binding is required');
  for (const field of ['networkPassphrase', 'contractId', 'assetId', 'roundId']) {
    if (typeof binding[field] !== 'string' || binding[field].trim() === '') throw new TypeError(`${field} must be a non-empty string`);
  }
  decodeHex(binding.roundId, 'roundId');
  if (!/^(0|[1-9][0-9]*)$/.test(binding.roundEpoch)) throw new TypeError('roundEpoch must be a canonical unsigned decimal string');
  if (!Number.isSafeInteger(binding.obligationVersion) || binding.obligationVersion < 1) throw new TypeError('obligationVersion must be a positive safe integer');
  if (!Number.isSafeInteger(binding.policyVersion) || binding.policyVersion < 1) throw new TypeError('policyVersion must be a positive safe integer');
  if (!Number.isSafeInteger(binding.validUntilLedger) || binding.validUntilLedger < 1) throw new TypeError('validUntilLedger must be a positive safe integer');
  return binding;
}

function validateObligationCommitment(commitment) {
  if (!commitment || commitment.version !== 1 || commitment.algorithm !== 'sha-256-random-salt') throw new TypeError('unsupported obligation commitment');
  validateContext(commitment.context);
  decodeHex(commitment.digest, 'commitment digest');
  return commitment;
}

function validateParticipantKey(key, name = 'participantKey') {
  decodeBase64Url(key, name, 32);
  return key;
}

function hasExactKeys(value, keys) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && canonicalizeJson(Object.keys(value).sort()) === canonicalizeJson([...keys].sort()));
}

function inventoryLeaf(commitmentDigest) {
  const value = decodeHex(commitmentDigest, 'commitment digest');
  return createHash('sha256').update('clearing-confidential/inventory-leaf/v1\0').update(value).digest();
}

function inventoryRoot(digests) {
  if (!Array.isArray(digests)) throw new TypeError('inventory must be an array of commitment digests');
  const sorted = [...digests].sort();
  if (sorted.some((value, i) => i > 0 && value === sorted[i - 1])) throw new TypeError('inventory contains duplicate obligation commitments');
  if (sorted.length === 0) {
    return {
      sorted,
      root: createHash('sha256').update('clearing-confidential/inventory-empty/v1\0').digest('hex'),
    };
  }
  let level = sorted.map(inventoryLeaf);
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = level[i + 1] ?? left;
      next.push(createHash('sha256').update('clearing-confidential/inventory-node/v1\0').update(left).update(right).digest());
    }
    level = next;
  }
  return { sorted, root: level[0].toString('hex') };
}

/** Hash an unambiguous canonical JSON encoding for public artifact digests. */
export function hashCanonicalJson(value) {
  return digest(Buffer.from(canonicalizeJson(value), 'utf8'));
}

/** Domain-separated fingerprint of an X25519 SPKI public key. */
export function fingerprintRecipientEncryptionKey(publicKeyPem) {
  const key = createPublicKey(publicKeyPem);
  if (key.asymmetricKeyType !== 'x25519') throw new TypeError('recipient key must be X25519');
  return digest(Buffer.concat([
    Buffer.from('clearing-confidential/x25519-recipient-key/v1\0', 'utf8'),
    key.export({ type: 'spki', format: 'der' }).subarray(-32),
  ]));
}

/** Bind a participant's recipient encryption key to a specific clearing round. */
export function signRecipientKeyBinding({ binding, participantKey, encryptionPublicKey, privateSeed }) {
  if (!hasExactKeys(binding, ['networkPassphrase', 'contractId', 'assetId', 'roundId', 'roundEpoch', 'obligationVersion', 'policyVersion', 'validUntilLedger'])) {
    throw new TypeError('binding has missing or unexpected fields');
  }
  validateRoundBinding(binding);
  validateParticipantKey(participantKey);
  const seed = decodeBase64Url(privateSeed, 'privateSeed', 32);
  const derivedKey = publicKeyFromSeed(seed);
  seed.fill(0);
  if (derivedKey !== participantKey) throw new Error('private signing key does not match participantKey');
  const statement = Object.freeze({
    version: 1,
    ...binding,
    participantKey,
    encryptionKeyFingerprint: fingerprintRecipientEncryptionKey(encryptionPublicKey),
  });
  const payload = Buffer.from(`clearing-confidential/recipient-key-binding/v1\0${canonicalizeJson(statement)}`, 'utf8');
  const signingSeed = decodeBase64Url(privateSeed, 'privateSeed', 32);
  const signature = signBytes(null, payload, signingKeyFromSeed(signingSeed)).toString('base64url');
  signingSeed.fill(0);
  return Object.freeze({ statement, signature });
}

/** Verify that the named Stellar-key holder authorized this recipient key for the exact round. */
export function verifyRecipientKeyBinding({ signedBinding, encryptionPublicKey, currentLedger }) {
  try {
    const statement = signedBinding?.statement;
    const fields = ['version', 'networkPassphrase', 'contractId', 'assetId', 'roundId', 'roundEpoch', 'obligationVersion', 'policyVersion', 'validUntilLedger', 'participantKey', 'encryptionKeyFingerprint'];
    if (!hasExactKeys(statement, fields) || statement.version !== 1) return false;
    if (!Number.isSafeInteger(currentLedger) || currentLedger < 1) return false;
    const { version, participantKey, encryptionKeyFingerprint, ...binding } = statement;
    validateRoundBinding(binding);
    validateParticipantKey(participantKey);
    if (statement.validUntilLedger < currentLedger || encryptionKeyFingerprint !== fingerprintRecipientEncryptionKey(encryptionPublicKey)) return false;
    const signature = decodeBase64Url(signedBinding.signature, 'recipient-key-binding signature', 64);
    const payload = Buffer.from(`clearing-confidential/recipient-key-binding/v1\0${canonicalizeJson(statement)}`, 'utf8');
    return verifyBytes(null, payload, publicSigningKey(decodeBase64Url(participantKey, 'participantKey', 32)), signature);
  } catch {
    return false;
  }
}

/**
 * After decrypting and opening an authenticated obligation envelope locally,
 * the creditor can sign the exact round, commitment and ciphertext digests.
 * This is an identity-authenticated assertion by the recipient, not a
 * zero-knowledge proof that an arbitrary third party performed decryption.
 */
export function signRecipientOpeningAttestation({ binding, participantKey, encryptionPublicKey, privateSeed, envelope, expectedSenderPublicKey, obligationId, inventoryRecordVersion, commitmentDigest, ciphertextHash, recipientPrivateKey, expectedDebtorAddress, expectedCreditorAddress }) {
  if (!hasExactKeys(binding, ['networkPassphrase', 'contractId', 'assetId', 'roundId', 'roundEpoch', 'obligationVersion', 'policyVersion', 'validUntilLedger'])) {
    throw new TypeError('binding has missing or unexpected fields');
  }
  validateRoundBinding(binding);
  validateParticipantKey(participantKey);
  validateParticipantKey(expectedSenderPublicKey, 'expectedSenderPublicKey');
  decodeHex(obligationId, 'obligationId');
  if (!Number.isSafeInteger(inventoryRecordVersion) || inventoryRecordVersion < 1 || inventoryRecordVersion > 0xffffffff) {
    throw new TypeError('inventoryRecordVersion must be a positive u32');
  }
  decodeHex(commitmentDigest, 'commitmentDigest');
  decodeHex(ciphertextHash, 'ciphertextHash');
  const seed = decodeBase64Url(privateSeed, 'privateSeed', 32);
  const derivedKey = publicKeyFromSeed(seed);
  seed.fill(0);
  if (derivedKey !== participantKey) throw new Error('private signing key does not match participantKey');
  const recipientKeyFingerprint = fingerprintRecipientEncryptionKey(encryptionPublicKey);
  if (envelope?.recipientKeyFingerprint !== recipientKeyFingerprint) throw new Error('envelope recipient fingerprint mismatch');
  const context = `${binding.networkPassphrase}/${binding.contractId}/${binding.roundId}/${binding.roundEpoch}`;
  const opened = openCommittedObligationForRecipient({
    envelope,
    recipientPrivateKey,
    expectedSenderPublicKey,
    expectedContext: context,
    expectedCommitmentDigest: commitmentDigest,
    expectedCiphertextHash: ciphertextHash,
  });
  if (!opened.value || typeof opened.value !== 'object' || opened.value.obligation_id !== obligationId
    || opened.value.asset_id !== binding.assetId || opened.value.obligation_version !== binding.obligationVersion
    || opened.value.inventory_record_version !== inventoryRecordVersion) {
    throw new Error('decrypted obligation identity, asset, or version mismatch');
  }
  if ((expectedDebtorAddress !== undefined && opened.value.debtor !== expectedDebtorAddress)
    || (expectedCreditorAddress !== undefined && opened.value.creditor !== expectedCreditorAddress)) {
    throw new Error('decrypted obligation endpoints do not match the sealed record');
  }
  const statement = Object.freeze({
    version: 2,
    ...binding,
    participantKey,
    obligationId,
    inventoryRecordVersion,
    commitmentDigest,
    ciphertextHash,
    recipientKeyFingerprint,
  });
  const payload = Buffer.from(`${OPENING_ATTESTATION_DOMAIN}\0${canonicalizeJson(statement)}`, 'utf8');
  const signingSeed = decodeBase64Url(privateSeed, 'privateSeed', 32);
  const signature = signBytes(null, payload, signingKeyFromSeed(signingSeed)).toString('base64url');
  signingSeed.fill(0);
  return Object.freeze({ statement, signature });
}

/** Verify the recipient's round-bound assertion that it opened one ciphertext against one commitment. */
export function verifyRecipientOpeningAttestation({ signedAttestation, participantKey, encryptionPublicKey, currentLedger }) {
  try {
    const statement = signedAttestation?.statement;
    const bindingFields = ['networkPassphrase', 'contractId', 'assetId', 'roundId', 'roundEpoch', 'obligationVersion', 'policyVersion', 'validUntilLedger'];
    if (!hasExactKeys(statement, ['version', ...bindingFields, 'participantKey', 'obligationId', 'inventoryRecordVersion', 'commitmentDigest', 'ciphertextHash', 'recipientKeyFingerprint'])
      || statement.version !== 2 || statement.participantKey !== participantKey
      || !Number.isSafeInteger(currentLedger) || currentLedger < 1) return false;
    if (!Number.isSafeInteger(statement.inventoryRecordVersion) || statement.inventoryRecordVersion < 1
      || statement.inventoryRecordVersion > 0xffffffff) return false;
    decodeHex(statement.obligationId, 'obligationId');
    decodeHex(statement.commitmentDigest, 'commitmentDigest');
    decodeHex(statement.ciphertextHash, 'ciphertextHash');
    validateParticipantKey(statement.participantKey);
    validateRoundBinding(statement);
    if (statement.validUntilLedger < currentLedger
      || statement.recipientKeyFingerprint !== fingerprintRecipientEncryptionKey(encryptionPublicKey)) return false;
    const signature = decodeBase64Url(signedAttestation.signature, 'recipient opening attestation signature', 64);
    const payload = Buffer.from(`${OPENING_ATTESTATION_DOMAIN}\0${canonicalizeJson(statement)}`, 'utf8');
    return verifyBytes(null, payload, publicSigningKey(decodeBase64Url(statement.participantKey, 'participantKey', 32)), signature);
  } catch {
    return false;
  }
}

/** Generate a disposable Ed25519 identity. Protect the privateSeed outside the process. */
export function createParticipantSigningKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicDer = publicKey.export({ type: 'spki', format: 'der' });
  const privateDer = privateKey.export({ type: 'pkcs8', format: 'der' });
  return Object.freeze({
    publicKey: publicDer.subarray(publicDer.length - 32).toString('base64url'),
    privateSeed: privateDer.subarray(privateDer.length - 32).toString('base64url'),
  });
}

/** Sign one party's consent to a blinded obligation commitment and exact round binding. */
export function signObligationAcceptance({ commitment, binding, participantKey, counterpartyKey, role, privateSeed }) {
  if (!hasExactKeys(binding, ['networkPassphrase', 'contractId', 'assetId', 'roundId', 'roundEpoch', 'obligationVersion', 'policyVersion', 'validUntilLedger'])) {
    throw new TypeError('binding has missing or unexpected fields');
  }
  validateObligationCommitment(commitment);
  validateRoundBinding(binding);
  validateParticipantKey(participantKey);
  validateParticipantKey(counterpartyKey, 'counterpartyKey');
  if (participantKey === counterpartyKey) throw new TypeError('participants must be distinct');
  if (role !== 'debtor' && role !== 'creditor') throw new TypeError('role must be debtor or creditor');
  const seed = decodeBase64Url(privateSeed, 'privateSeed', 32);
  const publicKey = publicKeyFromSeed(seed);
  seed.fill(0);
  if (publicKey !== participantKey) throw new Error('private signing key does not match participantKey');
  const statement = Object.freeze({
    version: 1,
    commitment: Object.freeze({ version: commitment.version, algorithm: commitment.algorithm, context: commitment.context, digest: commitment.digest }),
    ...binding,
    participantKey,
    counterpartyKey,
    role,
  });
  const payload = Buffer.from(`${SIGNING_DOMAIN}\0${canonicalizeJson(statement)}`, 'utf8');
  const signature = signBytes(null, payload, signingKeyFromSeed(decodeBase64Url(privateSeed, 'privateSeed', 32))).toString('base64url');
  return Object.freeze({ statement, signature });
}

/** Verify the matching debtor and creditor signatures for one exact statement. */
export function verifyBilateralAcceptance({ debtor, creditor, currentLedger }) {
  try {
    if (!debtor?.statement || !creditor?.statement || typeof currentLedger !== 'number' || !Number.isSafeInteger(currentLedger) || currentLedger < 1) return false;
    const d = debtor.statement;
    const c = creditor.statement;
    const acceptanceKeys = ['version', 'commitment', 'networkPassphrase', 'contractId', 'assetId', 'roundId', 'roundEpoch', 'obligationVersion', 'policyVersion', 'validUntilLedger', 'participantKey', 'counterpartyKey', 'role'];
    if (!hasExactKeys(d, acceptanceKeys) || !hasExactKeys(c, acceptanceKeys)
      || !hasExactKeys(d.commitment, ['version', 'algorithm', 'context', 'digest'])
      || !hasExactKeys(c.commitment, ['version', 'algorithm', 'context', 'digest'])) return false;
    if (d.role !== 'debtor' || c.role !== 'creditor' || d.participantKey !== c.counterpartyKey || d.counterpartyKey !== c.participantKey) return false;
    const { participantKey: debtorKey, counterpartyKey: debtorCounterparty, role: debtorRole, ...dComparable } = d;
    const { participantKey: creditorKey, counterpartyKey: creditorCounterparty, role: creditorRole, ...cComparable } = c;
    if (canonicalizeJson(dComparable) !== canonicalizeJson(cComparable)) return false;
    if (debtorKey !== creditorCounterparty || debtorCounterparty !== creditorKey || debtorRole !== 'debtor' || creditorRole !== 'creditor') return false;
    validateRoundBinding(d);
    validateRoundBinding(c);
    validateObligationCommitment(d.commitment);
    validateObligationCommitment(c.commitment);
    if (d.commitment.context !== `${d.networkPassphrase}/${d.contractId}/${d.roundId}/${d.roundEpoch}`) return false;
    if (d.validUntilLedger < currentLedger) return false;
    for (const [entry, name] of [[debtor, 'debtor'], [creditor, 'creditor']]) {
      const signature = decodeBase64Url(entry.signature, `${name} signature`, 64);
      const key = publicSigningKey(decodeBase64Url(entry.statement.participantKey, `${name} participant key`, 32));
      const payload = Buffer.from(`${SIGNING_DOMAIN}\0${canonicalizeJson(entry.statement)}`, 'utf8');
      if (!verifyBytes(null, payload, key, signature)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Sign a participant's complete declared accepted-obligation inventory for a round. */
export function signAcceptedSetInventory({ binding, participantKey, obligationCommitmentDigests, privateSeed }) {
  if (!hasExactKeys(binding, ['networkPassphrase', 'contractId', 'assetId', 'roundId', 'roundEpoch', 'obligationVersion', 'policyVersion', 'validUntilLedger'])) {
    throw new TypeError('binding has missing or unexpected fields');
  }
  validateRoundBinding(binding);
  validateParticipantKey(participantKey);
  const { sorted, root } = inventoryRoot(obligationCommitmentDigests);
  const seed = decodeBase64Url(privateSeed, 'privateSeed', 32);
  const derivedKey = publicKeyFromSeed(seed);
  seed.fill(0);
  if (derivedKey !== participantKey) throw new Error('private signing key does not match participantKey');
  const statement = Object.freeze({ version: 1, ...binding, participantKey, count: sorted.length, root, obligationCommitmentDigests: sorted });
  const payload = Buffer.from(`${INVENTORY_DOMAIN}\0${canonicalizeJson(statement)}`, 'utf8');
  const signature = signBytes(null, payload, signingKeyFromSeed(decodeBase64Url(privateSeed, 'privateSeed', 32))).toString('base64url');
  return Object.freeze({ statement, signature });
}

/** Verify participant-signed accepted inventories against one explicit round and roster. */
export function verifyRoundInventory({ acceptances, inventories, participantKeys, binding, currentLedger }) {
  try {
    if (!Array.isArray(acceptances) || !Array.isArray(inventories) || inventories.length === 0
      || !Array.isArray(participantKeys) || participantKeys.length === 0) return false;
    if (!Number.isSafeInteger(currentLedger) || currentLedger < 1) return false;
    if (!hasExactKeys(binding, ['networkPassphrase', 'contractId', 'assetId', 'roundId', 'roundEpoch', 'obligationVersion', 'policyVersion', 'validUntilLedger'])) return false;
    validateRoundBinding(binding);
    if (binding.validUntilLedger < currentLedger) return false;
    const expectedParticipants = new Set();
    for (const participantKey of participantKeys) {
      validateParticipantKey(participantKey);
      if (expectedParticipants.has(participantKey)) return false;
      expectedParticipants.add(participantKey);
    }
    const participantDigests = new Map();
    const seenObligations = new Set();
    const bindingFields = ['networkPassphrase', 'contractId', 'assetId', 'roundId', 'roundEpoch', 'obligationVersion', 'policyVersion', 'validUntilLedger'];
    for (const pair of acceptances) {
      if (!verifyBilateralAcceptance({ ...pair, currentLedger })) return false;
      const { debtor, creditor } = pair;
      const roundBinding = Object.fromEntries(bindingFields.map((field) => [field, debtor.statement[field]]));
      if (canonicalizeJson(binding) !== canonicalizeJson(roundBinding)) return false;
      const id = debtor.statement.commitment.digest;
      if (seenObligations.has(id)) return false;
      seenObligations.add(id);
      for (const party of [debtor.statement.participantKey, creditor.statement.participantKey]) {
        if (!expectedParticipants.has(party)) return false;
        const values = participantDigests.get(party) ?? [];
        values.push(id);
        participantDigests.set(party, values);
      }
    }
    const seenParticipants = new Set();
    for (const inventory of inventories) {
      const s = inventory?.statement;
      const inventoryKeys = ['version', 'networkPassphrase', 'contractId', 'assetId', 'roundId', 'roundEpoch', 'obligationVersion', 'policyVersion', 'validUntilLedger', 'participantKey', 'count', 'root', 'obligationCommitmentDigests'];
      if (!hasExactKeys(s, inventoryKeys)) return false;
      if (!s || s.version !== 1 || seenParticipants.has(s.participantKey) || !expectedParticipants.has(s.participantKey)) return false;
      const inventoryBinding = Object.fromEntries(bindingFields.map((field) => [field, s[field]]));
      if (canonicalizeJson(binding) !== canonicalizeJson(inventoryBinding)) return false;
      validateRoundBinding(s);
      validateParticipantKey(s.participantKey);
      const { sorted, root } = inventoryRoot(s.obligationCommitmentDigests);
      if (s.count !== sorted.length || s.root !== root || canonicalizeJson(sorted) !== canonicalizeJson(s.obligationCommitmentDigests)) return false;
      if (s.validUntilLedger < currentLedger) return false;
      const expected = [...(participantDigests.get(s.participantKey) ?? [])].sort();
      if (canonicalizeJson(expected) !== canonicalizeJson(sorted)) return false;
      const signature = decodeBase64Url(inventory.signature, 'inventory signature', 64);
      const key = publicSigningKey(decodeBase64Url(s.participantKey, 'participant key', 32));
      const payload = Buffer.from(`${INVENTORY_DOMAIN}\0${canonicalizeJson(s)}`, 'utf8');
      if (!verifyBytes(null, payload, key, signature)) return false;
      seenParticipants.add(s.participantKey);
    }
    return seenParticipants.size === expectedParticipants.size
      && [...expectedParticipants].every((participantKey) => seenParticipants.has(participantKey));
  } catch {
    return false;
  }
}

/** Create a randomized digest commitment. Keep `salt` private; it opens the commitment. */
export function createObligationCommitment(value, context) {
  validateContext(context);
  const salt = randomBytes(32);
  return Object.freeze({
    version: 1,
    algorithm: 'sha-256-random-salt',
    context,
    digest: digest(obligationCommitmentPreimage(value, context, salt)),
    salt: salt.toString('base64'),
  });
}

/** Check an opening in constant time for the fixed-size digest. */
export function verifyObligationCommitment(commitment, value, context = commitment?.context) {
  if (!commitment || commitment.version !== 1 || commitment.algorithm !== 'sha-256-random-salt') return false;
  try {
    validateContext(context);
    if (context !== commitment.context || !/^[0-9a-f]{64}$/.test(commitment.digest)) return false;
    const salt = decodeBase64(commitment.salt, 'salt', 32);
    const expected = Buffer.from(digest(obligationCommitmentPreimage(value, context, salt)), 'hex');
    const actual = Buffer.from(commitment.digest, 'hex');
    return timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

/** Create ephemeral recipient encryption. The returned envelope contains no plaintext. */
export function sealForRecipient(value, recipientPublicKey, context) {
  validateContext(context);
  const recipientKey = typeof recipientPublicKey === 'string'
    ? createPublicKey(recipientPublicKey)
    : createPublicKey(recipientPublicKey);
  if (recipientKey.asymmetricKeyType !== 'x25519') throw new TypeError('recipient key must be X25519');

  const ephemeral = generateKeyPairSync('x25519');
  const ephemeralPublicKey = ephemeral.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const salt = randomBytes(32);
  const nonce = randomBytes(12);
  const saltB64 = salt.toString('base64');
  const aad = Buffer.from(`${ENVELOPE_DOMAIN}\0${context}\0${ephemeralPublicKey}\0${saltB64}`, 'utf8');
  const shared = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: recipientKey });
  const key = Buffer.from(hkdfSync('sha256', shared, salt, Buffer.from(`${ENVELOPE_DOMAIN}\0${context}`, 'utf8'), 32));
  shared.fill(0);

  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(aad);
  const plaintext = Buffer.from(canonicalizeJson(value), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  key.fill(0);
  plaintext.fill(0);

  return Object.freeze({
    version: 1,
    algorithm: 'x25519-hkdf-sha256-aes-256-gcm',
    context,
    ephemeralPublicKey,
    salt: saltB64,
    nonce: nonce.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
    tag: tag.toString('base64'),
  });
}

/** Decrypt an envelope only for its matching recipient key and exact context. */
export function openForRecipient(envelope, recipientPrivateKey, expectedContext) {
  if (!hasExactKeys(envelope, ['version', 'algorithm', 'context', 'ephemeralPublicKey', 'salt', 'nonce', 'ciphertext', 'tag'])
    || envelope.version !== 1 || envelope.algorithm !== 'x25519-hkdf-sha256-aes-256-gcm') {
    throw new TypeError('unsupported envelope version or algorithm');
  }
  validateContext(expectedContext);
  if (expectedContext !== envelope.context) throw new Error('envelope context mismatch');

  const privateKey = typeof recipientPrivateKey === 'string'
    ? createPrivateKey(recipientPrivateKey)
    : createPrivateKey(recipientPrivateKey);
  if (privateKey.asymmetricKeyType !== 'x25519') throw new TypeError('recipient key must be X25519');
  const ephemeralDer = decodeBase64(envelope.ephemeralPublicKey, 'ephemeral public key');
  const ephemeralPublicKey = createPublicKey({ key: ephemeralDer, type: 'spki', format: 'der' });
  if (ephemeralPublicKey.asymmetricKeyType !== 'x25519') throw new TypeError('ephemeral public key must be X25519');
  const salt = decodeBase64(envelope.salt, 'salt', 32);
  const nonce = decodeBase64(envelope.nonce, 'nonce', 12);
  const ciphertext = decodeBase64(envelope.ciphertext, 'ciphertext');
  const tag = decodeBase64(envelope.tag, 'tag', 16);
  const aad = Buffer.from(`${ENVELOPE_DOMAIN}\0${expectedContext}\0${envelope.ephemeralPublicKey}\0${envelope.salt}`, 'utf8');
  const shared = diffieHellman({ privateKey, publicKey: ephemeralPublicKey });
  const key = Buffer.from(hkdfSync('sha256', shared, salt, Buffer.from(`${ENVELOPE_DOMAIN}\0${expectedContext}`, 'utf8'), 32));
  shared.fill(0);

  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  key.fill(0);
  try {
    const parsed = JSON.parse(plaintext.toString('utf8'));
    // Reject non-canonical encodings to prevent representation ambiguity.
    if (canonicalizeJson(parsed) !== plaintext.toString('utf8')) throw new Error('non-canonical envelope plaintext');
    return parsed;
  } finally {
    plaintext.fill(0);
  }
}

/** Encrypt to one recipient and authenticate the exact ciphertext/context with an Ed25519 sender key. */
export function sealAuthenticatedForRecipient({ value, recipientPublicKey, context, senderPrivateSeed }) {
  validateContext(context);
  const recipientKey = createPublicKey(recipientPublicKey);
  if (recipientKey.asymmetricKeyType !== 'x25519') throw new TypeError('recipient key must be X25519');
  const recipientKeyFingerprint = fingerprintRecipientEncryptionKey(recipientPublicKey);
  const senderSeed = decodeBase64Url(senderPrivateSeed, 'senderPrivateSeed', 32);
  const senderPublicKey = publicKeyFromSeed(senderSeed);
  senderSeed.fill(0);
  const envelope = sealForRecipient(value, recipientPublicKey, context);
  const statement = Object.freeze({ version: 1, senderPublicKey, recipientKeyFingerprint, envelope });
  const signingSeed = decodeBase64Url(senderPrivateSeed, 'senderPrivateSeed', 32);
  const payload = Buffer.from(`${AUTHENTICATED_ENVELOPE_DOMAIN}\0${canonicalizeJson(statement)}`, 'utf8');
  const signature = signBytes(null, payload, signingKeyFromSeed(signingSeed)).toString('base64url');
  signingSeed.fill(0);
  return Object.freeze({ ...statement, signature });
}

/** Verify sender authentication for an exact ciphertext/context without decrypting the payload. */
export function verifyAuthenticatedRecipientEnvelope(envelope, expectedSenderPublicKey, expectedContext) {
  const fields = ['version', 'senderPublicKey', 'recipientKeyFingerprint', 'envelope', 'signature'];
  const innerFields = ['version', 'algorithm', 'context', 'ephemeralPublicKey', 'salt', 'nonce', 'ciphertext', 'tag'];
  if (!hasExactKeys(envelope, fields) || envelope.version !== 1 || !hasExactKeys(envelope.envelope, innerFields)) {
    throw new TypeError('malformed authenticated envelope');
  }
  validateParticipantKey(envelope.senderPublicKey, 'senderPublicKey');
  validateParticipantKey(expectedSenderPublicKey, 'expectedSenderPublicKey');
  if (envelope.senderPublicKey !== expectedSenderPublicKey) throw new Error('authenticated envelope sender mismatch');
  decodeHex(envelope.recipientKeyFingerprint, 'recipientKeyFingerprint');
  if (envelope.envelope.version !== 1 || envelope.envelope.algorithm !== 'x25519-hkdf-sha256-aes-256-gcm') {
    throw new TypeError('unsupported encrypted envelope version or algorithm');
  }
  validateContext(expectedContext);
  if (envelope.envelope.context !== expectedContext) throw new Error('envelope context mismatch');
  const ephemeralDer = decodeBase64(envelope.envelope.ephemeralPublicKey, 'ephemeral public key');
  const ephemeralPublic = createPublicKey({ key: ephemeralDer, format: 'der', type: 'spki' });
  if (ephemeralPublic.asymmetricKeyType !== 'x25519') throw new TypeError('ephemeral public key must be X25519');
  decodeBase64(envelope.envelope.salt, 'salt', 32);
  decodeBase64(envelope.envelope.nonce, 'nonce', 12);
  decodeBase64(envelope.envelope.ciphertext, 'ciphertext');
  decodeBase64(envelope.envelope.tag, 'tag', 16);
  const signature = decodeBase64Url(envelope.signature, 'envelope signature', 64);
  const payload = Buffer.from(`${AUTHENTICATED_ENVELOPE_DOMAIN}\0${canonicalizeJson({
    version: envelope.version,
    senderPublicKey: envelope.senderPublicKey,
    recipientKeyFingerprint: envelope.recipientKeyFingerprint,
    envelope: envelope.envelope,
  })}`, 'utf8');
  return verifyBytes(null, payload, publicSigningKey(decodeBase64Url(envelope.senderPublicKey, 'senderPublicKey', 32)), signature);
}

/** Verify sender authentication before decrypting a ciphertext bound to an exact context. */
export function openAuthenticatedForRecipient(envelope, recipientPrivateKey, expectedSenderPublicKey, expectedContext) {
  if (!verifyAuthenticatedRecipientEnvelope(envelope, expectedSenderPublicKey, expectedContext)) {
    throw new Error('authenticated envelope signature is invalid');
  }
  const recipientPrivate = typeof recipientPrivateKey === 'string'
    ? createPrivateKey(recipientPrivateKey)
    : createPrivateKey(recipientPrivateKey);
  if (recipientPrivate.asymmetricKeyType !== 'x25519') throw new TypeError('recipient key must be X25519');
  const recipientPublic = createPublicKey(recipientPrivate).export({ type: 'spki', format: 'der' });
  const actualRecipientKeyFingerprint = digest(Buffer.concat([
    Buffer.from('clearing-confidential/x25519-recipient-key/v1\0', 'utf8'),
    recipientPublic.subarray(-32),
  ]));
  if (envelope.recipientKeyFingerprint !== actualRecipientKeyFingerprint) throw new Error('authenticated envelope recipient mismatch');
  return openForRecipient(envelope.envelope, recipientPrivateKey, expectedContext);
}

/** Encrypt a value and its commitment opening together for a single recipient. */
export function sealCommittedObligationForRecipient({ value, recipientPublicKey, context, senderPrivateSeed }) {
  const commitment = createObligationCommitment(value, context);
  const envelope = sealAuthenticatedForRecipient({
    value: { version: 1, value, salt: commitment.salt }, recipientPublicKey, context, senderPrivateSeed,
  });
  return {
    commitment: { version: commitment.version, algorithm: commitment.algorithm, context, digest: commitment.digest },
    envelope,
    ciphertextHash: hashCanonicalJson(envelope),
  };
}

/** Open only the authenticated ciphertext whose hash and commitment were independently obtained. */
export function openCommittedObligationForRecipient({ envelope, recipientPrivateKey, expectedSenderPublicKey, expectedContext, expectedCommitmentDigest, expectedCiphertextHash }) {
  const ciphertextHash = decodeHex(expectedCiphertextHash, 'expectedCiphertextHash');
  decodeHex(expectedCommitmentDigest, 'expectedCommitmentDigest');
  if (!timingSafeEqual(Buffer.from(hashCanonicalJson(envelope), 'hex'), ciphertextHash)) throw new Error('ciphertext hash mismatch');
  const opening = openAuthenticatedForRecipient(envelope, recipientPrivateKey, expectedSenderPublicKey, expectedContext);
  if (!hasExactKeys(opening, ['version', 'value', 'salt']) || opening.version !== 1) throw new TypeError('malformed committed obligation opening');
  const commitment = { version: 1, algorithm: 'sha-256-random-salt', context: expectedContext, digest: expectedCommitmentDigest, salt: opening.salt };
  if (!verifyObligationCommitment(commitment, opening.value, expectedContext)) throw new Error('commitment opening mismatch');
  return { value: opening.value, commitment };
}

const DISCLOSURE_BINDING_FIELDS = ['networkPassphrase', 'contractId', 'assetId', 'roundId', 'roundEpoch', 'obligationVersion', 'policyVersion', 'validUntilLedger'];
const DISCLOSURE_FIELDS = ['version', ...DISCLOSURE_BINDING_FIELDS, 'commitmentDigest', 'commitmentContext', 'recipientKey', 'recipientKeyFingerprint', 'purpose', 'disclosureId'];

function validateDisclosureStatement(statement) {
  if (!hasExactKeys(statement, DISCLOSURE_FIELDS) || statement.version !== 1) throw new TypeError('malformed disclosure statement');
  validateRoundBinding(statement);
  decodeHex(statement.commitmentDigest, 'commitmentDigest');
  decodeHex(statement.recipientKeyFingerprint, 'recipientKeyFingerprint');
  decodeHex(statement.disclosureId, 'disclosureId');
  validateParticipantKey(statement.recipientKey, 'recipientKey');
  if (statement.commitmentContext !== `${statement.networkPassphrase}/${statement.contractId}/${statement.roundId}/${statement.roundEpoch}`) {
    throw new TypeError('disclosure commitment context does not match the round');
  }
  validateContext(statement.commitmentContext);
  if (typeof statement.purpose !== 'string' || !statement.purpose.trim() || Buffer.byteLength(statement.purpose, 'utf8') > 128) {
    throw new TypeError('disclosure purpose must be a non-empty string of at most 128 UTF-8 bytes');
  }
  return statement;
}

/** Sign an explicit disclosure statement. The caller must determine the actual obligation owners. */
export function signDisclosureConsent({ statement, ownerKey, privateSeed }) {
  validateDisclosureStatement(statement);
  validateParticipantKey(ownerKey, 'ownerKey');
  const seed = decodeBase64Url(privateSeed, 'privateSeed', 32);
  try {
    if (publicKeyFromSeed(seed) !== ownerKey) throw new Error('private signing key does not match ownerKey');
    const signedStatement = Object.freeze({ ...statement });
    const payload = Buffer.from(`${DISCLOSURE_DOMAIN}\0${canonicalizeJson({ statement: signedStatement, ownerKey })}`, 'utf8');
    return Object.freeze({ statement: signedStatement, ownerKey, signature: signBytes(null, payload, signingKeyFromSeed(seed)).toString('base64url') });
  } finally { seed.fill(0); }
}

/** Verify both independently supplied owner identities against an exact disclosure statement. */
export function verifyDisclosureConsents({ statement, consents, requiredOwners, currentLedger }) {
  try {
    validateDisclosureStatement(statement);
    if (!Number.isSafeInteger(currentLedger) || currentLedger < 1 || currentLedger > statement.validUntilLedger) return false;
    if (!Array.isArray(requiredOwners) || requiredOwners.length !== 2 || new Set(requiredOwners).size !== 2
      || !Array.isArray(consents) || consents.length !== 2) return false;
    for (const owner of requiredOwners) validateParticipantKey(owner, 'required owner');
    const seen = new Set();
    for (const consent of consents) {
      if (!hasExactKeys(consent, ['statement', 'ownerKey', 'signature']) || !requiredOwners.includes(consent.ownerKey)
        || seen.has(consent.ownerKey) || canonicalizeJson(consent.statement) !== canonicalizeJson(statement)) return false;
      const signature = decodeBase64Url(consent.signature, 'disclosure signature', 64);
      const payload = Buffer.from(`${DISCLOSURE_DOMAIN}\0${canonicalizeJson({ statement, ownerKey: consent.ownerKey })}`, 'utf8');
      if (!verifyBytes(null, payload, publicSigningKey(decodeBase64Url(consent.ownerKey, 'ownerKey', 32)), signature)) return false;
      seen.add(consent.ownerKey);
    }
    return seen.size === 2;
  } catch { return false; }
}

function validateDisclosureRecipient(statement, recipientPublicKey, recipientKeyBinding, currentLedger) {
  // The binding is returned in the packet; reject extra fields so a caller
  // cannot accidentally attach unrelated private data to the disclosure.
  if (!hasExactKeys(recipientKeyBinding, ['statement', 'signature'])) return false;
  try {
    if (typeof recipientPublicKey !== 'string'
      || createPublicKey(recipientPublicKey).export({ type: 'spki', format: 'pem' }).toString() !== recipientPublicKey) return false;
  } catch { return false; }
  if (!verifyRecipientKeyBinding({ signedBinding: recipientKeyBinding, encryptionPublicKey: recipientPublicKey, currentLedger })) return false;
  const signed = recipientKeyBinding.statement;
  const expectedBinding = Object.fromEntries(DISCLOSURE_BINDING_FIELDS.map((field) => [field, statement[field]]));
  const actualBinding = Object.fromEntries(DISCLOSURE_BINDING_FIELDS.map((field) => [field, signed[field]]));
  return signed.participantKey === statement.recipientKey
    && signed.encryptionKeyFingerprint === statement.recipientKeyFingerprint
    && canonicalizeJson(expectedBinding) === canonicalizeJson(actualBinding);
}

const disclosureEnvelopeContext = (statement) => `CC-SELECTIVE-DISCLOSURE-V1/${hashCanonicalJson(statement)}`;

/** Encrypt one existing opening for an auditor after both owners explicitly consent. */
export function sealSelectiveDisclosure({ statement, consents, requiredOwners, currentLedger, recipientPublicKey, recipientKeyBinding, ownerPrivateSeed, value, commitment }) {
  if (!verifyDisclosureConsents({ statement, consents, requiredOwners, currentLedger })) throw new Error('disclosure consents are invalid');
  if (typeof recipientPublicKey !== 'string') throw new TypeError('recipientPublicKey must be a PEM string');
  // Re-encode the parsed public key: PEM parsers may ignore trailing data,
  // which must never be copied into an outgoing disclosure packet.
  const canonicalRecipientKey = createPublicKey(recipientPublicKey).export({ type: 'spki', format: 'pem' }).toString();
  if (!validateDisclosureRecipient(statement, canonicalRecipientKey, recipientKeyBinding, currentLedger)) throw new Error('disclosure recipient binding is invalid');
  if (!commitment || commitment.digest !== statement.commitmentDigest || commitment.context !== statement.commitmentContext
    || !verifyObligationCommitment(commitment, value, statement.commitmentContext)) throw new Error('disclosed opening does not match its commitment');
  const seed = decodeBase64Url(ownerPrivateSeed, 'ownerPrivateSeed', 32);
  try { if (!requiredOwners.includes(publicKeyFromSeed(seed))) throw new Error('disclosure sender is not an authorized owner'); }
  finally { seed.fill(0); }
  const envelope = sealAuthenticatedForRecipient({ value: { version: 1, value, salt: commitment.salt }, recipientPublicKey: canonicalRecipientKey,
    context: disclosureEnvelopeContext(statement), senderPrivateSeed: ownerPrivateSeed });
  return { version: 1, statement: { ...statement }, consents, recipientPublicKey: canonicalRecipientKey, recipientKeyBinding, envelope };
}

/** Open an authorized packet using independently obtained statement and owner identities. */
export function openSelectiveDisclosure({ packet, expectedStatement, requiredOwners, currentLedger, recipientPrivateKey }) {
  if (!hasExactKeys(packet, ['version', 'statement', 'consents', 'recipientPublicKey', 'recipientKeyBinding', 'envelope']) || packet.version !== 1
    || canonicalizeJson(packet.statement) !== canonicalizeJson(expectedStatement)
    || !verifyDisclosureConsents({ statement: expectedStatement, consents: packet.consents, requiredOwners, currentLedger })) {
    throw new Error('disclosure statement or consents are invalid');
  }
  if (!validateDisclosureRecipient(expectedStatement, packet.recipientPublicKey, packet.recipientKeyBinding, currentLedger)) throw new Error('disclosure recipient binding is invalid');
  if (!requiredOwners.includes(packet.envelope?.senderPublicKey)) throw new Error('disclosure sender is not an authorized owner');
  const opening = openAuthenticatedForRecipient(packet.envelope, recipientPrivateKey, packet.envelope.senderPublicKey, disclosureEnvelopeContext(expectedStatement));
  if (!hasExactKeys(opening, ['version', 'value', 'salt']) || opening.version !== 1) throw new TypeError('malformed disclosure opening');
  const commitment = { version: 1, algorithm: 'sha-256-random-salt', context: expectedStatement.commitmentContext,
    digest: expectedStatement.commitmentDigest, salt: opening.salt };
  if (!verifyObligationCommitment(commitment, opening.value, expectedStatement.commitmentContext)) throw new Error('disclosure commitment opening mismatch');
  return { value: opening.value, commitment };
}

/** Make an in-memory recipient keypair. Persist/protect private PEM outside this package. */
export function createRecipientKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return Object.freeze({
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  });
}
