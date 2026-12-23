#!/usr/bin/env -S pnpm exec tsx
/**
 * Research candidate that proves the bounded clearing relation against only
 * the exact inventory root and public transfer amounts. Policy, accepted and
 * opening-attestation roots are contract state derived from/checked alongside
 * that inventory root; they are not repeated in this proof's public vector.
 * This remains an UltraHonk EVM-targeted local experiment, not Soroban auth.
 */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { Barretenberg, BackendType, UltraHonkBackend } from '@aztec/bb.js';
import { pinnedCrsDirectory, verifyExistingCrsEntries, verifyPinnedCrsDirectory } from './crs-integrity.mjs';
import { CRS_PROXY_RESPONSE_LIMIT_BYTES, installProxyAwareFetch } from '../../../packages/cli/src/proxy-fetch';
import { Noir } from '@noir-lang/noir_js';
import { compile_program, createFileManager } from '@noir-lang/noir_wasm';
import { transformInventoryOutputOnlySource } from './inventory-output-only-transform.mts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const relation = 'partial-cycle-opening-root-mixed-testnet-context-v1';
const contextPath = process.env.CC_INVENTORY_CONTEXT_FILE;
const ownerSaltPath = process.env.CC_INVENTORY_PRIVATE_WITNESS_FILE;
if (!contextPath || !ownerSaltPath) throw new Error('Set the public context and owner-only private salt file');
const context = JSON.parse(readFileSync(path.resolve(contextPath), 'utf8')) as Record<string, unknown>;
if (context.format !== 'clearing-confidential/inventory-proof-context/1'
  || context.network_passphrase !== 'Test SDF Network ; September 2015'
  || typeof context.round_id !== 'string' || !/^[0-9a-f]{64}$/.test(context.round_id)) {
  throw new Error('Expected one declared CCC Testnet V3 context');
}
const workRoot = path.resolve(process.env.CC_INVENTORY_WORK_DIR ?? path.resolve(root, '..', '.cc-proof-work'));
const relWork = path.relative(root, workRoot);
if (relWork === '' || (!relWork.startsWith('..') && !path.isAbsolute(relWork))) {
  throw new Error('Private proof work must remain outside the repository');
}
const exportPath = path.join(workRoot, `inventory-output-only-${context.round_id.slice(0, 12)}-${randomUUID()}.private.json`);
const runnerEnv = { ...process.env,
  CC_INVENTORY_RELATION: relation,
  CC_INVENTORY_CONTEXT_FILE: path.resolve(contextPath),
  CC_INVENTORY_PRIVATE_WITNESS_FILE: path.resolve(ownerSaltPath),
  CC_INVENTORY_WORK_DIR: workRoot,
  CC_INVENTORY_EXPORT_PRIVATE_INPUT_FILE: exportPath,
};
mkdirSync(workRoot, { recursive: true, mode: 0o700 });
execFileSync('pnpm', ['exec', 'tsx', 'experiments/ultrahonk/scripts/inventory-link.mts'], {
  cwd: root, env: runnerEnv, stdio: 'ignore',
});
const privateValues = JSON.parse(readFileSync(exportPath, 'utf8')) as Record<string, unknown>;
rmSync(exportPath, { force: true });

const sourceCheckEnv = { ...runnerEnv };
delete sourceCheckEnv.CC_INVENTORY_EXPORT_PRIVATE_INPUT_FILE;
const sourceCheck = JSON.parse(execFileSync('pnpm', ['exec', 'tsx', 'experiments/ultrahonk/scripts/inventory-link.mts', '--check-source-only'], {
  cwd: root,
  env: sourceCheckEnv,
  encoding: 'utf8',
}).trim().split('\n').at(-1)!) as { source_file: string; source_sha256: string; status: string };
assert.equal(sourceCheck.status, 'generated_source_matches');
const baseSource = readFileSync(path.resolve(root, sourceCheck.source_file), 'utf8');
const source = transformInventoryOutputOnlySource(baseSource);
const sourceHash = createHash('sha256').update(source).digest('hex');
const sourceDir = path.join(workRoot, 'inventory-output-only-project');
mkdirSync(path.join(sourceDir, 'src'), { recursive: true, mode: 0o700 });
writeFileSync(path.join(sourceDir, 'Nargo.toml'), '[package]\nname = "cc_inventory_output_only_v1"\ntype = "bin"\nauthors = ["Clearing Confidential"]\n', { mode: 0o600 });
writeFileSync(path.join(sourceDir, 'src/main.nr'), source, { mode: 0o600 });

const privateInputs = { ...privateValues };
const inventoryRootBytes = privateInputs.expected_inventory_root;
if (!Array.isArray(inventoryRootBytes) || inventoryRootBytes.length !== 32
  || inventoryRootBytes.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) {
  throw new TypeError('Private input bundle is missing the exact inventory root');
}
const rootHex = inventoryRootBytes.map((value) => Number(value).toString(16).padStart(2, '0')).join('');
privateInputs.expected_inventory_root_hi = `0x${rootHex.slice(0, 32)}`;
privateInputs.expected_inventory_root_lo = `0x${rootHex.slice(32)}`;
for (const name of ['expected_policy_root', 'expected_inventory_root', 'expected_accepted_root', 'expected_opening_root']) delete privateInputs[name];
const publicStatement = [
  privateInputs.expected_inventory_root_hi,
  privateInputs.expected_inventory_root_lo,
  privateInputs.transfer_high,
  privateInputs.transfer_low,
].map((value) => {
  if (typeof value !== 'string' && typeof value !== 'number') throw new TypeError('Public statement contains a malformed field');
  return `0x${BigInt(value).toString(16).padStart(64, '0')}`;
});
function fieldLimbHex(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') throw new TypeError('Inventory-root limb is malformed');
  const hex = BigInt(value).toString(16).padStart(32, '0');
  if (hex.length !== 32) throw new RangeError('Inventory-root limb exceeds u128');
  return hex;
}
const inventoryRoot = fieldLimbHex(privateInputs.expected_inventory_root_hi)
  + fieldLimbHex(privateInputs.expected_inventory_root_lo);
