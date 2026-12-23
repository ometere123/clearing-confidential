#!/usr/bin/env -S pnpm exec tsx
/** Verify a public fixture in a fresh process without a witness or circuit. */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Barretenberg, BackendType, UltraHonkVerifierBackend } from '@aztec/bb.js';
import { requireExpectedInventoryPublicInputs, requirePinnedInventoryResearchCircuit } from './inventory-verifier-policy.mts';
import { pinnedCrsDirectory, profileFromFixture, verifyExistingCrsEntries, verifyPinnedCrsDirectory } from './crs-integrity.mjs';
import { CRS_PROXY_RESPONSE_LIMIT_BYTES, installProxyAwareFetch } from '../../../packages/cli/src/proxy-fetch';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const name=process.env.CC_INVENTORY_FIXTURE_NAME ?? 'fixtures-v1';
if(!/^fixtures-[a-z0-9-]+$/.test(name)) throw new Error('Invalid fixture name');
const dir=path.join(root,'experiments/ultrahonk/inventory-link',name);
const proof=readFileSync(path.join(dir,'proof.bin'));
const verificationKey=readFileSync(path.join(dir,'verification-key.bin'));
const publicInputs=JSON.parse(readFileSync(path.join(dir,'public-inputs.json'),'utf8')) as string[];
const result=JSON.parse(readFileSync(path.join(dir,'result.json'),'utf8'));
const sha=(x:Uint8Array)=>createHash('sha256').update(x).digest('hex');
const relation = result && typeof result === 'object' && 'relation' in result && typeof result.relation === 'string'
  ? result.relation : 'indivisible-star-v1';
const sourceName = relation === 'partial-star-v1' ? 'generated-partial-star.nr'
  : relation === 'partial-star-policy-v2' ? 'generated-partial-star-policy-v2.nr'
    : relation === 'partial-cycle-dynamic-count-v1' ? 'generated-partial-cycle-dynamic-count-v1.nr'
      : relation === 'partial-cycle-private-ids-v1' ? 'generated-partial-cycle-private-ids-v1.nr'
      : relation === 'partial-cycle-private-records-v1' ? 'generated-partial-cycle-private-records-v1.nr'
      : relation === 'partial-cycle-opening-root-dynamic-count-v1' ? 'generated-partial-cycle-opening-root-dynamic-count-v1.nr'
      : relation === 'partial-cycle-opening-root-mixed-dynamic-count-v1' ? 'generated-partial-cycle-opening-root-mixed-dynamic-count-v1.nr'
      : relation === 'partial-cycle-opening-root-accepted-subset-v1' ? 'generated-partial-cycle-opening-root-accepted-subset-v1.nr'
      : relation === 'partial-cycle-opening-root-dynamic-subset-v1' ? 'generated-partial-cycle-opening-root-dynamic-subset-v1.nr'
      : relation === 'partial-cycle-opening-root-dynamic-subset-rootpack-v1' ? 'generated-partial-cycle-opening-root-dynamic-subset-rootpack-v1.nr'
      : relation === 'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1' ? 'generated-partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1.nr'
      : relation === 'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1' ? 'generated-partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1.nr'
      : relation === 'partial-cycle-opening-root-mixed-testnet-context-v1' ? 'generated-partial-cycle-opening-root-mixed-testnet-context-v1.nr'
      : relation === 'partial-cycle-opening-root-indivisible-dynamic-count-v1' ? 'generated-partial-cycle-opening-root-indivisible-dynamic-count-v1.nr'
      : relation === 'partial-cycle-opening-root-v1' ? 'generated-partial-cycle-opening-root-v1.nr'
      : relation === 'partial-cycle-opening-root-count2-v1' ? 'generated-partial-cycle-opening-root-count2-v1.nr'
    : relation === 'partial-cycle-four-unique-v1' ? 'generated-partial-cycle-four-unique-v1.nr'
    : relation === 'partial-cycle-unique-v2' ? 'generated-partial-cycle-unique-v2.nr'
      : relation === 'partial-cycle-v1' ? 'generated-partial-cycle-v1.nr'
    : 'generated.nr';
requirePinnedInventoryResearchCircuit(readFileSync(path.join(root,'experiments/ultrahonk/inventory-link',sourceName)),verificationKey,result);
const expectedPath=process.env.CC_INVENTORY_EXPECTED_PUBLIC_INPUTS;
if(expectedPath) requireExpectedInventoryPublicInputs(publicInputs,JSON.parse(readFileSync(expectedPath,'utf8')));
if(sha(proof)!==result.proof_sha256 || sha(verificationKey)!==result.verification_key_sha256) throw new Error('Public artifact hash mismatch');
const crsProfile=profileFromFixture(result,name);
const crsCacheRoot=process.env.CC_ULTRAHONK_CRS_DIR ?? path.resolve(root,'..','.cc-proof-work','crs');
const crsPath=pinnedCrsDirectory(crsCacheRoot,crsProfile);
verifyExistingCrsEntries(crsPath,crsProfile);
installProxyAwareFetch({ maxResponseBytes: CRS_PROXY_RESPONSE_LIMIT_BYTES });
const api=await Barretenberg.new({backend:BackendType.Wasm,threads:1,crsPath,srsSize:crsProfile==='bb-srs-1048576-v1'?2**20:undefined});
try {
  verifyPinnedCrsDirectory(crsPath,crsProfile);
  const backend=new UltraHonkVerifierBackend(api);
  const options={verifierTarget:'evm' as const};
  if(!(await backend.verifyProof({proof,publicInputs,verificationKey},options))) throw new Error('Public fixture proof rejected');
  const changed=[...publicInputs]; changed[0]=`0x${(BigInt(changed[0])+1n).toString(16).padStart(64,'0')}`;
  if(await backend.verifyProof({proof,publicInputs:changed,verificationKey},options)) throw new Error('Modified public input accepted');
  console.log(JSON.stringify({status:'verified',fixture:name,proof_sha256:sha(proof),verification_key_sha256:sha(verificationKey),altered_public_input_rejected:true,witness_loaded:false,public_statement_matches_supplied_expectation:!!expectedPath,public_statement_authenticated:false,scope:'public fixture verification only; no Soroban or live inventory verification'}));
} finally { await api.destroy(); }
