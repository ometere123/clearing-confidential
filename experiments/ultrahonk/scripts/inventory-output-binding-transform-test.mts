import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformInventoryBoundOutputSource } from './inventory-output-only-transform.mts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sourcePath = path.join(root, 'experiments/ultrahonk/inventory-link/generated-partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1.nr');
const source = readFileSync(sourcePath, 'utf8');
const transformed = transformInventoryBoundOutputSource(source);

assert.match(transformed, /expected_inventory_root_hi: pub u128, expected_inventory_root_lo: pub u128, expected_accepted_root_hi: pub u128, expected_accepted_root_lo: pub u128, expected_opening_root_hi: pub u128, expected_opening_root_lo: pub u128,\s*transfer_high: pub u16, transfer_low: pub u16/);
assert.doesNotMatch(transformed, /expected_policy_root/);
for (const rootName of ['inventory', 'accepted', 'opening']) {
  const computed = rootName === 'accepted' ? 'computed_accepted_root' : rootName === 'opening' ? 'computed_opening_root' : 'inventory_root_hash';
  assert.match(transformed, new RegExp(`assert\\(root_limb\\(${computed}, 0\\) == expected_${rootName}_root_hi\\);`));
  assert.match(transformed, new RegExp(`assert\\(root_limb\\(${computed}, 16\\) == expected_${rootName}_root_lo\\);`));
}
assert.throws(() => transformInventoryBoundOutputSource(source.replace('assert(root_limb(computed_opening_root, 16) == expected_opening_root_lo);', '')),
  /opening root must remain bound/);
assert.equal(transformInventoryBoundOutputSource(source), transformed, 'transform is deterministic');
console.log(JSON.stringify({ status: 'bound_output_transform_checked', public_roots: ['inventory', 'accepted', 'opening'], public_outputs: 2, policy_root_is_derived_from_inventory_preimage: true }));
