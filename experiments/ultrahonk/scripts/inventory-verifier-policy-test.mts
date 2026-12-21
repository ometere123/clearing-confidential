import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { encodeInventoryResearchPublicStatement, requireExpectedInventoryPublicInputs, requirePinnedInventoryResearchCircuit } from './inventory-verifier-policy.mts';

const dir = fileURLToPath(new URL('../inventory-link/', import.meta.url));
const source = readFileSync(`${dir}/generated.nr`);
const key = readFileSync(`${dir}/fixtures-v2/verification-key.bin`);
const result = JSON.parse(readFileSync(`${dir}/fixtures-v2/result.json`, 'utf8'));
requirePinnedInventoryResearchCircuit(source, key, result);

const forgedKey = Buffer.from(key);
forgedKey[0] = forgedKey[0]! ^ 1;
const forgedMetadata = { ...result, verification_key_sha256: createHash('sha256').update(forgedKey).digest('hex') };
assert.throws(() => requirePinnedInventoryResearchCircuit(source, forgedKey, forgedMetadata), /pinned inventory research verification key/);
assert.throws(() => requirePinnedInventoryResearchCircuit(Buffer.concat([source, Buffer.from(' ')]), key, result), /pinned inventory research circuit/);
assert.throws(() => requirePinnedInventoryResearchCircuit(source, key, { ...result, source_sha256: '0'.repeat(64) }), /pinned inventory research circuit/);
const inputs = JSON.parse(readFileSync(`${dir}/fixtures-v2/public-inputs.json`, 'utf8')) as string[];
const roots = [0, 32, 64].map(offset => inputs.slice(offset, offset + 32).map(v => Number(BigInt(v)).toString(16).padStart(2, '0')).join(''));
const statement = { policyRoot: roots[0]!, inventoryRoot: roots[1]!, acceptedRoot: roots[2]!, transferHigh: Number(BigInt(inputs[96]!)), transferLow: Number(BigInt(inputs[97]!)) };
assert.deepEqual(encodeInventoryResearchPublicStatement(statement), inputs);
assert.throws(() => encodeInventoryResearchPublicStatement({ ...statement, acceptedRoot: '00' }), /32 lowercase hexadecimal bytes/);
assert.throws(() => encodeInventoryResearchPublicStatement({ ...statement, transferLow: 65536 }), /u16/);
requireExpectedInventoryPublicInputs(inputs, [...inputs]);
for (let i = 0; i < inputs.length; i++) {
  const changed = [...inputs];
  changed[i] = `0x${(BigInt(changed[i]!) ^ 1n).toString(16).padStart(64, '0')}`;
  assert.throws(() => requireExpectedInventoryPublicInputs(inputs, changed), /differs from the supplied expectation/);
}
assert.throws(() => requireExpectedInventoryPublicInputs(inputs, inputs.slice(1)), /exactly 98 fields/);
assert.throws(() => requireExpectedInventoryPublicInputs(inputs, inputs.map((v, i) => i === 0 ? '0x100' : v)), /canonical bounded integer/);

const partialSource = readFileSync(`${dir}/generated-partial-star.nr`);
const partialKey = readFileSync(`${dir}/fixtures-partial-star-v1/verification-key.bin`);
const partialResult = JSON.parse(readFileSync(`${dir}/fixtures-partial-star-v1/result.json`, 'utf8'));
requirePinnedInventoryResearchCircuit(partialSource, partialKey, partialResult);
assert.throws(() => requirePinnedInventoryResearchCircuit(source, partialKey, partialResult), /pinned inventory research circuit/);
const partialKeyFlip = Buffer.from(partialKey);
partialKeyFlip[0] = partialKeyFlip[0]! ^ 1;
assert.throws(() => requirePinnedInventoryResearchCircuit(partialSource, partialKeyFlip, partialResult), /pinned inventory research verification key/);
assert.throws(() => requirePinnedInventoryResearchCircuit(partialSource, partialKey, { ...partialResult, relation: 'unexpected' }), /unsupported inventory research relation/);
assert.throws(() => requirePinnedInventoryResearchCircuit(partialSource, partialKey, { ...partialResult, source_sha256: '0'.repeat(64) }), /pinned inventory research circuit/);

