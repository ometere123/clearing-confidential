#!/usr/bin/env -S pnpm exec tsx
/** Fixed-shape local research relation. No witness material is written to disk. */
import { createHash, randomInt } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync, lstatSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Address, StrKey, xdr } from '@stellar/stellar-sdk';
import { Noir } from '@noir-lang/noir_js';
import { compile_program, createFileManager } from '@noir-lang/noir_wasm';
import { Barretenberg, BackendType, UltraHonkBackend } from '@aztec/bb.js';
import { hashCanonicalJson, createObligationCommitment } from '@clearing-confidential/privacy-core';
import { obligationCommitmentPreimage } from '@clearing-confidential/privacy-core/commitment-format';
import { computeConfidentialBoundedOpeningRootsV2, computeConfidentialInventoryRoots, computeConfidentialOpeningAttestationRoot, computeConfidentialPolicyRoot } from '../../../packages/stellar/src/confidential-round';
import { solveAndVerifyCanonicalSnapshot } from '../../../packages/clearing-math/src/canonical';
import { expectedInputsFromInventoryResearchSnapshot } from './inventory-state.mts';
import { encodeInventoryResearchPublicStatement, encodePackedInventoryResearchPublicStatement, requireExpectedInventoryPublicInputs } from './inventory-verifier-policy.mts';
import { pinnedCrsDirectory, verifyExistingCrsEntries, verifyPinnedCrsDirectory } from './crs-integrity.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = path.join(root, 'experiments/ultrahonk/inventory-link');
const workRoot = process.env.CC_INVENTORY_WORK_DIR ?? path.resolve(root, '..', '.cc-proof-work');
const relation = process.env.CC_INVENTORY_RELATION ?? 'indivisible-star-v1';
if (!['indivisible-star-v1', 'partial-star-v1', 'partial-star-policy-v2', 'partial-cycle-v1', 'partial-cycle-unique-v2', 'partial-cycle-four-unique-v1', 'partial-cycle-dynamic-count-v1', 'partial-cycle-private-ids-v1', 'partial-cycle-private-records-v1', 'partial-cycle-opening-root-v1', 'partial-cycle-opening-root-count2-v1', 'partial-cycle-opening-root-dynamic-count-v1', 'partial-cycle-opening-root-indivisible-dynamic-count-v1', 'partial-cycle-opening-root-mixed-dynamic-count-v1', 'partial-cycle-opening-root-mixed-testnet-context-v1', 'partial-cycle-opening-root-accepted-subset-v1', 'partial-cycle-opening-root-dynamic-subset-v1', 'partial-cycle-opening-root-dynamic-subset-rootpack-v1', 'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1', 'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1'].includes(relation)) throw new Error('Unsupported bounded inventory relation');
const partialPolicyMode = relation === 'partial-star-policy-v2';
const partialCycleUniqueMode = relation === 'partial-cycle-unique-v2';
const openingRootCount2Mode = relation === 'partial-cycle-opening-root-count2-v1';
const openingRootDynamicCountMode = relation === 'partial-cycle-opening-root-dynamic-count-v1';
const openingRootIndivisibleDynamicCountMode = relation === 'partial-cycle-opening-root-indivisible-dynamic-count-v1';
const openingRootTestnetContextMode = relation === 'partial-cycle-opening-root-mixed-testnet-context-v1';
const openingRootAcceptedSubsetMode = relation === 'partial-cycle-opening-root-accepted-subset-v1';
const openingRootDynamicSubsetDualMode = relation === 'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1';
const openingRootDynamicSubsetCanonicalTieMode = relation === 'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1' || openingRootDynamicSubsetDualMode;
const openingRootDynamicSubsetPackedMode = relation === 'partial-cycle-opening-root-dynamic-subset-rootpack-v1' || openingRootDynamicSubsetCanonicalTieMode;
const openingRootDynamicSubsetMode = relation === 'partial-cycle-opening-root-dynamic-subset-v1' || openingRootDynamicSubsetPackedMode;
const openingRootSubsetMode = openingRootAcceptedSubsetMode || openingRootDynamicSubsetMode;
const openingRootMixedDynamicCountMode = relation === 'partial-cycle-opening-root-mixed-dynamic-count-v1' || openingRootTestnetContextMode;
const openingRootMode = relation === 'partial-cycle-opening-root-v1' || openingRootCount2Mode || openingRootDynamicCountMode || openingRootIndivisibleDynamicCountMode || openingRootMixedDynamicCountMode || openingRootSubsetMode;
const openingRootAnyMode = openingRootMode;
const dynamicIdsMode = relation === 'partial-cycle-private-ids-v1' || relation === 'partial-cycle-private-records-v1' || openingRootAnyMode;
const dynamicCiphertextMode = relation === 'partial-cycle-private-records-v1' || openingRootAnyMode;
const dynamicCountMode = relation === 'partial-cycle-dynamic-count-v1' || openingRootDynamicCountMode || openingRootIndivisibleDynamicCountMode || openingRootMixedDynamicCountMode || (dynamicIdsMode && !openingRootAnyMode);
const partialCycleFourMode = relation === 'partial-cycle-four-unique-v1' || dynamicCountMode || openingRootMode;
const partialCycleMode = relation === 'partial-cycle-v1' || partialCycleUniqueMode || partialCycleFourMode;
const partialMode = relation === 'partial-star-v1' || partialPolicyMode || partialCycleMode;
const project = path.join(workRoot, openingRootDynamicSubsetDualMode ? 'inventory-partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1-project' : openingRootTestnetContextMode ? 'inventory-partial-cycle-opening-root-mixed-testnet-context-v1-project' : openingRootMixedDynamicCountMode ? 'inventory-partial-cycle-opening-root-mixed-dynamic-count-v1-project' : openingRootDynamicSubsetMode ? 'inventory-partial-cycle-opening-root-dynamic-subset-v1-project' : openingRootAcceptedSubsetMode ? 'inventory-partial-cycle-opening-root-accepted-subset-v1-project' : openingRootIndivisibleDynamicCountMode ? 'inventory-partial-cycle-opening-root-indivisible-dynamic-count-v1-project' : openingRootDynamicCountMode ? 'inventory-partial-cycle-opening-root-dynamic-count-v1-project' : openingRootCount2Mode ? 'inventory-partial-cycle-opening-root-count2-v1-project' : openingRootMode ? 'inventory-partial-cycle-opening-root-v1-project' : dynamicCiphertextMode ? 'inventory-partial-cycle-private-records-v1-project' : dynamicIdsMode ? 'inventory-partial-cycle-private-ids-v1-project' : dynamicCountMode ? 'inventory-partial-cycle-dynamic-count-v1-project' : partialCycleFourMode ? 'inventory-partial-cycle-four-unique-v1-project' : partialCycleUniqueMode ? 'inventory-partial-cycle-unique-v2-project' : partialCycleMode ? 'inventory-partial-cycle-v1-project' : partialPolicyMode ? 'inventory-partial-star-policy-v2-project' : partialMode ? 'inventory-partial-star-project' : 'inventory-link-project');
const fixture = JSON.parse(readFileSync(path.join(root, 'examples/flagship-snapshot.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(path.join(root, openingRootMode ? 'deployments/testnet-confidential-round-v3.json' : 'deployments/testnet-confidential-round-v2.json'), 'utf8'));
const network = 'Test SDF Network ; September 2015';
if (manifest.product !== 'clearing-confidential' || manifest.network !== 'stellar-testnet') throw new Error('Wrong inventory manifest');
const contract = manifest.contract_id;
if (openingRootMode && (manifest.network_passphrase !== network || Number(manifest.contract_interface_version) !== 3)) throw new Error('Opening-root proofs require the independent V3 Testnet inventory deployment');
const contextPath = process.env.CC_INVENTORY_CONTEXT_FILE;
if (openingRootTestnetContextMode !== (contextPath !== undefined)) throw new Error('Only the Testnet-context relation accepts CC_INVENTORY_CONTEXT_FILE, and it requires one');
const liveContext = contextPath ? JSON.parse(readFileSync(path.resolve(contextPath), 'utf8')) : null;
if (liveContext && (liveContext.format !== 'clearing-confidential/inventory-proof-context/1'
  || liveContext.network_passphrase !== network || liveContext.contract_id !== contract
  || !/^[0-9a-f]{64}$/.test(liveContext.round_id)
  || !Number.isInteger(liveContext.expires_ledger) || liveContext.expires_ledger < 1 || liveContext.expires_ledger > 0xffff_ffff
  || liveContext.round_epoch !== '1' || liveContext.asset_id !== 'native:XLM:stellar-testnet'
  || !Array.isArray(liveContext.participant_public_keys) || liveContext.participant_public_keys.length !== 3
  || !Array.isArray(liveContext.obligation_ids) || liveContext.obligation_ids.length !== 4
  || !Array.isArray(liveContext.ciphertext_hashes) || liveContext.ciphertext_hashes.length !== 4)) {
  throw new Error('Testnet proof context is malformed or does not match the independent V3 deployment');
}
const privateWitnessPath = process.env.CC_INVENTORY_PRIVATE_WITNESS_FILE;
const sourceOnlyCheck = process.argv.includes('--check-source-only');
const exportWitnessOnly = process.argv.includes('--export-witness-only');
if (openingRootTestnetContextMode && !sourceOnlyCheck && privateWitnessPath === undefined) throw new Error('The Testnet-context proving relation requires CC_INVENTORY_PRIVATE_WITNESS_FILE');
if (!openingRootTestnetContextMode && privateWitnessPath !== undefined) throw new Error('Only the Testnet-context relation accepts CC_INVENTORY_PRIVATE_WITNESS_FILE');
if (privateWitnessPath) {
  const resolvedWitnessPath = path.resolve(privateWitnessPath);
  const witnessStat = lstatSync(resolvedWitnessPath);
  const witnessRelativePath = path.relative(root, realpathSync(resolvedWitnessPath));
  if (!witnessStat.isFile() || witnessStat.isSymbolicLink() || (witnessStat.mode & 0o077) !== 0
    || witnessRelativePath === '' || !witnessRelativePath.startsWith('..')) {
    throw new Error('Private proof salts must be read from an owner-only regular file outside the repository');
  }
}
const liveWitness = privateWitnessPath ? JSON.parse(readFileSync(path.resolve(privateWitnessPath), 'utf8')) : null;
if (liveWitness && (liveWitness.format !== 'clearing-confidential/private-proof-salts/1'
  || liveWitness.round_id !== liveContext.round_id
  || !Array.isArray(liveWitness.policy_salts) || liveWitness.policy_salts.length !== 3
  || !Array.isArray(liveWitness.obligation_salts) || liveWitness.obligation_salts.length !== 4
  || [...liveWitness.policy_salts, ...liveWitness.obligation_salts].some((salt: unknown) => typeof salt !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(salt) || Buffer.from(salt, 'base64').length !== 32))) {
  throw new Error('Private proof salt handoff does not match the declared Testnet round');
}
const parties = liveContext
  ? liveContext.participant_public_keys
  : fixture.parties.map((p: {address:string}) => p.address).sort((a:string,b:string) => Buffer.compare(StrKey.decodeEd25519PublicKey(a), StrKey.decodeEd25519PublicKey(b)));
if (new Set(parties).size !== 3 || parties.some((party: unknown) => typeof party !== 'string' || !/^G[A-Z2-7]{55}$/.test(party))) throw new Error('Proof participants must be three unique Stellar account addresses');
if (liveContext && parties.some((party: string, index: number) => index > 0
  && Buffer.compare(StrKey.decodeEd25519PublicKey(parties[index - 1]!), StrKey.decodeEd25519PublicKey(party)) >= 0)) {
  throw new Error('Testnet participant addresses are not in canonical raw-key order');
}
const roundId = liveContext?.round_id ?? createHash('sha256').update(openingRootMixedDynamicCountMode ? 'CC synthetic inventory proof mixed-partial opening-root dynamic-count cycle fixture v1' : openingRootDynamicSubsetMode ? 'CC synthetic inventory proof opening-root dynamic-subset cycle fixture v1' : openingRootIndivisibleDynamicCountMode ? 'CC synthetic inventory proof opening-root cycle fixture v1' : openingRootAcceptedSubsetMode ? 'CC synthetic inventory proof opening-root accepted-subset cycle fixture v1' : openingRootDynamicCountMode ? 'CC synthetic inventory proof opening-root dynamic-count cycle fixture v1' : openingRootCount2Mode ? 'CC synthetic inventory proof opening-root two-record path fixture v1' : openingRootMode ? 'CC synthetic inventory proof opening-root cycle fixture v1' : dynamicCiphertextMode ? 'CC synthetic inventory proof private-records cycle fixture v1' : dynamicIdsMode ? 'CC synthetic inventory proof private-ids cycle fixture v1' : dynamicCountMode ? 'CC synthetic inventory proof dynamic-count cycle fixture v1' : partialCycleFourMode ? 'CC fixed synthetic inventory proof four-edge cycle fixture v1 unique' : partialCycleUniqueMode ? 'CC fixed synthetic inventory proof cycle fixture v2 unique' : partialCycleMode ? 'CC fixed synthetic inventory proof cycle fixture v1' : 'CC fixed synthetic inventory proof fixture v1').digest('hex');
const recordCount = partialCycleFourMode ? 4 : partialCycleMode ? 3 : 2;
const activeRecordCount = openingRootCount2Mode ? 2 : dynamicCountMode ? Number(process.env.CC_INVENTORY_DYNAMIC_COUNT ?? '4') : recordCount;
const rootRecordCount = openingRootCount2Mode ? 2 : recordCount;
if (dynamicCountMode && (!Number.isInteger(activeRecordCount) || activeRecordCount < 2 || activeRecordCount > 4)) throw new Error('Dynamic cycle count must be an integer from 2 through 4');
const acceptedMask = openingRootDynamicSubsetMode ? Number(process.env.CC_INVENTORY_ACCEPTED_MASK ?? (openingRootDynamicSubsetCanonicalTieMode ? '9' : '3')) : 3;
if (openingRootDynamicSubsetMode && (!Number.isInteger(acceptedMask) || acceptedMask < 0 || acceptedMask > 15)) throw new Error('Dynamic accepted mask must be an integer from 0 through 15');
const dynamicIdSeed=process.env.CC_INVENTORY_DYNAMIC_ID_SEED;
if(dynamicIdSeed!==undefined && (!dynamicIdsMode || !/^(0|[1-9][0-9]{0,8})$/.test(dynamicIdSeed))) throw new Error('Dynamic private IDs require the private-ID relation and a canonical seed below one billion');
const dynamicCiphertextSeed=process.env.CC_INVENTORY_DYNAMIC_CIPHERTEXT_SEED;
if(dynamicCiphertextSeed!==undefined && (!dynamicCiphertextMode || !/^(0|[1-9][0-9]{0,8})$/.test(dynamicCiphertextSeed))) throw new Error('Dynamic ciphertext digests require the private-record relation and a canonical seed below one billion');
const templateIds = Array.from({length: recordCount}, (_, i) => createHash('sha256').update(`CC fixed synthetic proof edge ${i}`).digest('hex'));
const ids = liveContext ? liveContext.obligation_ids.map((id: unknown) => {
  if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) throw new Error('Testnet obligation IDs must be 32-byte lowercase hex');
  return id;
}) : dynamicIdsMode && dynamicIdSeed!==undefined
  ? Array.from({length:recordCount},(_,i)=>createHash('sha256').update(`CC private synthetic proof edge v1/${dynamicIdSeed}/${i}`).digest('hex'))
  : templateIds;
const expiresLedger = liveContext?.expires_ledger ?? 9000000;
const asset = liveContext?.asset_id ?? 'SYNTHETIC-TESTNET-ASSET';
const epoch = liveContext?.round_epoch ?? '1';
const sha = (x:Uint8Array|string) => createHash('sha256').update(x).digest();
const u32 = (v:number) => { const b=Buffer.alloc(4); b.writeUInt32BE(v); return b; };
const addr = (a:string) => Buffer.from(new Address(a).toScVal().toXDR('raw'));
const roundXdr = Buffer.from(xdr.ScVal.scvBytes(Buffer.from(roundId,'hex')).toXDR('raw'));
const netId = sha(network);
const ascii = (s:string) => Buffer.from(s,'utf8');
const block = (data:Uint8Array) => `[${Array.from(data).join(',')}]`;
const policyContext = (p:string) => `CC-POLICY-COMMITMENT-V1/${hashCanonicalJson({networkPassphrase:network,contractId:contract,assetId:asset,roundId,roundEpoch:epoch,participant:p,policyVersion:1})}`;
const obligationContext = `${network}/${contract}/${roundId}/${epoch}`;
const policy = (i:number, balance:string, cap:string, reserve:string, minReceipt:string) => ({address:parties[i], balance, max_debit:cap, min_receipt:minReceipt, policy_version:1, reserve});
const obligation = (i:number,amount:string,partialAllowed=false,id=ids[i]) => ({schema_version:1,obligation_id:id,debtor:parties[partialCycleMode?i%3:0],creditor:parties[partialCycleMode?(i+1)%3:i+1],asset_id:asset,amount,obligation_version:1,inventory_record_version:2,weight:partialCycleMode?[2,1,3,2][i]:i===0?2:1,partial_allowed:partialAllowed});
const ciphertexts = liveContext ? liveContext.ciphertext_hashes.map((digest: unknown) => {
  if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) throw new Error('Testnet ciphertext hashes must be 32-byte lowercase hex');
  return Buffer.from(digest, 'hex');
}) : Array.from({length: recordCount}, (_, i) => dynamicCiphertextMode && dynamicCiphertextSeed!==undefined
  ? sha(`CC private synthetic ciphertext digest v1/${dynamicCiphertextSeed}/${i}`)
  : sha(`synthetic ciphertext record ${i}`));
const policies = partialCycleMode
  ? openingRootDynamicSubsetCanonicalTieMode
    ? [policy(0,'10','1','0','0'),policy(1,'10','10','0','0'),policy(2,'10','10','0','0')]
    : [policy(0,'16','13','1','0'),policy(1,'15','12','1','1'),policy(2,'14','13','0','0')]
  : parties.map((_:string,i:number)=>policy(i,'123','123',partialPolicyMode?'5':'0',partialPolicyMode?'5':'0'));
const obligations = Array.from({length: recordCount}, (_, i) => obligation(i, openingRootAcceptedSubsetMode ? String([4,3,0,0][i]) : partialCycleFourMode ? String([4,3,2,1][i]) : partialCycleMode ? String([4,3,2][i]) : '123', openingRootMixedDynamicCountMode ? [true,false,true,false][i]! : partialMode && !openingRootIndivisibleDynamicCountMode,templateIds[i]));

function commitmentTemplate(name:string, value:unknown, context:string, saltIndex:number, patches:Array<[string,string]>):string {
  const pre = Buffer.from(obligationCommitmentPreimage(value,context,new Uint8Array(32)));
  const saltAt = Buffer.byteLength(`clearing-confidential/obligation-commitment/v1\0${context}\0`);
  const parts = [`    let mut ${name}: [u8; ${pre.length}] = ${block(pre)};`, `    for i in 0..32 { ${name}[${saltAt} + i] = salts[${saltIndex}][i]; }`];
  for (const [field, expr] of patches) {
    if (field === 'obligation_id') {
      const fieldValue = (value as Record<string, unknown>)[field];
      if (typeof fieldValue !== 'string' || !/^[0-9a-f]{64}$/.test(fieldValue)) throw new TypeError('Commitment field obligation_id must be 32 lowercase hexadecimal bytes');
      const needle = Buffer.from(`"${field}":"${fieldValue}"`);
      const start = pre.indexOf(needle);
      if (start < 0 || pre.indexOf(needle,start+1) >= 0) throw new Error('Ambiguous fixed template obligation_id');
      const digitAt = start + Buffer.byteLength(`"${field}":"`);
      parts.push(`    for i in 0..32 { ${name}[${digitAt} + i * 2] = ascii_hex(${expr}[i] / 16); ${name}[${digitAt} + i * 2 + 1] = ascii_hex(${expr}[i] % 16); }`);
      continue;
    }
    const shortNumeric = field === 'reserve' || field === 'min_receipt';
    const fieldValue = (value as Record<string, unknown>)[field];
    if (typeof fieldValue !== 'string' || !/^(0|[1-9][0-9]*)$/.test(fieldValue)) throw new TypeError(`Commitment field ${field} must be a decimal string`);
    const placeholder = fieldValue;
    const needle = Buffer.from(`"${field}":"${placeholder}"`);
    const start = pre.indexOf(needle);
    if (start < 0 || pre.indexOf(needle,start+1) >= 0) throw new Error(`Ambiguous fixed template ${field}`);
    const digitAt = start + Buffer.byteLength(`"${field}":"`);
    if (shortNumeric || placeholder.length === 1) parts.push(`    ${name}[${digitAt}] = (${expr} + 48) as u8;`);
    else if (placeholder.length === 3) parts.push(
      `    ${name}[${digitAt}] = ((${expr} / 100) + 48) as u8;`,
      `    ${name}[${digitAt+1}] = (((${expr} / 10) % 10) + 48) as u8;`,
      `    ${name}[${digitAt+2}] = ((${expr} % 10) + 48) as u8;`,
    );
    else for (let index = 0; index < placeholder.length; index++) {
      const divisor = 10 ** (placeholder.length - index - 1);
      const digit = index === placeholder.length - 1 ? `(${expr} % 10)` : `((${expr} / ${divisor}) % 10)`;
      parts.push(`    ${name}[${digitAt+index}] = (${digit} + 48) as u8;`);
    }
  }
  parts.push(`    let ${name}_hash = fixed_sha256(${name});`);
  return parts.join('\n');
}
const obligationCommitmentTemplates = obligations.slice(0,openingRootCount2Mode?rootRecordCount:obligations.length).map((value:unknown,i:number) => {
  if (openingRootDynamicSubsetMode) {
    const patches:Array<[string,string]> = [
      ...(openingRootDynamicSubsetCanonicalTieMode ? [['obligation_id',`record_id_${i}`] as [string,string]] : []),
      ['amount',`amount[${i}]`],
    ];
    return [commitmentTemplate(`obligation_${i}_opening`,value,obligationContext,i+3,patches),
      `    let obligation_${i}_hash: [u8; 32] = if accepted[${i}] { obligation_${i}_opening_hash } else { opaque_commitments[${i}] };`].join('\n');
  }
  if (openingRootAcceptedSubsetMode && i >= 2) return `    let obligation_${i}_hash: [u8; 32] = opaque_commitments[${i - 2}];`;
  const patches:Array<[string,string]> = [
    ...(dynamicIdsMode?[['obligation_id',`record_id_${i}`] as [string,string]]:[]),
    ['amount',`amount[${i}]`],
  ];
  if (!openingRootMixedDynamicCountMode) return commitmentTemplate(`obligation_${i}`,value,obligationContext,i+3,patches);
  const indivisibleValue = { ...(value as Record<string,unknown>), partial_allowed:false };
  const partialValue = { ...(value as Record<string,unknown>), partial_allowed:true };
  return [
    commitmentTemplate(`obligation_${i}_indivisible`,indivisibleValue,obligationContext,i+3,patches),
    commitmentTemplate(`obligation_${i}_partial`,partialValue,obligationContext,i+3,patches),
    `    let obligation_${i}_hash = if partial_allowed[${i}] { obligation_${i}_partial_hash } else { obligation_${i}_indivisible_hash };`,
  ].join('\n');
});
type Segment = Buffer | {name:string;bytes?:number};
function rootTemplate(name:string, segments:Segment[]):string {
  const patches:Array<{offset:number,name:string,bytes:number}> = [];
  let offset=0; const buffers:Buffer[]=[];
  for (const segment of segments) {
    if (Buffer.isBuffer(segment)) { buffers.push(segment); offset+=segment.length; }
    else { const bytes=segment.bytes??32; if(bytes!==32&&bytes!==4)throw new Error('Unsupported root-template field width'); patches.push({offset,name:segment.name,bytes}); buffers.push(Buffer.alloc(bytes)); offset+=bytes; }
  }
  const data = Buffer.concat(buffers);
  return [`    let mut ${name}: [u8; ${data.length}] = ${block(data)};`, ...patches.map(p=>p.bytes===32?`    for i in 0..32 { ${name}[${p.offset} + i] = ${p.name}[i]; }`:[`    ${name}[${p.offset}] = (${p.name} >> 24) as u8;`,`    ${name}[${p.offset+1}] = (${p.name} >> 16) as u8;`,`    ${name}[${p.offset+2}] = (${p.name} >> 8) as u8;`,`    ${name}[${p.offset+3}] = ${p.name} as u8;`].join('\n')), `    let ${name}_hash = fixed_sha256(${name});`].join('\n');
}
const policySegments:Segment[] = [ascii('CC-POLICY-ROOT-V1'),netId,addr(contract),Buffer.from(roundId,'hex'),u32(3)];
for (let i=0;i<3;i++) policySegments.push(addr(parties[i]),u32(1),{name:`policy_${i}_hash`});
const invHeader:Segment[] = [ascii('CC-ROUND-INVENTORY-V1'),netId,addr(contract),roundXdr,{name:'policy_root_hash'},u32(expiresLedger),u32(rootRecordCount)];
const recs:Segment[]=[];
for (let i=0;i<recordCount;i++) recs.push(dynamicIdsMode?{name:`record_id_${i}`}:Buffer.from(ids[i],'hex'),addr(parties[partialCycleMode?i%3:0]),addr(parties[partialCycleMode?(i+1)%3:i+1]),{name:`obligation_${i}_hash`},dynamicCiphertextMode?{name:`ciphertext_hash_${i}`}:ciphertexts[i],u32(2),openingRootDynamicSubsetMode?{name:`record_state_${i}`,bytes:4}:u32(openingRootAcceptedSubsetMode && i >= 2 ? 2 : 1));
const openingRootTemplate = (count = rootRecordCount, suffix = '', selectedAcceptedIndexes?:number[], acceptedRootSuffix = '') => {
  const segments:Segment[]=[ascii('CC-OPENING-ATTESTATION-ROOT-V1'),netId,addr(contract),Buffer.from(roundId,'hex'),
    {name:'policy_root_hash'},{name:dynamicCountMode?`inventory_root_${count}_hash`:'inventory_root_hash'},{name:openingRootDynamicSubsetMode?`accepted_root${acceptedRootSuffix}_hash`:dynamicCountMode?`accepted_root_${count}_hash`:'accepted_root_hash'},
    u32(expiresLedger),u32(openingRootSubsetMode ? recordCount : count),u32(selectedAcceptedIndexes?.length ?? (openingRootAcceptedSubsetMode ? 2 : count))];
  const openingIndexes = selectedAcceptedIndexes ?? (openingRootAcceptedSubsetMode ? [0,1] : Array.from({length:count},(_,i)=>i));
  for(const i of openingIndexes) segments.push({name:`record_id_${i}`},u32(2),addr(parties[(i+1)%3]),
    {name:`obligation_${i}_hash`},{name:`ciphertext_hash_${i}`},{name:`attestation_digest_${i}`});
  return rootTemplate(`opening_root${suffix}`,segments);
};
const hashSource=readFileSync(path.join(dir,'fixed-sha256.nr'),'utf8');
const old=readFileSync(path.join(root,'experiments/ultrahonk/src/main.nr'),'utf8');
const financial=old.slice(old.indexOf('fn candidate('),old.indexOf('\nfn main('));
const acceptedIndexesForMask=(mask:number)=>Array.from({length:4},(_,i)=>i).filter(i=>((mask>>i)&1)===1);
const acceptedPatternMatches=(mask:number)=>Array.from({length:4},(_,i)=>((mask>>i)&1)?`accepted[${i}]`:`!accepted[${i}]`).join(' & ');
const dynamicSubsetRootSelector=(rootName:string,variableName:string)=>[
  ...Array.from({length:15},(_,mask)=>`    let ${variableName}_matches_${mask} = ${acceptedPatternMatches(mask)};`),
  `    let ${variableName} = if ${variableName}_matches_0 { ${rootName}_0_hash } `+
    Array.from({length:14},(_,index)=>index+1).map(mask=>`else if ${variableName}_matches_${mask} { ${rootName}_${mask}_hash } `).join('')+
    `else { ${rootName}_15_hash };`,
].join('\n');
const templates = [
  ...(openingRootDynamicSubsetMode?Array.from({length:4},(_,i)=>`    let record_state_${i}: u32 = if accepted[${i}] { 1 } else { 2 };`):[]),
  ...(dynamicIdsMode?ids.slice(0,openingRootCount2Mode?rootRecordCount:ids.length).map((_:string,i:number)=>`    let record_id_${i}: [u8; 32] = record_ids[${i}];`):[]),
  ...(dynamicCiphertextMode?ids.slice(0,openingRootCount2Mode?rootRecordCount:ids.length).map((_:string,i:number)=>`    let ciphertext_hash_${i}: [u8; 32] = ciphertext_hashes[${i}];`):[]),
  ...(openingRootMode?ids.slice(0,openingRootCount2Mode?rootRecordCount:ids.length).map((_:string,i:number)=>`    let attestation_digest_${i}: [u8; 32] = opening_attestation_digests[${i}];`):[]),
  ...policies.map((v:unknown,i:number)=>commitmentTemplate(`policy_${i}`,v,policyContext(parties[i]),i, [
    ['balance',`balance[${i}]`],['max_debit',`spend_cap[${i}]`],
    ...(partialPolicyMode || partialCycleMode ? [['reserve',`reserve[${i}]`],['min_receipt',`min_receipt[${i}]`] as [string,string][]] : []),
  ])),
  ...obligationCommitmentTemplates,
  rootTemplate('policy_root',policySegments),
  ...(openingRootDynamicSubsetMode ? [
    rootTemplate('inventory_root',[...invHeader,...recs]),
    ...Array.from({length:16},(_,mask)=>rootTemplate(`accepted_root_${mask}`,[...invHeader,ascii('ACCEPTED'),...acceptedIndexesForMask(mask).flatMap(i=>recs.slice(i*7,(i+1)*7))])),
    ...Array.from({length:16},(_,mask)=>openingRootTemplate(4,`_${mask}`,acceptedIndexesForMask(mask),`_${mask}`)),
  ] : dynamicCountMode ? [2,3,4].flatMap(count => {
    const countHeader:Segment[] = [ascii('CC-ROUND-INVENTORY-V1'),netId,addr(contract),roundXdr,{name:'policy_root_hash'},u32(expiresLedger),u32(count)];
    const countRecords = recs.slice(0,count*7);
    return [rootTemplate(`inventory_root_${count}`,[...countHeader,...countRecords]),rootTemplate(`accepted_root_${count}`,[...countHeader,ascii('ACCEPTED'),...countRecords])];
  }) : [
    rootTemplate('inventory_root',[...invHeader,...(openingRootMode?recs.slice(0,rootRecordCount*7):recs)]),
    rootTemplate('accepted_root',[...invHeader,ascii('ACCEPTED'),...(openingRootAcceptedSubsetMode?recs.slice(0,14):openingRootMode?recs.slice(0,rootRecordCount*7):recs)]),
  ]),
  ...(openingRootAnyMode && !openingRootDynamicSubsetMode ? (dynamicCountMode ? [2,3,4].map(count => openingRootTemplate(count,`_${count}`)) : [openingRootTemplate()]) : []),
].join('\n');
const indivisibleSource = `${hashSource}\n${financial}\nfn main(\n    expected_policy_root: pub [u8; 32], expected_inventory_root: pub [u8; 32], expected_accepted_root: pub [u8; 32],\n    transfer_high: pub u16, transfer_low: pub u16,\n    amount: [u8; 2], balance: [u8; 3], spend_cap: [u8; 3], salts: [[u8; 32]; 5], selected_high: bool, selected_low: bool,\n) {\n    for i in 0..2 { assert(amount[i] >= 100 & amount[i] <= 199); }\n    for i in 0..3 { assert(balance[i] >= 100 & balance[i] <= 199); assert(spend_cap[i] >= 100 & spend_cap[i] <= 199); }\n${templates}\n    assert(policy_root_hash == expected_policy_root);\n    assert(inventory_root_hash == expected_inventory_root);\n    assert(accepted_root_hash == expected_accepted_root);\n    let reserve: [u8; 3] = [0,0,0];\n    let floor: [u8; 3] = [0,0,0];\n    let chosen = candidate(amount[0], amount[1], balance, reserve, spend_cap, floor, selected_high, selected_low);\n    assert(chosen.0);\n    let alternatives = [candidate(amount[0],amount[1],balance,reserve,spend_cap,floor,false,false), candidate(amount[0],amount[1],balance,reserve,spend_cap,floor,false,true), candidate(amount[0],amount[1],balance,reserve,spend_cap,floor,true,false), candidate(amount[0],amount[1],balance,reserve,spend_cap,floor,true,true)];\n    for i in 0..4 { let other=alternatives[i]; assert(!other.0 | (chosen.1 > other.1) | ((chosen.1 == other.1) & (chosen.2 > other.2)) | ((chosen.1 == other.1) & (chosen.2 == other.2) & (chosen.3 <= other.3))); }\n    assert(transfer_high == if selected_high { amount[0] as u16 } else { 0 });\n    assert(transfer_low == if selected_low { amount[1] as u16 } else { 0 });\n}\n`;
const partialPolicySource = `${hashSource}\nfn main(\n    expected_policy_root: pub [u8; 32], expected_inventory_root: pub [u8; 32], expected_accepted_root: pub [u8; 32],\n    transfer_high: pub u16, transfer_low: pub u16,\n    amount: [u8; 2], balance: [u8; 3], spend_cap: [u8; 3], reserve: [u8; 3], min_receipt: [u8; 3], salts: [[u8; 32]; 5], discharge_high: u8, discharge_low: u8,\n) {\n    for i in 0..2 { assert(amount[i] >= 100 & amount[i] <= 199); }\n    for i in 0..3 { assert(balance[i] >= 100 & balance[i] <= 199); assert(spend_cap[i] >= 100 & spend_cap[i] <= 199); assert(reserve[i] <= balance[i]); assert(min_receipt[i] <= 199); }\n${templates}\n    assert(policy_root_hash == expected_policy_root);\n    assert(inventory_root_hash == expected_inventory_root);\n    assert(accepted_root_hash == expected_accepted_root);\n    assert(min_receipt[0] == 0);\n    assert(min_receipt[1] <= amount[0]);\n    assert(min_receipt[2] <= amount[1]);\n    let available_balance = balance[0] - reserve[0];\n    let capacity = if available_balance < spend_cap[0] { available_balance } else { spend_cap[0] };\n    assert(min_receipt[1] + min_receipt[2] <= capacity);\n    let remaining_after_floors = capacity - min_receipt[1] - min_receipt[2];\n    let high_room = amount[0] - min_receipt[1];\n    let high_extra = if high_room < remaining_after_floors { high_room } else { remaining_after_floors };\n    let high = min_receipt[1] + high_extra;\n    let low_room = amount[1] - min_receipt[2];\n    let remaining_after_high = remaining_after_floors - high_extra;\n    let low_extra = if low_room < remaining_after_high { low_room } else { remaining_after_high };\n    let low = min_receipt[2] + low_extra;\n    assert(high + low <= spend_cap[0]);\n    assert(high + low + reserve[0] <= balance[0]);\n    assert(discharge_high == high);\n    assert(discharge_low == low);\n    assert(transfer_high == discharge_high as u16);\n    assert(transfer_low == discharge_low as u16);\n}\n`;
const partialSource = readFileSync(path.join(dir,'generated-partial-star.nr'),'utf8');
const boundedPolicySource = partialPolicySource
  .replace('assert(reserve[i] <= balance[i]); assert(min_receipt[i] <= 199);', 'assert(reserve[i] <= 9); assert(min_receipt[i] <= 9);')
  .replace('assert(min_receipt[1] + min_receipt[2] <= capacity);', 'assert((min_receipt[1] as u16) + (min_receipt[2] as u16) <= capacity as u16);')
  .replace('assert(high + low <= spend_cap[0]);', 'assert((high as u16) + (low as u16) <= spend_cap[0] as u16);')
  .replace('assert(high + low + reserve[0] <= balance[0]);', 'assert((high as u16) + (low as u16) + (reserve[0] as u16) <= balance[0] as u16);');
const partialCycleTieConstraint = partialCycleUniqueMode || partialCycleFourMode ? `
        let same_discharge = (d0 as u8 == discharge[0]) & (d1 as u8 == discharge[1]) & (d2 as u8 == discharge[2]);
        assert(!other.0 | !same_weight | !same_total | !same_cash | same_discharge);
        assert(!other.0 | dominated);
` : '        assert(!other.0 | dominated);';
const partialCycleSource = `${hashSource}
fn candidate(amount: [u8; 3], balance: [u8; 3], spend_cap: [u8; 3], reserve: [u8; 3], min_receipt: [u8; 3], d0: u8, d1: u8, d2: u8) -> (bool, u32, u32, u32) {
    let n0 = (d0 as i16) - (d2 as i16);
    let n1 = (d1 as i16) - (d0 as i16);
    let n2 = (d2 as i16) - (d1 as i16);
    let floor0 = if min_receipt[0] == 0 { true } else { n0 <= -(min_receipt[0] as i16) };
    let floor1 = if min_receipt[1] == 0 { true } else { n1 <= -(min_receipt[1] as i16) };
    let floor2 = if min_receipt[2] == 0 { true } else { n2 <= -(min_receipt[2] as i16) };
    let feasible = d0 <= amount[0] & d1 <= amount[1] & d2 <= amount[2]
        & n0 <= spend_cap[0] as i16 & n1 <= spend_cap[1] as i16 & n2 <= spend_cap[2] as i16
        & (balance[0] as i16) - n0 >= reserve[0] as i16
        & (balance[1] as i16) - n1 >= reserve[1] as i16
        & (balance[2] as i16) - n2 >= reserve[2] as i16
        & floor0 & floor1 & floor2;
    let cash0 = if n0 > 0 { n0 as u32 } else { 0 };
    let cash1 = if n1 > 0 { n1 as u32 } else { 0 };
    let cash2 = if n2 > 0 { n2 as u32 } else { 0 };
    (feasible, 2 * (d0 as u32) + (d1 as u32) + 3 * (d2 as u32), (d0 as u32) + (d1 as u32) + (d2 as u32), cash0 + cash1 + cash2)
}
fn main(
    expected_policy_root: pub [u8; 32], expected_inventory_root: pub [u8; 32], expected_accepted_root: pub [u8; 32],
    transfer_high: pub u16, transfer_low: pub u16,
    amount: [u8; 3], balance: [u8; 3], spend_cap: [u8; 3], reserve: [u8; 3], min_receipt: [u8; 3], salts: [[u8; 32]; 6], discharge: [u8; 3],
) {
    for i in 0..3 { assert(amount[i] >= 1 & amount[i] <= 4); }
    for i in 0..3 {
        assert(balance[i] >= 10 & balance[i] <= 19);
        assert(spend_cap[i] >= 10 & spend_cap[i] <= 19);
        assert(reserve[i] <= 9 & reserve[i] <= balance[i]);
        assert(min_receipt[i] <= 9);
    }
${templates}
    assert(policy_root_hash == expected_policy_root);
    assert(inventory_root_hash == expected_inventory_root);
    assert(accepted_root_hash == expected_accepted_root);
    assert(transfer_high <= 4 & transfer_low <= 4);
    let chosen = candidate(amount, balance, spend_cap, reserve, min_receipt, discharge[0], discharge[1], discharge[2]);
    assert(chosen.0);
    let n0 = (discharge[0] as i16) - (discharge[2] as i16);
    let n1 = (discharge[1] as i16) - (discharge[0] as i16);
    let n2 = (discharge[2] as i16) - (discharge[1] as i16);
    assert(n0 >= 0 & n1 <= 0 & n2 <= 0);
    assert((n0 as u16) == transfer_high + transfer_low);
    assert((-n1) as u16 == transfer_high);
    assert((-n2) as u16 == transfer_low);
    for d0 in 0..5 { for d1 in 0..5 { for d2 in 0..5 {
        let other = candidate(amount, balance, spend_cap, reserve, min_receipt, d0 as u8, d1 as u8, d2 as u8);
        let same_weight = chosen.1 == other.1;
        let same_total = chosen.2 == other.2;
        let same_cash = chosen.3 == other.3;
        let lex_greater = (d0 as u8 > discharge[0])
            | ((d0 as u8 == discharge[0]) & (d1 as u8 > discharge[1]))
            | ((d0 as u8 == discharge[0]) & (d1 as u8 == discharge[1]) & (d2 as u8 > discharge[2]));
        let dominated = (chosen.1 > other.1)
            | (same_weight & (chosen.2 > other.2))
            | (same_weight & same_total & (chosen.3 < other.3))
            | (same_weight & same_total & same_cash & !lex_greater);
${partialCycleTieConstraint}
    } } }
}
`;
const partialCycleFourSource = `${hashSource}${openingRootMode?`\nfn ascii_hex(nibble: u8) -> u8 { if nibble < 10 { nibble + 48 } else { nibble + 87 } }
fn equal_digest(left: [u8; 32], right: [u8; 32]) -> bool { let mut equal = true; for i in 0..32 { equal = equal & (left[i] == right[i]); } equal }
`:''}
fn candidate(amount: [u8; 4], balance: [u8; 3], spend_cap: [u8; 3], reserve: [u8; 3], min_receipt: [u8; 3], d0: u8, d1: u8, d2: u8, d3: u8) -> (bool, u32, u32, u32) {
    let n0 = (d0 as i16) + (d3 as i16) - (d2 as i16);
    let n1 = (d1 as i16) - (d0 as i16) - (d3 as i16);
    let n2 = (d2 as i16) - (d1 as i16);
    let floor0 = if min_receipt[0] == 0 { true } else { n0 <= -(min_receipt[0] as i16) };
    let floor1 = if min_receipt[1] == 0 { true } else { n1 <= -(min_receipt[1] as i16) };
    let floor2 = if min_receipt[2] == 0 { true } else { n2 <= -(min_receipt[2] as i16) };
    let feasible = d0 <= amount[0] & d1 <= amount[1] & d2 <= amount[2] & d3 <= amount[3]
        & n0 <= spend_cap[0] as i16 & n1 <= spend_cap[1] as i16 & n2 <= spend_cap[2] as i16
        & (balance[0] as i16) - n0 >= reserve[0] as i16
        & (balance[1] as i16) - n1 >= reserve[1] as i16
        & (balance[2] as i16) - n2 >= reserve[2] as i16
        & floor0 & floor1 & floor2;
    let cash0 = if n0 > 0 { n0 as u32 } else { 0 };
    let cash1 = if n1 > 0 { n1 as u32 } else { 0 };
    let cash2 = if n2 > 0 { n2 as u32 } else { 0 };
    (feasible, 2 * (d0 as u32) + (d1 as u32) + 3 * (d2 as u32) + 2 * (d3 as u32), (d0 as u32) + (d1 as u32) + (d2 as u32) + (d3 as u32), cash0 + cash1 + cash2)
}
fn main(
    expected_policy_root: pub [u8; 32], expected_inventory_root: pub [u8; 32], expected_accepted_root: pub [u8; 32],${openingRootMode?' expected_opening_root: pub [u8; 32],':''}
    transfer_high: pub u16, transfer_low: pub u16,${openingRootMode?' record_ids: [[u8; 32]; 4], ciphertext_hashes: [[u8; 32]; 4], opening_attestation_digests: [[u8; 32]; 4],':''}${openingRootAcceptedSubsetMode?' opaque_commitments: [[u8; 32]; 2],':''}
    amount: [u8; 4], balance: [u8; 3], spend_cap: [u8; 3], reserve: [u8; 3], min_receipt: [u8; 3], salts: [[u8; 32]; 7], discharge: [u8; 4],
) {
${openingRootCount2Mode || openingRootAcceptedSubsetMode?'    for i in 0..2 { assert(amount[i] >= 1 & amount[i] <= 4); }\n    assert((amount[2] == 0) & (amount[3] == 0));\n    assert((discharge[2] == 0) & (discharge[3] == 0));':'    for i in 0..4 { assert(amount[i] >= 1 & amount[i] <= 4); }'}
    for i in 0..3 {
        assert(balance[i] >= 10 & balance[i] <= 19);
        assert(spend_cap[i] >= 10 & spend_cap[i] <= 19);
        assert(reserve[i] <= 9 & reserve[i] <= balance[i]);
        assert(min_receipt[i] <= 9);
    }
${templates}${openingRootMode?openingRootCount2Mode?`\n    assert(!equal_digest(record_ids[0],record_ids[1]));`:`\n    assert(!equal_digest(record_ids[0],record_ids[1])); assert(!equal_digest(record_ids[0],record_ids[2])); assert(!equal_digest(record_ids[0],record_ids[3]));
    assert(!equal_digest(record_ids[1],record_ids[2])); assert(!equal_digest(record_ids[1],record_ids[3])); assert(!equal_digest(record_ids[2],record_ids[3]));`:''}
    assert(policy_root_hash == expected_policy_root);
    assert(inventory_root_hash == expected_inventory_root);
    assert(accepted_root_hash == expected_accepted_root);${openingRootMode?'\n    assert(opening_root_hash == expected_opening_root);':''}
    assert(transfer_high <= 10 & transfer_low <= 10);
    let chosen = candidate(amount, balance, spend_cap, reserve, min_receipt, discharge[0], discharge[1], discharge[2], discharge[3]);
    assert(chosen.0);
    let n0 = (discharge[0] as i16) + (discharge[3] as i16) - (discharge[2] as i16);
    let n1 = (discharge[1] as i16) - (discharge[0] as i16) - (discharge[3] as i16);
    let n2 = (discharge[2] as i16) - (discharge[1] as i16);
    assert(n0 >= 0 & n1 <= 0 & n2 <= 0);
    assert((n0 as u16) == transfer_high + transfer_low);
    assert((-n1) as u16 == transfer_high);
    assert((-n2) as u16 == transfer_low);
    for d0 in 0..5 { for d1 in 0..5 { for d2 in 0..5 { for d3 in 0..5 {
        let other = candidate(amount, balance, spend_cap, reserve, min_receipt, d0 as u8, d1 as u8, d2 as u8, d3 as u8);
        let same_weight = chosen.1 == other.1;
        let same_total = chosen.2 == other.2;
        let same_cash = chosen.3 == other.3;
        let same_discharge = (d0 as u8 == discharge[0]) & (d1 as u8 == discharge[1]) & (d2 as u8 == discharge[2]) & (d3 as u8 == discharge[3]);
        let lex_greater = (d0 as u8 > discharge[0])
            | ((d0 as u8 == discharge[0]) & (d1 as u8 > discharge[1]))
            | ((d0 as u8 == discharge[0]) & (d1 as u8 == discharge[1]) & (d2 as u8 > discharge[2]))
            | ((d0 as u8 == discharge[0]) & (d1 as u8 == discharge[1]) & (d2 as u8 == discharge[2]) & (d3 as u8 > discharge[3]));
        let dominated = (chosen.1 > other.1)
            | (same_weight & (chosen.2 > other.2))
            | (same_weight & same_total & (chosen.3 < other.3))
            | (same_weight & same_total & same_cash & !lex_greater);
        assert(!other.0 | !same_weight | !same_total | !same_cash | same_discharge);
        assert(!other.0 | dominated);
    } } } }
}
`;
const candidateCycleFourBase = partialCycleFourSource.slice(partialCycleFourSource.indexOf('fn candidate('), partialCycleFourSource.indexOf('\nfn main('));
const candidateCycleFour = openingRootIndivisibleDynamicCountMode
  ? candidateCycleFourBase.replace(
      '    let feasible = d0 <= amount[0] & d1 <= amount[1] & d2 <= amount[2] & d3 <= amount[3]',
      '    let indivisible_ok = ((d0 == 0) | (d0 == amount[0])) & ((d1 == 0) | (d1 == amount[1])) & ((d2 == 0) | (d2 == amount[2])) & ((d3 == 0) | (d3 == amount[3]));\n    let feasible = indivisible_ok & d0 <= amount[0] & d1 <= amount[1] & d2 <= amount[2] & d3 <= amount[3]',
    )
  : candidateCycleFourBase;
const dynamicIdFunctions = `${openingRootDynamicSubsetMode?'':'fn ascii_hex(nibble: u8) -> u8 { if nibble < 10 { nibble + 48 } else { nibble + 87 } }\n'}fn equal_digest(left: [u8; 32], right: [u8; 32]) -> bool {
    let mut equal = true;
    for i in 0..32 { equal = equal & (left[i] == right[i]); }
    equal
}
`;
const dynamicIdUniqueness = dynamicIdsMode ? [0,1,2,3].flatMap(i => [0,1,2,3].filter(j => j>i).map(j => `    let record_id_hash_${i} = fixed_sha256(record_id_${i}); let record_id_hash_${j} = fixed_sha256(record_id_${j});\n    assert((record_count <= ${i} as u8) | (record_count <= ${j} as u8) | !equal_digest(record_id_hash_${i}, record_id_hash_${j}));`)).join('\n') : '';
const selectedPartialAllowed = openingRootMixedDynamicCountMode
  ? `let selected_partial_allowed = (partial_allowed[0] | (discharge[0] == 0) | (discharge[0] == amount[0]))
        & (partial_allowed[1] | (discharge[1] == 0) | (discharge[1] == amount[1]))
        & (partial_allowed[2] | (discharge[2] == 0) | (discharge[2] == amount[2]))
        & (partial_allowed[3] | (discharge[3] == 0) | (discharge[3] == amount[3]));
    assert(selected_partial_allowed);`
  : '';
const alternativePartialAllowed = openingRootMixedDynamicCountMode
  ? `let other_partial_allowed = (partial_allowed[0] | (d0 as u8 == 0) | (d0 as u8 == amount[0]))
            & (partial_allowed[1] | (d1 as u8 == 0) | (d1 as u8 == amount[1]))
            & (partial_allowed[2] | (d2 as u8 == 0) | (d2 as u8 == amount[2]))
            & (partial_allowed[3] | (d3 as u8 == 0) | (d3 as u8 == amount[3]));
        let other_feasible = other.0 & other_partial_allowed;`
  : '';
const dynamicRootChecks = openingRootDynamicSubsetMode
  ? [
      '    assert(inventory_root_hash == expected_inventory_root);',
      dynamicSubsetRootSelector('accepted_root','computed_accepted_root'),
      dynamicSubsetRootSelector('opening_root','computed_opening_root'),
      '    assert(computed_accepted_root == expected_accepted_root);',
      '    assert(computed_opening_root == expected_opening_root);',
    ].join('\n')
  : `    let computed_inventory_root = if record_count == 2 { inventory_root_2_hash } else if record_count == 3 { inventory_root_3_hash } else { inventory_root_4_hash };
    let computed_accepted_root = if record_count == 2 { accepted_root_2_hash } else if record_count == 3 { accepted_root_3_hash } else { accepted_root_4_hash };
    assert(computed_inventory_root == expected_inventory_root);
    assert(computed_accepted_root == expected_accepted_root);${openingRootMode?`\n    let computed_opening_root = if record_count == 2 { opening_root_2_hash } else if record_count == 3 { opening_root_3_hash } else { opening_root_4_hash };\n    assert(computed_opening_root == expected_opening_root);`:''}`;
const partialCycleDynamicSource = `${hashSource}${dynamicIdsMode?`\n${dynamicIdFunctions}`:''}
${candidateCycleFour}
fn main(
    expected_policy_root: pub [u8; 32], expected_inventory_root: pub [u8; 32], expected_accepted_root: pub [u8; 32],${openingRootMode?' expected_opening_root: pub [u8; 32],':''}
    transfer_high: pub u16, transfer_low: pub u16,
    record_count: u8, ${openingRootDynamicSubsetMode?'accepted: [bool; 4], ':''}${openingRootMixedDynamicCountMode?'partial_allowed: [bool; 4], ':''}${dynamicIdsMode?'record_ids: [[u8; 32]; 4], ':''}${dynamicCiphertextMode?'ciphertext_hashes: [[u8; 32]; 4], ':''}${openingRootMode?'opening_attestation_digests: [[u8; 32]; 4], ':''}${openingRootDynamicSubsetMode?'opaque_commitments: [[u8; 32]; 4], ':''}amount: [u8; 4], balance: [u8; 3], spend_cap: [u8; 3], reserve: [u8; 3], min_receipt: [u8; 3], salts: [[u8; 32]; 7], discharge: [u8; 4],
) {
    ${openingRootDynamicSubsetMode?'assert(record_count == 4);':'assert(record_count >= 2 & record_count <= 4);'}
    for i in 0..4 {
${openingRootDynamicSubsetMode
  ? '        assert((accepted[i] & (amount[i] >= 1) & (amount[i] <= 4)) | (!accepted[i] & (amount[i] == 0)));\n\n'
  : `        assert((record_count > i as u8) | ((amount[i] == 0) & (discharge[i] == 0)));\n        assert((record_count <= i as u8) | ((amount[i] >= 1) & (amount[i] <= 4)));\n${openingRootMixedDynamicCountMode ? '        assert((record_count > i as u8) | !partial_allowed[i]);\n' : ''}`}    }
    for i in 0..3 {
        assert(balance[i] >= 10 & balance[i] <= 19);
        assert(spend_cap[i] >= 10 & spend_cap[i] <= 19);
        assert(reserve[i] <= 9 & reserve[i] <= balance[i]);
        assert(min_receipt[i] <= 9);
    }
${templates}${dynamicIdUniqueness?`\n${dynamicIdUniqueness}`:''}
    assert(policy_root_hash == expected_policy_root);
${dynamicRootChecks}
    assert(transfer_high <= 10 & transfer_low <= 10);
    let chosen = candidate(amount, balance, spend_cap, reserve, min_receipt, discharge[0], discharge[1], discharge[2], discharge[3]);
    assert(chosen.0);
${openingRootMixedDynamicCountMode ? `    ${selectedPartialAllowed}\n` : ''}    let n0 = (discharge[0] as i16) + (discharge[3] as i16) - (discharge[2] as i16);
    let n1 = (discharge[1] as i16) - (discharge[0] as i16) - (discharge[3] as i16);
    let n2 = (discharge[2] as i16) - (discharge[1] as i16);
    assert(n0 >= 0 & n1 <= 0 & n2 <= 0);
    assert((n0 as u16) == transfer_high + transfer_low);
    assert((-n1) as u16 == transfer_high);
    assert((-n2) as u16 == transfer_low);
    for d0 in 0..5 { for d1 in 0..5 { for d2 in 0..5 { for d3 in 0..5 {
        let other = candidate(amount, balance, spend_cap, reserve, min_receipt, d0 as u8, d1 as u8, d2 as u8, d3 as u8);
${openingRootMixedDynamicCountMode ? `        ${alternativePartialAllowed}\n` : ''}        let same_weight = chosen.1 == other.1;
        let same_total = chosen.2 == other.2;
        let same_cash = chosen.3 == other.3;
        let same_discharge = (d0 as u8 == discharge[0]) & (d1 as u8 == discharge[1]) & (d2 as u8 == discharge[2]) & (d3 as u8 == discharge[3]);
        let lex_greater = (d0 as u8 > discharge[0])
            | ((d0 as u8 == discharge[0]) & (d1 as u8 > discharge[1]))
            | ((d0 as u8 == discharge[0]) & (d1 as u8 == discharge[1]) & (d2 as u8 > discharge[2]))
            | ((d0 as u8 == discharge[0]) & (d1 as u8 == discharge[1]) & (d2 as u8 == discharge[2]) & (d3 as u8 > discharge[3]));
        let dominated = (chosen.1 > other.1)
            | (same_weight & (chosen.2 > other.2))
            | (same_weight & same_total & (chosen.3 < other.3))
            | (same_weight & same_total & same_cash & !lex_greater);
        assert(!${openingRootMixedDynamicCountMode ? 'other_feasible' : 'other.0'} | !same_weight | !same_total | !same_cash | same_discharge);
        assert(!${openingRootMixedDynamicCountMode ? 'other_feasible' : 'other.0'} | dominated);
    } } } }
}
`;
const sourceBase = openingRootDynamicSubsetMode || (dynamicCountMode && openingRootMode) ? partialCycleDynamicSource : openingRootMode ? partialCycleFourSource : dynamicCountMode ? partialCycleDynamicSource : partialCycleFourMode ? partialCycleFourSource : partialCycleMode ? partialCycleSource : partialPolicyMode ? boundedPolicySource : partialMode ? partialSource : indivisibleSource;
function replaceCircuitOnce(sourceText:string, before:string, after:string, label:string):string {
  const first=sourceText.indexOf(before);
  if(first<0 || sourceText.indexOf(before,first+before.length)>=0) throw new Error(`Expected exactly one ${label} in generated circuit`);
  return `${sourceText.slice(0,first)}${after}${sourceText.slice(first+before.length)}`;
}
function packInventoryRootFields(sourceText:string):string {
  const oldSignature='expected_policy_root: pub [u8; 32], expected_inventory_root: pub [u8; 32], expected_accepted_root: pub [u8; 32], expected_opening_root: pub [u8; 32],';
  const newSignature='expected_policy_root_hi: pub u128, expected_policy_root_lo: pub u128, expected_inventory_root_hi: pub u128, expected_inventory_root_lo: pub u128, expected_accepted_root_hi: pub u128, expected_accepted_root_lo: pub u128, expected_opening_root_hi: pub u128, expected_opening_root_lo: pub u128,';
  let packed=replaceCircuitOnce(sourceText,oldSignature,newSignature,'public root signature');
  const helper='fn root_limb(root: [u8; 32], offset: u32) -> u128 {\n    let mut packed: u128 = 0;\n    for i in 0..16 { packed = packed * 256 + root[offset + i] as u128; }\n    packed\n}\n';
  packed=replaceCircuitOnce(packed,'fn main(',`${helper}fn main(`,'main declaration');
  for (const [old, replacement] of [
    ['assert(policy_root_hash == expected_policy_root);','assert(root_limb(policy_root_hash, 0) == expected_policy_root_hi);\n    assert(root_limb(policy_root_hash, 16) == expected_policy_root_lo);'],
    ['assert(inventory_root_hash == expected_inventory_root);','assert(root_limb(inventory_root_hash, 0) == expected_inventory_root_hi);\n    assert(root_limb(inventory_root_hash, 16) == expected_inventory_root_lo);'],
    ['assert(computed_accepted_root == expected_accepted_root);','assert(root_limb(computed_accepted_root, 0) == expected_accepted_root_hi);\n    assert(root_limb(computed_accepted_root, 16) == expected_accepted_root_lo);'],
    ['assert(computed_opening_root == expected_opening_root);','assert(root_limb(computed_opening_root, 0) == expected_opening_root_hi);\n    assert(root_limb(computed_opening_root, 16) == expected_opening_root_lo);'],
  ]) packed=replaceCircuitOnce(packed,old,replacement,old);
  return packed;
}
function addCanonicalIdTieBreak(sourceText:string):string {
  const helpers=`fn ascii_hex(nibble: u8) -> u8 { if nibble < 10 { nibble + 48 } else { nibble + 87 } }
fn obligation_id_less(left: [u8; 32], right: [u8; 32]) -> bool {
    let mut less = false;
    let mut equal = true;
    for i in 0..32 {
        less = less | (equal & (left[i] < right[i]));
        equal = equal & (left[i] == right[i]);
    }
    less
}
fn canonical_tie_score(record_ids: [[u8; 32]; 4], accepted: [bool; 4], discharge: [u8; 4]) -> u32 {
    let mut accepted_count: u32 = 0;
    for i in 0..4 { if accepted[i] { accepted_count = accepted_count + 1; } }
    let mut score: u32 = 0;
    for i in 0..4 {
        if accepted[i] {
            let mut rank: u32 = 0;
            // The inherited Clearing optimizer's observed tie order prefers the
            // lexicographically greatest obligation ID first. Keep that ordering
            // explicit here; the separate JS research solver is not canonical.
            for j in 0..4 { if accepted[j] & obligation_id_less(record_ids[i], record_ids[j]) { rank = rank + 1; } }
            let exponent = accepted_count - rank - 1;
            let coefficient: u32 = if exponent == 0 { 1 } else if exponent == 1 { 5 } else if exponent == 2 { 25 } else { 125 };
            score = score + (discharge[i] as u32) * coefficient;
        }
    }
    score
}
`;
  let tied=`        let selected_tie_score = canonical_tie_score(record_ids, accepted, discharge);
        let other_tie_score = canonical_tie_score(record_ids, accepted, [d0 as u8, d1 as u8, d2 as u8, d3 as u8]);
        let dominated = (chosen.1 > other.1)
            | (same_weight & (chosen.2 > other.2))
            | (same_weight & same_total & (chosen.3 < other.3))
            | (same_weight & same_total & same_cash & (selected_tie_score >= other_tie_score));
        assert(!other.0 | dominated);`;
  let updated=replaceCircuitOnce(sourceText,'fn main(',`${helpers}fn main(`,'canonical tie helper insertion');
  updated=replaceCircuitOnce(updated,'assert(spend_cap[i] >= 10 & spend_cap[i] <= 19);','assert(spend_cap[i] >= 1 & spend_cap[i] <= 19);','bounded tie-fixture spend cap');
  const old=`        let same_discharge = (d0 as u8 == discharge[0]) & (d1 as u8 == discharge[1]) & (d2 as u8 == discharge[2]) & (d3 as u8 == discharge[3]);
        let lex_greater = (d0 as u8 > discharge[0])
            | ((d0 as u8 == discharge[0]) & (d1 as u8 > discharge[1]))
            | ((d0 as u8 == discharge[0]) & (d1 as u8 == discharge[1]) & (d2 as u8 > discharge[2]))
            | ((d0 as u8 == discharge[0]) & (d1 as u8 == discharge[1]) & (d2 as u8 == discharge[2]) & (d3 as u8 > discharge[3]));
        let dominated = (chosen.1 > other.1)
            | (same_weight & (chosen.2 > other.2))
            | (same_weight & same_total & (chosen.3 < other.3))
            | (same_weight & same_total & same_cash & !lex_greater);
        assert(!other.0 | !same_weight | !same_total | !same_cash | same_discharge);
        assert(!other.0 | dominated);`;
  return replaceCircuitOnce(updated,old,tied,'canonical objective tie comparison');
}
function replaceCircuitBlock(sourceText:string, startMarker:string, endMarker:string, replacement:string, label:string):string {
  const start=sourceText.indexOf(startMarker);
  const end=start<0?-1:sourceText.indexOf(endMarker,start+startMarker.length);
  if(start<0 || end<0 || sourceText.indexOf(startMarker,start+startMarker.length)>=0) throw new Error(`Expected exactly one ${label} block in generated circuit`);
  return `${sourceText.slice(0,start)}${replacement}${sourceText.slice(end)}`;
}
function addDualOptimalityCertificate(sourceText:string):string {
  const scoreStart=sourceText.indexOf('fn canonical_tie_score(');
  const mainStart=scoreStart<0?-1:sourceText.indexOf('fn main(',scoreStart);
  if(scoreStart<0 || mainStart<0) throw new Error('Canonical tie helper missing from dual relation source');
  sourceText=`${sourceText.slice(0,scoreStart)}${sourceText.slice(mainStart)}`;
  const helpers=`fn tie_coefficients(record_ids: [[u8; 32]; 4], accepted: [bool; 4]) -> [u32; 4] {
    let mut accepted_count: u32 = 0;
    for i in 0..4 { if accepted[i] { accepted_count = accepted_count + 1; } }
    let mut coefficients: [u32; 4] = [0,0,0,0];
    for i in 0..4 {
        if accepted[i] {
            let mut greater_count: u32 = 0;
            for j in 0..4 { if accepted[j] & obligation_id_less(record_ids[i], record_ids[j]) { greater_count = greater_count + 1; } }
            let exponent = accepted_count - greater_count - 1;
            coefficients[i] = if exponent == 0 { 1 } else if exponent == 1 { 5 } else if exponent == 2 { 25 } else { 125 };
        }
    }
    coefficients
}
fn assert_residual_arc(flow: u8, lower: u8, capacity: u8, cost: i32, tail_potential: u32, head_potential: u32) {
    assert(flow >= lower & flow <= capacity);
    if flow < capacity { assert(cost + (tail_potential as i32) - (head_potential as i32) >= 0); }
    if flow > lower { assert((-cost) + (head_potential as i32) - (tail_potential as i32) >= 0); }
}
`;
  let updated=replaceCircuitOnce(sourceText,'fn main(',`${helpers}fn main(`,'dual certificate helper insertion');
  updated=replaceCircuitOnce(updated,'discharge: [u8; 4],\n)', 'discharge: [u8; 4], potential: [u32; 4],\n)', 'dual potential witness input');
  const block=`    for i in 0..4 { assert(potential[i] <= 6000000); }
    let coefficients = tie_coefficients(record_ids, accepted);
    let tie_max: u32 = 624;
    let cash_scale: u32 = 625;
    let total_scale: u32 = 38125;
    let weighted_scale: u32 = 648125;
    assert(tie_max + 1 == cash_scale);
    let cost0: i32 = -((2 * weighted_scale + total_scale + coefficients[0]) as i32);
    let cost1: i32 = -((1 * weighted_scale + total_scale + coefficients[1]) as i32);
    let cost2: i32 = -((3 * weighted_scale + total_scale + coefficients[2]) as i32);
    let cost3: i32 = -((2 * weighted_scale + total_scale + coefficients[3]) as i32);
    let net0 = (discharge[0] as i16) + (discharge[3] as i16) - (discharge[2] as i16);
    let net1 = (discharge[1] as i16) - (discharge[0] as i16) - (discharge[3] as i16);
    let net2 = (discharge[2] as i16) - (discharge[1] as i16);
    let debit0 = if net0 > 0 { net0 as u8 } else { 0 };
    let debit1 = if net1 > 0 { net1 as u8 } else { 0 };
    let debit2 = if net2 > 0 { net2 as u8 } else { 0 };
    let receipt0 = if net0 < 0 { (-net0) as u8 } else { 0 };
    let receipt1 = if net1 < 0 { (-net1) as u8 } else { 0 };
    let receipt2 = if net2 < 0 { (-net2) as u8 } else { 0 };
    let available0 = balance[0] - reserve[0];
    let available1 = balance[1] - reserve[1];
    let available2 = balance[2] - reserve[2];
    let debit_cap0 = if spend_cap[0] < available0 { spend_cap[0] } else { available0 };
    let debit_cap1 = if spend_cap[1] < available1 { spend_cap[1] } else { available1 };
    let debit_cap2 = if spend_cap[2] < available2 { spend_cap[2] } else { available2 };
    let receipt_cap0 = amount[2];
    let receipt_cap1 = amount[0] + amount[3];
    let receipt_cap2 = amount[1];
    assert_residual_arc(discharge[0], 0, amount[0], cost0, potential[0], potential[1]);
    assert_residual_arc(discharge[1], 0, amount[1], cost1, potential[1], potential[2]);
    assert_residual_arc(discharge[2], 0, amount[2], cost2, potential[2], potential[0]);
    assert_residual_arc(discharge[3], 0, amount[3], cost3, potential[0], potential[1]);
    assert_residual_arc(debit0, 0, debit_cap0, cash_scale as i32, potential[3], potential[0]);
    assert_residual_arc(debit1, 0, debit_cap1, cash_scale as i32, potential[3], potential[1]);
    assert_residual_arc(debit2, 0, debit_cap2, cash_scale as i32, potential[3], potential[2]);
    assert_residual_arc(receipt0, min_receipt[0], receipt_cap0, 0, potential[0], potential[3]);
    assert_residual_arc(receipt1, min_receipt[1], receipt_cap1, 0, potential[1], potential[3]);
    assert_residual_arc(receipt2, min_receipt[2], receipt_cap2, 0, potential[2], potential[3]);
`;
  const startMarker='    for d0 in 0..5 { for d1 in 0..5 { for d2 in 0..5 { for d3 in 0..5 {';
  const endMarker='\n    } } } }\n}';
  const start=updated.indexOf(startMarker),end=start<0?-1:updated.indexOf(endMarker,start+startMarker.length);
  if(start<0 || end<0 || updated.indexOf(startMarker,start+startMarker.length)>=0) throw new Error('Expected exactly one exhaustive optimum block in dual relation source');
  return `${updated.slice(0,start)}${block}${updated.slice(end+'\n    } } } }'.length)}`;
}
const packedSource = openingRootDynamicSubsetPackedMode ? packInventoryRootFields(sourceBase) : sourceBase;
const tieSource = openingRootDynamicSubsetCanonicalTieMode ? addCanonicalIdTieBreak(packedSource) : packedSource;
const source = openingRootDynamicSubsetDualMode ? addDualOptimalityCertificate(tieSource) : tieSource;
mkdirSync(dir,{recursive:true});
const sourcePath=openingRootTestnetContextMode
  ? path.join(workRoot,'testnet-context-circuits',roundId,'generated-partial-cycle-opening-root-mixed-testnet-context-v1.nr')
  : path.join(dir,openingRootDynamicSubsetDualMode?'generated-partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1.nr':openingRootDynamicSubsetCanonicalTieMode?'generated-partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1.nr':openingRootDynamicSubsetPackedMode?'generated-partial-cycle-opening-root-dynamic-subset-rootpack-v1.nr':openingRootMixedDynamicCountMode?'generated-partial-cycle-opening-root-mixed-dynamic-count-v1.nr':openingRootDynamicSubsetMode?'generated-partial-cycle-opening-root-dynamic-subset-v1.nr':openingRootAcceptedSubsetMode?'generated-partial-cycle-opening-root-accepted-subset-v1.nr':openingRootIndivisibleDynamicCountMode?'generated-partial-cycle-opening-root-indivisible-dynamic-count-v1.nr':openingRootDynamicCountMode?'generated-partial-cycle-opening-root-dynamic-count-v1.nr':openingRootCount2Mode?'generated-partial-cycle-opening-root-count2-v1.nr':openingRootMode?'generated-partial-cycle-opening-root-v1.nr':dynamicCiphertextMode?'generated-partial-cycle-private-records-v1.nr':dynamicIdsMode?'generated-partial-cycle-private-ids-v1.nr':dynamicCountMode?'generated-partial-cycle-dynamic-count-v1.nr':partialCycleFourMode?'generated-partial-cycle-four-unique-v1.nr':partialCycleUniqueMode?'generated-partial-cycle-unique-v2.nr':partialCycleMode?'generated-partial-cycle-v1.nr':partialPolicyMode?'generated-partial-star-policy-v2.nr':partialMode?'generated-partial-star.nr':'generated.nr');
const normalizeSource = (text:string) => text.replace(/\r\n?/g,'\n');
const canonicalSource = normalizeSource(source);
mkdirSync(path.dirname(sourcePath),{recursive:true,mode:openingRootTestnetContextMode?0o700:0o755});
if (process.argv.includes('--write-source')) writeFileSync(sourcePath,canonicalSource,{mode:openingRootTestnetContextMode?0o600:0o644});
else if (openingRootTestnetContextMode && !existsSync(sourcePath)) {
  writeFileSync(sourcePath,canonicalSource,{flag:'wx',mode:0o600});
} else {
  const trackedSource = normalizeSource(readFileSync(sourcePath,'utf8'));
  if (trackedSource !== canonicalSource) {
    throw new Error(`Generated circuit source mismatch for ${relation} (${path.relative(root,sourcePath)}): recorded_sha256=${sha(trackedSource).toString('hex')} generated_sha256=${sha(canonicalSource).toString('hex')}${openingRootTestnetContextMode?'':' . If the relation change is intentional, rerun this exact command with --write-source and review the generated-source diff.'}`);
  }
}
if (process.argv.includes('--check-source-only')) {
  console.log(JSON.stringify({status:'generated_source_matches',relation,source_sha256:sha(canonicalSource).toString('hex'),source_file:path.relative(root,sourcePath)}));
  process.exit(0);
}
mkdirSync(path.join(project,'src'),{recursive:true,mode:0o700});
writeFileSync(path.join(project,'Nargo.toml'),`[package]\nname = "${openingRootDynamicSubsetDualMode?'cc_inventory_partial_cycle_opening_root_dynamic_subset_rootpack_dual_v1':openingRootDynamicSubsetCanonicalTieMode?'cc_inventory_partial_cycle_opening_root_dynamic_subset_rootpack_tie_v1':openingRootTestnetContextMode?'cc_inventory_partial_cycle_opening_root_mixed_testnet_context_v1':openingRootMixedDynamicCountMode?'cc_inventory_partial_cycle_opening_root_mixed_dynamic_count_v1':openingRootDynamicSubsetMode?'cc_inventory_partial_cycle_opening_root_dynamic_subset_v1':openingRootAcceptedSubsetMode?'cc_inventory_partial_cycle_opening_root_accepted_subset_v1':openingRootIndivisibleDynamicCountMode?'cc_inventory_partial_cycle_opening_root_indivisible_dynamic_count_v1':openingRootDynamicCountMode?'cc_inventory_partial_cycle_opening_root_dynamic_count_v1':openingRootCount2Mode?'cc_inventory_partial_cycle_opening_root_count2_v1':openingRootMode?'cc_inventory_partial_cycle_opening_root_v1':dynamicCiphertextMode?'cc_inventory_partial_cycle_private_records_v1':dynamicIdsMode?'cc_inventory_partial_cycle_private_ids_v1':dynamicCountMode?'cc_inventory_partial_cycle_dynamic_count_v1':partialCycleFourMode?'cc_inventory_partial_cycle_four_unique_v1':partialCycleUniqueMode?'cc_inventory_partial_cycle_unique_v2':partialCycleMode?'cc_inventory_partial_cycle_v1':partialPolicyMode?'cc_inventory_partial_star_policy_v2':partialMode?'cc_inventory_partial_star':'cc_inventory_link'}"\ntype = "bin"\nauthors = ["Clearing Confidential"]\n`);
writeFileSync(path.join(project,'src/main.nr'),canonicalSource,{mode:0o600});

const testSeed=process.env.CC_INVENTORY_TEST_SEED;
if(testSeed!==undefined && !/^(0|[1-9][0-9]{0,8})$/.test(testSeed)) throw new Error('Synthetic test seed must be a canonical integer below one billion');
const varyCycleInputs=process.env.CC_INVENTORY_VARY_CYCLE_INPUTS==='1';
const varyFourCyclePolicies=process.env.CC_INVENTORY_VARY_FOUR_CYCLE_POLICIES==='1';
const varyDynamicAmounts=process.env.CC_INVENTORY_VARY_DYNAMIC_AMOUNTS==='1';
if(varyCycleInputs && (!partialCycleMode || partialCycleFourMode || testSeed===undefined)) throw new Error('Varied cycle inputs require a three-edge cycle relation and deterministic test seed');
if(varyFourCyclePolicies && (relation !== 'partial-cycle-four-unique-v1' && !openingRootCount2Mode && !openingRootDynamicCountMode && !openingRootIndivisibleDynamicCountMode || testSeed===undefined)) throw new Error('Varied four-cycle policies require a supported four-slot cycle relation and deterministic test seed');
if(varyDynamicAmounts && (!dynamicCountMode && !openingRootCount2Mode || testSeed===undefined)) throw new Error('Varied dynamic amounts require a supported dynamic or count-two relation and deterministic test seed');
let testIndex=0;
const sampleSynthetic=()=>testSeed===undefined?randomInt(100,200):100+sha(`CC synthetic test values v1/${testSeed}/${testIndex++}`).readUInt32BE(0)%100;
const sampleSmall=(maximum:number)=>testSeed===undefined?randomInt(0,maximum+1):sha(`CC synthetic policy values v2/${testSeed}/${testIndex++}`).readUInt32BE(0)%(maximum+1);
const variedAmounts=()=>{const low=1+sampleSmall(1);const middle=low+1+sampleSmall(2-low);const high=middle+1+sampleSmall(3-middle);return [high,middle,low];};
const variedDynamicCycleAmounts=()=>{
  if (activeRecordCount===2) {
    const high=2+sampleSmall(2);
    return [high,1+sampleSmall(high-2),0,0];
  }
  if (activeRecordCount===3) {
    const high=3+sampleSmall(1);
    const middle=2+sampleSmall(high-3);
    return [high,middle,1+sampleSmall(middle-2),0];
  }
  const first=1+sampleSmall(3);
  const fourth=fourthFallback();
  const adjustedFourth=first+fourth>2?fourth:first+1;
  const secondMax=Math.min(4,first+adjustedFourth-1);
  const second=2+sampleSmall(secondMax-2);
  return [first,second,1+sampleSmall(second-2),adjustedFourth];
};
const fourthFallback=()=>1+sampleSmall(3);
const amounts=openingRootDynamicSubsetCanonicalTieMode
  ? acceptedMask===9 ? [1,0,0,1] : acceptedMask===10 ? [0,4,0,4] : [4,3,2,1].map((value,index)=>((acceptedMask>>index)&1)?value:0)
  : openingRootDynamicSubsetMode?[4,3,2,1].map((value,index)=>((acceptedMask>>index)&1)?value:0):openingRootAcceptedSubsetMode?[4,3,0,0]:openingRootCount2Mode?(varyDynamicAmounts?variedDynamicCycleAmounts():[4,3,0,0]):dynamicCountMode?(varyDynamicAmounts?variedDynamicCycleAmounts():[4,3,2,1].map((value,index)=>index<activeRecordCount?value:0)):partialCycleFourMode?[4,3,2,1]:partialCycleMode?(varyCycleInputs?variedAmounts():[4,3,2]):[sampleSynthetic(),sampleSynthetic()];
const balances=partialCycleMode?(openingRootDynamicSubsetCanonicalTieMode?[10,10,10]:varyCycleInputs || varyFourCyclePolicies?parties.map(()=>10+sampleSmall(9)):[16,15,14]):parties.map(()=>sampleSynthetic());
const caps=partialCycleMode?(openingRootDynamicSubsetCanonicalTieMode?acceptedMask===9?[1,10,10]:[4,10,10]:varyCycleInputs || varyFourCyclePolicies?parties.map(()=>10+sampleSmall(9)):[13,12,13]):parties.map(()=>sampleSynthetic());
const reserves=partialCycleMode?(openingRootDynamicSubsetCanonicalTieMode?[0,0,0]:varyCycleInputs?[0,sampleSmall(9),sampleSmall(9)]:varyFourCyclePolicies?[sampleSmall(Math.min(7,balances[0]-3)),sampleSmall(9),sampleSmall(9)]:[1,1,0]):partialPolicyMode?parties.map((_:string)=>sampleSmall(9)):[0,0,0];
const minReceipts=partialCycleMode?(openingRootDynamicSubsetCanonicalTieMode?[0,0,0]:varyCycleInputs?[0,sampleSmall(amounts[0]-amounts[1]),sampleSmall(amounts[1]-amounts[2])]:varyFourCyclePolicies?[0,sampleSmall(2),sampleSmall(1)]:[0,1,0]):partialPolicyMode?[0,sampleSmall(9),sampleSmall(9)]:[0,0,0];
const privatePolicies=parties.map((_:string,i:number)=>policy(i,String(balances[i]),String(caps[i]),String(reserves[i]),String(minReceipts[i])));
const acceptedRecordIndexes=openingRootDynamicSubsetMode?acceptedIndexesForMask(acceptedMask):openingRootAcceptedSubsetMode?[0,1]:Array.from({length:activeRecordCount},(_,i)=>i);
if (openingRootDynamicSubsetMode && acceptedRecordIndexes.length === 0) {
  throw new Error('Empty accepted inventory is outside the bounded clearing relation');
}
const privateObligations=acceptedRecordIndexes.map((i)=>obligation(i,String(amounts[i]),openingRootMixedDynamicCountMode?[true,false,true,false][i]!:partialMode && !openingRootIndivisibleDynamicCountMode));
const commitmentFromHandoffSalt=(value:unknown,context:string,saltBase64:string)=>{
  const salt=Buffer.from(saltBase64,'base64');
  return {version:1,algorithm:'sha-256-random-salt',context,digest:sha(obligationCommitmentPreimage(value,context,salt)).toString('hex'),salt:saltBase64};
};
const policyCommits=privatePolicies.map((v:unknown,i:number)=>liveWitness
  ? commitmentFromHandoffSalt(v,policyContext(parties[i]),liveWitness.policy_salts[i])
  : createObligationCommitment(v,policyContext(parties[i])));
const opaqueCommitments=openingRootDynamicSubsetMode?Array.from({length:4},(_,i)=>sha(`CC opaque dynamically rejected obligation commitment v1/${i}`)):openingRootAcceptedSubsetMode?[0,1].map(i=>sha(`CC opaque rejected obligation commitment v1/${i}`)):[];
const obligationCommits=Array.from({length:recordCount},(_,i:number)=>openingRootDynamicSubsetMode && !acceptedRecordIndexes.includes(i)
  ? {digest:opaqueCommitments[i]!.toString('hex'),salt:Buffer.alloc(32).toString('base64')}
  : openingRootAcceptedSubsetMode && i>=2
  ? {digest:opaqueCommitments[i-2]!.toString('hex'),salt:Buffer.alloc(32).toString('base64')}
  : liveWitness
    ? commitmentFromHandoffSalt(privateObligations[acceptedRecordIndexes.indexOf(i)] ?? obligations[i],obligationContext,liveWitness.obligation_salts[i])
    : createObligationCommitment(privateObligations[acceptedRecordIndexes.indexOf(i)] ?? obligations[i],obligationContext));
const participants=parties.map((address:string,i:number)=>({address,version:1,commitment:Buffer.from(policyCommits[i].digest,'hex')}));
const policyRoot=computeConfidentialPolicyRoot({contractId:contract,networkPassphrase:network,roundId,participants});
const records=ids.slice(0,activeRecordCount).map((id:string,i:number)=>({id:Buffer.from(id,'hex'), debtor:parties[partialCycleMode?i%3:0],creditor:parties[partialCycleMode?(i+1)%3:i+1],commitment:Buffer.from(obligationCommits[i].digest,'hex'),ciphertext_hash:ciphertexts[i],version:2,state:openingRootDynamicSubsetMode?(acceptedRecordIndexes.includes(i)?1:2):openingRootAcceptedSubsetMode && i>=2?2:1}));
const roots=computeConfidentialInventoryRoots({contractId:contract,networkPassphrase:network,roundId,policyRoot,expiresLedger,records});
const computeOpeningDigests=(inventoryRecords:typeof records)=>inventoryRecords.filter(record=>record.state===1).map(record=>
  sha(Buffer.concat([ascii('CC-RECIPIENT-OPENING-ATTESTATION-V2'),netId,addr(contract),Buffer.from(roundId,'hex'),
    record.id,addr(record.creditor),u32(record.version),record.commitment,record.ciphertext_hash])));
const computeOpeningRoot=(inventoryRecords:typeof records,inventoryRoots:typeof roots,digests=computeOpeningDigests(inventoryRecords))=>{
  const acceptedRecords=inventoryRecords.filter(record=>record.state===1);
  const attestations=acceptedRecords.map((record,index)=>({
    round_id:Buffer.from(roundId,'hex'),id:record.id,creditor:record.creditor,record_version:record.version,
    commitment:record.commitment,ciphertext_hash:record.ciphertext_hash,
    digest:digests[index]!,
  }));
  const inventory={
    round:{id:Buffer.from(roundId,'hex'),state:'Sealed',participants,policy_root:Buffer.from(policyRoot,'hex'),expires_ledger:expiresLedger,
      inventory_root:Buffer.from(inventoryRoots.inventoryRoot,'hex'),accepted_root:Buffer.from(inventoryRoots.acceptedRoot,'hex'),declared_count:inventoryRecords.length,accepted_count:acceptedRecords.length},
    records:inventoryRecords,computed_accepted_count:acceptedRecords.length,
    preview:{inventory_root:Buffer.from(inventoryRoots.inventoryRoot,'hex'),accepted_root:Buffer.from(inventoryRoots.acceptedRoot,'hex'),declared_count:inventoryRecords.length,accepted_count:acceptedRecords.length,unresolved_count:0},
  } as Parameters<typeof computeConfidentialOpeningAttestationRoot>[0]['inventory'];
  return computeConfidentialOpeningAttestationRoot({contractId:contract,networkPassphrase:network,inventory,attestations});
};
const openingAttestationDigests=openingRootMode?computeOpeningDigests(records):[];
const openingAttestationWitnesses=openingRootMode?(openingRootDynamicSubsetMode?records.map((record,index)=>record.state===1?openingAttestationDigests[acceptedRecordIndexes.indexOf(index)]!:Buffer.alloc(32)):[...openingAttestationDigests,...Array.from({length:4-openingAttestationDigests.length},()=>Buffer.alloc(32))]):[];
const openingAttestationRoot=openingRootMode?computeOpeningRoot(records,roots,openingAttestationDigests):undefined;
const computeBoundedOpeningRootsV2=(inventoryRecords:typeof records,inventoryRoots:typeof roots,digests:Buffer[])=>{
  const acceptedRecords=inventoryRecords.filter(record=>record.state===1);
  const attestations=acceptedRecords.map((record,index)=>({
    round_id:Buffer.from(roundId,'hex'),id:record.id,creditor:record.creditor,record_version:record.version,
    commitment:record.commitment,ciphertext_hash:record.ciphertext_hash,digest:digests[index]!,
  }));
  const inventory={
    round:{id:Buffer.from(roundId,'hex'),state:'Sealed',participants,policy_root:Buffer.from(policyRoot,'hex'),expires_ledger:expiresLedger,
      inventory_root:Buffer.from(inventoryRoots.inventoryRoot,'hex'),accepted_root:Buffer.from(inventoryRoots.acceptedRoot,'hex'),declared_count:inventoryRecords.length,accepted_count:acceptedRecords.length},
    records:inventoryRecords,computed_accepted_count:acceptedRecords.length,
    preview:{inventory_root:Buffer.from(inventoryRoots.inventoryRoot,'hex'),accepted_root:Buffer.from(inventoryRoots.acceptedRoot,'hex'),declared_count:inventoryRecords.length,accepted_count:acceptedRecords.length,unresolved_count:0},
  } as Parameters<typeof computeConfidentialOpeningAttestationRoot>[0]['inventory'];
  return computeConfidentialBoundedOpeningRootsV2({contractId:contract,networkPassphrase:network,inventory,attestations});
};
const boundedOpeningRootsV2=openingRootDynamicSubsetMode
  ? computeBoundedOpeningRootsV2(records,roots,openingAttestationDigests) : undefined;
let chosen={high:false,low:false,w:-1,d:-1,cash:0};
let dischargeHigh=0, dischargeLow=0;
if (partialCycleMode) {
  // The canonical inherited optimizer below chooses all three cycle flows.
} else if (partialMode) {
  const capacity=Math.min(balances[0]-reserves[0],caps[0]);
  const floorHigh=minReceipts[1], floorLow=minReceipts[2];
  if (partialPolicyMode && (floorHigh+floorLow>capacity || floorHigh>amounts[0] || floorLow>amounts[1])) throw new Error('Synthetic policy generator produced an unsupported infeasible case');
  const remainingAfterFloors=capacity-floorHigh-floorLow;
  const highExtra=Math.min(amounts[0]-floorHigh,remainingAfterFloors);
  dischargeHigh=floorHigh+highExtra;
  const lowExtra=Math.min(amounts[1]-floorLow,remainingAfterFloors-highExtra);
  dischargeLow=floorLow+lowExtra;
  chosen={high:dischargeHigh>0,low:dischargeLow>0,w:2*dischargeHigh+dischargeLow,d:dischargeHigh+dischargeLow,cash:dischargeHigh+dischargeLow};
} else {
  for (const [high,low] of [[false,false],[false,true],[true,false],[true,true]]) {
    const a=high?amounts[0]:0, b=low?amounts[1]:0, cash=a+b;
    if (cash > balances[0]-reserves[0] || cash > caps[0]) continue;
    const w=2*a+b, d=a+b;
    if (w>chosen.w || (w===chosen.w && (d>chosen.d || (d===chosen.d && cash<chosen.cash)))) chosen={high,low,w,d,cash};
  }
  dischargeHigh=chosen.high?amounts[0]:0;
  dischargeLow=chosen.low?amounts[1]:0;
}
const snapshot={network,contract_id:contract,token_id:asset,ledger:1,objective_version:1,
  parties:privatePolicies,edges:privateObligations.map(v=>({id:v.obligation_id,debtor:v.debtor,creditor:v.creditor,amount:v.amount,version:v.obligation_version,weight:v.weight,partial_allowed:v.partial_allowed}))};
const checked=solveAndVerifyCanonicalSnapshot(snapshot);
if (checked.verification.status !== 'OPTIMAL') throw new Error('Canonical optimizer returned an unsupported status');
const canonicalDischarge=new Map(checked.result.discharge.map((entry:{id:string;amount:string})=>[entry.id,entry.amount]));
let cycleDischarge=[0,0,0];
if (partialCycleMode) {
  cycleDischarge=Array.from({length:partialCycleFourMode?4:3},(_,i)=>acceptedRecordIndexes.includes(i)?Number(canonicalDischarge.get(ids[i])):0);
  chosen={high:false,low:false,w:Number(checked.result.W),d:Number(checked.result.D),cash:Number(checked.result.cash_moved)};
  if (cycleDischarge.some((value:number,index:number)=>value>(amounts[index]??0)
    || (!acceptedRecordIndexes.includes(index) && value!==0))) throw new Error('Canonical optimizer returned a discharge outside the accepted cycle inventory');
} else if (canonicalDischarge.get(ids[0]) !== String(dischargeHigh) || canonicalDischarge.get(ids[1]) !== String(dischargeLow)) {
  throw new Error('Canonical optimizer selected different obligations');
}
if (checked.result.W !== String(chosen.w) || checked.result.D !== String(chosen.d) || checked.result.cash_moved !== String(chosen.cash)) throw new Error('Canonical optimizer and fixed-domain objective disagree');
const expectedTransfers = partialCycleMode
  ? checked.result.transfers.map((item:{from:string;to:string;amount:string})=>({from:item.from,to:item.to,amount:item.amount}))
  : [
      ...(dischargeHigh > 0 ? [{from:parties[0],to:parties[1],amount:String(dischargeHigh)}] : []),
      ...(dischargeLow > 0 ? [{from:parties[0],to:parties[2],amount:String(dischargeLow)}] : []),
    ];
if (!Array.isArray(checked.result.transfers) || checked.result.transfers.length !== expectedTransfers.length
  || expectedTransfers.some((expected,i) => {
    const actual=checked.result.transfers[i];
    return !actual || actual.from!==expected.from || actual.to!==expected.to || actual.amount!==expected.amount;
  })) throw new Error('Canonical deterministic transfer plan differs from the fixed graph output');
if (partialCycleMode) {
  const net0=cycleDischarge[0]!+(cycleDischarge[3]??0)-cycleDischarge[2]!;
  const net1=cycleDischarge[1]!-cycleDischarge[0]!-(cycleDischarge[3]??0);
  const net2=cycleDischarge[2]!-cycleDischarge[1]!;
  if (net0<0 || net1>0 || net2>0 || net0!==-net1-net2) {
    throw new Error('Selected canonical output is outside the fixed participant-0-payer relation');
  }
  const expectedCircuitTransfers=[
    ...(net1<0?[{from:parties[0],to:parties[1],amount:String(-net1)}]:[]),
    ...(net2<0?[{from:parties[0],to:parties[2],amount:String(-net2)}]:[]),
  ];
  if(JSON.stringify(expectedTransfers)!==JSON.stringify(expectedCircuitTransfers)) {
    throw new Error('Canonical optimizer transfers differ from the fixed relation public output');
  }
}
const cycleTransfer = (to:string) => Number(checked.result.transfers.find((item:{from:string;to:string})=>item.from===parties[0]&&item.to===to)?.amount ?? '0');
const transferHigh = partialCycleMode ? cycleTransfer(parties[1]) : dischargeHigh;
const transferLow = partialCycleMode ? cycleTransfer(parties[2]) : dischargeLow;
function deriveCycleDualPotentials():number[] {
  const edges:[[number,number],[number,number],[number,number],[number,number]]=[[0,1],[1,2],[2,0],[0,1]];
  const accepted=Array.from({length:4},(_,i)=>acceptedRecordIndexes.includes(i));
  const acceptedIds=accepted.map((isAccepted,index)=>({isAccepted,index,id:BigInt(`0x${ids[index]}`)})).filter(item=>item.isAccepted).sort((a,b)=>a.id>b.id?-1:a.id<b.id?1:0);
  const tieWeights=Array(4).fill(0) as number[];
  acceptedIds.forEach((item,rank)=>{ tieWeights[item.index]=5**(acceptedIds.length-rank-1); });
  const costs=amounts.map((_,i)=>-([2,1,3,2][i]!*648125+38125+tieWeights[i]!));
  costs.push(625,625,625,0,0,0);
  const nets=[cycleDischarge[0]!+cycleDischarge[3]!-cycleDischarge[2]!,cycleDischarge[1]!-cycleDischarge[0]!-cycleDischarge[3]!,cycleDischarge[2]!-cycleDischarge[1]!];
  const debits=nets.map(value=>Math.max(value,0));
  const receipts=nets.map(value=>Math.max(-value,0));
  const flows=[...cycleDischarge,...debits,...receipts];
  const capacities=[...amounts,...balances.map((value,index)=>Math.min(caps[index]!,value-reserves[index]!)),
    ...balances.map((_,party)=>amounts.reduce((sum,value,index)=>sum+(accepted[index] && edges[index]![1]===party?value:0),0))];
  const lowers=[0,0,0,0,0,0,0,...minReceipts];
  const tails=[0,1,2,0,3,3,3,0,1,2],heads=[1,2,0,1,0,1,2,3,3,3];
  const residual:Array<[number,number,bigint]>=[];
  for(let i=0;i<flows.length;i++) {
    const flow=BigInt(flows[i]!),lower=BigInt(lowers[i]!),capacity=BigInt(capacities[i]!);
    if(flow<lower || flow>capacity) throw new Error('Dual certificate generation received an infeasible primal flow');
    const cost=BigInt(costs[i]!);
    if(flow<capacity) residual.push([tails[i]!,heads[i]!,cost]);
    if(flow>lower) residual.push([heads[i]!,tails[i]!,-cost]);
  }
  const distance=[0n,0n,0n,0n];
  for(let pass=0;pass<3;pass++) for(const [tail,head,cost] of residual) {
    const candidate=distance[tail]!+cost;
    if(candidate<distance[head]!) distance[head]=candidate;
  }
  for(const [tail,head,cost] of residual) if(distance[tail]!+cost<distance[head]!) {
    throw new Error('Canonical primal has a negative residual cycle under the dual objective');
  }
  const shift=-distance.reduce((minimum,value)=>value<minimum?value:minimum,0n);
  const normalized=distance.map(value=>Number(value+shift));
  if(normalized.some(value=>!Number.isSafeInteger(value)||value<0||value>6000000)) throw new Error('Canonical dual potential exceeds the circuit range');
  return normalized;
}
const valsUnpacked = partialCycleMode
  ? { expected_policy_root:[...Buffer.from(policyRoot,'hex')],expected_inventory_root:[...Buffer.from(roots.inventoryRoot,'hex')],expected_accepted_root:[...Buffer.from(roots.acceptedRoot,'hex')],...(openingRootMode?{expected_opening_root:[...Buffer.from(openingAttestationRoot!,'hex')],opening_attestation_digests:openingAttestationWitnesses.map(digest=>[...digest])}:{}),transfer_high:transferHigh,transfer_low:transferLow,...(dynamicCountMode?{record_count:activeRecordCount}:openingRootDynamicSubsetMode?{record_count:4}:{}),...(openingRootDynamicSubsetMode?{accepted:Array.from({length:4},(_,i)=>((acceptedMask>>i)&1)===1)}:{}),...(openingRootMixedDynamicCountMode?{partial_allowed:[...privateObligations.map(obligation=>obligation.partial_allowed),...Array.from({length:4-privateObligations.length},()=>false)]}:{}),...(dynamicIdsMode?{record_ids:ids.map((id:string)=>[...Buffer.from(id,'hex')])}:{}),...(dynamicCiphertextMode?{ciphertext_hashes:ciphertexts.map((hash:Buffer)=>[...hash])}:{}),...(openingRootDynamicSubsetMode?{opaque_commitments:opaqueCommitments.map((digest:Buffer)=>[...digest])}:openingRootAcceptedSubsetMode?{opaque_commitments:opaqueCommitments.map((digest:Buffer)=>[...digest])}:{}),amount:amounts,balance:balances,spend_cap:caps,reserve:reserves,min_receipt:minReceipts,salts:[...policyCommits,...obligationCommits].map(c=>[...Buffer.from(c.salt,'base64')]),discharge:cycleDischarge,...(openingRootDynamicSubsetDualMode?{potential:deriveCycleDualPotentials()}: {}) }
  : partialMode
  ? partialPolicyMode
    ? { expected_policy_root:[...Buffer.from(policyRoot,'hex')],expected_inventory_root:[...Buffer.from(roots.inventoryRoot,'hex')],expected_accepted_root:[...Buffer.from(roots.acceptedRoot,'hex')],transfer_high:dischargeHigh,transfer_low:dischargeLow,amount:amounts,balance:balances,spend_cap:caps,reserve:reserves,min_receipt:minReceipts,salts:[...policyCommits,...obligationCommits].map(c=>[...Buffer.from(c.salt,'base64')]),discharge_high:dischargeHigh,discharge_low:dischargeLow }
    : { expected_policy_root:[...Buffer.from(policyRoot,'hex')],expected_inventory_root:[...Buffer.from(roots.inventoryRoot,'hex')],expected_accepted_root:[...Buffer.from(roots.acceptedRoot,'hex')],transfer_high:dischargeHigh,transfer_low:dischargeLow,amount:amounts,balance:balances,spend_cap:caps,salts:[...policyCommits,...obligationCommits].map(c=>[...Buffer.from(c.salt,'base64')]),discharge_high:dischargeHigh,discharge_low:dischargeLow }
  : { expected_policy_root:[...Buffer.from(policyRoot,'hex')],expected_inventory_root:[...Buffer.from(roots.inventoryRoot,'hex')],expected_accepted_root:[...Buffer.from(roots.acceptedRoot,'hex')],transfer_high:dischargeHigh,transfer_low:dischargeLow,amount:amounts,balance:balances,spend_cap:caps,salts:[...policyCommits,...obligationCommits].map(c=>[...Buffer.from(c.salt,'base64')]),selected_high:chosen.high,selected_low:chosen.low };
const packedRootFields = (rootHex:string):[string,string] => {
  if (!/^[0-9a-f]{64}$/.test(rootHex)) throw new TypeError('Root limb encoding requires 32 lowercase hexadecimal bytes');
  return [`0x${rootHex.slice(0,32).padStart(64,'0')}`,`0x${rootHex.slice(32).padStart(64,'0')}`];
};
const rootInputFields = (name:string, rootHex:string) => {
  const [hi,lo]=packedRootFields(rootHex);
  return openingRootDynamicSubsetPackedMode ? {[`${name}_hi`]:hi,[`${name}_lo`]:lo} : {[name]:[...Buffer.from(rootHex,'hex')]};
};
const withProofRoot = (value:Record<string,unknown>, name:string, rootHex:string) => {
  const result={...value};
  delete result[name]; delete result[`${name}_hi`]; delete result[`${name}_lo`];
  return {...result,...rootInputFields(name,rootHex)};
};
const flipProofRoot = (value:Record<string,unknown>, name:string) => {
  if (openingRootDynamicSubsetPackedMode) {
    const key=`${name}_hi`, current=value[key];
    if (typeof current!=='string') throw new Error(`Missing packed root limb ${key}`);
    return {...value,[key]:`0x${(BigInt(current)^1n).toString(16).padStart(64,'0')}`};
  }
  const current=value[name];
  if (!Array.isArray(current)) throw new Error(`Missing root bytes ${name}`);
  const changed=[...current as number[]]; changed[0]=changed[0]!^1;
  return {...value,[name]:changed};
};
let vals:Record<string,unknown> = valsUnpacked as Record<string,unknown>;
if (openingRootDynamicSubsetPackedMode) {
  const {expected_policy_root: _policy,expected_inventory_root: _inventory,expected_accepted_root: _accepted,expected_opening_root: _opening,...rest}=vals;
  vals={...rest,...rootInputFields('expected_policy_root',policyRoot),...rootInputFields('expected_inventory_root',roots.inventoryRoot),
    ...rootInputFields('expected_accepted_root',roots.acceptedRoot),...rootInputFields('expected_opening_root',openingAttestationRoot!)};
}
const privateInputExportPath = process.env.CC_INVENTORY_EXPORT_PRIVATE_INPUT_FILE;
if (privateInputExportPath !== undefined) {
  const destination = path.resolve(privateInputExportPath);
  const parent = realpathSync(path.dirname(destination));
  const relativeParent = path.relative(root, parent);
  if (!path.isAbsolute(privateInputExportPath) || relativeParent === ''
    || (!relativeParent.startsWith('..') && !path.isAbsolute(relativeParent))
    || existsSync(destination)) {
    throw new Error('Private proof input export must be a new absolute file outside the repository');
  }
  writeFileSync(destination, `${JSON.stringify(vals)}\n`, { flag: 'wx', mode: 0o600 });
}
const privateV2RootExportPath=process.env.CC_INVENTORY_EXPORT_PRIVATE_V2_ROOT_FILE;
if(privateV2RootExportPath!==undefined) {
  if(!boundedOpeningRootsV2) throw new Error('V2 root export requires the bounded dynamic-subset opening relation');
  const destination=path.resolve(privateV2RootExportPath);
  const parent=realpathSync(path.dirname(destination));
  const relativeParent=path.relative(root,parent);
  if(!path.isAbsolute(privateV2RootExportPath)||relativeParent===''||(!relativeParent.startsWith('..')&&!path.isAbsolute(relativeParent))||existsSync(destination)) {
    throw new Error('Bounded V2 root export must be a new absolute file outside the repository');
  }
  writeFileSync(destination, `${JSON.stringify(boundedOpeningRootsV2)}\n`, { flag:'wx', mode:0o600 });
}
if (exportWitnessOnly) {
  if (privateInputExportPath === undefined || privateV2RootExportPath === undefined || !boundedOpeningRootsV2) {
    throw new Error('--export-witness-only requires private witness and bounded V2 root export paths');
  }
  process.stdout.write(JSON.stringify({ status: 'private_bounded_v2_witness_exported', witness_written_outside_repository: true,
    private_values_logged: false, proof_generated: false }) + '\n');
  process.exit(0);
}
// This snapshot is synthetic and assembled by the local prover, not authenticated chain state.
const expectedPublicInputs = partialCycleMode
  ? openingRootDynamicSubsetPackedMode
    ? encodePackedInventoryResearchPublicStatement({policyRoot,inventoryRoot:roots.inventoryRoot,acceptedRoot:roots.acceptedRoot,openingAttestationRoot,transferHigh,transferLow})
    : encodeInventoryResearchPublicStatement({policyRoot,inventoryRoot:roots.inventoryRoot,acceptedRoot:roots.acceptedRoot,...(openingRootMode?{openingAttestationRoot}:{}),transferHigh,transferLow})
  : expectedInputsFromInventoryResearchSnapshot({
  network, contractId:contract, currentLedger:1, transferHigh:vals.transfer_high, transferLow:vals.transfer_low,
  inventory:{ round:{ id:Buffer.from(roundId,'hex'),state:'Sealed',participants,policy_root:Buffer.from(policyRoot,'hex'),expires_ledger:expiresLedger,
    inventory_root:Buffer.from(roots.inventoryRoot,'hex'),accepted_root:Buffer.from(roots.acceptedRoot,'hex'),declared_count:2,accepted_count:2 },
    records,computed_accepted_count:2,preview:{ inventory_root:Buffer.from(roots.inventoryRoot,'hex'),accepted_root:Buffer.from(roots.acceptedRoot,'hex'),declared_count:2,accepted_count:2,unresolved_count:0 } },
});
const started=Date.now();
const {program} = await compile_program(createFileManager(project),project,()=>{});
const noir = new Noir(program);
const { witness } = await noir.execute(vals);
if (openingRootDynamicSubsetDualMode) {
  if(acceptedMask===9) {
    const invalidPotential=[0,0,0,0];
    let invalidDualAccepted=false;
    try { await noir.execute({...vals,potential:invalidPotential}); invalidDualAccepted=true; } catch {}
    if(invalidDualAccepted) throw new Error('All-zero, nonoptimal residual potential was accepted');
    const tiedAlternative=[...(vals as {discharge:number[]}).discharge];
    tiedAlternative[0]=1; tiedAlternative[3]=0;
    let noncanonicalTieAccepted=false;
    try { await noir.execute({...vals,discharge:tiedAlternative}); noncanonicalTieAccepted=true; } catch {}
    if(noncanonicalTieAccepted) throw new Error('Equal-objective lower-ID flow was accepted by the dual certificate');
  }
  const outOfRangePotential=[...(vals as {potential:number[]}).potential];
  outOfRangePotential[3]=6000001;
  let outOfRangeAccepted=false;
  try { await noir.execute({...vals,potential:outOfRangePotential}); outOfRangeAccepted=true; } catch {}
  if(outOfRangeAccepted) throw new Error('Potential outside the checked integer bound was accepted');
}
for (const name of ['expected_policy_root','expected_inventory_root','expected_accepted_root'] as const) {
  const mutated=openingRootDynamicSubsetPackedMode ? flipProofRoot(vals,name) : {...vals,[name]:(vals[name] as number[]).map((v,i)=>i===0?v^1:v)};
  let accepted=false; try { await noir.execute(mutated); accepted=true; } catch {} if (accepted) throw new Error(`Mutated ${name} was accepted`);
}
if (openingRootMode) {
  let changedOpeningRootAccepted=false;
  try {
    const changed=openingRootDynamicSubsetPackedMode
      ? flipProofRoot(vals,'expected_opening_root')
      : {...vals,expected_opening_root:(vals.expected_opening_root as number[]).map((value,index)=>index===0?value^1:value)};
    await noir.execute(changed); changedOpeningRootAccepted=true;
  } catch {}
  if (changedOpeningRootAccepted) throw new Error('Changed accepted-opening assertion root accepted');
  const changedDigests=(vals as {opening_attestation_digests:number[][]}).opening_attestation_digests.map(digest=>[...digest]);
  const acceptedDigestIndex=acceptedRecordIndexes[0];
  if(acceptedDigestIndex===undefined)throw new Error('Dynamic subset attestation mutation requires an accepted record');
  changedDigests[acceptedDigestIndex]![0]=changedDigests[acceptedDigestIndex]![0]!^1;
  let changedDigestAccepted=false;
  try { await noir.execute({...vals,opening_attestation_digests:changedDigests}); changedDigestAccepted=true; } catch {}
  if (changedDigestAccepted) throw new Error('Changed accepted-opening assertion digest with stale root accepted');
  const changedIds=(vals as {record_ids:number[][]}).record_ids.map(id=>[...id]);
  changedIds[0]![0]=changedIds[0]![0]!^1;
  let changedIdAccepted=false;
  try { await noir.execute({...vals,record_ids:changedIds}); changedIdAccepted=true; } catch {}
  if (changedIdAccepted) throw new Error('Changed obligation ID with stale accepted-opening root accepted');
}
if (openingRootMixedDynamicCountMode) {
  const changedFlags=[...(vals as {partial_allowed:boolean[]}).partial_allowed];
  changedFlags[0]=!changedFlags[0];
  let changedFlagsAccepted=false;
  try { await noir.execute({...vals,partial_allowed:changedFlags}); changedFlagsAccepted=true; } catch {}
  if (changedFlagsAccepted) throw new Error('Changed partial-allowance flag with stale accepted inventory roots accepted');
  const forbiddenDischarge=[...(vals as {discharge:number[]}).discharge];
  forbiddenDischarge[1]=forbiddenDischarge[1]===0?1:forbiddenDischarge[1]!-1;
  const invalidN0=forbiddenDischarge[0]!+(forbiddenDischarge[3]??0)-forbiddenDischarge[2]!;
  const invalidN1=forbiddenDischarge[1]!-forbiddenDischarge[0]!-forbiddenDischarge[3]!;
  const invalidN2=forbiddenDischarge[2]!-forbiddenDischarge[1]!;
  if (invalidN0<0 || invalidN1>0 || invalidN2>0) throw new Error('Synthetic forbidden-partial mutation cannot be expressed by the fixed transfer topology');
  let forbiddenPartialAccepted=false;
  try { await noir.execute({...vals,discharge:forbiddenDischarge,transfer_high:-invalidN1,transfer_low:-invalidN2}); forbiddenPartialAccepted=true; } catch {}
  if (forbiddenPartialAccepted) throw new Error('Partial discharge of an indivisible accepted record was accepted');
}
if (openingRootDynamicSubsetMode) {
  const changedState=(vals as {accepted:boolean[];amount:number[];discharge:number[]}).accepted.map(Boolean);
  const changedIndex=changedState.findIndex(isAccepted=>!isAccepted);
  const rejectedToAccepted=changedIndex>=0;
  const indexToChange=rejectedToAccepted?changedIndex:changedState.findIndex(Boolean);
  if(indexToChange<0)throw new Error('Dynamic subset status mutation requires at least one accepted or rejected record');
  changedState[indexToChange]=rejectedToAccepted;
  const changedAmount=[...(vals as {amount:number[]}).amount]; changedAmount[indexToChange]=rejectedToAccepted?[4,3,2,1][indexToChange]!:0;
  const changedDischarge=[...(vals as {discharge:number[]}).discharge];
  if(!rejectedToAccepted)changedDischarge[indexToChange]=0;
  let changedStateAccepted=false;
  try { await noir.execute({...vals,accepted:changedState,amount:changedAmount,discharge:changedDischarge}); changedStateAccepted=true; } catch {}
  if (changedStateAccepted) throw new Error('Accepted-status mutation with stale complete roots was accepted');
}
if (openingRootAcceptedSubsetMode || openingRootDynamicSubsetMode) {
  const changedOpaque=(vals as {opaque_commitments:number[][]}).opaque_commitments.map(commitment=>[...commitment]);
  const firstRejected=openingRootDynamicSubsetMode?Array.from({length:4},(_,i)=>i).find(i=>!acceptedRecordIndexes.includes(i)):2;
  if(firstRejected!==undefined) {
    const opaqueIndex=openingRootDynamicSubsetMode?firstRejected:0;
    changedOpaque[opaqueIndex]![0]=changedOpaque[opaqueIndex]![0]!^1;
    let changedOpaqueAccepted=false;
    try { await noir.execute({...vals,opaque_commitments:changedOpaque}); changedOpaqueAccepted=true; } catch {}
    if (changedOpaqueAccepted) throw new Error('Changed rejected-record commitment with stale complete-inventory root accepted');
  }
}
let invalidAccepted=false; try { await noir.execute({...vals, transfer_high: vals.transfer_high+1}); invalidAccepted=true; } catch {} if (invalidAccepted) throw new Error('Mutated transfer accepted');
let omissionAccepted=false; try {
  const salts=vals.salts.map(a=>[...a]);
  const obligationSaltIndex=3+(openingRootDynamicSubsetMode?(acceptedRecordIndexes[0]??0):0);
  salts[obligationSaltIndex]![0]=salts[obligationSaltIndex]![0]!^1;
  await noir.execute({...vals,salts}); omissionAccepted=true;
} catch {}
if (omissionAccepted) throw new Error('Changed opening accepted');
const omitted=computeConfidentialInventoryRoots({contractId:contract,networkPassphrase:network,roundId,policyRoot,expiresLedger,records:records.slice(0,1)});
let missingRecordAccepted=false; try { await noir.execute(withProofRoot(withProofRoot(vals,'expected_inventory_root',omitted.inventoryRoot),'expected_accepted_root',omitted.acceptedRoot)); missingRecordAccepted=true; } catch {} if (missingRecordAccepted) throw new Error('Omitted accepted record roots were accepted');
const modifiedRecords=records.map((record,i)=>i===0?{...record,ciphertext_hash:sha('different synthetic ciphertext')}:record);
const modified=computeConfidentialInventoryRoots({contractId:contract,networkPassphrase:network,roundId,policyRoot,expiresLedger,records:modifiedRecords});
let modifiedRecordAccepted=false; try { await noir.execute(withProofRoot(withProofRoot(vals,'expected_inventory_root',modified.inventoryRoot),'expected_accepted_root',modified.acceptedRoot)); modifiedRecordAccepted=true; } catch {} if (modifiedRecordAccepted) throw new Error('Modified ciphertext record roots were accepted');
for (const key of partialPolicyMode || partialCycleMode ? ['amount','balance','spend_cap','reserve','min_receipt'] as const : ['amount','balance','spend_cap'] as const) {
  const changed=[...vals[key]]; changed[0]=changed[0]===199?198:changed[0]+1;
  let accepted=false; try { await noir.execute({...vals,[key]:changed}); accepted=true; } catch {} if (accepted) throw new Error(`Changed ${key} opening accepted`);
}
const wrongSelection=partialCycleMode
  ? {...vals,discharge:vals.discharge.map((value:number,index:number)=>index===0?value-1:value)}
  : partialMode
  ? {...vals,discharge_high:dischargeHigh-1}
  : {...vals,selected_high:!chosen.high,selected_low:!chosen.low,
      transfer_high:!chosen.high?amounts[0]:0,transfer_low:!chosen.low?amounts[1]:0};
let nonoptimalAccepted=false; try { await noir.execute(wrongSelection); nonoptimalAccepted=true; } catch {} if (nonoptimalAccepted) throw new Error('Wrong selection accepted');
if (dynamicIdsMode && !openingRootMode) {
  const changedIds=(vals as {record_ids:number[][]}).record_ids.map(id=>[...id]);
  changedIds[0]![0]=(changedIds[0]![0]!^1);
  let changedIdAccepted=false; try { await noir.execute({...vals,record_ids:changedIds}); changedIdAccepted=true; } catch {}
  if (changedIdAccepted) throw new Error('Changed private obligation ID opening accepted');
  if (activeRecordCount>1) {
    const duplicateObligation={...privateObligations[1],obligation_id:privateObligations[0]!.obligation_id};
    const duplicateCommit=createObligationCommitment(duplicateObligation,obligationContext);
    const duplicateRecords=records.map((record,i)=>i===1?{...record,id:Buffer.from(ids[0]!, 'hex'),commitment:Buffer.from(duplicateCommit.digest,'hex')}:record);
    // The production root helper rejects duplicate ids before hashing. Recreate
    // the published byte encoding here so the circuit itself gets a fully
    // self-consistent forged duplicate inventory to reject.
    const duplicateHeader=Buffer.concat([ascii('CC-ROUND-INVENTORY-V1'),netId,addr(contract),roundXdr,Buffer.from(policyRoot,'hex'),u32(expiresLedger),u32(duplicateRecords.length)]);
    const duplicateRecordBytes=duplicateRecords.map(record=>Buffer.concat([
      Buffer.from(record.id),addr(record.debtor),addr(record.creditor),Buffer.from(record.commitment),
      Buffer.from(record.ciphertext_hash),u32(record.version),u32(1),
    ]));
    const duplicateRoots={
      inventoryRoot:sha(Buffer.concat([duplicateHeader,...duplicateRecordBytes])).toString('hex'),
      acceptedRoot:sha(Buffer.concat([duplicateHeader,ascii('ACCEPTED'),...duplicateRecordBytes])).toString('hex'),
    };
    const duplicateIds=(vals as {record_ids:number[][]}).record_ids.map(id=>[...id]);
    duplicateIds[1]=[...Buffer.from(ids[0]!, 'hex')];
    const duplicateSalts=(vals as {salts:number[][]}).salts.map(salt=>[...salt]);
    duplicateSalts[4]=[...Buffer.from(duplicateCommit.salt,'base64')];
    let duplicateIdAccepted=false;
    try { await noir.execute({...vals,record_ids:duplicateIds,salts:duplicateSalts,expected_inventory_root:[...Buffer.from(duplicateRoots.inventoryRoot,'hex')],expected_accepted_root:[...Buffer.from(duplicateRoots.acceptedRoot,'hex')]}); duplicateIdAccepted=true; } catch {}
    if (duplicateIdAccepted) throw new Error('Duplicate private obligation ID accepted');
  }
}
if (dynamicCiphertextMode) {
  const changedCiphertextHashes=(vals as {ciphertext_hashes:number[][]}).ciphertext_hashes.map(hash=>[...hash]);
  changedCiphertextHashes[0]![0]=(changedCiphertextHashes[0]![0]!^1);
  let staleCiphertextAccepted=false;
  try { await noir.execute({...vals,ciphertext_hashes:changedCiphertextHashes}); staleCiphertextAccepted=true; } catch {}
  if (staleCiphertextAccepted) throw new Error('Changed ciphertext digest with stale roots accepted');
  const reboundRecords=records.map((record,i)=>i===0?{...record,ciphertext_hash:Buffer.from(changedCiphertextHashes[0]!)}:record);
  const reboundRoots=computeConfidentialInventoryRoots({contractId:contract,networkPassphrase:network,roundId,policyRoot,expiresLedger,records:reboundRecords});
  const reboundOpeningDigests=openingRootMode?computeOpeningDigests(reboundRecords):[];
  const reboundOpeningWitnesses=openingRootMode
    ? openingRootDynamicSubsetMode
      ? reboundRecords.map((record,index)=>record.state===1?reboundOpeningDigests[acceptedRecordIndexes.indexOf(index)]!:Buffer.alloc(32))
      : [...reboundOpeningDigests,...Array.from({length:4-reboundOpeningDigests.length},()=>Buffer.alloc(32))]
    : [];
  const reboundOpeningRoot=openingRootMode?computeOpeningRoot(reboundRecords,reboundRoots,reboundOpeningDigests):undefined;
  let reboundCiphertextAccepted=false;
  try {
    let reboundValues=withProofRoot(withProofRoot(vals,'expected_inventory_root',reboundRoots.inventoryRoot),'expected_accepted_root',reboundRoots.acceptedRoot);
    if (openingRootMode) reboundValues=withProofRoot(reboundValues,'expected_opening_root',reboundOpeningRoot!);
    await noir.execute({...reboundValues,ciphertext_hashes:changedCiphertextHashes,...(openingRootMode?{opening_attestation_digests:reboundOpeningWitnesses.map(digest=>[...digest])}:{})});
    reboundCiphertextAccepted=true;
  } catch {}
  if (!reboundCiphertextAccepted) throw new Error('Rebound ciphertext digest and matching roots were rejected');
}
if (dynamicCountMode) {
  for (const count of [2,3,4]) {
    if (count===activeRecordCount) continue;
    let changedCountAccepted=false; try { await noir.execute({...vals,record_count:count}); changedCountAccepted=true; } catch {}
    if (changedCountAccepted) throw new Error('Changed accepted inventory count accepted');
  }
}
// Optional same-host MPC research input. Values originate only from this script's
// synthetic generator; the resulting file and its shares are private scratch.
const syntheticInputPath=process.env.CC_SYNTHETIC_MPC_INPUT_PATH;
if (syntheticInputPath) {
  if (testSeed === undefined || process.argv.includes('--prove') || !path.isAbsolute(syntheticInputPath)) throw new Error('Synthetic MPC input requires a seed, absolute path, and no --prove');
  const parent=realpathSync(path.dirname(syntheticInputPath));
  if (parent === root || parent.startsWith(`${root}${path.sep}`)) throw new Error('Synthetic MPC input must stay outside the repository');
  const render=(value:unknown):string => {
    if (Array.isArray(value)) return `[${value.map(render).join(', ')}]`;
    if (typeof value === 'boolean') return String(value);
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return `"${value}"`;
    if (typeof value === 'string' && /^0x[0-9a-f]{64}$/.test(value)) return JSON.stringify(value);
    throw new TypeError('Unsupported synthetic MPC input field');
  };
  const toml=Object.entries(vals).map(([name,value])=>`${name} = ${render(value)}`).join('\n')+'\n';
  writeFileSync(path.join(parent,path.basename(syntheticInputPath)),toml,{mode:0o600,flag:'wx'});
}
const cycleScope=openingRootDynamicSubsetDualMode
  ? 'fixed synthetic metadata and three-participant/four-record cycle; exact accepted-set and opening-root linkage is checked, but settlement is restricted to participant 0 paying participants 1 and 2; the residual dual certificate proves the scalarized canonical objective without enumerating candidates; non-empty witness masks 1, 3, 7, 8, 9, 10, 11 and 15 passed; empty accepted sets and masks requiring another payer topology are rejected'
  : openingRootDynamicSubsetCanonicalTieMode
  ? 'fixed synthetic metadata, exactly three participants and four declared cycle records; every accepted record is opened and accepted/rejected statuses bind the full inventory, accepted and opening roots; this fixture models the inherited optimizer’s observed lexicographically greatest-ID-first tie for larger discharge using a bounded base-5 score; the parallel-edge mask-9 tie and mask-10 path branch are exercised'
  : openingRootDynamicSubsetMode
  ? 'fixed synthetic metadata, exactly three participants and four declared cycle records with witness-selected accepted/rejected states; every accepted record is opened, rejected commitments are opaque, statuses are bound into full, accepted and opening roots; only unique optima with participant 0 as sole payer and amounts 1..4/policies 10..19 are supported'
  : openingRootAcceptedSubsetMode
  ? 'fixed synthetic metadata, exactly three participants and four declared cycle records with the first two accepted and the final two rejected; only the accepted path obligations are opened and optimized, rejected commitment digests stay opaque, amounts are 1..4 for accepted records, balances/caps 10..19, reserves/floors 0..9, weights 2/1'
  : openingRootCount2Mode
  ? 'fixed synthetic metadata, exactly three participants and two accepted divisible obligations on the first two edges of the V3 path topology; active amounts 1..4, inactive obligation slots zero, balances/caps 10..19, reserves/floors 0..9, weights 2/1; reconstructs the V1 opening-attestation root'
  : dynamicCountMode
  ? `${openingRootTestnetContextMode?'public IDs and ciphertext digests from a declared CCC Testnet V3 round':dynamicCiphertextMode?'private 32-byte obligation IDs and ciphertext digests bound into opening/root records':dynamicIdsMode?'private 32-byte obligation IDs bound into opening commitments and root':'fixed obligation IDs'}, ${openingRootTestnetContextMode?'fixed three participant addresses, round, asset and topology copied from a Testnet context file':'fixed participant/round/asset/topology metadata'}, exactly three participants and dynamically selected count 2..4 of accepted ${openingRootMixedDynamicCountMode?'mixed partial and indivisible':openingRootIndivisibleDynamicCountMode?'indivisible':'divisible'} cycle obligations, active amounts individually bounded 1..4, inactive slots zero, balances/caps 10..19, reserve/floors 0..9, weights 2/1/3/2; net output is restricted to participant 0 as the only debtor${openingRootMode?'; computes the contract V1 opening-attestation aggregate root from the same accepted records and exposes only that aggregate root':''}`
  : partialCycleFourMode
  ? 'fixed metadata, exactly three participants and four accepted divisible cycle obligations, amounts [4,3,2,1], balances/caps 10..19, reserve/floors 0..9, weights 2/1/3/2'
  : 'fixed metadata, exactly three participants and three accepted divisible cycle obligations, amounts 1..4, balances/caps 10..19, reserve/floors 0..9, weights 2/1/3, net settlement only from participant 0';
const result:Record<string,unknown>={
  status:'witness_checks_passed', relation, ...(openingRootDynamicSubsetMode?{accepted_mask:acceptedMask,accepted_count:acceptedRecordIndexes.length}:{}), elapsed_ms:Date.now()-started, source_sha256:sha(source).toString('hex'), synthetic_test_seed:testSeed??null, cycle_inputs_varied:varyCycleInputs, four_cycle_policies_varied:varyFourCyclePolicies, dynamic_amounts_varied:varyDynamicAmounts, dynamic_ids_varied:dynamicIdsMode && dynamicIdSeed!==undefined, dynamic_ciphertexts_varied:dynamicCiphertextMode && dynamicCiphertextSeed!==undefined,
  supported:partialCycleMode?cycleScope:partialPolicyMode?'fixed metadata, exactly three participants and two accepted divisible obligations, amounts/balances/caps 100..199, reserve and receipt-floor policies 0..9, weights 2/1, star graph':partialMode?'fixed metadata, exactly three participants and two accepted divisible obligations, amounts/balances/caps 100..199, zero reserves/floors, weights 2/1, star graph':'fixed metadata, exactly three participants and two accepted indivisible obligations, amounts/balances/caps 100..199, zero reserves/floors, weights 2/1',
  checks:['matching roots and optimal outputs','differential canonical optimizer, certificate and deterministic transfer plan',...(openingRootDynamicSubsetCanonicalTieMode?['fixed objective-equal case matches inherited optimizer’s observed greatest-ID-first discharge preference']:[]),...(openingRootDynamicSubsetDualMode?['bounded primal feasibility and residual-arc dual certificate','nonnegative reduced cost checked on every available forward and reverse arc','dual potential constrained to 0..6000000',...(acceptedMask===9?['equal-objective lower-ID tie alternative rejected']:[])]:[]),'changed policy root','changed inventory root','changed accepted root','omitted accepted record roots','changed ciphertext record roots','changed transfer','changed obligation salt','changed amount, balance or spend cap',...(partialPolicyMode || partialCycleMode?['changed reserve or receipt-floor opening']:[]),...(dynamicCountMode?['changed accepted inventory count']:[]),...(dynamicIdsMode && !openingRootMode?['changed private obligation ID','self-consistent duplicate-ID roots and openings']:[]),...(dynamicCiphertextMode?['changed ciphertext digest with stale roots rejected','changed ciphertext digest with rebound roots accepted']:[]),...(openingRootMode?['opening-attestation root reconstructed from accepted records','changed opening-attestation root rejected','changed attestation digest with stale root rejected','changed obligation ID with stale attestation root rejected']:[]),...(openingRootAcceptedSubsetMode?['full four-record inventory root includes accepted and rejected records','accepted root and opening root include only the two accepted records','changed opaque rejected-record commitment with stale inventory root rejected']:[]),...(openingRootDynamicSubsetMode?['witness-selected record states bound into all root encodings','status mutation with stale roots rejected','opaque rejected commitments remain unopened and bind the inventory root']:[]),...(openingRootMixedDynamicCountMode?['changed partial-allowance flag with stale roots rejected','partial discharge of an indivisible accepted record rejected']:[]),openingRootIndivisibleDynamicCountMode?'noncanonical indivisible discharge':'nonoptimal partial discharge'],
  limitations:['synthetic witness seen by local prover','fixed participant identities, round, asset and cycle topology',...(openingRootAcceptedSubsetMode?['fixed four-record status pattern: records 0 and 1 accepted, records 2 and 3 rejected; rejected commitments remain opaque but the pattern is not dynamically selectable']:[]),...(openingRootDynamicSubsetMode?['four private acceptance bits are supported; other payer topologies remain unsupported',...(openingRootDynamicSubsetCanonicalTieMode?['the private record ID is included in each obligation commitment preimage']:['record IDs enter inventory/opening roots but are not patched into the obligation commitment preimage; this archived relation does not establish exact record-ID-to-opening linkage'])]:[]),...(dynamicCiphertextMode?['ciphertext digests are private witness inputs but payload/plaintext consistency is not proven']:['fixed ciphertext digests']), ...(openingRootTestnetContextMode?['public roots are copied from a Testnet snapshot but are not authenticated by the circuit; live state binding uses a separate RPC adapter']:['synthetic roots are not authenticated Testnet state; no live contract freshness proof']), 'the circuit reconstructs the opening-attestation digest/root but does not prove creditor signatures; the deployed contract is the authorization trust boundary','no proof that ciphertext encrypts the committed opening','no Soroban verifier or settlement','public transfers can reveal individual obligations',...(partialCycleUniqueMode || (partialCycleFourMode && !openingRootDynamicSubsetCanonicalTieMode)?['rejects any tied objective outcome; this fixed relation does not support canonical tie cases']:[])],
  fixture_round_id:roundId,
};
if (openingRootMode) result.opening_attestation_root=openingAttestationRoot;
if (openingRootDynamicSubsetDualMode) result.optimality_certificate={
  kind:'bounded min-cost-flow primal plus residual-dual potentials',
  graph:{participant_nodes:3, cash_node:1, obligation_arcs:4, debit_arcs:3, receipt_arcs:3, max_residual_arcs:20},
  dual_potential_nodes:4,
  potential_integer_range:[0,6000000],
  objective_scalarization:{weighted_scale:648125,total_scale:38125,cash_scale:625,tie_base:5,tie_max:624},
  circuit_exhaustive_candidate_search:false,
  scope:'fixed three-participant four-record cycle topology; experimental objective scalarization checked against canonical optimizer for this bounded fixture',
  witness_checked_accepted_masks:[1,3,7,8,9,10,11,15],
};
if (openingRootSubsetMode) Object.assign(result,{declared_count:records.length,accepted_count:records.filter(record=>record.state===1).length,rejected_count:records.filter(record=>record.state===2).length,rejected_commitments_opened:false});
if (openingRootTestnetContextMode) {
  result.public_output={transfers:expectedTransfers};
  result.public_disclosure={proof_public_inputs:130,private_omitted:['weighted discharge','total discharge','cash moved','per-obligation amount and discharge','residual liabilities','participant policy openings']};
} else if (openingRootDynamicSubsetDualMode) {
  // The proof statement carries only roots and public transfer amounts. Do not
  // serialize witness-derived objective totals in the public fixture metadata.
  result.public_output={transfers:expectedTransfers};
  result.public_disclosure={proof_public_inputs:10,private_omitted:['weighted discharge','total discharge','cash moved','per-obligation amount and discharge','residual liabilities','participant policy openings']};
} else if (partialCycleMode) result.public_output={weighted_discharge:checked.result.W,total_discharge:checked.result.D,cash_moved:checked.result.cash_moved,transfers:expectedTransfers};
if (varyCycleInputs || varyFourCyclePolicies || varyDynamicAmounts) {
  // Publish only a digest of this deterministic synthetic scenario plus the
  // already-public settlement projection. Never emit the private openings.
  result.synthetic_opening_sha256=sha(JSON.stringify({amounts,balances,caps,reserves,minReceipts,weights:partialCycleFourMode?[2,1,3,2]:[2,1,3]})).toString('hex');
}
if (dynamicCiphertextMode) {
  result.synthetic_ciphertext_seed=dynamicCiphertextSeed??null;
  result.synthetic_ciphertext_fingerprint=sha(JSON.stringify(ciphertexts.map((hash:Buffer)=>hash.toString('hex')))).toString('hex');
}
if (process.argv.includes('--prove')) {
  const fixtureName=process.env.CC_INVENTORY_FIXTURE_NAME ?? (openingRootTestnetContextMode?`fixtures-partial-cycle-opening-root-mixed-testnet-context-v1-${roundId.slice(0,12)}`:openingRootMixedDynamicCountMode?`fixtures-partial-cycle-opening-root-mixed-dynamic-count-v1-count${activeRecordCount}`:openingRootDynamicSubsetDualMode?'fixtures-partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1':openingRootDynamicSubsetCanonicalTieMode?'fixtures-partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1':openingRootDynamicSubsetPackedMode?'fixtures-partial-cycle-opening-root-dynamic-subset-rootpack-v1':openingRootDynamicSubsetMode?'fixtures-partial-cycle-opening-root-dynamic-subset-v1':openingRootAcceptedSubsetMode?'fixtures-partial-cycle-opening-root-accepted-subset-v1':openingRootIndivisibleDynamicCountMode?`fixtures-partial-cycle-opening-root-indivisible-dynamic-count-v1-count${activeRecordCount}`:openingRootDynamicCountMode?`fixtures-partial-cycle-opening-root-dynamic-count-v1-count${activeRecordCount}`:openingRootCount2Mode?'fixtures-partial-cycle-opening-root-count2-v1-seed7':openingRootMode?`fixtures-partial-cycle-opening-root-v1-count${activeRecordCount}`:dynamicCiphertextMode?`fixtures-partial-cycle-private-records-v1-count${activeRecordCount}`:dynamicIdsMode?`fixtures-partial-cycle-private-ids-v1-count${activeRecordCount}`:dynamicCountMode?`fixtures-partial-cycle-dynamic-count-v1-count${activeRecordCount}`:partialCycleFourMode?'fixtures-partial-cycle-four-unique-v1':partialCycleUniqueMode?'fixtures-partial-cycle-unique-v2':partialCycleMode?'fixtures-partial-cycle-v1':partialPolicyMode?'fixtures-partial-star-policy-v2':partialMode?'fixtures-partial-star-v1':'fixtures-v1');
  if (!/^fixtures-[a-z0-9-]+$/.test(fixtureName)) throw new Error('Fixture name must start with fixtures- and use lowercase letters, digits and hyphens');
  const output=path.join(dir,fixtureName);
  if (existsSync(output)) throw new Error('Proof fixture already exists; refusing to overwrite historical evidence');
  const executionCommit=execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
  const executionDirty=execFileSync('git',['-C',root,'status','--porcelain'],{encoding:'utf8'}).trim() !== '';
  const scriptHash=sha(readFileSync(fileURLToPath(import.meta.url))).toString('hex');
  if (process.env.HTTPS_PROXY || process.env.https_proxy) {
    globalThis.fetch = async (request: RequestInfo | URL, init:RequestInit={}) => {
      const url=typeof request==='string'?request:request instanceof URL?request.toString():request.url;
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || !['crs.aztec-cdn.foundation','crs.aztec-labs.com'].includes(parsed.hostname) || (init.method && init.method !== 'GET') || init.body) throw new Error('Only public CRS GET downloads are permitted');
      const args=['--silent','--show-error','--max-time','180','--output','-','--write-out','\n__CC_HTTP_STATUS__%{http_code}'];
      const headers=new Headers(init.headers ?? {});
      const range=headers.get('range'); if(range) args.push('--header',`Range: ${range}`);
      args.push(url);
      const bytes=execFileSync('curl',args,{encoding:'buffer',maxBuffer:512*1024*1024});
      const mark=Buffer.from('\n__CC_HTTP_STATUS__'); const i=bytes.lastIndexOf(mark);
      if(i<0) throw new Error('CRS fetch returned no status');
      return new Response(bytes.subarray(0,i),{status:Number(bytes.subarray(i+mark.length).toString('ascii')),headers:{'content-type':'application/octet-stream'}});
    };
  }
  const srsSize=((dynamicCountMode && openingRootMode) || openingRootAcceptedSubsetMode || openingRootDynamicSubsetMode)?2**20:undefined;
  const crsProfile=srsSize===undefined?'bb-default-v1':'bb-srs-1048576-v1';
  const crsCacheRoot=process.env.CC_ULTRAHONK_CRS_DIR ?? path.join(workRoot,'crs');
  const crsPath=pinnedCrsDirectory(crsCacheRoot,crsProfile);
  mkdirSync(crsPath,{recursive:true,mode:0o700});
  verifyExistingCrsEntries(crsPath,crsProfile);
  const api=await Barretenberg.new({backend:BackendType.Wasm,threads:1,crsPath,srsSize});
  try {
    const crsFiles=verifyPinnedCrsDirectory(crsPath,crsProfile);
    const circuitSizes=await api.acirGetCircuitSizes(gunzipSync(Buffer.from(program.bytecode,'base64')),false,false);
    const backend=new UltraHonkBackend(program.bytecode,api);
    const options={verifierTarget:'evm' as const};
    const t=Date.now(); const verificationKey=await backend.getVerificationKey(options);
    const keyMs=Date.now()-t; const p=Date.now(); const proof=await backend.generateProof(witness,options); const proveMs=Date.now()-p;
    requireExpectedInventoryPublicInputs(proof.publicInputs, expectedPublicInputs);
    const v=Date.now(); const valid=await backend.verifyProof(proof,options); const verifyMs=Date.now()-v;
    if(!valid) throw new Error('Generated proof failed verification');
    const altered=[...proof.publicInputs]; altered[0]=`0x${(BigInt(altered[0])+1n).toString(16).padStart(64,'0')}`;
    if(await backend.verifyProof({...proof,publicInputs:altered},options)) throw new Error('Altered proof statement accepted');
    mkdirSync(output,{recursive:false});
    writeFileSync(path.join(output,'proof.bin'),proof.proof);
    writeFileSync(path.join(output,'public-inputs.json'),JSON.stringify(proof.publicInputs,null,2)+'\n');
    writeFileSync(path.join(output,'verification-key.bin'),verificationKey);
    if (openingRootTestnetContextMode) writeFileSync(path.join(output,'circuit.nr'),canonicalSource);
    if (liveContext) writeFileSync(path.join(output,'context.json'),JSON.stringify(liveContext,null,2)+'\n');
    Object.assign(result,{status:'local_zk_proof_verified',proof_bytes:proof.proof.length,public_inputs:proof.publicInputs.length,verification_key_bytes:verificationKey.length,proof_sha256:sha(proof.proof).toString('hex'),verification_key_sha256:sha(verificationKey).toString('hex'),circuit_sizes:circuitSizes,verification_key_ms:keyMs,proof_generation_ms:proveMs,verification_ms:verifyMs,peak_process_rss_bytes:process.resourceUsage().maxRSS*1024,altered_public_input_rejected:true,proof_system:'UltraHonk EVM transcript, ZK enabled, single-threaded WASM',crs_profile:crsProfile,runs:1,source_commit:executionCommit,source_dirty:executionDirty,script_sha256:scriptHash,node_version:process.version,noir_version:program.noir_version,bb_js_version:'5.3.0',platform:`${os.platform()} ${os.release()} ${os.arch()}`,cpu_model:os.cpus()[0]?.model,logical_cpus:os.cpus().length,total_memory_bytes:os.totalmem(),crs_files:crsFiles});
    writeFileSync(path.join(output,'result.json'),JSON.stringify(result,null,2)+'\n');
  } finally { await api.destroy(); }
} else result.limitations=(result.limitations as string[]).concat('no proof generated or verified in this run');
process.stdout.write(JSON.stringify(result)+'\n');
