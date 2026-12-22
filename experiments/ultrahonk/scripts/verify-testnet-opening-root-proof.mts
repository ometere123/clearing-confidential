#!/usr/bin/env -S pnpm exec tsx
/**
 * Reproduce and verify a public UltraHonk proof. By default, also re-read a
 * deployed V3 round and perform a one-RPC state consistency check. Offline
 * mode skips that expiring live-state check, not authenticated ledger proof,
 * on-chain ZK verification, operator-private proving, or settlement.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Barretenberg, BackendType, UltraHonkBackend, UltraHonkVerifierBackend } from '@aztec/bb.js';
import { pinnedCrsDirectory, verifyExistingCrsEntries, verifyPinnedCrsDirectory } from './crs-integrity.mjs';
import { compile_program, createFileManager } from '@noir-lang/noir_wasm';
import { Chain, TESTNET } from '../../../packages/stellar/src/client';
import { ConfidentialRoundClient } from '../../../packages/stellar/src/confidential-round';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const offline = process.argv.includes('--offline');
const fixtureName = process.env.CC_INVENTORY_FIXTURE_NAME
  ?? 'fixtures-partial-cycle-opening-root-mixed-testnet-context-v1-572011a5158c';
if (!/^fixtures-[a-z0-9-]+$/.test(fixtureName)) throw new Error('Invalid fixture name');
const fixtureDir = path.join(root, 'experiments/ultrahonk/inventory-link', fixtureName);
const context = JSON.parse(readFileSync(path.join(fixtureDir, 'context.json'), 'utf8')) as {
  format: string;
  network_passphrase: string;
  contract_id: string;
  round_id: string;
  participant_public_keys: string[];
};
const proof = readFileSync(path.join(fixtureDir, 'proof.bin'));
const verificationKey = readFileSync(path.join(fixtureDir, 'verification-key.bin'));
const publicInputs = JSON.parse(readFileSync(path.join(fixtureDir, 'public-inputs.json'), 'utf8')) as string[];
const result = JSON.parse(readFileSync(path.join(fixtureDir, 'result.json'), 'utf8')) as Record<string, unknown>;
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function installProxyAwareFetch() {
  if (!(process.env.HTTPS_PROXY || process.env.https_proxy)) return;
  globalThis.fetch = async (request: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = typeof request === 'string' ? request : request instanceof URL ? request.toString() : request.url;
    const parsed = new URL(url);
    const method = init.method ?? (request instanceof Request ? request.method : 'GET');
    const rpcRead = parsed.hostname === 'soroban-testnet.stellar.org' && method === 'POST';
    const crsRead = ['crs.aztec-cdn.foundation', 'crs.aztec-labs.com'].includes(parsed.hostname) && method === 'GET';
    if (parsed.protocol !== 'https:' || (!rpcRead && !crsRead)) {
      throw new Error('Only Stellar Testnet RPC POSTs and public CRS GETs are permitted');
    }
    const headers = new Headers(init.headers ?? (request instanceof Request ? request.headers : undefined));
    const args = ['--silent', '--show-error', '--max-time', crsRead ? '180' : '45', '--request', method,
      '--output', '-', '--write-out', '\n__CC_HTTP_STATUS__%{http_code}'];
    headers.forEach((value, name) => args.push('--header', `${name}: ${value}`));
    const body = init.body ?? (request instanceof Request ? await request.arrayBuffer() : undefined);
    if (body !== undefined && body !== null) args.push('--data-binary', '@-');
    args.push(url);
    const input = body === undefined || body === null
      ? undefined
      : typeof body === 'string'
        ? Buffer.from(body)
        : body instanceof ArrayBuffer
          ? Buffer.from(new Uint8Array(body))
          : ArrayBuffer.isView(body)
            ? Buffer.from(body.buffer, body.byteOffset, body.byteLength)
            : body instanceof Blob
              ? Buffer.from(await body.arrayBuffer())
              : body instanceof URLSearchParams
                ? Buffer.from(body.toString())
                : undefined;
    if (body !== undefined && body !== null && input === undefined) throw new Error('Unsupported HTTP request body type');
    const bytes = execFileSync('curl', args, { input, maxBuffer: 512 * 1024 * 1024, encoding: 'buffer' });
    const marker = Buffer.from('\n__CC_HTTP_STATUS__');
    const markerAt = bytes.lastIndexOf(marker);
    if (markerAt < 0) throw new TypeError('HTTP request returned no status');
    return new Response(bytes.subarray(0, markerAt), {
      status: Number(bytes.subarray(markerAt + marker.length).toString('ascii')),
      headers: { 'content-type': 'application/json' },
    });
  };
}

if (context.format !== 'clearing-confidential/inventory-proof-context/1'
  || context.network_passphrase !== TESTNET.passphrase
  || !/^[A-Z0-9]{56}$/.test(context.contract_id)
  || !/^[0-9a-f]{64}$/.test(context.round_id)
  || !Array.isArray(context.participant_public_keys)
  || context.participant_public_keys.length !== 3) {
  throw new Error('Fixture context is malformed or is not for the independent Stellar Testnet V3 deployment');
}
if (result.relation !== 'partial-cycle-opening-root-mixed-testnet-context-v1'
  || result.fixture_round_id !== context.round_id
  || result.status !== 'local_zk_proof_verified') {
  throw new Error('Fixture result is not a verified proof for the declared Testnet round');
}
if (sha256(proof) !== result.proof_sha256 || sha256(verificationKey) !== result.verification_key_sha256) {
  throw new Error('Proof or verification-key bytes differ from fixture metadata');
}
const asByte = (field: string): number => {
  if (!/^0x[0-9a-f]{64}$/.test(field)) throw new TypeError('Public input must be a canonical field integer');
  const value = BigInt(field);
  if (value > 255n) throw new RangeError('Byte-encoded root input exceeds u8');
  return Number(value);
};
const decodeRoot = (offset: number) => publicInputs
  .slice(offset, offset + 32)
  .map((field) => asByte(field).toString(16).padStart(2, '0'))
  .join('');
const asU16 = (field: string): number => {
  if (!/^0x[0-9a-f]{64}$/.test(field)) throw new TypeError('Public transfer must be a canonical field integer');
  const value = BigInt(field);
  if (value > 0xffffn) throw new RangeError('Public transfer exceeds u16');
  return Number(value);
};
if (publicInputs.length !== 130) throw new Error('Testnet-context proof must use 130 byte-encoded public fields');
const statement = {
  policyRoot: decodeRoot(0),
  inventoryRoot: decodeRoot(32),
  acceptedRoot: decodeRoot(64),
  openingAttestationRoot: decodeRoot(96),
  transferHigh: asU16(publicInputs[128]!),
  transferLow: asU16(publicInputs[129]!),
};

const manifest = JSON.parse(readFileSync(path.join(root, 'deployments/testnet-confidential-round-v3.json'), 'utf8')) as {
  product?: string;
  network?: string;
  contract_id?: string;
};
if (manifest.product !== 'clearing-confidential' || manifest.network !== 'stellar-testnet'
  || manifest.contract_id !== context.contract_id) {
  throw new Error('Proof context does not match the independent V3 Testnet inventory manifest');
}
const sourceCheckEnv = { ...process.env,
  CC_INVENTORY_RELATION: 'partial-cycle-opening-root-mixed-testnet-context-v1',
  CC_INVENTORY_CONTEXT_FILE: path.join(fixtureDir, 'context.json'),
};
delete sourceCheckEnv.CC_INVENTORY_PRIVATE_WITNESS_FILE;
delete sourceCheckEnv.CC_INVENTORY_EXPORT_PRIVATE_INPUT_FILE;
const sourceCheck = execFileSync('pnpm', ['exec', 'tsx', 'experiments/ultrahonk/scripts/inventory-link.mts', '--check-source-only'], {
  cwd: root, env: sourceCheckEnv, encoding: 'utf8',
});
const sourceCheckLine = sourceCheck.trim().split('\n').at(-1);
if (!sourceCheckLine) throw new Error('Deterministic circuit-source check returned no result');
const sourceCheckResult = JSON.parse(sourceCheckLine) as { status?: string; source_file?: string; source_sha256?: string };
if (sourceCheckResult.status !== 'generated_source_matches' || !sourceCheckResult.source_file) {
  throw new Error('Fixture circuit source does not reproduce from its public Testnet context');
}
const regeneratedCircuit = readFileSync(path.resolve(root, sourceCheckResult.source_file));
if (sourceCheckResult.source_sha256 !== result.source_sha256 || sourceCheckResult.source_sha256 !== sha256(regeneratedCircuit)) {
  throw new Error('Regenerated circuit source differs from the proof metadata');
}

const binding = offline ? undefined : await (async () => {
  installProxyAwareFetch();
  const chain = new Chain(TESTNET);
  const rounds = new ConfidentialRoundClient(chain, context.contract_id);
  const state = await rounds.bindOpeningRootStatementToCurrentState(
    context.participant_public_keys[0]!,
    context.round_id,
    statement,
  );
  assert.equal(state.status, 'state_bound_proof_unverified');
  return state;
})();

const crsCacheRoot = process.env.CC_ULTRAHONK_CRS_DIR ?? path.resolve(root, '..', '.cc-proof-work', 'crs');
const crsPath = pinnedCrsDirectory(crsCacheRoot, 'bb-srs-1048576-v1');
verifyExistingCrsEntries(crsPath, 'bb-srs-1048576-v1');
const api = await Barretenberg.new({ backend: BackendType.Wasm, threads: 1, crsPath, srsSize: 2 ** 20 });
let verifyProject: string | undefined;
try {
  verifyPinnedCrsDirectory(crsPath, 'bb-srs-1048576-v1');
  const workRoot = path.resolve(process.env.CC_INVENTORY_WORK_DIR ?? path.resolve(root, '..', '.cc-proof-work'));
  mkdirSync(workRoot, { recursive: true, mode: 0o700 });
  const project = mkdtempSync(path.join(workRoot, 'verify-inventory-opening-root-'));
  verifyProject = project;
  mkdirSync(path.join(project, 'src'), { recursive: true, mode: 0o700 });
  writeFileSync(path.join(project, 'Nargo.toml'), '[package]\nname = "cc_inventory_partial_cycle_opening_root_mixed_testnet_verify_v1"\ntype = "bin"\nauthors = ["Clearing Confidential"]\n', { flag: 'wx', mode: 0o600 });
  writeFileSync(path.join(project, 'src/main.nr'), regeneratedCircuit, { flag: 'wx', mode: 0o600 });
  const { program } = await compile_program(createFileManager(project), project, () => {});
  const prover = new UltraHonkBackend(program.bytecode, api);
  const derivedVerificationKey = await prover.getVerificationKey({ verifierTarget: 'evm' });
  if (!Buffer.from(derivedVerificationKey).equals(verificationKey)) {
    throw new Error('Verification key does not match the deterministically regenerated circuit');
  }
  const verifier = new UltraHonkVerifierBackend(api);
  const verification = { proof, publicInputs, verificationKey };
  if (!(await verifier.verifyProof(verification, { verifierTarget: 'evm' }))) {
    throw new Error('The public proof did not verify after fresh Testnet state binding');
  }
  const changed = [...publicInputs];
  changed[0] = `0x${(BigInt(changed[0]!) ^ 1n).toString(16).padStart(64, '0')}`;
  if (await verifier.verifyProof({ ...verification, publicInputs: changed }, { verifierTarget: 'evm' })) {
    throw new Error('Modified public root input was accepted');
  }
  const evidence = {
    status: offline ? 'offline_context_proof_verified' : 'fresh_testnet_roots_bound_and_local_proof_verified',
    fixture: fixtureName,
    contract_id: context.contract_id,
    round_id: binding?.roundId ?? context.round_id,
    current_ledger: binding?.currentLedger ?? null,
    expires_ledger: binding?.expiresLedger ?? context.expires_ledger,
    roots: {
      policy: statement.policyRoot,
      inventory: statement.inventoryRoot,
      accepted: statement.acceptedRoot,
      opening_attestation: statement.openingAttestationRoot,
    },
    public_inputs: publicInputs.length,
    public_transfers: [statement.transferHigh, statement.transferLow],
    proof_sha256: result.proof_sha256,
    circuit_source_sha256: result.source_sha256,
    altered_public_input_rejected: true,
    circuit_source_reproduced: true,
    verification_key_derived_from_reproduced_circuit: true,
    fresh_testnet_state_binding_performed: !offline,
    witness_loaded: false,
    administrative_independence_established: false,
    ledger_inclusion_authenticated: false,
    soroban_proof_verification: false,
    settlement_submitted: false,
  };
  if (offline) console.log(JSON.stringify(evidence));
  else {
    const evidencePath = path.join(root, `evidence/testnet/confidential-opening-root-context-proof-${context.round_id.slice(0, 12)}.json`);
    mkdirSync(path.dirname(evidencePath), { recursive: true, mode: 0o755 });
    writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { flag: 'wx', mode: 0o644 });
    console.log(JSON.stringify({ ...evidence, evidence_path: path.relative(root, evidencePath) }));
  }
} finally {
  if (verifyProject) rmSync(verifyProject, { recursive: true, force: true });
  await api.destroy();
}
