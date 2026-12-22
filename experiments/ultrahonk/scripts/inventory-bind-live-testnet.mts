#!/usr/bin/env -S pnpm exec tsx
/** Public proof verification plus read-only binding to the current CCC Testnet V3 roots. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Barretenberg, BackendType, UltraHonkVerifierBackend } from '@aztec/bb.js';
import { pinnedCrsDirectory, profileFromFixture, verifyExistingCrsEntries, verifyPinnedCrsDirectory } from './crs-integrity.mjs';
import { CRS_PROXY_RESPONSE_LIMIT_BYTES, installProxyAwareFetch } from '../../../packages/cli/src/proxy-fetch';
import { Chain, TESTNET } from '../../../packages/stellar/src/client';
import { assertConfidentialOpeningRootRpcAgreement, ConfidentialRoundClient, type ConfidentialOpeningRootPublicStatement } from '../../../packages/stellar/src/confidential-round';
import { requirePinnedInventoryResearchCircuit } from './inventory-verifier-policy.mts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const fixtureName = process.env.CC_INVENTORY_FIXTURE_NAME;
if (!fixtureName || !/^fixtures-partial-cycle-opening-root-mixed-testnet-context-v1-[0-9a-f]{12}$/.test(fixtureName)) {
  throw new Error('A Testnet-context proof fixture name is required');
}
const fixtureDir = path.join(root, 'experiments/ultrahonk/inventory-link', fixtureName);
const context = JSON.parse(readFileSync(path.join(fixtureDir, 'context.json'), 'utf8'));
const result = JSON.parse(readFileSync(path.join(fixtureDir, 'result.json'), 'utf8'));
const source = readFileSync(path.join(root, 'experiments/ultrahonk/inventory-link/generated-partial-cycle-opening-root-mixed-testnet-context-v1.nr'));
const proof = readFileSync(path.join(fixtureDir, 'proof.bin'));
const verificationKey = readFileSync(path.join(fixtureDir, 'verification-key.bin'));
const publicInputs = JSON.parse(readFileSync(path.join(fixtureDir, 'public-inputs.json'), 'utf8')) as string[];
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
if (result.relation !== 'partial-cycle-opening-root-mixed-testnet-context-v1'
  || context.format !== 'clearing-confidential/inventory-proof-context/1'
  || context.network_passphrase !== TESTNET.passphrase
  || context.round_id !== result.fixture_round_id
  || context.contract_id !== JSON.parse(readFileSync(path.join(root, 'deployments/testnet-confidential-round-v3.json'), 'utf8')).contract_id
  || sha(proof) !== result.proof_sha256 || sha(verificationKey) !== result.verification_key_sha256) {
  throw new Error('Proof fixture, public Testnet context and independent deployment manifest disagree');
}
requirePinnedInventoryResearchCircuit(source, verificationKey, result);
if (publicInputs.length !== 130 || result.public_inputs !== 130) throw new Error('The bound relation requires the exact 130-field statement layout');
const rootFromFields = (start: number) => publicInputs.slice(start, start + 32)
  .map((value) => Number(BigInt(value)).toString(16).padStart(2, '0')).join('');
const statement: ConfidentialOpeningRootPublicStatement = {
  policyRoot: rootFromFields(0),
  inventoryRoot: rootFromFields(32),
  acceptedRoot: rootFromFields(64),
  openingAttestationRoot: rootFromFields(96),
  transferHigh: Number(BigInt(publicInputs[128]!)),
  transferLow: Number(BigInt(publicInputs[129]!)),
};
if (!result.public_output || result.public_output.transfers?.length !== 2
  || result.public_output.transfers[0].from !== context.participant_public_keys[0]
  || result.public_output.transfers[0].to !== context.participant_public_keys[1]
  || result.public_output.transfers[1].from !== context.participant_public_keys[0]
  || result.public_output.transfers[1].to !== context.participant_public_keys[2]
  || Number(result.public_output.transfers[0].amount) !== statement.transferHigh
  || Number(result.public_output.transfers[1].amount) !== statement.transferLow) {
  throw new Error('Public transfer projection does not match the specialized participant context and proof fields');
}

const crsCacheRoot = process.env.CC_ULTRAHONK_CRS_DIR ?? path.resolve(root, '..', '.cc-proof-work', 'crs');
const crsProfile = profileFromFixture(result, fixtureName);
const crsPath = pinnedCrsDirectory(crsCacheRoot, crsProfile);
verifyExistingCrsEntries(crsPath, crsProfile);
installProxyAwareFetch({ maxResponseBytes: CRS_PROXY_RESPONSE_LIMIT_BYTES });
const api = await Barretenberg.new({ backend: BackendType.Wasm, threads: 1, crsPath,
  srsSize: crsProfile === 'bb-srs-1048576-v1' ? 2 ** 20 : undefined });
let proofVerified = false;
try {
  verifyPinnedCrsDirectory(crsPath, crsProfile);
  const verifier = new UltraHonkVerifierBackend(api);
  proofVerified = await verifier.verifyProof({ proof, publicInputs, verificationKey }, { verifierTarget: 'evm' });
  if (!proofVerified) throw new Error('Public proof does not verify under its pinned UltraHonk key');
  const altered = [...publicInputs];
  altered[0] = `0x${(BigInt(altered[0]!) ^ 1n).toString(16).padStart(64, '0')}`;
  if (await verifier.verifyProof({ proof, publicInputs: altered, verificationKey }, { verifierTarget: 'evm' })) {
    throw new Error('Altered public root was accepted by the UltraHonk verifier');
  }
} finally {
  await api.destroy();
}

const manifest = JSON.parse(readFileSync(path.join(root, 'deployments/testnet-confidential-round-v3.json'), 'utf8'));
if (manifest.product !== 'clearing-confidential' || manifest.network !== 'stellar-testnet'
  || manifest.network_passphrase !== TESTNET.passphrase || manifest.contract_id !== context.contract_id
  || typeof manifest.relayer_public_key !== 'string') throw new Error('Configured V3 inventory manifest failed isolation checks');
const rpcUrls = (process.env.CC_TESTNET_RPC_URLS
  ?? 'https://soroban-testnet.stellar.org,https://rpc.ankr.com/stellar_testnet_soroban')
  .split(',').map((value) => value.trim()).filter(Boolean);
const observations = await Promise.all(rpcUrls.map(async (endpoint) => {
  const chain = new Chain({ ...TESTNET, rpcUrl: endpoint });
  const client = new ConfidentialRoundClient(chain, context.contract_id);
  return {
    endpoint,
    binding: await client.bindOpeningRootStatementToCurrentState(manifest.relayer_public_key, context.round_id, statement),
  };
}));
const rpcAgreement = assertConfidentialOpeningRootRpcAgreement(observations);
if (rpcAgreement.roundId !== context.round_id
  || rpcAgreement.transferHigh !== statement.transferHigh || rpcAgreement.transferLow !== statement.transferLow) {
  throw new Error('Public RPC provider agreement does not bind the proof statement and exact transfer fields');
}
const stateBinding = observations[0]!.binding;
const evidence = {
  status: 'public-proof-verified-and-multiple-rpc-responses-agree-unverified',
  network: 'stellar-testnet',
  contract_id: context.contract_id,
  round_id: context.round_id,
  rpc_agreement: rpcAgreement,
  expires_ledger: stateBinding.expiresLedger,
  proof_sha256: result.proof_sha256,
  proof_verified_without_witness: proofVerified,
  altered_public_root_rejected: true,
  sealed_policy_inventory_accepted_and_opening_roots_match: true,
  canonical_output: result.public_output,
  settlement_submitted: false,
  rpc_state_source: 'Two distinct public HTTPS Stellar Testnet Soroban RPC endpoint hosts returned state bindings matching the same sealed roots and outputs. Provider/operator independence is unverified; no ledger-inclusion proof or cryptographic quorum certificate is available.',
  privacy_scope: 'local trusted prover created a proof from synthetic known inputs; no operator-private computation',
  limitation: 'agreement between public RPC endpoints is not authenticated chain state; the relation binds commitments, ciphertext digests, roots and bounded canonical outputs but does not prove ciphertext/plaintext equality, creditor signature verification in-circuit, general topology or Soroban verification',
};
const evidencePath = path.join(root, `evidence/testnet/confidential-opening-root-testnet-proof-v1-${Date.now()}.json`);
mkdirSync(path.dirname(evidencePath), { recursive: true, mode: 0o755 });
writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, { flag: 'wx', mode: 0o644 });
console.log(JSON.stringify(evidence, null, 2));
