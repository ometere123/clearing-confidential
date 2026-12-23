import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { encodeInventoryResearchPublicStatement, encodePackedInventoryResearchPublicStatement, requireExpectedInventoryPublicInputs, requirePinnedInventoryResearchCircuit } from './inventory-verifier-policy.mts';
import { decodeConfidentialRootPackedDualPublicInputs } from '../../../packages/stellar/src/confidential-round.ts';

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
assert.throws(() => requireExpectedInventoryPublicInputs(inputs, inputs.slice(1)), /10 packed-root fields, 98 byte-root fields, or 130 byte-root fields/);
assert.throws(() => requireExpectedInventoryPublicInputs(inputs, inputs.map((v, i) => i === 0 ? '0x100' : v)), /canonical bounded integer/);

const packedStatement = {
  policyRoot: '00112233445566778899aabbccddeeffffeeddccbbaa99887766554433221100',
  inventoryRoot: '102132435465768798a9bacbdcedfe0f0ffedccbbbaa99887766554433221100',
  acceptedRoot: 'fedcba98765432100123456789abcdef0123456789abcdeffedcba9876543210',
  openingAttestationRoot: 'ffffffff00000000ffffffff0000000000000000ffffffff00000000ffffffff',
  transferHigh: 123,
  transferLow: 0,
};
const packedInputs = encodePackedInventoryResearchPublicStatement(packedStatement);
assert.equal(packedInputs.length, 10);
assert.deepEqual(decodeConfidentialRootPackedDualPublicInputs(packedInputs), packedStatement);
assert.deepEqual(packedInputs.slice(0, 2), [
  '0x0000000000000000000000000000000000112233445566778899aabbccddeeff',
  '0x00000000000000000000000000000000ffeeddccbbaa99887766554433221100',
]);
assert.deepEqual(packedInputs.slice(-2), ['0x' + '0'.repeat(62) + '7b', '0x' + '0'.repeat(64)]);
requireExpectedInventoryPublicInputs(packedInputs, [...packedInputs]);
for (let i = 0; i < packedInputs.length; i++) {
  const changed = [...packedInputs];
  changed[i] = `0x${(BigInt(changed[i]!) ^ 1n).toString(16).padStart(64, '0')}`;
  assert.throws(() => requireExpectedInventoryPublicInputs(packedInputs, changed), /differs from the supplied expectation/);
}
assert.throws(() => requireExpectedInventoryPublicInputs(packedInputs, packedInputs.map((value, i) => i === 0 ? `0x${(1n << 128n).toString(16).padStart(64, '0')}` : value)), /canonical bounded integer/);
assert.throws(() => encodePackedInventoryResearchPublicStatement({ ...packedStatement, openingAttestationRoot: undefined }), /require four 32-byte roots/);
assert.throws(() => encodePackedInventoryResearchPublicStatement({ ...packedStatement, transferHigh: 65536 }), /u16/);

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
assert.throws(() => requireExpectedInventoryPublicInputs(cycleInputs, cycleInputs.slice(1)), /10 packed-root fields, 98 byte-root fields, or 130 byte-root fields/);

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
const fourCycleSeed7Key = readFileSync(`${dir}/fixtures-partial-cycle-four-unique-v1-seed7/verification-key.bin`);
const fourCycleSeed7Result = JSON.parse(readFileSync(`${dir}/fixtures-partial-cycle-four-unique-v1-seed7/result.json`, 'utf8'));
requirePinnedInventoryResearchCircuit(fourCycleSource, fourCycleSeed7Key, fourCycleSeed7Result);
assert.equal(fourCycleSeed7Result.relation, 'partial-cycle-four-unique-v1');
assert.equal(fourCycleSeed7Result.four_cycle_policies_varied, true);
assert.equal(fourCycleSeed7Result.synthetic_opening_sha256, '9db23e129aa7c787686978a12b4b6d5b27edd19b6ba2b1be1e722533175b3512');
assert.notEqual(fourCycleSeed7Result.synthetic_opening_sha256, 'd2f6e243e52a04d51ef6cba0bcbd7cc29adf91732dfa56e163981ab7493f55ce');
assert.equal(fourCycleSeed7Result.proof_bytes, 9920);
assert.equal(fourCycleSeed7Result.verification_key_sha256, fourCycleResult.verification_key_sha256);
assert.equal(fourCycleSeed7Result.proof_sha256, '2ebd3201f30db099fbabe9f424760af3a1365bf5b0f78f875ad3730d181ac9ec');
assert.equal(fourCycleSeed7Result.public_output.weighted_discharge, '19');
assert.equal(fourCycleSeed7Result.public_output.total_discharge, '10');
assert.deepEqual(fourCycleSeed7Result.public_output.transfers.map((transfer: { amount: string }) => transfer.amount), ['2', '1']);
console.log('Pinned circuit and verification-key checks passed; forged fixture metadata rejected.');

