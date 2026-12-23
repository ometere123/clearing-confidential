import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Address, Keypair, StrKey } from '@stellar/stellar-sdk';
import * as core from '../src/private-round.mjs';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/round-240.json', import.meta.url), 'utf8'));
const big = (list) => list.map(BigInt);
const policies = fixture.policies.map((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, BigInt(v)])));

test('the 240 round clears 210, leaves 30 and pays B 10 and C 10', () => {
  const plan = core.solveRound(big(fixture.owed), policies);
  assert.deepEqual(plan.cleared, big(fixture.expected.cleared));
  assert.deepEqual(plan.residual, big(fixture.expected.residual));
  assert.deepEqual(plan.nets, big(fixture.expected.nets));
  assert.equal(plan.totalOwed, 240n); assert.equal(plan.totalCleared, 210n);
  assert.deepEqual(core.deriveTransfers(plan.nets).map((t) => ({ ...t, amount: String(t.amount) })), fixture.expected.transfers);
});

test('different debts can give identical public payments', () => {
  const other = core.solveRound(big(fixture.samePublicPayments.owed), policies);
  assert.deepEqual(other.cleared, big(fixture.samePublicPayments.cleared));
  assert.deepEqual(other.nets, big(fixture.expected.nets));
});

// Independent oracle: tries every plan and applies the limits as the spec words them.
function enumerate(owed, limits) {
  let best = null; let ties = 0;
  for (let a = 0n; a <= owed[0]; a++) for (let b = 0n; b <= owed[1]; b++) for (let c = 0n; c <= owed[2]; c++) {
    const d = [a, b, c]; const net = [a - c, b - a, c - b];
    const ok = limits.every((p, i) => (p.minReceipt > 0n ? -net[i] >= p.minReceipt : net[i] <= p.spendCap && net[i] <= p.balance - p.reserve));
    if (!ok) continue;
    const score = [a + b + c, net.reduce((t, n) => (n > 0n ? t + n : t), 0n)];
    if (!best || score[0] > best.score[0] || (score[0] === best.score[0] && score[1] < best.score[1])) { best = { d, score }; ties = 0; }
    else if (score[0] === best.score[0]) ties++;
  }
  return best && { ...best, ties };
}
test('solver matches exhaustive search, the optimum is unique, and the certificate accepts only it', () => {
  let seed = 7; const random = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return BigInt((seed >>> 8) % n); };
  let feasible = 0; let infeasible = 0;
  for (let round = 0; round < 3000; round++) {
    const owed = [1n + random(6), 1n + random(6), 1n + random(6)];
    const limits = [0, 1, 2].map(() => { const balance = random(8); return { balance, reserve: random(Number(balance) + 1), spendCap: random(7), minReceipt: random(3) === 0n ? 1n + random(3) : 0n }; });
    const expected = enumerate(owed, limits);
    if (!expected) { assert.throws(() => core.solveRound(owed, limits), core.InfeasibleError); infeasible++; continue; }
    const plan = core.solveRound(owed, limits);
    assert.deepEqual(plan.cleared, expected.d); assert.equal(expected.ties, 0);
    const pot = core.potentials(owed, limits, plan.cleared);
    assert.ok(pot.every((x) => x >= 0n && x <= 3n * core.CLEARING_WEIGHT));
    if (plan.cleared.every((x) => x > 0n)) assert.throws(() => core.potentials(owed, limits, plan.cleared.map((x) => x - 1n)));
    feasible++;
  }
  assert.ok(feasible > 1000 && infeasible > 300, `${feasible}/${infeasible}`);
});

test('address encoding matches the Stellar SDK and refuses a mistyped address', () => {
  for (const a of [Keypair.random().publicKey(), StrKey.encodeContract(globalThis.crypto.getRandomValues(Buffer.alloc(32)))]) {
    assert.equal(core.toHex(core.addressXdr(a)), core.toHex(Address.fromString(a).toScVal().toXDR()));
    const wrong = a.slice(0, 10) + (a[10] === 'A' ? 'B' : 'A') + a.slice(11);
    assert.throws(() => core.addressXdr(wrong), /checksum/);
  }
});

const context = { roundId: new Uint8Array(32).fill(7), purpose: 'debt', index: 0, sender: 'A', recipient: 'B' };
test('an encrypted opening is fixed length, opens only for its recipient and context, and detects changes', async () => {
  const bob = core.createEncryptionKey(); const eve = core.createEncryptionKey();
  const small = await core.sealValues([1n, core.randomField()], bob.public, context);
  const large = await core.sealValues([1_000_000n, core.randomField()], bob.public, context);
  assert.equal(small.length, core.DEBT_ENVELOPE_BYTES); assert.equal(large.length, small.length);
  assert.equal((await core.openValues(large, bob, context))[0], 1_000_000n);
  assert.equal((await core.sealValues([1n, 2n, 3n, 4n, 5n], bob.public, context)).length, core.POLICY_ENVELOPE_BYTES);
  await assert.rejects(core.openValues(large, eve, context));
  for (const change of [{ index: 1 }, { sender: 'C' }, { purpose: 'policy' }, { roundId: new Uint8Array(32) }]) await assert.rejects(core.openValues(large, bob, { ...context, ...change }));
  for (const at of [0, 5, 40, 60, 124]) { const bad = large.slice(); bad[at] ^= 1; await assert.rejects(core.openValues(bad, bob, context)); }
  await assert.rejects(core.sealValues([1n], new Uint8Array(32), context), 'a low-order public key is refused');
});

test('salts are fresh field elements and values outside the field are refused', () => {
  const salts = new Set(Array.from({ length: 200 }, core.randomField));
  assert.equal(salts.size, 200); assert.ok([...salts].every((s) => s < core.FIELD)); assert.ok([...salts].some((s) => s > 1n << 250n));
  assert.throws(() => core.fieldToBytes(core.FIELD)); assert.throws(() => core.bytesToField(new Uint8Array(32).fill(255)));
});

test('out-of-range amounts and limits are refused before proving', () => {
  for (const owed of [[0n, 1n, 1n], [1_000_001n, 1n, 1n], [-1n, 1n, 1n]]) assert.throws(() => core.solveRound(owed, policies), RangeError);
  assert.throws(() => core.checkPolicy({ balance: 1n, reserve: 2n, spendCap: 0n, minReceipt: 0n }), /reserve/);
});

test('the module has no Node-only imports', () => {
  const source = readFileSync(new URL('../src/private-round.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /from 'node:|\brequire\(|\bBuffer\b(?!\.)/);
});
