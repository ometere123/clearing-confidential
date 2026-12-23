// Three-party private round: encodings, commitments, optimizer and encryption.
// Runs unchanged in browsers and Node: no Node-only APIs.
// The normative description is spec/INTERFACE.md.
import { x25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { poseidon6 } from 'poseidon-lite/poseidon6';
import { poseidon8 } from 'poseidon-lite/poseidon8';

export const FIELD = 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001n;
export const MAX_AMOUNT = 1_000_000n;
export const NET_OFFSET = 1n << 20n;
export const MAX_BALANCE = (1n << 30n) - 1n;
/** Clearing one more unit is worth more than any possible cash movement. */
export const CLEARING_WEIGHT = 3n * MAX_AMOUNT + 1n;
export const PUBLIC_INPUT_COUNT = 16;
export const DEBT_ENVELOPE_BYTES = 125;
export const POLICY_ENVELOPE_BYTES = 221;

const text = new TextEncoder();
const next = (i) => (i + 1) % 3;
const previous = (i) => (i + 2) % 3;

export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
export const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export function fromHex(hex) {
  if (typeof hex !== 'string' || !/^(?:[0-9a-f]{2})*$/.test(hex)) throw new TypeError('expected lowercase hexadecimal');
  return Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
}
export const bytesToBigint = (bytes) => (bytes.length ? BigInt(`0x${toHex(bytes)}`) : 0n);
/** Canonical 32-byte big-endian scalar. Values outside the field are refused, never reduced. */
export function fieldToBytes(value) {
  if (typeof value !== 'bigint' || value < 0n || value >= FIELD) throw new RangeError('value is not a canonical BN254 scalar');
  return fromHex(value.toString(16).padStart(64, '0'));
}
export function bytesToField(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 32) throw new TypeError('expected 32 bytes');
  const value = bytesToBigint(bytes);
  if (value >= FIELD) throw new RangeError('value is not a canonical BN254 scalar');
  return value;
}
/** Uniform field element from the system random source, by rejection. */
export function randomField() {
  for (;;) {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
    bytes[0] &= 0x3f;
    const value = bytesToBigint(bytes);
    if (value < FIELD) return value;
  }
}
function u32(value) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw new RangeError('expected an unsigned 32-bit integer');
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return out;
}