const dynamicCountSource = readFileSync(`${dir}/generated-partial-cycle-dynamic-count-v1.nr`);
const dynamicCountKey = readFileSync(`${dir}/fixtures-partial-cycle-dynamic-count-v1-count2/verification-key.bin`);
const dynamicCountResult = JSON.parse(readFileSync(`${dir}/fixtures-partial-cycle-dynamic-count-v1-count2/result.json`, 'utf8'));
requirePinnedInventoryResearchCircuit(dynamicCountSource, dynamicCountKey, dynamicCountResult);
assert.equal(dynamicCountResult.relation, 'partial-cycle-dynamic-count-v1');
assert.match(dynamicCountSource.toString('utf8'), /record_count: u8/);
assert.match(dynamicCountSource.toString('utf8'), /inventory_root_2_hash/);
assert.match(dynamicCountSource.toString('utf8'), /inventory_root_3_hash/);
assert.match(dynamicCountSource.toString('utf8'), /inventory_root_4_hash/);
assert.equal(dynamicCountResult.proof_bytes, 9920);
assert.equal(dynamicCountResult.proof_sha256, '2fe2f751b5e10243d4b78b6262a66d8d3b4f125339d3d63616543ff7bb6b6bee');
assert.equal(dynamicCountResult.verification_key_sha256, 'bbfb2c6d3a343fd60b4e741dcb8075d8ebbb801b0ad0281e19acc526c87016d7');
assert.equal(dynamicCountResult.public_output.weighted_discharge, '11');
assert.equal(dynamicCountResult.public_output.total_discharge, '7');
assert.equal(dynamicCountResult.public_output.cash_moved, '4');
assert.deepEqual(dynamicCountResult.public_output.transfers.map((transfer: { amount: string }) => transfer.amount), ['1', '3']);
assert.throws(() => requirePinnedInventoryResearchCircuit(dynamicCountSource, dynamicCountKey, { ...dynamicCountResult, source_sha256: '0'.repeat(64) }), /pinned inventory research circuit/);
const dynamicAmountKey = readFileSync(`${dir}/fixtures-partial-cycle-dynamic-count-v1-count4-seed7/verification-key.bin`);
const dynamicAmountResult = JSON.parse(readFileSync(`${dir}/fixtures-partial-cycle-dynamic-count-v1-count4-seed7/result.json`, 'utf8'));
requirePinnedInventoryResearchCircuit(dynamicCountSource, dynamicAmountKey, dynamicAmountResult);
assert.equal(dynamicAmountResult.relation, 'partial-cycle-dynamic-count-v1');
assert.equal(dynamicAmountResult.dynamic_amounts_varied, true);
assert.equal(dynamicAmountResult.synthetic_opening_sha256, 'cc7f912768d3ac61754e6313b6d73de78d0cf9745cce314a52efbe9791ffecfa');
assert.equal(dynamicAmountResult.proof_sha256, '927eb7909300fe02a0a4979dceb1d2dd88bd2afae978c771ca63399308e06cd7');
assert.equal(dynamicAmountResult.verification_key_sha256, dynamicCountResult.verification_key_sha256);
assert.equal(dynamicAmountResult.public_output.weighted_discharge, '18');
assert.equal(dynamicAmountResult.public_output.total_discharge, '10');
assert.equal(dynamicAmountResult.public_output.cash_moved, '5');
assert.deepEqual(dynamicAmountResult.public_output.transfers.map((transfer: { amount: string }) => transfer.amount), ['3', '2']);

const privateIdsSource = readFileSync(`${dir}/generated-partial-cycle-private-ids-v1.nr`);
const privateIdsKey = readFileSync(`${dir}/fixtures-partial-cycle-private-ids-v1-count4-seed7/verification-key.bin`);
const privateIdsResult = JSON.parse(readFileSync(`${dir}/fixtures-partial-cycle-private-ids-v1-count4-seed7/result.json`, 'utf8'));
requirePinnedInventoryResearchCircuit(privateIdsSource, privateIdsKey, privateIdsResult);
assert.equal(privateIdsResult.relation, 'partial-cycle-private-ids-v1');
assert.equal(privateIdsResult.dynamic_ids_varied, true);
assert.match(privateIdsSource.toString('utf8'), /record_ids: \[\[u8; 32\]; 4\]/);
assert.match(privateIdsSource.toString('utf8'), /record_id_hash_0/);
assert.equal(privateIdsResult.proof_bytes, 9920);
assert.equal(privateIdsResult.proof_sha256, 'd13ad347c1d94b82342e24a82fc5f9a2743b97beb930ff4f59689c16a2e9a1fa');
assert.equal(privateIdsResult.verification_key_sha256, 'db57aade375aa9f6c390501f67613efe0da532c9dbfb30f76599836067e8eddc');
assert.equal(privateIdsResult.public_output.weighted_discharge, '19');
assert.equal(privateIdsResult.public_output.total_discharge, '10');
assert.equal(privateIdsResult.public_output.cash_moved, '3');
assert.deepEqual(privateIdsResult.public_output.transfers.map((transfer: { amount: string }) => transfer.amount), ['2', '1']);
assert.throws(() => requirePinnedInventoryResearchCircuit(privateIdsSource, privateIdsKey, { ...privateIdsResult, source_sha256: '0'.repeat(64) }), /pinned inventory research circuit/);

const privateRecordsSource = readFileSync(`${dir}/generated-partial-cycle-private-records-v1.nr`);
const privateRecordsKey = readFileSync(`${dir}/fixtures-partial-cycle-private-records-v1-count4-seed7/verification-key.bin`);
const privateRecordsResult = JSON.parse(readFileSync(`${dir}/fixtures-partial-cycle-private-records-v1-count4-seed7/result.json`, 'utf8'));
requirePinnedInventoryResearchCircuit(privateRecordsSource, privateRecordsKey, privateRecordsResult);
assert.equal(privateRecordsResult.relation, 'partial-cycle-private-records-v1');
assert.equal(privateRecordsResult.dynamic_ids_varied, true);
assert.equal(privateRecordsResult.dynamic_ciphertexts_varied, true);
assert.equal(privateRecordsResult.synthetic_ciphertext_seed, '7');
assert.equal(privateRecordsResult.synthetic_ciphertext_fingerprint, '205b15c54322bfdf1f864aae2f31ce5862595b959be637fac5784a7dae853e81');
assert.match(privateRecordsSource.toString('utf8'), /ciphertext_hashes: \[\[u8; 32\]; 4\]/);
assert.equal(privateRecordsResult.public_inputs, 98);
assert.equal(privateRecordsResult.proof_sha256, 'f4228d4fae768987bec03164efacd3a6d3b310b7491b6289ecc27d3ec44e146f');
assert.equal(privateRecordsResult.verification_key_sha256, 'aaace65d479437deccd6dc2c3f439c768a469ad94d7a8617c806a174a42ef5fd');
assert.equal(privateRecordsResult.public_output.weighted_discharge, '19');
assert.equal(privateRecordsResult.public_output.total_discharge, '10');
assert.equal(privateRecordsResult.public_output.cash_moved, '3');
assert.deepEqual(privateRecordsResult.public_output.transfers.map((transfer: { amount: string }) => transfer.amount), ['2', '1']);
assert.throws(() => requirePinnedInventoryResearchCircuit(privateRecordsSource, privateRecordsKey, { ...privateRecordsResult, verification_key_sha256: '0'.repeat(64) }), /verification key/);

