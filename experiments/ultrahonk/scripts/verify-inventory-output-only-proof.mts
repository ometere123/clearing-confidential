#!/usr/bin/env -S pnpm exec tsx
/** Witness-free verifier for the bounded four-field inventory/output proof. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Barretenberg, BackendType, UltraHonkBackend, UltraHonkVerifierBackend } from '@aztec/bb.js';
import { pinnedCrsDirectory, verifyExistingCrsEntries, verifyPinnedCrsDirectory } from './crs-integrity.mjs';
import { CRS_PROXY_RESPONSE_LIMIT_BYTES, installProxyAwareFetch } from '../../../packages/cli/src/proxy-fetch';
import { compile_program, createFileManager } from '@noir-lang/noir_wasm';
import { transformInventoryOutputOnlySource } from './inventory-output-only-transform.mts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const fixtureName = process.env.CC_INVENTORY_OUTPUT_FIXTURE
  ?? 'fixtures-inventory-output-only-testnet-v1-ce1cf53bf603';
if (!/^fixtures-inventory-output-only-testnet-v1-[0-9a-f]{12}$/.test(fixtureName)) throw new Error('Invalid output-only fixture name');
const fixtureDir = path.join(root, 'experiments/ultrahonk/inventory-link', fixtureName);
const context = JSON.parse(readFileSync(path.join(fixtureDir, 'context.json'), 'utf8')) as Record<string, unknown>;
const source = readFileSync(path.join(fixtureDir, 'circuit.nr'));
const proof = readFileSync(path.join(fixtureDir, 'proof.bin'));
const verificationKey = readFileSync(path.join(fixtureDir, 'verification-key.bin'));
const publicInputs = JSON.parse(readFileSync(path.join(fixtureDir, 'public-inputs.json'), 'utf8')) as string[];
const result = JSON.parse(readFileSync(path.join(fixtureDir, 'result.json'), 'utf8')) as Record<string, any>;
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
assert.equal(result.schema_version, 'cc-inventory-output-only-ultrahonk-v1');
assert.equal(result.status, 'experimental_bounded_relation_verified_locally');
assert.equal(result.source_sha256, sha256(source));
assert.equal(result.proof_sha256, sha256(proof));
assert.equal(result.verification_key_sha256, sha256(verificationKey));
assert.equal(publicInputs.length, 4);

const workRoot = path.resolve(process.env.CC_INVENTORY_WORK_DIR ?? path.resolve(root, '..', '.cc-proof-work'));
const sourceCheckEnv = { ...process.env,
  CC_INVENTORY_RELATION: 'partial-cycle-opening-root-mixed-testnet-context-v1',
  CC_INVENTORY_CONTEXT_FILE: path.join(fixtureDir, 'context.json'),
  CC_INVENTORY_WORK_DIR: workRoot,
};
delete sourceCheckEnv.CC_INVENTORY_PRIVATE_WITNESS_FILE;
delete sourceCheckEnv.CC_INVENTORY_EXPORT_PRIVATE_INPUT_FILE;
const regenerated = JSON.parse(execFileSync('pnpm', ['exec', 'tsx', 'experiments/ultrahonk/scripts/inventory-link.mts', '--check-source-only'], {
  cwd: root,
  env: sourceCheckEnv,
  encoding: 'utf8',
}).trim().split('\n').at(-1)!) as { status: string; source_file: string; source_sha256: string };
assert.equal(regenerated.status, 'generated_source_matches');
assert.equal(regenerated.source_sha256, result.base_source_sha256);
const derivedSource = Buffer.from(transformInventoryOutputOnlySource(readFileSync(path.resolve(root, regenerated.source_file), 'utf8')));
assert.deepEqual(derivedSource, source, 'fixture must reproduce from the pinned base relation and public context');

mkdirSync(workRoot, { recursive: true, mode: 0o700 });
const project = mkdtempSync(path.join(workRoot, 'verify-inventory-output-only-'));
mkdirSync(path.join(project, 'src'), { recursive: true, mode: 0o700 });
writeFileSync(path.join(project, 'Nargo.toml'), '[package]\nname = "cc_inventory_output_only_verify_v1"\ntype = "bin"\nauthors = ["Clearing Confidential"]\n', { flag: 'wx', mode: 0o600 });
writeFileSync(path.join(project, 'src/main.nr'), source, { flag: 'wx', mode: 0o600 });
const { program } = await compile_program(createFileManager(project), project, () => {});
const crsCacheRoot = process.env.CC_ULTRAHONK_CRS_DIR ?? path.join(workRoot, 'crs');
const crsPath = pinnedCrsDirectory(crsCacheRoot, 'bb-srs-1048576-v1');
verifyExistingCrsEntries(crsPath, 'bb-srs-1048576-v1');
installProxyAwareFetch({ maxResponseBytes: CRS_PROXY_RESPONSE_LIMIT_BYTES });
const api = await Barretenberg.new({ backend: BackendType.Wasm, threads: 1, crsPath, srsSize: 2 ** 20 });
try {
  verifyPinnedCrsDirectory(crsPath, 'bb-srs-1048576-v1');
  const backend = new UltraHonkBackend(program.bytecode, api);
  const derivedKey = await backend.getVerificationKey({ verifierTarget: 'evm' });
  assert.equal(Buffer.from(derivedKey).equals(verificationKey), true, 'verification key must derive from the regenerated relation');
  const verifier = new UltraHonkVerifierBackend(api);
  const verificationStarted = Date.now();
  const valid = await verifier.verifyProof({ proof, publicInputs, verificationKey }, { verifierTarget: 'evm' });
  const verificationMs = Date.now() - verificationStarted;
  assert.equal(valid, true);
  const altered = [...publicInputs];
  altered[0] = `0x${(BigInt(altered[0]!) ^ 1n).toString(16).padStart(64, '0')}`;
  assert.equal(await verifier.verifyProof({ proof, publicInputs: altered, verificationKey }, { verifierTarget: 'evm' }), false);
  for (const index of [2, 3]) {
    const changedOutput = [...publicInputs];
    changedOutput[index] = `0x${(BigInt(changedOutput[index]!) ^ 1n).toString(16).padStart(64, '0')}`;
    assert.equal(await verifier.verifyProof({ proof, publicInputs: changedOutput, verificationKey }, { verifierTarget: 'evm' }), false,
      `altered public transfer field ${index} must be rejected`);
  }
  const evidence = {
    status: 'offline_inventory_output_proof_verified',
    fixture: fixtureName,
    round_id: context.round_id,
    inventory_root: result.public_statement.inventory_root,
    public_transfers: [result.public_statement.transfer_high, result.public_statement.transfer_low],
    public_input_count: publicInputs.length,
    proof_sha256: result.proof_sha256,
    source_regenerated_from_public_context: true,
    verification_key_derived_from_source: true,
    witness_loaded: false,
    changed_inventory_root_rejected: true,
    changed_transfer_outputs_rejected: true,
    verification_ms: verificationMs,
    soroban_verification: false,
    authenticated_ledger_inclusion: false,
    settlement_submitted: false,
  };
  console.log(JSON.stringify(evidence));
} finally {
  await api.destroy();
  rmSync(project, { recursive: true, force: true });
}
