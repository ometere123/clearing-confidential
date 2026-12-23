export const COMMITMENT_DOMAIN = 'clearing-confidential/obligation-commitment/v1';
const encoder = new TextEncoder();

export function canonicalizeJson(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new TypeError('numbers must be safe integers; encode exact monetary units as decimal strings');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalizeJson).join(',')}]`;
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const entries = Object.keys(value).sort().map((key) => {
      if (value[key] === undefined) throw new TypeError('undefined fields are not canonical');
      return `${JSON.stringify(key)}:${canonicalizeJson(value[key])}`;
    });
    return `{${entries.join(',')}}`;
  }
  throw new TypeError('value must contain only JSON objects, arrays, strings, booleans, null, and safe integers');
}

export function obligationCommitmentPreimage(value, context, saltBytes) {
  if (typeof context !== 'string' || context.trim() === '' || encoder.encode(context).length > 256) {
    throw new TypeError('context must be a non-empty string of at most 256 UTF-8 bytes');
  }
  if (!(saltBytes instanceof Uint8Array) || saltBytes.length !== 32) throw new TypeError('commitment salt must contain 32 random bytes');
  const prefix = encoder.encode(`${COMMITMENT_DOMAIN}\0${context}\0`);
  const body = encoder.encode(canonicalizeJson(value));
  const preimage = new Uint8Array(prefix.length + saltBytes.length + 1 + body.length);
  preimage.set(prefix, 0);
  preimage.set(saltBytes, prefix.length);
  preimage[prefix.length + saltBytes.length] = 0;
  preimage.set(body, prefix.length + saltBytes.length + 1);
  return preimage;
}