const openingRootSource = readFileSync(`${dir}/generated-partial-cycle-opening-root-v1.nr`);
const openingRootFixture = `${dir}/fixtures-partial-cycle-opening-root-v1-count4-seed7`;
const openingRootKey = readFileSync(`${openingRootFixture}/verification-key.bin`);
const openingRootResult = JSON.parse(readFileSync(`${openingRootFixture}/result.json`, 'utf8'));
const openingRootInputs = JSON.parse(readFileSync(`${openingRootFixture}/public-inputs.json`, 'utf8')) as string[];
requirePinnedInventoryResearchCircuit(openingRootSource, openingRootKey, openingRootResult);
assert.equal(openingRootResult.relation, 'partial-cycle-opening-root-v1');
assert.equal(openingRootResult.public_inputs, 130);
assert.match(openingRootSource.toString('utf8'), /opening_attestation_digests: \[\[u8; 32\]; 4\]/);
const bytesToHex = (fields: string[]) => fields.map(value => Number(BigInt(value)).toString(16).padStart(2, '0')).join('');
const openingRootStatement = {
  policyRoot: bytesToHex(openingRootInputs.slice(0, 32)),
  inventoryRoot: bytesToHex(openingRootInputs.slice(32, 64)),
  acceptedRoot: bytesToHex(openingRootInputs.slice(64, 96)),
  openingAttestationRoot: bytesToHex(openingRootInputs.slice(96, 128)),
  transferHigh: Number(BigInt(openingRootInputs[128]!)),
  transferLow: Number(BigInt(openingRootInputs[129]!)),
};
assert.deepEqual(encodeInventoryResearchPublicStatement(openingRootStatement), openingRootInputs);
requireExpectedInventoryPublicInputs(openingRootInputs, [...openingRootInputs]);
const changedOpeningRootInput = [...openingRootInputs];
changedOpeningRootInput[127] = `0x${(BigInt(changedOpeningRootInput[127]!) ^ 1n).toString(16).padStart(64, '0')}`;
assert.throws(() => requireExpectedInventoryPublicInputs(openingRootInputs, changedOpeningRootInput), /differs from the supplied expectation/);
assert.throws(() => requirePinnedInventoryResearchCircuit(openingRootSource, openingRootKey, { ...openingRootResult, source_sha256: '0'.repeat(64) }), /pinned inventory research circuit/);

const openingRootCount2Source = readFileSync(`${dir}/generated-partial-cycle-opening-root-count2-v1.nr`);
const openingRootCount2Fixture = `${dir}/fixtures-partial-cycle-opening-root-count2-v1-seed7`;
const openingRootCount2Key = readFileSync(`${openingRootCount2Fixture}/verification-key.bin`);
const openingRootCount2Result = JSON.parse(readFileSync(`${openingRootCount2Fixture}/result.json`, 'utf8'));
const openingRootCount2Inputs = JSON.parse(readFileSync(`${openingRootCount2Fixture}/public-inputs.json`, 'utf8')) as string[];
requirePinnedInventoryResearchCircuit(openingRootCount2Source, openingRootCount2Key, openingRootCount2Result);
assert.equal(openingRootCount2Result.relation, 'partial-cycle-opening-root-count2-v1');
assert.equal(openingRootCount2Result.public_inputs, 130);
assert.equal(openingRootCount2Result.proof_sha256, '3ff7c4879047715d35d327f9944221a8f51b4d20e7ead2e9db795d3ebb6b6dc8');
assert.equal(openingRootCount2Result.verification_key_sha256, '0183a1a10e4453b7f29b8b3b35e187edce326a0bbd7941b72b56353e110c8c43');
assert.equal(openingRootCount2Result.public_output.weighted_discharge, '11');
assert.equal(openingRootCount2Result.public_output.total_discharge, '7');
assert.equal(openingRootCount2Result.public_output.cash_moved, '4');
assert.match(openingRootCount2Source.toString('utf8'), /assert\(\(amount\[2\] == 0\) & \(amount\[3\] == 0\)\)/);
assert.match(openingRootCount2Source.toString('utf8'), /for i in 0\.\.2/);
assert.equal(openingRootCount2Inputs.length, 130);
const openingRootCount2PublicStatement = {
  policyRoot: bytesToHex(openingRootCount2Inputs.slice(0, 32)),
  inventoryRoot: bytesToHex(openingRootCount2Inputs.slice(32, 64)),
  acceptedRoot: bytesToHex(openingRootCount2Inputs.slice(64, 96)),
  openingAttestationRoot: bytesToHex(openingRootCount2Inputs.slice(96, 128)),
  transferHigh: Number(BigInt(openingRootCount2Inputs[128]!)),
  transferLow: Number(BigInt(openingRootCount2Inputs[129]!)),
};
assert.deepEqual(encodeInventoryResearchPublicStatement(openingRootCount2PublicStatement), openingRootCount2Inputs);
assert.deepEqual(
  [openingRootCount2PublicStatement.transferHigh + openingRootCount2PublicStatement.transferLow, openingRootCount2PublicStatement.transferLow],
  [4, 3],
  'public path transfers reveal both private two-record discharge values exactly',
);
requireExpectedInventoryPublicInputs(openingRootCount2Inputs, [...openingRootCount2Inputs]);
const changedOpeningRootCount2Input = [...openingRootCount2Inputs];
changedOpeningRootCount2Input[129] = `0x${(BigInt(changedOpeningRootCount2Input[129]!) ^ 1n).toString(16).padStart(64, '0')}`;
assert.throws(() => requireExpectedInventoryPublicInputs(openingRootCount2Inputs, changedOpeningRootCount2Input), /differs from the supplied expectation/);
assert.throws(() => requirePinnedInventoryResearchCircuit(openingRootCount2Source, openingRootCount2Key, { ...openingRootCount2Result, verification_key_sha256: '0'.repeat(64) }), /verification key/);

