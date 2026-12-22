#!/usr/bin/env -S pnpm exec tsx
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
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

const contextFixture = path.join(root, 'experiments/ultrahonk/inventory-link',
  'fixtures-partial-cycle-opening-root-mixed-testnet-context-v1-572011a5158c/context.json');
const originalContext = JSON.parse(readFileSync(contextFixture, 'utf8')) as Record<string, unknown>;
const secondRound = createHash('sha256').update('CCC context-specific circuit reproducibility test/round-2').digest('hex');
const secondContext = { ...originalContext, round_id: secondRound };
const temp = mkdtempSync(path.join(os.tmpdir(), 'ccc-source-repro-'));
const contextWorkDir = path.join(temp, 'work');
const firstContextPath = path.join(temp, 'round-1.context.json');
const secondContextPath = path.join(temp, 'round-2.context.json');
writeFileSync(firstContextPath, JSON.stringify(originalContext));
writeFileSync(secondContextPath, JSON.stringify(secondContext));
function checkContextCircuit(contextPath: string) {
  const result = spawnSync(process.execPath, [cli, generator, '--check-source-only'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...cleanEnv, CC_INVENTORY_WORK_DIR: contextWorkDir,
      CC_INVENTORY_RELATION: 'partial-cycle-opening-root-mixed-testnet-context-v1',
      CC_INVENTORY_CONTEXT_FILE: contextPath },
  });
  if (result.status !== 0) throw new Error(`Testnet-context source check failed:\n${result.stderr || result.stdout}`);
  const row = JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1) ?? '{}') as {
    status?: string; source_file?: string; source_sha256?: string;
  };
  assert.equal(row.status, 'generated_source_matches');
  assert.match(row.source_sha256 ?? '', /^[0-9a-f]{64}$/);
  assert.ok(row.source_file);
  return row;
}
try {
  const first = checkContextCircuit(firstContextPath);
  const firstAgain = checkContextCircuit(firstContextPath);
  const second = checkContextCircuit(secondContextPath);
  const secondAgain = checkContextCircuit(secondContextPath);
  assert.equal(first.source_file, firstAgain.source_file, 'Repeated context must reuse the same source path');
  assert.equal(first.source_sha256, firstAgain.source_sha256, 'Repeated context must reproduce identical source');
  assert.equal(second.source_file, secondAgain.source_file, 'Second context must reuse its own source path');
  assert.equal(second.source_sha256, secondAgain.source_sha256, 'Second context must reproduce identical source');
  assert.notEqual(first.source_file, second.source_file, 'Different rounds must not collide on one generated-source path');
  assert.notEqual(first.source_sha256, second.source_sha256, 'Round-bound context must alter the generated circuit');
} finally {
  rmSync(temp, { recursive: true, force: true });
}

console.log(JSON.stringify({
  status: 'source_reproducibility_passed',
  variants: variants.length,
  circuit_sources: [...hashes.entries()].map(([key, value]) => ({ key, sha256: value.hash, witness_variants: value.labels })),
  testnet_context_circuits: 2,
  checked: 'committed static-source equality, witness-only invariance, and deterministic noncolliding round-specific Testnet circuit generation',
}));
