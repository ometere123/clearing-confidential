const ROOT_BYTES = 32;
const FIELD_BYTES = 32;
const HALF_BYTES = 16;

function bytes32(value, name) {
  if (!(value instanceof Uint8Array) || value.byteLength !== ROOT_BYTES) {
    throw new TypeError(`${name} must be exactly 32 bytes`);
  }
  return value;
}

/**
 * Encode a SHA-256 root as two canonical 32-byte, big-endian field scalars.
 * Each scalar is exactly one 128-bit half of the root, zero-extended to 32
 * bytes. This is injective and below the BN254 and BLS12-381 scalar moduli.
 */
export function splitSha256RootInto128BitFields(root) {
  bytes32(root, 'root');
  const high = new Uint8Array(FIELD_BYTES);
  const low = new Uint8Array(FIELD_BYTES);
  high.set(root.subarray(0, HALF_BYTES), FIELD_BYTES - HALF_BYTES);
  low.set(root.subarray(HALF_BYTES), FIELD_BYTES - HALF_BYTES);
  return [high, low];
}

/** Decode only the canonical zero-extended 128-bit pair emitted above. */
export function join128BitFieldsIntoSha256Root(highField, lowField) {
  bytes32(highField, 'highField');
  bytes32(lowField, 'lowField');
  for (let i = 0; i < FIELD_BYTES - HALF_BYTES; i += 1) {
    if (highField[i] !== 0 || lowField[i] !== 0) {
      throw new RangeError('root field encoding must be below 2^128');
    }
  }
  const root = new Uint8Array(ROOT_BYTES);
  root.set(highField.subarray(FIELD_BYTES - HALF_BYTES), 0);
  root.set(lowField.subarray(FIELD_BYTES - HALF_BYTES), HALF_BYTES);
  return root;
}