const openingRootDynamicSource = readFileSync(`${dir}/generated-partial-cycle-opening-root-dynamic-count-v1.nr`);
assert.match(openingRootDynamicSource.toString('utf8'), /record_count: u8/);
for (const fixtureName of [
  'fixtures-partial-cycle-opening-root-dynamic-count-v1-count2-seed15',
  'fixtures-partial-cycle-opening-root-dynamic-count-v1-count3-seed7',
  'fixtures-partial-cycle-opening-root-dynamic-count-v1-count4-seed7',
  'fixtures-partial-cycle-opening-root-dynamic-count-v1-count4-seed15-dynamic-records',
]) {
  const openingRootDynamicFixture = `${dir}/${fixtureName}`;
  const openingRootDynamicKey = readFileSync(`${openingRootDynamicFixture}/verification-key.bin`);
  const openingRootDynamicResult = JSON.parse(readFileSync(`${openingRootDynamicFixture}/result.json`, 'utf8'));
  const openingRootDynamicInputs = JSON.parse(readFileSync(`${openingRootDynamicFixture}/public-inputs.json`, 'utf8')) as string[];
  requirePinnedInventoryResearchCircuit(openingRootDynamicSource, openingRootDynamicKey, openingRootDynamicResult);
  assert.equal(openingRootDynamicResult.relation, 'partial-cycle-opening-root-dynamic-count-v1');
  assert.equal(openingRootDynamicResult.public_inputs, 130);
  assert.equal(openingRootDynamicResult.verification_key_sha256, 'ebb0d21f58301d6d7785a2c03e65f894ea98e5d8868c842100895fb91763616e');
  assert.deepEqual(openingRootDynamicResult.circuit_sizes, [586937, 1048576]);
  assert.equal(openingRootDynamicInputs.length, 130);
  assert.match(openingRootDynamicSource.toString('utf8'), /opening_root_2_hash/);
  assert.match(openingRootDynamicSource.toString('utf8'), /opening_root_3_hash/);
  assert.match(openingRootDynamicSource.toString('utf8'), /opening_root_4_hash/);
  const openingRootDynamicStatement = {
    policyRoot: bytesToHex(openingRootDynamicInputs.slice(0, 32)),
    inventoryRoot: bytesToHex(openingRootDynamicInputs.slice(32, 64)),
    acceptedRoot: bytesToHex(openingRootDynamicInputs.slice(64, 96)),
    openingAttestationRoot: bytesToHex(openingRootDynamicInputs.slice(96, 128)),
    transferHigh: Number(BigInt(openingRootDynamicInputs[128]!)),
    transferLow: Number(BigInt(openingRootDynamicInputs[129]!)),
  };
  assert.deepEqual(encodeInventoryResearchPublicStatement(openingRootDynamicStatement), openingRootDynamicInputs);
  requireExpectedInventoryPublicInputs(openingRootDynamicInputs, [...openingRootDynamicInputs]);
  const changedOpeningRootDynamicInput = [...openingRootDynamicInputs];
  changedOpeningRootDynamicInput[96] = `0x${(BigInt(changedOpeningRootDynamicInput[96]!) ^ 1n).toString(16).padStart(64, '0')}`;
  assert.throws(() => requireExpectedInventoryPublicInputs(openingRootDynamicInputs, changedOpeningRootDynamicInput), /differs from the supplied expectation/);
}
const openingRootDynamicFixture = `${dir}/fixtures-partial-cycle-opening-root-dynamic-count-v1-count3-seed7`;
const openingRootDynamicResult = JSON.parse(readFileSync(`${openingRootDynamicFixture}/result.json`, 'utf8'));
assert.equal(openingRootDynamicResult.proof_sha256, 'fa89af92a447880275db6f976f2b16023186f829ff31d3ee5b4c11ffefbd5254');
assert.equal(openingRootDynamicResult.public_output.weighted_discharge, '13');
assert.equal(openingRootDynamicResult.public_output.total_discharge, '7');
assert.equal(openingRootDynamicResult.public_output.cash_moved, '3');
assert.throws(() => requirePinnedInventoryResearchCircuit(openingRootDynamicSource, readFileSync(`${openingRootDynamicFixture}/verification-key.bin`), { ...openingRootDynamicResult, source_sha256: '0'.repeat(64) }), /pinned inventory research circuit/);

