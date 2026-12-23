import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { computeConfidentialInventoryRoots, computeConfidentialPolicyRoot, type ConfidentialSealedInventory } from '../../../packages/stellar/src/confidential-round';
import { encodeInventoryResearchPublicStatement, requireExpectedInventoryPublicInputs } from './inventory-verifier-policy.mts';
import { expectedInputsFromInventoryResearchSnapshot, INVENTORY_RESEARCH_CONTEXT as c } from './inventory-state.mts';

const b = (hex: string) => Buffer.from(hex, 'hex');
const digest = (s: string) => createHash('sha256').update(s).digest();
const participants = c.participantAddresses.map((address, i) => ({ address, version: 1, commitment: digest(`synthetic policy ${i}`) }));
const records = c.recordIds.map((id, i) => ({
  id: b(id), debtor: c.participantAddresses[0]!, creditor: c.participantAddresses[i + 1]!,
  commitment: digest(`synthetic obligation ${i}`), ciphertext_hash: b(c.ciphertextHashes[i]!), version: 2, state: 1,
}));
const policyRoot = computeConfidentialPolicyRoot({ contractId: c.contractId, networkPassphrase: c.network, roundId: c.roundId, participants });
const roots = computeConfidentialInventoryRoots({ contractId: c.contractId, networkPassphrase: c.network, roundId: c.roundId, policyRoot, expiresLedger: c.expiresLedger, records });
const inventory: ConfidentialSealedInventory = {
  round: { id: b(c.roundId), state: 'Sealed', participants, policy_root: b(policyRoot), expires_ledger: c.expiresLedger,
    inventory_root: b(roots.inventoryRoot), accepted_root: b(roots.acceptedRoot), declared_count: 2, accepted_count: 2 },
  records, computed_accepted_count: 2,
  preview: { inventory_root: b(roots.inventoryRoot), accepted_root: b(roots.acceptedRoot), declared_count: 2, accepted_count: 2, unresolved_count: 0 },
};
const args = { network: c.network, contractId: c.contractId, currentLedger: c.expiresLedger - 1, inventory, transferHigh: 123, transferLow: 0 };
const actual = expectedInputsFromInventoryResearchSnapshot(args);
assert.deepEqual(actual, encodeInventoryResearchPublicStatement({ policyRoot, ...roots, transferHigh: 123, transferLow: 0 }));
for (const changes of [
  { network: 'another network' }, { contractId: 'another contract' }, { currentLedger: c.expiresLedger + 1 },
  { currentLedger: 0 },
]) assert.throws(() => expectedInputsFromInventoryResearchSnapshot({ ...args, ...changes }));
for (const mutate of [
  (v: ConfidentialSealedInventory) => { v.round.state = 'Cancelled'; },
  (v: ConfidentialSealedInventory) => { v.round.id[0] = v.round.id[0]! ^ 1; },
  (v: ConfidentialSealedInventory) => { v.round.participants[0]!.version = 2; },
  (v: ConfidentialSealedInventory) => { v.records.pop(); },
  (v: ConfidentialSealedInventory) => { v.records[0]!.state = 'Rejected'; },
  (v: ConfidentialSealedInventory) => { v.records[0]!.ciphertext_hash[0] = v.records[0]!.ciphertext_hash[0]! ^ 1; },
  (v: ConfidentialSealedInventory) => { v.records[0]!.commitment[0] = v.records[0]!.commitment[0]! ^ 1; },
  (v: ConfidentialSealedInventory) => { v.preview.inventory_root[0] = v.preview.inventory_root[0]! ^ 1; },
]) {
  const changed = structuredClone(inventory); mutate(changed);
  assert.throws(() => expectedInputsFromInventoryResearchSnapshot({ ...args, inventory: changed }));
}
const changedOutput = expectedInputsFromInventoryResearchSnapshot({ ...args, transferHigh: 124 });
assert.throws(() => requireExpectedInventoryPublicInputs(actual, changedOutput), /differs from the supplied expectation/);
// Even a self-consistent alternate snapshot must not be accepted as this proof's statement.
const alternate = structuredClone(inventory);
alternate.records[0]!.commitment[0] = alternate.records[0]!.commitment[0]! ^ 1;
const alternateRoots = computeConfidentialInventoryRoots({ contractId: c.contractId, networkPassphrase: c.network,
  roundId: c.roundId, policyRoot, expiresLedger: c.expiresLedger, records: alternate.records });
alternate.round.inventory_root = b(alternateRoots.inventoryRoot);
alternate.round.accepted_root = b(alternateRoots.acceptedRoot);
alternate.preview.inventory_root = b(alternateRoots.inventoryRoot);
alternate.preview.accepted_root = b(alternateRoots.acceptedRoot);
const alternateInputs = expectedInputsFromInventoryResearchSnapshot({ ...args, inventory: alternate });
assert.throws(() => requireExpectedInventoryPublicInputs(actual, alternateInputs), /differs from the supplied expectation/);
console.log('Local sealed-snapshot preflight checks passed; snapshot source and participant authorization remain unverified.');
