import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import * as snarkjs from 'snarkjs';
import * as core from '@clearing-confidential/privacy-core/private-round';

const artifact = (name) => new URL(`../artifacts/${name}`, import.meta.url).pathname;
const wasm = artifact('private_round.wasm'); const zkey = artifact('proving_key.zkey');
const vk = JSON.parse(readFileSync(artifact('verification_key.json'), 'utf8'));
const fixture = JSON.parse(readFileSync(new URL('../../packages/privacy-core/fixtures/round-240.json', import.meta.url), 'utf8'));
const big = (l) => l.map(BigInt);
const limits = fixture.policies.map((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, BigInt(v)])));
const statement = (owed = big(fixture.owed), policies = limits, extra = {}) => core.buildStatement({
  domain: core.randomField(), records: [0, 1, 2].map(core.randomField),
  debts: owed.map((amount) => ({ amount, salt: core.randomField() })), policies: policies.map((policy) => ({ policy, salt: core.randomField() })), ...extra,
});
const accepts = async (input) => { try { await snarkjs.wtns.calculate(input, wasm, { type: 'mem' }); return true; } catch (e) { assert.match(String(e), /Assert Failed|Signal not found|Too many values/); return false; } };
/** Recomputes every commitment and net for a dishonest plan, so only the named rule can refuse it. */
function forge(s, cleared, owed = s.input.owed.map(BigInt), change = {}) {
  const input = structuredClone(s.input); const net = [0, 1, 2].map((i) => cleared[i] - cleared[(i + 2) % 3]);
  const mod = (x) => String(((x % core.FIELD) + core.FIELD) % core.FIELD);
  Object.assign(input, { cleared: cleared.map(String), net: net.map((n) => String(core.encodeNet(n))), debit: net.map((n) => String(n > 0n ? n : 0n)), credit: net.map((n) => String(n < 0n ? -n : 0n)) }, change);
  input.residual_commitment = owed.map((o, slot) => { const amount = o - cleared[slot]; return amount < 0n ? mod(amount) : String(core.residualCommitment({ domain: BigInt(input.domain), record: BigInt(input.record_id[slot]), slot, amount, salt: BigInt(input.residual_salt[slot]) })); });
  return input;
}
after(() => setTimeout(() => process.exit(process.exitCode ?? 0), 50)); // snarkjs keeps worker threads open

test('the 240 round proves and verifies, and no public input can change', async () => {
  const s = statement();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(s.input, wasm, zkey, undefined, undefined, { singleThread: true });
  assert.deepEqual(publicSignals, s.publicInputs.map(String)); assert.equal(publicSignals.length, 16);
  assert.equal(await snarkjs.groth16.verify(vk, publicSignals, proof), true);
  for (let i = 0; i < 16; i++) { const changed = [...publicSignals]; changed[i] = String((BigInt(changed[i]) + 1n) % core.FIELD); assert.equal(await snarkjs.groth16.verify(vk, changed, proof), false, `input ${i}`); }
  const other = structuredClone(proof); other.pi_c = proof.pi_a;
  assert.equal(await snarkjs.groth16.verify(vk, publicSignals, other), false);
});

test('honest rounds across the whole amount range are provable', async () => {
  const pick = (max) => core.randomField() % (max + 1n); let done = 0;
  while (done < 120) {
    const max = [10n, 1000n, core.MAX_AMOUNT][done % 3];
    const owed = [0, 1, 2].map(() => 1n + pick(max - 1n));
    const policies = [0, 1, 2].map(() => { const balance = pick(done % 2 ? max : core.MAX_BALANCE); return { balance, reserve: pick(balance), spendCap: pick(max), minReceipt: pick(2n) ? 0n : pick(max / 5n) }; });
    let s; try { s = statement(owed, policies); } catch (e) { if (e instanceof core.InfeasibleError) continue; throw e; }
    assert.equal(await accepts(s.input), true, JSON.stringify(s.input)); done++;
  }
  assert.equal(await accepts(statement([1_000_000n, 1_000_000n, 1_000_000n]).input), true);
});