const indivisibleDynamicSource = readFileSync(`${dir}/generated-partial-cycle-opening-root-indivisible-dynamic-count-v1.nr`);
const indivisibleDynamicFixture = `${dir}/fixtures-partial-cycle-opening-root-indivisible-dynamic-count-v1-count4-seed7`;
const indivisibleDynamicKey = readFileSync(`${indivisibleDynamicFixture}/verification-key.bin`);
const indivisibleDynamicResult = JSON.parse(readFileSync(`${indivisibleDynamicFixture}/result.json`, 'utf8'));
const indivisibleDynamicInputs = JSON.parse(readFileSync(`${indivisibleDynamicFixture}/public-inputs.json`, 'utf8')) as string[];
requirePinnedInventoryResearchCircuit(indivisibleDynamicSource, indivisibleDynamicKey, indivisibleDynamicResult);
assert.equal(indivisibleDynamicResult.relation, 'partial-cycle-opening-root-indivisible-dynamic-count-v1');
assert.equal(indivisibleDynamicResult.public_inputs, 130);
assert.equal(indivisibleDynamicResult.proof_bytes, 10304);
assert.equal(indivisibleDynamicResult.proof_sha256, '59897f7d8f40ada18d9e1c1170623b3ac6a35e3f227fae90fa54278ab7cf23ab');
assert.equal(indivisibleDynamicResult.verification_key_sha256, '45e5cd650f25466a3f12872f220f916d19b8d6c10caf59e113f2bdfef89c8c2a');
assert.deepEqual(indivisibleDynamicResult.circuit_sizes, [588990, 1048576]);
assert.equal(indivisibleDynamicResult.public_output.weighted_discharge, '19');
assert.equal(indivisibleDynamicResult.public_output.total_discharge, '10');
assert.equal(indivisibleDynamicResult.public_output.cash_moved, '3');
assert.match(indivisibleDynamicSource.toString('utf8'), /let indivisible_ok = \(\(d0 == 0\) \| \(d0 == amount\[0\]\)\)/);
assert.match(indivisibleDynamicSource.toString('utf8'), /assert\(computed_opening_root == expected_opening_root\)/);
assert.equal(indivisibleDynamicInputs.length, 130);
assert.deepEqual(
  encodeInventoryResearchPublicStatement({
    policyRoot: bytesToHex(indivisibleDynamicInputs.slice(0, 32)),
    inventoryRoot: bytesToHex(indivisibleDynamicInputs.slice(32, 64)),
    acceptedRoot: bytesToHex(indivisibleDynamicInputs.slice(64, 96)),
    openingAttestationRoot: bytesToHex(indivisibleDynamicInputs.slice(96, 128)),
    transferHigh: Number(BigInt(indivisibleDynamicInputs[128]!)),
    transferLow: Number(BigInt(indivisibleDynamicInputs[129]!)),
  }),
  indivisibleDynamicInputs,
);
assert.throws(() => requirePinnedInventoryResearchCircuit(indivisibleDynamicSource, indivisibleDynamicKey, { ...indivisibleDynamicResult, source_sha256: '0'.repeat(64) }), /pinned inventory research circuit/);

const mixedDynamicSource = readFileSync(`${dir}/generated-partial-cycle-opening-root-mixed-dynamic-count-v1.nr`);
const mixedDynamicFixture = `${dir}/fixtures-partial-cycle-opening-root-mixed-dynamic-count-v1-count4`;
const mixedDynamicKey = readFileSync(`${mixedDynamicFixture}/verification-key.bin`);
const mixedDynamicResult = JSON.parse(readFileSync(`${mixedDynamicFixture}/result.json`, 'utf8'));
const mixedDynamicInputs = JSON.parse(readFileSync(`${mixedDynamicFixture}/public-inputs.json`, 'utf8')) as string[];
requirePinnedInventoryResearchCircuit(mixedDynamicSource, mixedDynamicKey, mixedDynamicResult);
assert.equal(mixedDynamicResult.relation, 'partial-cycle-opening-root-mixed-dynamic-count-v1');
assert.equal(mixedDynamicResult.public_inputs, 130);
assert.equal(mixedDynamicResult.proof_bytes, 10304);
assert.equal(mixedDynamicResult.proof_sha256, 'a0747c8b672c125ec5600a6362df244e9a616f82a930b5b36ddef466141d3382');
assert.equal(mixedDynamicResult.verification_key_sha256, 'f1f056763a2e032197cc4e00218b79391b0a77c4706a35fc7c09ce8263a930a0');
assert.deepEqual(mixedDynamicResult.circuit_sizes, [605191, 1048576]);
assert.equal(mixedDynamicResult.public_output.weighted_discharge, '19');
assert.equal(mixedDynamicResult.public_output.total_discharge, '10');
assert.equal(mixedDynamicResult.public_output.cash_moved, '3');
assert.match(mixedDynamicSource.toString('utf8'), /partial_allowed: \[bool; 4\]/);
assert.match(mixedDynamicSource.toString('utf8'), /obligation_0_partial_hash/);
assert.match(mixedDynamicSource.toString('utf8'), /obligation_0_indivisible_hash/);
assert.match(mixedDynamicSource.toString('utf8'), /assert\(selected_partial_allowed\)/);
assert.match(mixedDynamicSource.toString('utf8'), /let other_feasible = other\.0 & other_partial_allowed/);
assert.equal(mixedDynamicInputs.length, 130);
assert.deepEqual(mixedDynamicInputs.slice(128).map((value) => Number(BigInt(value))), [2, 1]);
assert.deepEqual(
  encodeInventoryResearchPublicStatement({
    policyRoot: bytesToHex(mixedDynamicInputs.slice(0, 32)),
    inventoryRoot: bytesToHex(mixedDynamicInputs.slice(32, 64)),
    acceptedRoot: bytesToHex(mixedDynamicInputs.slice(64, 96)),
    openingAttestationRoot: bytesToHex(mixedDynamicInputs.slice(96, 128)),
    transferHigh: Number(BigInt(mixedDynamicInputs[128]!)),
    transferLow: Number(BigInt(mixedDynamicInputs[129]!)),
  }),
  mixedDynamicInputs,
);
assert.throws(() => requirePinnedInventoryResearchCircuit(mixedDynamicSource, mixedDynamicKey, { ...mixedDynamicResult, source_sha256: '0'.repeat(64) }), /pinned inventory research circuit/);