// ---- identifiers the contracts derive the same way ----

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** XDR ScVal encoding of a Stellar account (G…) or contract (C…) address. */
export function addressXdr(address) {
  if (typeof address !== 'string' || !/^[GC][A-Z2-7]{55}$/.test(address)) throw new TypeError('expected a G… or C… address');
  const raw = new Uint8Array(35);
  let bits = 0; let acc = 0; let at = 0;
  for (const c of address) {
    acc = ((acc << 5) | BASE32.indexOf(c)) & 0xfff; bits += 5;
    if (bits >= 8) { bits -= 8; raw[at++] = (acc >> bits) & 0xff; }
  }
  let crc = 0;
  for (const b of raw.subarray(0, 33)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  if (raw[33] !== (crc & 0xff) || raw[34] !== crc >> 8) throw new TypeError('address checksum does not match');
  const key = raw.subarray(1, 33);
  return address[0] === 'G' ? concat(u32(18), u32(0), u32(0), key) : concat(u32(18), u32(1), key);
}
/** SHA-256 with the top three bits cleared, so the result is always below the field modulus. */
export function hashToField(...parts) {
  const digest = sha256(concat(...parts));
  digest[0] &= 0x1f;
  return bytesToBigint(digest);
}
export const networkId = (passphrase) => sha256(text.encode(passphrase));
export function domainTag({ passphrase, gate, verifier, inventory, token, roundId, expiresLedger, parties }) {
  if (parties.length !== 3 || roundId.length !== 32) throw new TypeError('expected three parties and a 32-byte round id');
  return hashToField(text.encode('CC-PRIVATE-ROUND-DOMAIN-V1'), networkId(passphrase), addressXdr(gate), addressXdr(verifier), addressXdr(inventory), addressXdr(token), roundId, u32(expiresLedger), ...parties.map(addressXdr));
}
export function recordId({ passphrase, inventory, roundId, slot, version, debtor, creditor }) {
  return hashToField(text.encode('CC-PRIVATE-ROUND-RECORD-V1'), networkId(passphrase), addressXdr(inventory), roundId, u32(slot), u32(version), addressXdr(debtor), addressXdr(creditor));
}

// ---- commitments ----

function amount(value, name, { positive = false, max = MAX_AMOUNT } = {}) {
  if (typeof value !== 'bigint' || value < (positive ? 1n : 0n) || value > max) throw new RangeError(`${name} must be a whole number from ${positive ? 1 : 0} to ${max}`);
  return value;
}
export const debtCommitment = ({ domain, record, slot, amount: a, salt }) => poseidon6([1n, domain, record, BigInt(slot), amount(a, 'debt', { positive: true }), salt]);
export const residualCommitment = ({ domain, record, slot, amount: a, salt }) => poseidon6([2n, domain, record, BigInt(slot), amount(a, 'remaining amount'), salt]);
export function checkPolicy(p) {
  amount(p.balance, 'balance', { max: MAX_BALANCE });
  amount(p.reserve, 'reserve', { max: MAX_BALANCE });
  amount(p.spendCap, 'spend cap');
  amount(p.minReceipt, 'minimum receipt');
  if (p.reserve > p.balance) throw new RangeError('reserve cannot exceed the balance');
  return p;
}
export function policyCommitment({ domain, party, policy, salt }) {
  checkPolicy(policy);
  return poseidon8([3n, domain, BigInt(party), policy.balance, policy.reserve, policy.spendCap, policy.minReceipt, salt]);
}

// ---- optimizer ----

export class InfeasibleError extends Error {
  constructor() { super('No plan satisfies these limits. Raise a spend cap or lower a minimum receipt.'); this.name = 'InfeasibleError'; }
}
const min = (...values) => values.reduce((a, b) => (b < a ? b : a));
export function debitCapacity(policy) {
  return policy.minReceipt > 0n ? 0n : min(policy.spendCap, policy.balance - policy.reserve);
}
/**
 * Exact optimum. A party's limits bound one difference: cleared[p] minus
 * cleared[previous] is at most u. Such constraints have a unique largest
 * solution, reached in closed form, so there are never ties.
 */
export function solveRound(owed, policies) {
  owed.forEach((x) => amount(x, 'debt', { positive: true }));
  policies.forEach(checkPolicy);
  const u = policies.map((p) => (p.minReceipt > 0n ? -p.minReceipt : debitCapacity(p)));
  if (u[0] + u[1] + u[2] < 0n) throw new InfeasibleError();
  const cleared = [0, 1, 2].map((i) => min(owed[i], owed[previous(i)] + u[i], owed[next(i)] + u[previous(i)] + u[i]));
  if (cleared.some((x) => x < 0n)) throw new InfeasibleError();
  const nets = [0, 1, 2].map((i) => cleared[i] - cleared[previous(i)]);
  return { cleared, nets, residual: owed.map((x, i) => x - cleared[i]), totalOwed: owed.reduce((a, b) => a + b), totalCleared: cleared.reduce((a, b) => a + b) };
}
/** Dual certificate. Throws if the plan is not optimal: an improving cycle never settles. */
export function potentials(owed, policies, cleared) {
  const nets = [0, 1, 2].map((i) => cleared[i] - cleared[previous(i)]);
  const arcs = [];
  const arc = (tail, head, flow, lower, capacity, cost) => {
    if (flow < lower || flow > capacity) throw new RangeError('plan breaks a limit');
    if (flow < capacity) arcs.push([tail, head, cost]);
    if (flow > lower) arcs.push([head, tail, -cost]);
  };
  for (let i = 0; i < 3; i++) {
    arc(i, next(i), cleared[i], 0n, owed[i], -CLEARING_WEIGHT);
    arc(3, i, nets[i] > 0n ? nets[i] : 0n, 0n, debitCapacity(policies[i]), 1n);
    arc(i, 3, nets[i] < 0n ? -nets[i] : 0n, policies[i].minReceipt, owed[previous(i)], 0n);
  }
  const distance = [0n, 0n, 0n, 0n];
  for (let round = 0; round < 5; round++) {
    let changed = false;
    for (const [tail, head, cost] of arcs) if (distance[tail] + cost < distance[head]) { distance[head] = distance[tail] + cost; changed = true; }
    if (!changed) { const low = min(...distance); return distance.map((d) => d - low); }
  }
  throw new RangeError('plan is not optimal');
}

// ---- proof statement ----

export const encodeNet = (net) => net + NET_OFFSET;
/** The only rule by which nets become payments; the contract applies the same one. */
export function deriveTransfers(nets) {
  if (nets.reduce((a, b) => a + b) !== 0n) throw new RangeError('net positions must sum to zero');
  const pay = nets.map((n) => (n > 0n ? n : 0n));
  const receive = nets.map((n) => (n < 0n ? -n : 0n));
  const out = [];
  for (let from = 0; from < 3; from++) for (let to = 0; to < 3; to++) {
    const value = min(pay[from], receive[to]);
    if (value > 0n) { out.push({ from, to, amount: value }); pay[from] -= value; receive[to] -= value; }
  }
  return out;
}
/**
 * Solves the round and builds the circuit input.
 * debts[i] = { amount, salt }, policies[i] = { policy, salt }.
 */
export function buildStatement({ domain, records, debts, policies, residualSalts = [randomField(), randomField(), randomField()] }) {
  const owed = debts.map((d) => d.amount);
  const limits = policies.map((p) => p.policy);
  const plan = solveRound(owed, limits);
  const pot = potentials(owed, limits, plan.cleared);
  const debt = debts.map((d, slot) => debtCommitment({ domain, record: records[slot], slot, ...d }));
  const policy = policies.map((p, party) => policyCommitment({ domain, party, ...p }));
  const residuals = plan.residual.map((value, slot) => ({ amount: value, salt: residualSalts[slot] }));
  const residual = residuals.map((r, slot) => residualCommitment({ domain, record: records[slot], slot, ...r }));
  const net = plan.nets.map(encodeNet);
  const s = (list) => list.map(String);
  return {
    plan, residuals,
    publicInputs: [domain, ...records, ...debt, ...policy, ...residual, ...net],
    input: {
      domain: String(domain), record_id: s(records), debt_commitment: s(debt), policy_commitment: s(policy), residual_commitment: s(residual), net: s(net),
      owed: s(owed), owed_salt: s(debts.map((d) => d.salt)), cleared: s(plan.cleared), residual_salt: s(residualSalts),
      balance: s(limits.map((p) => p.balance)), reserve: s(limits.map((p) => p.reserve)), spend_cap: s(limits.map((p) => p.spendCap)), min_receipt: s(limits.map((p) => p.minReceipt)), policy_salt: s(policies.map((p) => p.salt)),
      debit: s(plan.nets.map((n) => (n > 0n ? n : 0n))), credit: s(plan.nets.map((n) => (n < 0n ? -n : 0n))), potential: s(pot),
    },
  };
}
/** snarkjs proof object to the contract's byte layout (G2 coordinates are swapped). */
export function encodeProof(proof) {
  const word = (v) => { const n = BigInt(v); if (n < 0n || n >= 1n << 256n) throw new RangeError('coordinate does not fit in 32 bytes'); return fromHex(n.toString(16).padStart(64, '0')); };
  const g1 = (p) => concat(word(p[0]), word(p[1]));
  return { a: g1(proof.pi_a), b: concat(word(proof.pi_b[0][1]), word(proof.pi_b[0][0]), word(proof.pi_b[1][1]), word(proof.pi_b[1][0])), c: g1(proof.pi_c) };
}

// ---- encrypted openings: X25519 + HKDF-SHA256 + AES-256-GCM ----

export function createEncryptionKey() {
  const secret = globalThis.crypto.getRandomValues(new Uint8Array(32));
  return { secret, public: x25519.getPublicKey(secret) };
}
const envelopeContext = ({ roundId, purpose, index, sender, recipient }) => text.encode(JSON.stringify(['CC-PRIVATE-ROUND-ENVELOPE-V1', toHex(roundId), purpose, index, sender, recipient]));
async function envelopeKey(shared, ephemeral, recipientKey, context, usage) {
  const material = await globalThis.crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return globalThis.crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: concat(ephemeral, recipientKey), info: context }, material, { name: 'AES-GCM', length: 256 }, false, [usage]);
}
/**
 * Encrypts field-sized numbers. Every value takes 32 bytes, so the ciphertext
 * length says nothing about an amount. `context` binds round, purpose, index,
 * sender and recipient; the on-chain call that carries it authenticates the sender.
 */