const { program } = await compile_program(createFileManager(sourceDir), sourceDir, () => {});
const noir = new Noir(program);
const { witness } = await noir.execute(privateInputs);
const crsCacheRoot = process.env.CC_ULTRAHONK_CRS_DIR ?? path.join(workRoot, 'crs');
const crsPath = pinnedCrsDirectory(crsCacheRoot, 'bb-srs-1048576-v1');
verifyExistingCrsEntries(crsPath, 'bb-srs-1048576-v1');
installProxyAwareFetch({ maxResponseBytes: CRS_PROXY_RESPONSE_LIMIT_BYTES });
const api = await Barretenberg.new({ backend: BackendType.Wasm, threads: 1, crsPath, srsSize: 2 ** 20 });
const fixtureName = `fixtures-inventory-output-only-testnet-v1-${String(context.round_id).slice(0, 12)}`;
const fixtureDir = path.join(root, 'experiments/ultrahonk/inventory-link', fixtureName);
if (existsSync(fixtureDir)) throw new Error('Refusing to replace an existing proof fixture');
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
try {
  verifyPinnedCrsDirectory(crsPath, 'bb-srs-1048576-v1');
  const sizes = await api.acirGetCircuitSizes(gunzipSync(Buffer.from(program.bytecode, 'base64')), false, false);
  const backend = new UltraHonkBackend(program.bytecode, api);
  const startedKey = Date.now();
  const verificationKey = await backend.getVerificationKey({ verifierTarget: 'evm' });
  const keyMs = Date.now() - startedKey;
  const startedProof = Date.now();
  const proof = await backend.generateProof(witness, { verifierTarget: 'evm' });
  const proofMs = Date.now() - startedProof;
  assert.deepEqual(proof.publicInputs, publicStatement, 'proof public fields must equal inventory-root limbs and transfers');
  const valid = await backend.verifyProof(proof, { verifierTarget: 'evm' });
  assert.equal(valid, true);
  const changed = [...proof.publicInputs];
  changed[0] = `0x${(BigInt(changed[0]!) ^ 1n).toString(16).padStart(64, '0')}`;
  assert.equal(await backend.verifyProof({ ...proof, publicInputs: changed }, { verifierTarget: 'evm' }), false);
  for (const index of [2, 3]) {
    const changedOutput = [...proof.publicInputs];
    changedOutput[index] = `0x${(BigInt(changedOutput[index]!) ^ 1n).toString(16).padStart(64, '0')}`;
    assert.equal(await backend.verifyProof({ ...proof, publicInputs: changedOutput }, { verifierTarget: 'evm' }), false,
      `altered public transfer field ${index} must be rejected`);
  }
  mkdirSync(fixtureDir, { recursive: false });
  writeFileSync(path.join(fixtureDir, 'circuit.nr'), source);
  writeFileSync(path.join(fixtureDir, 'context.json'), `${JSON.stringify(context, null, 2)}\n`);
  writeFileSync(path.join(fixtureDir, 'proof.bin'), proof.proof);
  writeFileSync(path.join(fixtureDir, 'public-inputs.json'), `${JSON.stringify(proof.publicInputs, null, 2)}\n`);
  writeFileSync(path.join(fixtureDir, 'verification-key.bin'), verificationKey);
  const result = {
    schema_version: 'cc-inventory-output-only-ultrahonk-v1',
    status: 'experimental_bounded_relation_verified_locally',
    relation: 'fixed-three-participant-four-record-cycle; accepted openings and policy constraints are proven against the exact inventory root; residual-dual certificate proves the supported scalarized objective',
    public_statement: { inventory_root: inventoryRoot,
      transfer_high: Number(privateValues.transfer_high), transfer_low: Number(privateValues.transfer_low) },
    public_inputs: proof.publicInputs.length,
    proof_bytes: proof.proof.length,
    proof_sha256: hash(proof.proof),
    verification_key_sha256: hash(verificationKey),
    source_sha256: sourceHash,
    base_source_sha256: sourceCheck.source_sha256,
    circuit_sizes: sizes,
    verification_key_ms: keyMs,
    proof_generation_ms: proofMs,
    peak_process_rss_bytes: process.resourceUsage().maxRSS * 1024,
    changed_inventory_root_rejected: true,
    changed_transfer_outputs_rejected: true,
    public_disclosure: ['exact inventory root', 'two participant-0-to-participant-1/2 transfer amounts'],
    omitted_from_public_statement: ['policy root (contained in inventory-root preimage)', 'accepted root (accepted state is included in inventory-root preimage)', 'opening-attestation root (must be enforced from current contract state)', 'per-obligation values and discharges', 'participant policy openings', 'objective aggregates', 'residual liabilities'],
    privacy_and_chain_limits: ['single local prover receives the complete witness', 'no encrypted-payload/opening consistency proof', 'creditor attestations are enforced by the inventory contract, not the ZK circuit', 'current ledger state is not authenticated by this proof', 'UltraHonk EVM verifier is not a Soroban verifier', 'public settlement transfers remain visible', 'no settlement submitted'],
    toolchain: { node: process.version, noir: program.noir_version, platform: `${os.platform()} ${os.release()} ${os.arch()}` },
  };
  writeFileSync(path.join(fixtureDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ fixture: path.relative(root, fixtureDir), ...result }));
} finally {
  await api.destroy();
  rmSync(exportPath, { force: true });
}
