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
  timingSafeEqual,
} from 'node:crypto';
import { canonicalizeJson, obligationCommitmentPreimage } from './commitment-format.mjs';

const ENVELOPE_DOMAIN = 'clearing-confidential/recipient-envelope/v1';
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
export function openForRecipient(envelope, recipientPrivateKey, expectedContext = envelope?.context) {
  if (!envelope || envelope.version !== 1 || envelope.algorithm !== 'x25519-hkdf-sha256-aes-256-gcm') {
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

/** Make an in-memory recipient keypair. Persist/protect private PEM outside this package. */
export function createRecipientKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return Object.freeze({
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  });
}