export async function sealValues(values, recipientKey, context) {
  const ephemeral = createEncryptionKey();
  const info = envelopeContext(context);
  const key = await envelopeKey(x25519.getSharedSecret(ephemeral.secret, recipientKey), ephemeral.public, recipientKey, info, 'encrypt');
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: info }, key, concat(...values.map(fieldToBytes))));
  return concat(Uint8Array.of(1), ephemeral.public, iv, sealed);
}
export async function openValues(envelope, recipient, context) {
  if (envelope.length < 61 || envelope[0] !== 1) throw new Error('This message is not a private-round envelope.');
  const ephemeral = envelope.slice(1, 33);
  const info = envelopeContext(context);
  let plain;
  try {
    const key = await envelopeKey(x25519.getSharedSecret(recipient.secret, ephemeral), ephemeral, recipient.public, info, 'decrypt');
    plain = new Uint8Array(await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: envelope.slice(33, 45), additionalData: info }, key, envelope.slice(45)));
  } catch { throw new Error('This message cannot be opened with this key, or it was changed.'); }
  if (plain.length % 32) throw new Error('This message has the wrong length.');
  return Array.from({ length: plain.length / 32 }, (_, i) => bytesToField(plain.slice(i * 32, i * 32 + 32)));
}
export const policyValues = ({ policy, salt }) => [policy.balance, policy.reserve, policy.spendCap, policy.minReceipt, salt];
export function policyFromValues([balance, reserve, spendCap, minReceipt, salt]) {
  return { policy: checkPolicy({ balance, reserve, spendCap, minReceipt }), salt };
}
