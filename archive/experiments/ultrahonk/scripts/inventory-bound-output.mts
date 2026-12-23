#!/usr/bin/env -S pnpm exec tsx
/**
 * Synthetic full-ZK proof candidate binding complete inventory, accepted and
 * opening-attestation roots to public transfer outputs. This is not a Soroban
 * verifier, authenticated live-state proof, operator-private prover or
 * settlement authorization.
 */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { Barretenberg, BackendType, UltraHonkBackend, UltraHonkVerifierBackend } from '@aztec/bb.js';
import { compile_program, createFileManager } from '@noir-lang/noir_wasm';
import { Noir } from '@noir-lang/noir_js';
import { pinnedCrsDirectory, verifyExistingCrsEntries, verifyPinnedCrsDirectory } from './crs-integrity.mjs';
import { CRS_PROXY_RESPONSE_LIMIT_BYTES, installProxyAwareFetch } from '../../../packages/cli/src/proxy-fetch';
import { transformInventoryBoundOutputSource } from './inventory-output-only-transform.mts';
import { transformInventoryBoundOutputV2Source } from './inventory-root-v2-transform.mts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sourceRelative = 'experiments/ultrahonk/inventory-link/generated-partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1.nr';
const rootV2 = process.argv.includes('--root-v2');
const fixtureName = process.env.CC_INVENTORY_BOUND_OUTPUT_FIXTURE
  ?? (rootV2 ? 'fixtures-inventory-bound-root-v2-seed11-mask9' : 'fixtures-inventory-bound-output-v2-seed11-mask9');
const fixtureMatch = rootV2
  ? /^fixtures-inventory-bound-root-v2-seed([0-9]+)-mask([1-9]|1[0-5])$/.exec(fixtureName)
  : /^fixtures-inventory-bound-output-v2-seed([0-9]+)-mask([1-9]|1[0-5])$/.exec(fixtureName);
if (!fixtureMatch) throw new Error('Invalid bound-output fixture name');
const testSeed = Number(fixtureMatch[1]);
const acceptedMask = Number(fixtureMatch[2]);
const fixtureDir = path.join(root, 'experiments/ultrahonk/inventory-link', fixtureName);
const verifyOnly = process.argv.includes('--verify');
if (!verifyOnly && existsSync(fixtureDir)) throw new Error('Refusing to replace an existing public proof fixture');
if (verifyOnly && !existsSync(fixtureDir)) throw new Error('Public proof fixture is missing');

const workRoot = path.resolve(process.env.CC_INVENTORY_WORK_DIR ?? path.resolve(root, '..', '.cc-proof-work'));
const relWork = path.relative(root, workRoot);
if (relWork === '' || (!relWork.startsWith('..') && !path.isAbsolute(relWork))) throw new Error('Private proof work must remain outside the repository');
mkdirSync(workRoot, { recursive: true, mode: 0o700 });
const sourceCheckEnv = { ...process.env,
  CC_INVENTORY_RELATION: 'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1',
  CC_INVENTORY_TEST_SEED: String(testSeed),
  CC_INVENTORY_ACCEPTED_MASK: String(acceptedMask),
  CC_INVENTORY_WORK_DIR: workRoot,
};
const sourceCheck = JSON.parse(execFileSync('pnpm', ['exec', 'tsx', 'experiments/ultrahonk/scripts/inventory-link.mts', '--check-source-only'], {
  cwd: root, env: sourceCheckEnv, encoding: 'utf8',
}).trim().split('\n').at(-1)!) as { status: string; source_file: string; source_sha256: string };
assert.equal(sourceCheck.status, 'generated_source_matches');
assert.equal(path.basename(sourceCheck.source_file), path.basename(sourceRelative));
const baseSource = readFileSync(path.resolve(root, sourceCheck.source_file), 'utf8');
const source = rootV2 ? transformInventoryBoundOutputV2Source(baseSource) : transformInventoryBoundOutputSource(baseSource);
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const sourceHash = hash(Buffer.from(source));