const acceptedSubsetSource = readFileSync(`${dir}/generated-partial-cycle-opening-root-accepted-subset-v1.nr`);
const acceptedSubsetFixture = `${dir}/fixtures-partial-cycle-opening-root-accepted-subset-v1`;
const acceptedSubsetKey = readFileSync(`${acceptedSubsetFixture}/verification-key.bin`);
const acceptedSubsetResult = JSON.parse(readFileSync(`${acceptedSubsetFixture}/result.json`, 'utf8'));
const acceptedSubsetInputs = JSON.parse(readFileSync(`${acceptedSubsetFixture}/public-inputs.json`, 'utf8')) as string[];
requirePinnedInventoryResearchCircuit(acceptedSubsetSource, acceptedSubsetKey, acceptedSubsetResult);
assert.equal(acceptedSubsetResult.relation, 'partial-cycle-opening-root-accepted-subset-v1');
assert.deepEqual([acceptedSubsetResult.declared_count, acceptedSubsetResult.accepted_count, acceptedSubsetResult.rejected_count], [4, 2, 2]);
assert.equal(acceptedSubsetResult.rejected_commitments_opened, false);
assert.equal(acceptedSubsetResult.public_inputs, 130);
assert.equal(acceptedSubsetResult.proof_bytes, 9536);
assert.equal(acceptedSubsetResult.proof_sha256, 'f89d6fd9eb9a045efbc198098c82de0ab9c3f79b94f3437190446e82399e3ec9');
assert.equal(acceptedSubsetResult.verification_key_sha256, '1d9686f2c6ffc4b605f34b6c2f06879e022c4847268ce7e68c6fc37b2186034d');
assert.deepEqual(acceptedSubsetResult.circuit_sizes, [243388, 262144]);
assert.deepEqual(
  [acceptedSubsetResult.public_output.weighted_discharge, acceptedSubsetResult.public_output.total_discharge, acceptedSubsetResult.public_output.cash_moved],
  ['11', '7', '4'],
);
assert.match(acceptedSubsetSource.toString('utf8'), /opaque_commitments: \[\[u8; 32\]; 2\]/);
assert.match(acceptedSubsetSource.toString('utf8'), /let obligation_2_hash: \[u8; 32\] = opaque_commitments\[0\]/);
assert.match(acceptedSubsetSource.toString('utf8'), /let obligation_3_hash: \[u8; 32\] = opaque_commitments\[1\]/);
assert.equal(acceptedSubsetInputs.length, 130);
assert.deepEqual(acceptedSubsetInputs.slice(128).map((value) => Number(BigInt(value))), [1, 3]);
assert.deepEqual(
  encodeInventoryResearchPublicStatement({
    policyRoot: bytesToHex(acceptedSubsetInputs.slice(0, 32)),
    inventoryRoot: bytesToHex(acceptedSubsetInputs.slice(32, 64)),
    acceptedRoot: bytesToHex(acceptedSubsetInputs.slice(64, 96)),
    openingAttestationRoot: bytesToHex(acceptedSubsetInputs.slice(96, 128)),
    transferHigh: Number(BigInt(acceptedSubsetInputs[128]!)),
    transferLow: Number(BigInt(acceptedSubsetInputs[129]!)),
  }),
  acceptedSubsetInputs,
);
assert.throws(() => requirePinnedInventoryResearchCircuit(acceptedSubsetSource, acceptedSubsetKey, { ...acceptedSubsetResult, source_sha256: '0'.repeat(64) }), /pinned inventory research circuit/);

const dynamicSubsetSource = readFileSync(`${dir}/generated-partial-cycle-opening-root-dynamic-subset-v1.nr`);
const dynamicSubsetFixture = `${dir}/fixtures-partial-cycle-opening-root-dynamic-subset-v1`;
const dynamicSubsetKey = readFileSync(`${dynamicSubsetFixture}/verification-key.bin`);
const dynamicSubsetResult = JSON.parse(readFileSync(`${dynamicSubsetFixture}/result.json`, 'utf8'));
const dynamicSubsetInputs = JSON.parse(readFileSync(`${dynamicSubsetFixture}/public-inputs.json`, 'utf8')) as string[];
requirePinnedInventoryResearchCircuit(dynamicSubsetSource, dynamicSubsetKey, dynamicSubsetResult);
assert.equal(dynamicSubsetResult.relation, 'partial-cycle-opening-root-dynamic-subset-v1');
assert.deepEqual([dynamicSubsetResult.declared_count, dynamicSubsetResult.accepted_count, dynamicSubsetResult.rejected_count], [4, 2, 2]);
assert.equal(dynamicSubsetResult.rejected_commitments_opened, false);
assert.equal(dynamicSubsetResult.public_inputs, 130);
assert.equal(dynamicSubsetResult.proof_bytes, 10304);
assert.equal(dynamicSubsetResult.proof_sha256, '294cb32170c7587e9e34deb8345f0b0cb1b9691bd61846a41c21acbaf86e8488');
assert.equal(dynamicSubsetResult.verification_key_sha256, '765a721639f82bc35d2d2296d820555a0a29f06cbaa17e4024d2a2c25443718c');
assert.deepEqual(dynamicSubsetResult.circuit_sizes, [962709, 1048576]);
assert.deepEqual(
  [dynamicSubsetResult.public_output.weighted_discharge, dynamicSubsetResult.public_output.total_discharge, dynamicSubsetResult.public_output.cash_moved],
  ['11', '7', '4'],
);
assert.match(dynamicSubsetSource.toString('utf8'), /accepted: \[bool; 4\]/);
assert.match(dynamicSubsetSource.toString('utf8'), /let record_state_0: u32 = if accepted\[0\] \{ 1 \} else \{ 2 \};/);
assert.match(dynamicSubsetSource.toString('utf8'), /let accepted_root_15_hash = fixed_sha256/);
assert.equal(dynamicSubsetInputs.length, 130);
assert.deepEqual(dynamicSubsetInputs.slice(128).map((value) => Number(BigInt(value))), [1, 3]);
assert.deepEqual(
  encodeInventoryResearchPublicStatement({
    policyRoot: bytesToHex(dynamicSubsetInputs.slice(0, 32)),
    inventoryRoot: bytesToHex(dynamicSubsetInputs.slice(32, 64)),
    acceptedRoot: bytesToHex(dynamicSubsetInputs.slice(64, 96)),
    openingAttestationRoot: bytesToHex(dynamicSubsetInputs.slice(96, 128)),
    transferHigh: Number(BigInt(dynamicSubsetInputs[128]!)),
    transferLow: Number(BigInt(dynamicSubsetInputs[129]!)),
  }),
  dynamicSubsetInputs,
);
assert.throws(() => requirePinnedInventoryResearchCircuit(dynamicSubsetSource, dynamicSubsetKey, { ...dynamicSubsetResult, verification_key_sha256: '0'.repeat(64) }), /pinned inventory research verification key/);