const policySource = readFileSync(`${dir}/generated-partial-star-policy-v2.nr`);
const policyKey = readFileSync(`${dir}/fixtures-partial-star-policy-v2/verification-key.bin`);
const policyResult = JSON.parse(readFileSync(`${dir}/fixtures-partial-star-policy-v2/result.json`, 'utf8'));
requirePinnedInventoryResearchCircuit(policySource, policyKey, policyResult);
assert.throws(() => requirePinnedInventoryResearchCircuit(partialSource, policyKey, policyResult), /pinned inventory research circuit/);
const policyKeyFlip = Buffer.from(policyKey);
policyKeyFlip[0] = policyKeyFlip[0]! ^ 1;
assert.throws(() => requirePinnedInventoryResearchCircuit(policySource, policyKeyFlip, policyResult), /pinned inventory research verification key/);
assert.throws(() => requirePinnedInventoryResearchCircuit(policySource, policyKey, { ...policyResult, source_sha256: '0'.repeat(64) }), /pinned inventory research circuit/);

const cycleSource = readFileSync(`${dir}/generated-partial-cycle-v1.nr`);
const cycleKey = readFileSync(`${dir}/fixtures-partial-cycle-v1/verification-key.bin`);
const cycleResult = JSON.parse(readFileSync(`${dir}/fixtures-partial-cycle-v1/result.json`, 'utf8'));
requirePinnedInventoryResearchCircuit(cycleSource, cycleKey, cycleResult);
assert.throws(() => requirePinnedInventoryResearchCircuit(cycleSource, policyKey, cycleResult), /pinned inventory research verification key/);
assert.throws(() => requirePinnedInventoryResearchCircuit(cycleSource, cycleKey, { ...cycleResult, relation: 'partial-cycle-v2' }), /unsupported inventory research relation/);
const cycleInputs = JSON.parse(readFileSync(`${dir}/fixtures-partial-cycle-v1/public-inputs.json`, 'utf8')) as string[];
const cycleRoots = [0, 32, 64].map(offset => cycleInputs.slice(offset, offset + 32).map(v => Number(BigInt(v)).toString(16).padStart(2, '0')).join(''));
const cycleStatement = { policyRoot: cycleRoots[0]!, inventoryRoot: cycleRoots[1]!, acceptedRoot: cycleRoots[2]!, transferHigh: Number(BigInt(cycleInputs[96]!)), transferLow: Number(BigInt(cycleInputs[97]!)) };
assert.deepEqual(encodeInventoryResearchPublicStatement(cycleStatement), cycleInputs);
assert.equal(cycleStatement.transferHigh, 1);
assert.equal(cycleStatement.transferLow, 1);
assert.throws(() => requireExpectedInventoryPublicInputs(cycleInputs, cycleInputs.slice(1)), /exactly 98 fields/);

const uniqueCycleSource = readFileSync(`${dir}/generated-partial-cycle-unique-v2.nr`);
const uniqueCycleKey = readFileSync(`${dir}/fixtures-partial-cycle-unique-v2/verification-key.bin`);
const uniqueCycleResult = JSON.parse(readFileSync(`${dir}/fixtures-partial-cycle-unique-v2/result.json`, 'utf8'));
requirePinnedInventoryResearchCircuit(uniqueCycleSource, uniqueCycleKey, uniqueCycleResult);
assert.match(uniqueCycleSource.toString('utf8'), /same_discharge/);
assert.match(uniqueCycleSource.toString('utf8'), /!same_weight \| !same_total \| !same_cash \| same_discharge/);
assert.equal(uniqueCycleResult.relation, 'partial-cycle-unique-v2');
assert.throws(() => requirePinnedInventoryResearchCircuit(uniqueCycleSource, cycleKey, uniqueCycleResult), /pinned inventory research verification key/);

const fourCycleSource = readFileSync(`${dir}/generated-partial-cycle-four-unique-v1.nr`);
const fourCycleKey = readFileSync(`${dir}/fixtures-partial-cycle-four-unique-v1/verification-key.bin`);
const fourCycleResult = JSON.parse(readFileSync(`${dir}/fixtures-partial-cycle-four-unique-v1/result.json`, 'utf8'));
requirePinnedInventoryResearchCircuit(fourCycleSource, fourCycleKey, fourCycleResult);
assert.equal(fourCycleResult.relation, 'partial-cycle-four-unique-v1');
assert.equal(fourCycleResult.public_output.weighted_discharge, '19');
assert.equal(fourCycleResult.public_output.total_discharge, '10');
assert.equal(fourCycleResult.public_output.cash_moved, '3');
assert.deepEqual(fourCycleResult.public_output.transfers.map((transfer: { amount: string }) => transfer.amount), ['2', '1']);
assert.match(fourCycleSource.toString('utf8'), /amount: \[u8; 4\]/);
assert.match(fourCycleSource.toString('utf8'), /salts: \[\[u8; 32\]; 7\]/);
assert.throws(() => requirePinnedInventoryResearchCircuit(fourCycleSource, uniqueCycleKey, fourCycleResult), /pinned inventory research verification key/);
console.log('Pinned circuit and verification-key checks passed; forged fixture metadata rejected.');
