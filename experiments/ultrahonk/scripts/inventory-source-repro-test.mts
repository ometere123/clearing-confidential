#!/usr/bin/env -S pnpm exec tsx
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const cli = path.join(root, 'node_modules/tsx/dist/cli.mjs');
const generator = path.join(root, 'experiments/ultrahonk/scripts/inventory-link.mts');
const workDir = path.join(root, '..', '.cc-proof-source-repro');
const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
for (const key of Object.keys(cleanEnv)) {
  if (key.startsWith('CC_INVENTORY_')) delete cleanEnv[key];
}

const variants: Array<{ label: string; env: Record<string, string> }> = [
  { label: 'dynamic-count-2', env: { CC_INVENTORY_RELATION: 'partial-cycle-dynamic-count-v1', CC_INVENTORY_DYNAMIC_COUNT: '2', CC_INVENTORY_TEST_SEED: '0' } },
  { label: 'dynamic-count-4-varied', env: { CC_INVENTORY_RELATION: 'partial-cycle-dynamic-count-v1', CC_INVENTORY_DYNAMIC_COUNT: '4', CC_INVENTORY_VARY_DYNAMIC_AMOUNTS: '1', CC_INVENTORY_TEST_SEED: '7' } },
  { label: 'opening-count-2', env: { CC_INVENTORY_RELATION: 'partial-cycle-opening-root-dynamic-count-v1', CC_INVENTORY_DYNAMIC_ID_SEED: '7', CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED: '7', CC_INVENTORY_DYNAMIC_COUNT: '2', CC_INVENTORY_TEST_SEED: '0' } },
  { label: 'opening-count-4-varied', env: { CC_INVENTORY_RELATION: 'partial-cycle-opening-root-dynamic-count-v1', CC_INVENTORY_DYNAMIC_ID_SEED: '15', CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED: '2', CC_INVENTORY_DYNAMIC_COUNT: '4', CC_INVENTORY_VARY_FOUR_CYCLE_POLICIES: '1', CC_INVENTORY_VARY_DYNAMIC_AMOUNTS: '1', CC_INVENTORY_TEST_SEED: '15' } },
  { label: 'rootpack-mask-3', env: { CC_INVENTORY_RELATION: 'partial-cycle-opening-root-dynamic-subset-rootpack-v1', CC_INVENTORY_ACCEPTED_MASK: '3', CC_INVENTORY_TEST_SEED: '11' } },
  { label: 'rootpack-mask-15', env: { CC_INVENTORY_RELATION: 'partial-cycle-opening-root-dynamic-subset-rootpack-v1', CC_INVENTORY_ACCEPTED_MASK: '15', CC_INVENTORY_TEST_SEED: '15' } },
  { label: 'rootpack-tie-id-seed-1', env: { CC_INVENTORY_RELATION: 'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1', CC_INVENTORY_ACCEPTED_MASK: '9', CC_INVENTORY_DYNAMIC_ID_SEED: '1', CC_INVENTORY_TEST_SEED: '11' } },
  { label: 'rootpack-tie-id-seed-15', env: { CC_INVENTORY_RELATION: 'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1', CC_INVENTORY_ACCEPTED_MASK: '9', CC_INVENTORY_DYNAMIC_ID_SEED: '15', CC_INVENTORY_TEST_SEED: '15' } },
  { label: 'rootpack-tie-mask-10', env: { CC_INVENTORY_RELATION: 'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1', CC_INVENTORY_ACCEPTED_MASK: '10', CC_INVENTORY_DYNAMIC_ID_SEED: '7', CC_INVENTORY_TEST_SEED: '0' } },
  { label: 'rootpack-dual-mask-3', env: { CC_INVENTORY_RELATION: 'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1', CC_INVENTORY_ACCEPTED_MASK: '3', CC_INVENTORY_TEST_SEED: '11' } },
  { label: 'rootpack-dual-mask-9', env: { CC_INVENTORY_RELATION: 'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1', CC_INVENTORY_ACCEPTED_MASK: '9', CC_INVENTORY_TEST_SEED: '11' } },
  { label: 'rootpack-dual-mask-10', env: { CC_INVENTORY_RELATION: 'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1', CC_INVENTORY_ACCEPTED_MASK: '10', CC_INVENTORY_TEST_SEED: '0' } },
  { label: 'rootpack-dual-mask-15', env: { CC_INVENTORY_RELATION: 'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1', CC_INVENTORY_ACCEPTED_MASK: '15', CC_INVENTORY_TEST_SEED: '15' } },
];

const hashes = new Map<string, { relation: string; hash: string; labels: string[] }>();
for (const variant of variants) {
  const result = spawnSync(process.execPath, [cli, generator, '--check-source-only'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...cleanEnv, CC_INVENTORY_WORK_DIR: workDir, ...variant.env },
  });
  if (result.status !== 0) {
    throw new Error(`Generated-source check failed for ${variant.label} (exit=${result.status}):\n${result.stderr || result.stdout}`);
  }
  const lines = result.stdout.trim().split(/\r?\n/);
  const row = JSON.parse(lines.at(-1) ?? '{}') as { status?: string; relation?: string; source_sha256?: string; source_file?: string };
  assert.equal(row.status, 'generated_source_matches', `${variant.label} must match its committed source`);
  assert.equal(typeof row.relation, 'string');
  assert.match(row.source_sha256 ?? '', /^[0-9a-f]{64}$/);
  const key = `${row.relation}/${row.source_file}`;
  const prior = hashes.get(key);
  if (prior) {
    assert.equal(row.source_sha256, prior.hash, `Witness-only environment variation changed generated source for ${key}: ${[...prior.labels, variant.label].join(', ')}`);
    prior.labels.push(variant.label);
  } else {
    hashes.set(key, { relation: row.relation!, hash: row.source_sha256!, labels: [variant.label] });
  }
}

console.log(JSON.stringify({
  status: 'source_reproducibility_passed',
  variants: variants.length,
  circuit_sources: [...hashes.entries()].map(([key, value]) => ({ key, sha256: value.hash, witness_variants: value.labels })),
  checked: 'committed-source equality plus witness-only seed/count/mask/ID/ciphertext invariance',
}));
