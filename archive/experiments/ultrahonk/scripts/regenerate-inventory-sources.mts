#!/usr/bin/env -S pnpm exec tsx
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const cli = path.join(root, 'node_modules/tsx/dist/cli.mjs');
const generator = path.join(root, 'experiments/ultrahonk/scripts/inventory-link.mts');
const write = process.argv.includes('--write');
const allowed = new Set(['--write']);
if (process.argv.slice(2).some((arg) => !allowed.has(arg))) throw new Error('Use no arguments to check sources, or --write to regenerate them');

const relations: Array<{ relation: string; env?: Record<string, string> }> = [
  { relation: 'indivisible-star-v1' },
  { relation: 'partial-star-v1' },
  { relation: 'partial-star-policy-v2' },
  { relation: 'partial-cycle-v1' },
  { relation: 'partial-cycle-unique-v2' },
  { relation: 'partial-cycle-four-unique-v1' },
  { relation: 'partial-cycle-dynamic-count-v1', env: { CC_INVENTORY_DYNAMIC_COUNT: '4' } },
  { relation: 'partial-cycle-private-ids-v1', env: { CC_INVENTORY_DYNAMIC_COUNT: '4', CC_INVENTORY_DYNAMIC_ID_SEED: '7' } },
  { relation: 'partial-cycle-private-records-v1', env: { CC_INVENTORY_DYNAMIC_COUNT: '4', CC_INVENTORY_DYNAMIC_ID_SEED: '7', CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED: '7' } },
  { relation: 'partial-cycle-opening-root-v1', env: { CC_INVENTORY_DYNAMIC_ID_SEED: '7', CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED: '7' } },
  { relation: 'partial-cycle-opening-root-count2-v1', env: { CC_INVENTORY_DYNAMIC_ID_SEED: '7', CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED: '7' } },
  { relation: 'partial-cycle-opening-root-dynamic-count-v1', env: { CC_INVENTORY_DYNAMIC_COUNT: '4', CC_INVENTORY_DYNAMIC_ID_SEED: '7', CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED: '7' } },
  { relation: 'partial-cycle-opening-root-indivisible-dynamic-count-v1', env: { CC_INVENTORY_DYNAMIC_COUNT: '4', CC_INVENTORY_DYNAMIC_ID_SEED: '7', CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED: '7' } },
  { relation: 'partial-cycle-opening-root-mixed-dynamic-count-v1', env: { CC_INVENTORY_DYNAMIC_COUNT: '4', CC_INVENTORY_DYNAMIC_ID_SEED: '7', CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED: '7' } },
  { relation: 'partial-cycle-opening-root-accepted-subset-v1' },
  { relation: 'partial-cycle-opening-root-dynamic-subset-v1', env: { CC_INVENTORY_ACCEPTED_MASK: '3' } },
  { relation: 'partial-cycle-opening-root-dynamic-subset-rootpack-v1', env: { CC_INVENTORY_ACCEPTED_MASK: '3' } },
  { relation: 'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1', env: { CC_INVENTORY_ACCEPTED_MASK: '9', CC_INVENTORY_DYNAMIC_ID_SEED: '7' } },
  { relation: 'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1', env: { CC_INVENTORY_ACCEPTED_MASK: '9', CC_INVENTORY_TEST_SEED: '11' } },
];

const outputs: Array<{ relation: string; source_file: string; source_sha256: string }> = [];
for (const entry of relations) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('CC_INVENTORY_')) delete env[key];
  Object.assign(env, { CC_INVENTORY_RELATION: entry.relation, ...entry.env });
  const args = [cli, generator, '--check-source-only', ...(write ? ['--write-source'] : [])];
  const result = spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`Could not ${write ? 'regenerate' : 'verify'} ${entry.relation} (exit=${result.status}):\n${result.stderr || result.stdout}`);
  }
  const row = JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1) ?? '{}') as {
    status?: string; relation?: string; source_file?: string; source_sha256?: string;
  };
  assert.equal(row.status, 'generated_source_matches');
  assert.equal(row.relation, entry.relation);
  assert.match(row.source_file ?? '', /^experiments\/ultrahonk\/inventory-link\/generated(?:-.*)?\.nr$/);
  assert.match(row.source_sha256 ?? '', /^[0-9a-f]{64}$/);
  outputs.push({ relation: row.relation!, source_file: row.source_file!, source_sha256: row.source_sha256! });
}

console.log(JSON.stringify({
  status: write ? 'generated_sources_refreshed' : 'all_generated_sources_match',
  source_count: outputs.length,
  context_specific_live_source_excluded: 'partial-cycle-opening-root-mixed-testnet-context-v1',
  sources: outputs,
  next_step: write ? 'Review git diff for generated .nr sources, then regenerate all affected proof/key artifacts before committing.' : 'To intentionally refresh sources after reviewing a generator change, rerun with --write.',
}));