const rootPackedSource = readFileSync(`${dir}/generated-partial-cycle-opening-root-dynamic-subset-rootpack-v1.nr`);
const rootPackedFixture = `${dir}/fixtures-partial-cycle-opening-root-dynamic-subset-rootpack-v1`;
const rootPackedKey = readFileSync(`${rootPackedFixture}/verification-key.bin`);
const rootPackedResult = JSON.parse(readFileSync(`${rootPackedFixture}/result.json`, 'utf8'));
const rootPackedInputs = JSON.parse(readFileSync(`${rootPackedFixture}/public-inputs.json`, 'utf8')) as string[];
requirePinnedInventoryResearchCircuit(rootPackedSource, rootPackedKey, rootPackedResult);
assert.equal(rootPackedResult.relation, 'partial-cycle-opening-root-dynamic-subset-rootpack-v1');
assert.equal(rootPackedResult.public_inputs, 10);
assert.equal(rootPackedResult.proof_bytes, 10304);
assert.equal(rootPackedResult.proof_sha256, 'ce7251ac3be552eab99060788a612e26ecbd0e79c04efb9b227e6211f936fa41');
assert.equal(rootPackedResult.verification_key_sha256, 'd3f20ba455dc8e576953b0a3f077c4167812071cb3f4b740787ea5547d37416c');
assert.deepEqual(rootPackedResult.circuit_sizes, [964105, 1048576]);
assert.equal(rootPackedInputs.length, 10);
assert.match(rootPackedSource.toString('utf8'), /expected_policy_root_hi: pub u128/);
assert.match(rootPackedSource.toString('utf8'), /assert\(root_limb\(computed_opening_root, 16\) == expected_opening_root_lo\)/);
const rootFromPackedLimbs = (hi: string, lo: string) => `${BigInt(hi).toString(16).padStart(32, '0')}${BigInt(lo).toString(16).padStart(32, '0')}`;
const rootPackedRoots = [0, 2, 4, 6].map((offset) => rootFromPackedLimbs(rootPackedInputs[offset]!, rootPackedInputs[offset + 1]!));
assert.deepEqual(encodePackedInventoryResearchPublicStatement({
  policyRoot: rootPackedRoots[0]!, inventoryRoot: rootPackedRoots[1]!, acceptedRoot: rootPackedRoots[2]!,
  openingAttestationRoot: rootPackedRoots[3]!, transferHigh: Number(BigInt(rootPackedInputs[8]!)), transferLow: Number(BigInt(rootPackedInputs[9]!)),
}), rootPackedInputs);
assert.deepEqual(rootPackedInputs.slice(8).map((value) => Number(BigInt(value))), [1, 3]);
requireExpectedInventoryPublicInputs(rootPackedInputs, [...rootPackedInputs]);
assert.throws(() => requirePinnedInventoryResearchCircuit(rootPackedSource, rootPackedKey, { ...rootPackedResult, source_sha256: '0'.repeat(64) }), /pinned inventory research circuit/);

const liveTestnetSource = readFileSync(`${dir}/generated-partial-cycle-opening-root-mixed-testnet-context-v1.nr`);
const liveTestnetFixture = `${dir}/fixtures-partial-cycle-opening-root-mixed-testnet-context-v1-572011a5158c`;
const liveTestnetKey = readFileSync(`${liveTestnetFixture}/verification-key.bin`);
const liveTestnetResult = JSON.parse(readFileSync(`${liveTestnetFixture}/result.json`, 'utf8'));
const liveTestnetInputs = JSON.parse(readFileSync(`${liveTestnetFixture}/public-inputs.json`, 'utf8')) as string[];
const liveTestnetContext = JSON.parse(readFileSync(`${liveTestnetFixture}/context.json`, 'utf8'));
requirePinnedInventoryResearchCircuit(liveTestnetSource, liveTestnetKey, liveTestnetResult);
assert.equal(liveTestnetResult.relation, 'partial-cycle-opening-root-mixed-testnet-context-v1');
assert.equal(liveTestnetResult.fixture_round_id, '572011a5158c398196f2177d80b0721620ab342a799738a563b3a51000a6a454');
assert.equal(liveTestnetResult.proof_sha256, 'c3af126e116fec5b38adcc551a4c8311667b1650ede7812f1f17e18b22faef34');
assert.equal(liveTestnetResult.verification_key_sha256, '32c998c002e65d9c68f488c4ef7619b350209b296427c1fe5de438da936acc47');
assert.equal(liveTestnetResult.proof_bytes, 10304);
assert.deepEqual(liveTestnetResult.circuit_sizes, [605193, 1048576]);
assert.equal(liveTestnetResult.proof_generation_ms, 81058);
assert.equal(liveTestnetResult.verification_ms, 19423);
assert.equal(liveTestnetResult.peak_process_rss_bytes, 1463881728);
assert.equal(liveTestnetInputs.length, 130);
assert.deepEqual(liveTestnetInputs.slice(128).map((value) => Number(BigInt(value))), [2, 1]);
assert.equal(liveTestnetContext.round_id, liveTestnetResult.fixture_round_id);
assert.equal(liveTestnetContext.format, 'clearing-confidential/inventory-proof-context/1');
assert.equal(liveTestnetContext.participant_public_keys.length, 3);
assert.equal(liveTestnetContext.obligation_ids.length, 4);
assert.equal(liveTestnetContext.ciphertext_hashes.length, 4);
assert.equal('policy_salts' in liveTestnetContext, false);
assert.equal('obligation_salts' in liveTestnetContext, false);
assert.match(liveTestnetSource.toString('utf8'), /record_count: u8, partial_allowed: \[bool; 4\]/);
assert.match(liveTestnetSource.toString('utf8'), /expected_opening_root: pub \[u8; 32\]/);
assert.throws(() => requirePinnedInventoryResearchCircuit(liveTestnetSource, liveTestnetKey, { ...liveTestnetResult, source_sha256: '0'.repeat(64) }), /pinned inventory research circuit/);

