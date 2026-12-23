import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { transformInventoryBoundOutputV2Source } from './inventory-root-v2-transform.mts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const source = readFileSync(path.join(root,
  'experiments/ultrahonk/inventory-link/generated-partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1.nr'), 'utf8');
const transformed = transformInventoryBoundOutputV2Source(source);
assert.match(transformed, /expected_inventory_root_hi: pub u128/);
assert.doesNotMatch(transformed, /expected_policy_root/);
assert.ok(transformed.includes([...Buffer.from('CC-ROUND-ACCEPTED-SET-V2-BOUNDED4', 'ascii')].join(',')));
assert.ok(transformed.includes([...Buffer.from('CC-OPENING-ATTESTATION-ROOT-V2-BOUNDED4', 'ascii')].join(',')));
assert.match(transformed, /accepted_count_v2/);
assert.match(transformed, /opening_attestation_digests\[i\]\[j\]/);
assert.match(transformed, /assert\(opening_attestation_digests\[i\]\[j\] == 0\)/);
assert.match(transformed, /assert\(root_limb\(accepted_root_v2_hash, 0\) == expected_accepted_root_hi\)/);
assert.match(transformed, /assert\(root_limb\(opening_root_v2_hash, 16\) == expected_opening_root_lo\)/);
assert.match(transformed, /let mut accepted_root_v2_input: \[u8; 213\]/,
  'accepted-root preimage must match domain, context, both roots, expiry and exactly two u32 counts');
assert.match(transformed, /let mut opening_root_v2_input: \[u8; 379\]/,
  'opening-root preimage must include exactly two u32 counts before four digest slots');
assert.doesNotMatch(transformed, /accepted_root_(?:[0-9]+)_hash|opening_root_(?:[0-9]+)_hash|computed_accepted_root_matches_/);
assert.equal((transformed.match(/fixed_sha256\(accepted_root_v2_input\)/g) ?? []).length, 1);
assert.equal((transformed.match(/fixed_sha256\(opening_root_v2_input\)/g) ?? []).length, 1);
console.log(JSON.stringify({
  status: 'bounded_v2_root_transform_passed',
  v1_subset_root_hashes_removed: 32,
  v2_root_hashes_added: 2,
  source_bytes: Buffer.byteLength(source),
  transformed_bytes: Buffer.byteLength(transformed),
  accepted_preimage_bytes: 213,
  opening_preimage_bytes: 379,
  proof_generated: false,
}));