test('every other plan for a small round is refused', async () => {
  const policies = [{ balance: 9n, reserve: 1n, spendCap: 2n, minReceipt: 0n }, { balance: 5n, reserve: 0n, spendCap: 0n, minReceipt: 1n }, { balance: 5n, reserve: 0n, spendCap: 1n, minReceipt: 0n }];
  const s = statement([5n, 4n, 3n], policies); const best = s.plan.cleared.join(); let refused = 0;
  assert.equal(await accepts(forge(s, s.plan.cleared)), true, 'the forging helper leaves the honest plan valid');
  for (let a = 0n; a <= 6n; a++) for (let b = 0n; b <= 5n; b++) for (let c = 0n; c <= 4n; c++) {
    if ([a, b, c].join() === best) continue;
    assert.equal(await accepts(forge(s, [a, b, c])), false, `${a},${b},${c}`); refused++;
  }
  assert.equal(refused, 209);
});

test('each rule refuses its own violation', async () => {
  const s = statement(); const change = (c) => ({ ...structuredClone(s.input), ...c });
  const bump = (list, i) => list.map((x, j) => (j === i ? String(BigInt(x) + 1n) : x));
  const cases = {
    'wrong debt opening': change({ owed: bump(s.input.owed, 0) }), 'wrong debt salt': change({ owed_salt: bump(s.input.owed_salt, 1) }),
    'wrong residual salt': change({ residual_salt: bump(s.input.residual_salt, 2) }), 'wrong policy salt': change({ policy_salt: bump(s.input.policy_salt, 0) }),
    'raised cap': change({ spend_cap: bump(s.input.spend_cap, 0) }), 'lowered receipt': change({ min_receipt: ['0', '9', '10'] }), 'other balance': change({ balance: bump(s.input.balance, 0) }),
    'other domain': change({ domain: String(core.randomField()) }), 'other record': change({ record_id: bump(s.input.record_id, 1) }),
    'swapped slots': change(Object.fromEntries(['record_id', 'debt_commitment', 'owed', 'owed_salt'].map((k) => [k, [s.input[k][1], s.input[k][0], s.input[k][2]]]))),
    'payment changed': change({ net: bump(s.input.net, 0) }), 'pays and receives at once': change({ debit: ['21', '0', '0'], credit: ['1', '10', '10'] }),
    'potential out of range': change({ potential: [String(1n << 24n), '0', '0', '0'] }),
  };
  for (const [name, input] of Object.entries(cases)) assert.equal(await accepts(input), false, name);
  const salt = core.randomField();
  const reused = statement(undefined, undefined, { debts: big(fixture.owed).map((amount) => ({ amount, salt })), residualSalts: [salt, core.randomField(), core.randomField()] });
  assert.equal(await accepts(reused.input), false, 'reused salt');
});

test('no input wire is free: changing any one breaks a constraint', async () => {
  const s = statement(); const w = { type: 'mem' }; await snarkjs.wtns.calculate(s.input, wasm, w);
  const values = await snarkjs.wtns.exportJson(w); const { check } = await circuitConstraints();
  assert.equal(check(values), true);
  for (let i = 1; i <= 16 + 37; i++) { const v = [...values]; v[i] = (BigInt(v[i]) + 1n) % core.FIELD; assert.equal(check(v), false, `wire ${i}`); }
});
/** Recompiles the circuit and evaluates its A·B = C rows directly. */
async function circuitConstraints() {
  const { r1cs } = snarkjs; const { spawnSync } = await import('node:child_process'); const { mkdtempSync, cpSync, realpathSync, rmSync } = await import('node:fs'); const path = await import('node:path'); const os = await import('node:os');
  const root = new URL('..', import.meta.url).pathname; const dir = mkdtempSync(path.join(os.tmpdir(), 'cc-circuit-test-'));
  try {
    cpSync(realpathSync(path.join(root, 'node_modules/circomlib/circuits')), path.join(dir, 'circomlib/circuits'), { recursive: true }); cpSync(path.join(root, 'private_round.circom'), path.join(dir, 'c.circom'));
    const run = spawnSync(path.join(root, 'node_modules/.bin/circom2'), ['c.circom', '--O2', '--r1cs', '-l', '.', '-o', '.'], { cwd: dir, encoding: 'utf8' }); assert.equal(run.status, 0, run.stderr);
    const { constraints } = await r1cs.exportJson(path.join(dir, 'c.r1cs'));
    const sum = (row, v) => Object.entries(row).reduce((t, [k, c]) => (t + BigInt(c) * BigInt(v[k])) % core.FIELD, 0n);
    return { check: (v) => constraints.every(([a, b, c]) => (sum(a, v) * sum(b, v) - sum(c, v)) % core.FIELD === 0n) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