const tieSource = readFileSync(`${dir}/generated-partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1.nr`);
const tieFixture = `${dir}/fixtures-partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1`;
const tieKey = readFileSync(`${tieFixture}/verification-key.bin`);
const tieResult = JSON.parse(readFileSync(`${tieFixture}/result.json`, 'utf8'));
const tieInputs = JSON.parse(readFileSync(`${tieFixture}/public-inputs.json`, 'utf8')) as string[];
requirePinnedInventoryResearchCircuit(tieSource, tieKey, tieResult);
assert.equal(tieResult.relation, 'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1');
assert.equal(tieResult.source_sha256, '480dce130add265964abc12985f1f55197cf600ac98ff6c95c76c382e8002158');
assert.equal(tieResult.proof_sha256, '30b2f32c29a40a497414429ad955e0fe1bb586977421dc42376821c98c15091b');
assert.equal(tieResult.verification_key_sha256, '2ddc2a182686cecfa2c51f878939a04478896aed6b77f9ad13df42c3a8f72d23');
assert.deepEqual(tieResult.circuit_sizes, [971991, 1048576]);
assert.equal(tieResult.proof_generation_ms, 107840);
assert.equal(tieResult.verification_ms, 25630);
assert.equal(tieResult.peak_process_rss_bytes, 2520596480);
assert.equal(tieInputs.length, 10);
assert.deepEqual(tieInputs.slice(8).map((value) => Number(BigInt(value))), [1, 0]);
assert.match(tieSource.toString('utf8'), /fn canonical_tie_score/);
assert.match(tieSource.toString('utf8'), /obligation_id_less\(record_ids\[i\], record_ids\[j\]\)/);
assert.equal(tieResult.checks.includes('fixed objective-equal case matches inherited optimizer’s observed greatest-ID-first discharge preference'), true);
assert.equal(tieResult.limitations.includes('the private record ID is included in each obligation commitment preimage'), true);
assert.throws(() => requirePinnedInventoryResearchCircuit(tieSource, tieKey, { ...tieResult, source_sha256: '0'.repeat(64) }), /pinned inventory research circuit/);

const dualSource = readFileSync(`${dir}/generated-partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1.nr`);
const dualFixture = `${dir}/fixtures-partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1`;
const dualKey = readFileSync(`${dualFixture}/verification-key.bin`);
const dualResult = JSON.parse(readFileSync(`${dualFixture}/result.json`, 'utf8'));
const dualInputs = JSON.parse(readFileSync(`${dualFixture}/public-inputs.json`, 'utf8')) as string[];
requirePinnedInventoryResearchCircuit(dualSource, dualKey, dualResult);
assert.equal(dualResult.relation, 'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1');
assert.equal(dualResult.source_sha256, 'bdbdf3cb6b36c5f08ff44700155457b19492b116049ee3cba2bb8a7e38727835');
assert.equal(dualResult.verification_key_sha256, '47165d8c6ed9cc3b5978f04e9de8f9a066ba9e2a3d087c8ebffb091137465dc0');
assert.deepEqual(dualResult.circuit_sizes, [956934, 1048576]);
assert.equal(dualResult.proof_bytes, 10304);
assert.equal(dualResult.public_inputs, 10);
assert.match(dualResult.proof_sha256, /^[0-9a-f]{64}$/);
for (const measurement of [dualResult.proof_generation_ms, dualResult.verification_ms, dualResult.peak_process_rss_bytes]) {
  assert.equal(Number.isSafeInteger(measurement), true);
  assert.ok(measurement > 0);
}
assert.equal(dualInputs.length, 10);
assert.match(dualSource.toString('utf8'), /fn assert_residual_arc/);
assert.match(dualSource.toString('utf8'), /potential: \[u32; 4\]/);
assert.deepEqual(dualResult.optimality_certificate.objective_scalarization, {
  weighted_scale: 648125, total_scale: 38125, cash_scale: 625, tie_base: 5, tie_max: 624,
});
assert.deepEqual(dualResult.optimality_certificate.validated_accepted_masks, [3, 9, 10, 15]);
assert.deepEqual(Object.keys(dualResult.public_output).sort(), ['transfers']);
assert.deepEqual(dualResult.public_disclosure.private_omitted, [
  'weighted discharge', 'total discharge', 'cash moved', 'per-obligation amount and discharge',
  'residual liabilities', 'participant policy openings',
]);
assert.equal(dualResult.checks.includes('bounded primal feasibility and residual-arc dual certificate'), true);
assert.equal(dualResult.limitations.includes('synthetic witness seen by local prover'), true);
assert.throws(() => requirePinnedInventoryResearchCircuit(dualSource, dualKey, { ...dualResult, source_sha256: '0'.repeat(64) }), /pinned inventory research circuit/);

const archivedTieSource = readFileSync(`${dir}/generated-partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1-pre-id-binding.nr`);
const archivedTieResult = JSON.parse(readFileSync(`${dir}/fixtures-partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1-pre-id-binding/result.json`, 'utf8'));
assert.equal(createHash('sha256').update(archivedTieSource).digest('hex'), '7d85c8a4020a63cc26b8984ec1ac95fa94962742ae59f321b5800f134e005a28');
assert.equal(archivedTieResult.proof_sha256, 'c96b87ae2b738c6b9e542a1cdbed5ee21eaebdab475e56a47b986f1b90578868');
assert.doesNotMatch(archivedTieSource.toString('utf8'), /ascii_hex\(record_id_0/);