const privateInputPath = path.join(workRoot, `inventory-bound-output-${process.pid}-${randomUUID()}.private.json`);
const privateV2RootPath = path.join(workRoot, 'inventory-bound-output-root-v2-' + process.pid + '-' + randomUUID() + '.private.json');
let api: Barretenberg | undefined;
let project = '';
try {
  let values: Record<string, unknown>;
  let proof: { proof: Uint8Array; publicInputs: string[] };
  let verificationKey: Uint8Array;
  const projectRoot = mkdtempSync(path.join(workRoot, 'inventory-bound-output-project-'));
  project = projectRoot;
  mkdirSync(path.join(projectRoot, 'src'), { recursive: true, mode: 0o700 });
  writeFileSync(path.join(projectRoot, 'Nargo.toml'), '[package]\nname = "cc_inventory_bound_output_v2"\ntype = "bin"\nauthors = ["Clearing Confidential"]\n', { flag: 'wx', mode: 0o600 });
  writeFileSync(path.join(projectRoot, 'src/main.nr'), source, { flag: 'wx', mode: 0o600 });
  const compiled = await compile_program(createFileManager(projectRoot), projectRoot, () => {});
  const program = compiled.program;
  const crsCacheRoot = process.env.CC_ULTRAHONK_CRS_DIR ?? path.join(workRoot, 'crs');
  const crsPath = pinnedCrsDirectory(crsCacheRoot, 'bb-srs-1048576-v1');
  verifyExistingCrsEntries(crsPath, 'bb-srs-1048576-v1');
  installProxyAwareFetch({ maxResponseBytes: CRS_PROXY_RESPONSE_LIMIT_BYTES });
  api = await Barretenberg.new({ backend: BackendType.Wasm, threads: 1, crsPath, srsSize: 2 ** 20 });
  verifyPinnedCrsDirectory(crsPath, 'bb-srs-1048576-v1');
  const backend = new UltraHonkBackend(program.bytecode, api);
  if (verifyOnly) {
    const savedSource = readFileSync(path.join(fixtureDir, 'circuit.nr'));
    const savedProof = readFileSync(path.join(fixtureDir, 'proof.bin'));
    const savedVk = readFileSync(path.join(fixtureDir, 'verification-key.bin'));
    const savedInputs = JSON.parse(readFileSync(path.join(fixtureDir, 'public-inputs.json'), 'utf8')) as string[];
    const result = JSON.parse(readFileSync(path.join(fixtureDir, 'result.json'), 'utf8')) as Record<string, any>;
    assert.deepEqual(savedSource, Buffer.from(source), 'fixture circuit must regenerate from pinned relation source');
    assert.equal(result.source_sha256, sourceHash);
    assert.equal(result.proof_sha256, hash(savedProof));
    assert.equal(result.verification_key_sha256, hash(savedVk));
    assert.equal(savedInputs.length, 8);
    assert.equal(result.fixture_inputs.test_seed, testSeed);
    assert.equal(result.fixture_inputs.accepted_mask, acceptedMask);
    const rootAt = (index: number) => savedInputs.slice(index, index + 2)
      .map((value) => BigInt(value).toString(16).padStart(32, '0')).join('');
    assert.equal(result.public_statement.inventory_root, rootAt(0));
    assert.equal(result.public_statement.accepted_root, rootAt(2));
    assert.equal(result.public_statement.opening_attestation_root, rootAt(4));
    assert.equal(result.public_statement.transfer_high, Number(BigInt(savedInputs[6]!)));
    assert.equal(result.public_statement.transfer_low, Number(BigInt(savedInputs[7]!)));
    const derivedVk = await backend.getVerificationKey({ verifierTarget: 'evm' });
    assert.deepEqual(Buffer.from(derivedVk), savedVk, 'verification key must derive from regenerated circuit');
    const verifier = new UltraHonkVerifierBackend(api);
    const valid = await verifier.verifyProof({ proof: savedProof, publicInputs: savedInputs, verificationKey: savedVk }, { verifierTarget: 'evm' });
    assert.equal(valid, true);
    for (let index = 0; index < savedInputs.length; index++) {
      const changed = [...savedInputs];
      changed[index] = `0x${(BigInt(changed[index]!) ^ 1n).toString(16).padStart(64, '0')}`;
      assert.equal(await verifier.verifyProof({ proof: savedProof, publicInputs: changed, verificationKey: savedVk }, { verifierTarget: 'evm' }), false,
        `mutated public root/output field ${index} must be rejected`);
    }
    console.log(JSON.stringify({ status: 'offline_inventory_opening_accepted_output_proof_verified', fixture: fixtureName,
      public_input_count: savedInputs.length, public_root_count: 3, public_transfer_count: 2,
      witness_loaded: false, changed_inventory_accepted_opening_roots_rejected: true, changed_transfer_outputs_rejected: true,
      soroban_verification: false, authenticated_ledger_state: false, settlement_submitted: false }));
  } else {
    const exportEnv = { ...sourceCheckEnv, CC_INVENTORY_EXPORT_PRIVATE_INPUT_FILE: privateInputPath,
      ...(rootV2 ? { CC_INVENTORY_EXPORT_PRIVATE_V2_ROOT_FILE: privateV2RootPath } : {}) };
    execFileSync('pnpm', ['exec', 'tsx', 'experiments/ultrahonk/scripts/inventory-link.mts', '--export-witness-only'], {
    cwd: root, env: exportEnv, stdio: 'ignore',
    });
  const stats = await import('node:fs/promises').then((fs) => fs.stat(privateInputPath));
  if ((stats.mode & 0o777) !== 0o600) throw new Error('Synthetic private witness export is not owner-only');
  values = JSON.parse(readFileSync(privateInputPath, 'utf8')) as Record<string, unknown>;
  delete values.expected_policy_root_hi;
  delete values.expected_policy_root_lo;
  if (rootV2) {
    const rootStats = await import('node:fs/promises').then((fs) => fs.stat(privateV2RootPath));
    if ((rootStats.mode & 0o777) !== 0o600) throw new Error('Synthetic V2 root export is not owner-only');
    const rootsV2 = JSON.parse(readFileSync(privateV2RootPath, 'utf8')) as { acceptedRoot: string; attestationRoot: string };
    const packed = (hex: string) => {
      if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error('Malformed bounded V2 root export');
      return ['0x' + hex.slice(0, 32).padStart(64, '0'), '0x' + hex.slice(32).padStart(64, '0')];
    };
    [values.expected_accepted_root_hi, values.expected_accepted_root_lo] = packed(rootsV2.acceptedRoot);
    [values.expected_opening_root_hi, values.expected_opening_root_lo] = packed(rootsV2.attestationRoot);
  }
  const privateNoir = new Noir(program);
  const { witness } = await privateNoir.execute(values as Parameters<typeof privateNoir.execute>[0]);
  const publicNames = ['expected_inventory_root_hi', 'expected_inventory_root_lo', 'expected_accepted_root_hi', 'expected_accepted_root_lo',
    'expected_opening_root_hi', 'expected_opening_root_lo', 'transfer_high', 'transfer_low'];
  const publicInputs = publicNames.map((name) => {
    const value = values[name];
    if (typeof value !== 'string' && typeof value !== 'number') throw new TypeError(`Malformed public input ${name}`);
    return `0x${BigInt(value).toString(16).padStart(64, '0')}`;
  });
  const startedKey = Date.now();
  verificationKey = await backend.getVerificationKey({ verifierTarget: 'evm' });
  const verificationKeyMs = Date.now() - startedKey;
  const startedProof = Date.now();
  proof = await backend.generateProof(witness, { verifierTarget: 'evm' });
  const proofGenerationMs = Date.now() - startedProof;
  assert.deepEqual(proof.publicInputs, publicInputs);
  assert.equal(await backend.verifyProof(proof, { verifierTarget: 'evm' }), true);
  for (let index = 0; index < publicInputs.length; index++) {
    const changed = [...publicInputs];
    changed[index] = `0x${(BigInt(changed[index]!) ^ 1n).toString(16).padStart(64, '0')}`;
    assert.equal(await backend.verifyProof({ ...proof, publicInputs: changed }, { verifierTarget: 'evm' }), false,
      `mutated public root/output field ${index} must be rejected`);
  }
  mkdirSync(fixtureDir, { recursive: false });
  writeFileSync(path.join(fixtureDir, 'circuit.nr'), source);
  writeFileSync(path.join(fixtureDir, 'proof.bin'), proof.proof);
  writeFileSync(path.join(fixtureDir, 'public-inputs.json'), `${JSON.stringify(proof.publicInputs, null, 2)}\n`);
  writeFileSync(path.join(fixtureDir, 'verification-key.bin'), verificationKey);
  const rootHex = (name: string) => publicInputs.slice(publicNames.indexOf(`${name}_hi`), publicNames.indexOf(`${name}_hi`) + 2)
    .map((value) => BigInt(value).toString(16).padStart(32, '0')).join('');
  const result = {
    schema_version: rootV2 ? 'cc-inventory-accepted-opening-output-ultrahonk-root-v2' : 'cc-inventory-accepted-opening-output-ultrahonk-v2',
    status: 'synthetic_bounded_relation_proven_and_mutation_checked',
    relation: rootV2
      ? 'fixed three-participant four-record cycle; complete V1 inventory root plus V2 derived accepted-set and fixed-four-slot opening roots are bound to public transfers'
      : 'fixed three-participant four-record cycle; complete inventory, accepted-set and opening-attestation roots are proof-bound to two public transfer outputs',
    fixture_inputs: { test_seed: testSeed, accepted_mask: acceptedMask, participant_count: 3, declared_record_count: 4 },
    public_statement: { inventory_root: rootHex('expected_inventory_root'), accepted_root: rootHex('expected_accepted_root'),
      opening_attestation_root: rootHex('expected_opening_root'), transfer_high: Number(values.transfer_high), transfer_low: Number(values.transfer_low) },
    public_input_order: publicNames,
    public_inputs: proof.publicInputs.length,
    proof_bytes: proof.proof.length,
    proof_sha256: hash(proof.proof),
    verification_key_sha256: hash(verificationKey),
    source_sha256: sourceHash,
    base_source_sha256: sourceCheck.source_sha256,
    circuit_sizes: await api.acirGetCircuitSizes(gunzipSync(Buffer.from(program.bytecode, 'base64')), false, false),
    verification_key_ms: verificationKeyMs,
    proof_generation_ms: proofGenerationMs,
    peak_process_rss_bytes: process.resourceUsage().maxRSS * 1024,
    runs: 1,
    every_public_field_mutation_rejected: true,
    private_witness_written_to_fixture: false,
    privacy_and_chain_limits: [
      'synthetic fixed-topology witness was held by one local prover; no operator-privacy claim',
      'proof binds exact roots and outputs but does not authenticate the current ledger state',
      'creditor attestations must be independently authenticated by the on-chain round contract before the bound opening root is accepted',
      'ciphertext-to-plaintext consistency is not proved by this relation',
      'public transfers and fixed topology can reveal per-obligation information by inference',
      'UltraHonk full-ZK proof is not verified by Soroban in this experiment',
      'no asset settlement or receipt was submitted',
    ],
    architecture_status: 'bounded experimental candidate; final architecture gate remains open',
    toolchain: { node: process.version, noir: program.noir_version, bb_js: '5.3.0', srs_profile: 'bb-srs-1048576-v1',
      platform: `${os.platform()} ${os.release()} ${os.arch()}`, cpu_model: os.cpus()[0]?.model,
      logical_cpus: os.cpus().length, total_memory_bytes: os.totalmem() },
  };
  writeFileSync(path.join(fixtureDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
    console.log(JSON.stringify({ status: result.status, fixture: fixtureName, proof_sha256: result.proof_sha256,
      source_sha256: sourceHash, proof_bytes: proof.proof.length, circuit_sizes: result.circuit_sizes, proof_generation_ms: proofGenerationMs }));
  }
} finally {
  await api?.destroy();
  rmSync(privateInputPath, { force: true });
  rmSync(privateV2RootPath, { force: true });
  if (project !== '') rmSync(project, { recursive: true, force: true });
}
