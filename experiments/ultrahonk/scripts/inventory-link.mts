#!/usr/bin/env -S pnpm exec tsx
/** Fixed-shape local research relation. No witness material is written to disk. */
import { createHash, randomInt } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync, realpathSync } from 'node:fs';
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
import { computeConfidentialInventoryRoots, computeConfidentialPolicyRoot } from '../../../packages/stellar/src/confidential-round';
import { solveAndVerifyCanonicalSnapshot } from '../../../packages/clearing-math/src/canonical';
import { expectedInputsFromInventoryResearchSnapshot } from './inventory-state.mts';
import { requireExpectedInventoryPublicInputs } from './inventory-verifier-policy.mts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = path.join(root, 'experiments/ultrahonk/inventory-link');
const workRoot = process.env.CC_INVENTORY_WORK_DIR ?? path.resolve(root, '..', '.cc-proof-work');
const relation = process.env.CC_INVENTORY_RELATION ?? 'indivisible-star-v1';
if (!['indivisible-star-v1', 'partial-star-v1', 'partial-star-policy-v2'].includes(relation)) throw new Error('Unsupported bounded inventory relation');
const partialPolicyMode = relation === 'partial-star-policy-v2';
const partialMode = relation === 'partial-star-v1' || partialPolicyMode;
const project = path.join(workRoot, partialPolicyMode ? 'inventory-partial-star-policy-v2-project' : partialMode ? 'inventory-partial-star-project' : 'inventory-link-project');
const fixture = JSON.parse(readFileSync(path.join(root, 'examples/flagship-snapshot.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(path.join(root, 'deployments/testnet-confidential-round-v2.json'), 'utf8'));
const network = 'Test SDF Network ; September 2015';
if (manifest.product !== 'clearing-confidential' || manifest.network !== 'stellar-testnet') throw new Error('Wrong inventory manifest');
const contract = manifest.contract_id;
const parties = fixture.parties.map((p: {address:string}) => p.address).sort((a:string,b:string) => Buffer.compare(StrKey.decodeEd25519PublicKey(a), StrKey.decodeEd25519PublicKey(b)));
const roundId = createHash('sha256').update('CC fixed synthetic inventory proof fixture v1').digest('hex');
const ids = [createHash('sha256').update('CC fixed synthetic proof edge 0').digest('hex'), createHash('sha256').update('CC fixed synthetic proof edge 1').digest('hex')];
const expiresLedger = 9000000;
const asset = 'SYNTHETIC-TESTNET-ASSET';
const epoch = '1';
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
const obligation = (i:number,amount:string,partialAllowed=false) => ({schema_version:1,obligation_id:ids[i],debtor:parties[0],creditor:parties[i+1],asset_id:asset,amount,obligation_version:1,inventory_record_version:2,weight:i===0?2:1,partial_allowed:partialAllowed});
const ciphertexts = [sha('synthetic ciphertext record 0'),sha('synthetic ciphertext record 1')];
const policies = parties.map((_:string,i:number)=>policy(i,'123','123',partialPolicyMode?'5':'0',partialPolicyMode?'5':'0'));
const obligations = [obligation(0,'123',partialMode),obligation(1,'123',partialMode)];

function commitmentTemplate(name:string, value:unknown, context:string, saltIndex:number, patches:Array<[string,string]>):string {
  const pre = Buffer.from(obligationCommitmentPreimage(value,context,new Uint8Array(32)));
  const saltAt = Buffer.byteLength(`clearing-confidential/obligation-commitment/v1\0${context}\0`);
  const parts = [`    let mut ${name}: [u8; ${pre.length}] = ${block(pre)};`, `    for i in 0..32 { ${name}[${saltAt} + i] = salts[${saltIndex}][i]; }`];
  for (const [field, expr] of patches) {
    const shortNumeric = field === 'reserve' || field === 'min_receipt';
    const placeholder = shortNumeric ? '5' : '123';
    const needle = Buffer.from(`"${field}":"${placeholder}"`);
    const start = pre.indexOf(needle);
    if (start < 0 || pre.indexOf(needle,start+1) >= 0) throw new Error(`Ambiguous fixed template ${field}`);
    const digitAt = start + Buffer.byteLength(`"${field}":"`);
    if (shortNumeric) parts.push(`    ${name}[${digitAt}] = (${expr} + 48) as u8;`);
    else parts.push(`    ${name}[${digitAt}] = ((${expr} / 100) + 48) as u8;`, `    ${name}[${digitAt+1}] = (((${expr} / 10) % 10) + 48) as u8;`, `    ${name}[${digitAt+2}] = ((${expr} % 10) + 48) as u8;`);
  }
  parts.push(`    let ${name}_hash = fixed_sha256(${name});`);
  return parts.join('\n');
}
type Segment = Buffer | {name:string};
function rootTemplate(name:string, segments:Segment[]):string {
  const patches:Array<{offset:number,name:string}> = [];
  let offset=0; const buffers:Buffer[]=[];
  for (const segment of segments) {
    if (Buffer.isBuffer(segment)) { buffers.push(segment); offset+=segment.length; }
    else { patches.push({offset,name:segment.name}); buffers.push(Buffer.alloc(32)); offset+=32; }
  }
  const data = Buffer.concat(buffers);
  return [`    let mut ${name}: [u8; ${data.length}] = ${block(data)};`, ...patches.map(p=>`    for i in 0..32 { ${name}[${p.offset} + i] = ${p.name}[i]; }`), `    let ${name}_hash = fixed_sha256(${name});`].join('\n');
}
const policySegments:Segment[] = [ascii('CC-POLICY-ROOT-V1'),netId,addr(contract),Buffer.from(roundId,'hex'),u32(3)];
for (let i=0;i<3;i++) policySegments.push(addr(parties[i]),u32(1),{name:`policy_${i}_hash`});
const invHeader:Segment[] = [ascii('CC-ROUND-INVENTORY-V1'),netId,addr(contract),roundXdr,{name:'policy_root_hash'},u32(expiresLedger),u32(2)];
const recs:Segment[]=[];
for (let i=0;i<2;i++) recs.push(Buffer.from(ids[i],'hex'),addr(parties[0]),addr(parties[i+1]),{name:`obligation_${i}_hash`},ciphertexts[i],u32(2),u32(1));
const hashSource=readFileSync(path.join(dir,'fixed-sha256.nr'),'utf8');
const old=readFileSync(path.join(root,'experiments/ultrahonk/src/main.nr'),'utf8');
const financial=old.slice(old.indexOf('fn candidate('),old.indexOf('\nfn main('));
const templates = [
  ...policies.map((v:unknown,i:number)=>commitmentTemplate(`policy_${i}`,v,policyContext(parties[i]),i, [
    ['balance',`balance[${i}]`],['max_debit',`spend_cap[${i}]`],
    ...(partialPolicyMode ? [['reserve',`reserve[${i}]`],['min_receipt',`min_receipt[${i}]`] as [string,string][]] : []),
  ])),
  ...obligations.map((v:unknown,i:number)=>commitmentTemplate(`obligation_${i}`,v,obligationContext,i+3,[['amount',`amount[${i}]`]])),
  rootTemplate('policy_root',policySegments),
  rootTemplate('inventory_root',[...invHeader,...recs]),
  rootTemplate('accepted_root',[...invHeader,ascii('ACCEPTED'),...recs]),
].join('\n');
const indivisibleSource = `${hashSource}\n${financial}\nfn main(\n    expected_policy_root: pub [u8; 32], expected_inventory_root: pub [u8; 32], expected_accepted_root: pub [u8; 32],\n    transfer_high: pub u16, transfer_low: pub u16,\n    amount: [u8; 2], balance: [u8; 3], spend_cap: [u8; 3], salts: [[u8; 32]; 5], selected_high: bool, selected_low: bool,\n) {\n    for i in 0..2 { assert(amount[i] >= 100 & amount[i] <= 199); }\n    for i in 0..3 { assert(balance[i] >= 100 & balance[i] <= 199); assert(spend_cap[i] >= 100 & spend_cap[i] <= 199); }\n${templates}\n    assert(policy_root_hash == expected_policy_root);\n    assert(inventory_root_hash == expected_inventory_root);\n    assert(accepted_root_hash == expected_accepted_root);\n    let reserve: [u8; 3] = [0,0,0];\n    let floor: [u8; 3] = [0,0,0];\n    let chosen = candidate(amount[0], amount[1], balance, reserve, spend_cap, floor, selected_high, selected_low);\n    assert(chosen.0);\n    let alternatives = [candidate(amount[0],amount[1],balance,reserve,spend_cap,floor,false,false), candidate(amount[0],amount[1],balance,reserve,spend_cap,floor,false,true), candidate(amount[0],amount[1],balance,reserve,spend_cap,floor,true,false), candidate(amount[0],amount[1],balance,reserve,spend_cap,floor,true,true)];\n    for i in 0..4 { let other=alternatives[i]; assert(!other.0 | (chosen.1 > other.1) | ((chosen.1 == other.1) & (chosen.2 > other.2)) | ((chosen.1 == other.1) & (chosen.2 == other.2) & (chosen.3 <= other.3))); }\n    assert(transfer_high == if selected_high { amount[0] as u16 } else { 0 });\n    assert(transfer_low == if selected_low { amount[1] as u16 } else { 0 });\n}\n`;
const partialPolicySource = `${hashSource}\nfn main(\n    expected_policy_root: pub [u8; 32], expected_inventory_root: pub [u8; 32], expected_accepted_root: pub [u8; 32],\n    transfer_high: pub u16, transfer_low: pub u16,\n    amount: [u8; 2], balance: [u8; 3], spend_cap: [u8; 3], reserve: [u8; 3], min_receipt: [u8; 3], salts: [[u8; 32]; 5], discharge_high: u8, discharge_low: u8,\n) {\n    for i in 0..2 { assert(amount[i] >= 100 & amount[i] <= 199); }\n    for i in 0..3 { assert(balance[i] >= 100 & balance[i] <= 199); assert(spend_cap[i] >= 100 & spend_cap[i] <= 199); assert(reserve[i] <= balance[i]); assert(min_receipt[i] <= 199); }\n${templates}\n    assert(policy_root_hash == expected_policy_root);\n    assert(inventory_root_hash == expected_inventory_root);\n    assert(accepted_root_hash == expected_accepted_root);\n    assert(min_receipt[0] == 0);\n    assert(min_receipt[1] <= amount[0]);\n    assert(min_receipt[2] <= amount[1]);\n    let available_balance = balance[0] - reserve[0];\n    let capacity = if available_balance < spend_cap[0] { available_balance } else { spend_cap[0] };\n    assert(min_receipt[1] + min_receipt[2] <= capacity);\n    let remaining_after_floors = capacity - min_receipt[1] - min_receipt[2];\n    let high_room = amount[0] - min_receipt[1];\n    let high_extra = if high_room < remaining_after_floors { high_room } else { remaining_after_floors };\n    let high = min_receipt[1] + high_extra;\n    let low_room = amount[1] - min_receipt[2];\n    let remaining_after_high = remaining_after_floors - high_extra;\n    let low_extra = if low_room < remaining_after_high { low_room } else { remaining_after_high };\n    let low = min_receipt[2] + low_extra;\n    assert(high + low <= spend_cap[0]);\n    assert(high + low + reserve[0] <= balance[0]);\n    assert(discharge_high == high);\n    assert(discharge_low == low);\n    assert(transfer_high == discharge_high as u16);\n    assert(transfer_low == discharge_low as u16);\n}\n`;
const partialSource = readFileSync(path.join(dir,'generated-partial-star.nr'),'utf8');
const boundedPolicySource = partialPolicySource
  .replace('assert(reserve[i] <= balance[i]); assert(min_receipt[i] <= 199);', 'assert(reserve[i] <= 9); assert(min_receipt[i] <= 9);')
  .replace('assert(min_receipt[1] + min_receipt[2] <= capacity);', 'assert((min_receipt[1] as u16) + (min_receipt[2] as u16) <= capacity as u16);')
  .replace('assert(high + low <= spend_cap[0]);', 'assert((high as u16) + (low as u16) <= spend_cap[0] as u16);')
  .replace('assert(high + low + reserve[0] <= balance[0]);', 'assert((high as u16) + (low as u16) + (reserve[0] as u16) <= balance[0] as u16);');
const source = partialPolicyMode ? boundedPolicySource : partialMode ? partialSource : indivisibleSource;
mkdirSync(dir,{recursive:true});
const sourcePath=path.join(dir,partialPolicyMode?'generated-partial-star-policy-v2.nr':partialMode?'generated-partial-star.nr':'generated.nr');
if (process.argv.includes('--write-source')) writeFileSync(sourcePath,source);
else if (readFileSync(sourcePath,'utf8') !== source) throw new Error('Generated circuit source is stale; regenerate and review');
mkdirSync(path.join(project,'src'),{recursive:true,mode:0o700});
writeFileSync(path.join(project,'Nargo.toml'),`[package]\nname = "${partialPolicyMode?'cc_inventory_partial_star_policy_v2':partialMode?'cc_inventory_partial_star':'cc_inventory_link'}"\ntype = "bin"\nauthors = ["Clearing Confidential"]\n`);
writeFileSync(path.join(project,'src/main.nr'),source,{mode:0o600});

const testSeed=process.env.CC_INVENTORY_TEST_SEED;
if(testSeed!==undefined && !/^(0|[1-9][0-9]{0,8})$/.test(testSeed)) throw new Error('Synthetic test seed must be a canonical integer below one billion');
let testIndex=0;
const sampleSynthetic=()=>testSeed===undefined?randomInt(100,200):100+sha(`CC synthetic test values v1/${testSeed}/${testIndex++}`).readUInt32BE(0)%100;
const sampleSmall=(maximum:number)=>testSeed===undefined?randomInt(0,maximum+1):sha(`CC synthetic policy values v2/${testSeed}/${testIndex++}`).readUInt32BE(0)%(maximum+1);
const amounts=[sampleSynthetic(),sampleSynthetic()];
const balances=parties.map(()=>sampleSynthetic());
const caps=parties.map(()=>sampleSynthetic());
const reserves=partialPolicyMode?parties.map((_:string)=>sampleSmall(9)):[0,0,0];
const minReceipts=partialPolicyMode?[0,sampleSmall(9),sampleSmall(9)]:[0,0,0];
const privatePolicies=parties.map((_:string,i:number)=>policy(i,String(balances[i]),String(caps[i]),String(reserves[i]),String(minReceipts[i])));
const privateObligations=amounts.map((v,i)=>obligation(i,String(v),partialMode));
const policyCommits=privatePolicies.map((v:unknown,i:number)=>createObligationCommitment(v,policyContext(parties[i])));
const obligationCommits=privateObligations.map((v:unknown)=>createObligationCommitment(v,obligationContext));
const participants=parties.map((address:string,i:number)=>({address,version:1,commitment:Buffer.from(policyCommits[i].digest,'hex')}));
const policyRoot=computeConfidentialPolicyRoot({contractId:contract,networkPassphrase:network,roundId,participants});
const records=ids.map((id:string,i:number)=>({id:Buffer.from(id,'hex'), debtor:parties[0],creditor:parties[i+1],commitment:Buffer.from(obligationCommits[i].digest,'hex'),ciphertext_hash:ciphertexts[i],version:2,state:1}));
const roots=computeConfidentialInventoryRoots({contractId:contract,networkPassphrase:network,roundId,policyRoot,expiresLedger,records});
let chosen={high:false,low:false,w:-1,d:-1,cash:0};
let dischargeHigh=0, dischargeLow=0;
if (partialMode) {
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
if (checked.verification.status !== 'OPTIMAL' || checked.result.W !== String(chosen.w) || checked.result.D !== String(chosen.d) || checked.result.cash_moved !== String(chosen.cash)) throw new Error('Canonical optimizer and fixed-domain oracle disagree');
const canonicalDischarge=new Map(checked.result.discharge.map((entry:{id:string;amount:string})=>[entry.id,entry.amount]));
if (canonicalDischarge.get(ids[0]) !== String(dischargeHigh) || canonicalDischarge.get(ids[1]) !== String(dischargeLow)) throw new Error('Canonical optimizer selected different obligations');
const expectedTransfers = [
  ...(dischargeHigh > 0 ? [{from:parties[0],to:parties[1],amount:String(dischargeHigh)}] : []),
  ...(dischargeLow > 0 ? [{from:parties[0],to:parties[2],amount:String(dischargeLow)}] : []),
];
if (!Array.isArray(checked.result.transfers) || checked.result.transfers.length !== expectedTransfers.length
  || expectedTransfers.some((expected,i) => {
    const actual=checked.result.transfers[i];
    return !actual || actual.from!==expected.from || actual.to!==expected.to || actual.amount!==expected.amount;
  })) throw new Error('Canonical deterministic transfer plan differs from the fixed graph output');
const vals = partialMode
  ? partialPolicyMode
    ? { expected_policy_root:[...Buffer.from(policyRoot,'hex')],expected_inventory_root:[...Buffer.from(roots.inventoryRoot,'hex')],expected_accepted_root:[...Buffer.from(roots.acceptedRoot,'hex')],transfer_high:dischargeHigh,transfer_low:dischargeLow,amount:amounts,balance:balances,spend_cap:caps,reserve:reserves,min_receipt:minReceipts,salts:[...policyCommits,...obligationCommits].map(c=>[...Buffer.from(c.salt,'base64')]),discharge_high:dischargeHigh,discharge_low:dischargeLow }
    : { expected_policy_root:[...Buffer.from(policyRoot,'hex')],expected_inventory_root:[...Buffer.from(roots.inventoryRoot,'hex')],expected_accepted_root:[...Buffer.from(roots.acceptedRoot,'hex')],transfer_high:dischargeHigh,transfer_low:dischargeLow,amount:amounts,balance:balances,spend_cap:caps,salts:[...policyCommits,...obligationCommits].map(c=>[...Buffer.from(c.salt,'base64')]),discharge_high:dischargeHigh,discharge_low:dischargeLow }
  : { expected_policy_root:[...Buffer.from(policyRoot,'hex')],expected_inventory_root:[...Buffer.from(roots.inventoryRoot,'hex')],expected_accepted_root:[...Buffer.from(roots.acceptedRoot,'hex')],transfer_high:dischargeHigh,transfer_low:dischargeLow,amount:amounts,balance:balances,spend_cap:caps,salts:[...policyCommits,...obligationCommits].map(c=>[...Buffer.from(c.salt,'base64')]),selected_high:chosen.high,selected_low:chosen.low };
// This snapshot is synthetic and assembled by the local prover, not authenticated chain state.
const expectedPublicInputs = expectedInputsFromInventoryResearchSnapshot({
  network, contractId:contract, currentLedger:1, transferHigh:vals.transfer_high, transferLow:vals.transfer_low,
  inventory:{ round:{ id:Buffer.from(roundId,'hex'),state:'Sealed',participants,policy_root:Buffer.from(policyRoot,'hex'),expires_ledger:expiresLedger,
    inventory_root:Buffer.from(roots.inventoryRoot,'hex'),accepted_root:Buffer.from(roots.acceptedRoot,'hex'),declared_count:2,accepted_count:2 },
    records,computed_accepted_count:2,preview:{ inventory_root:Buffer.from(roots.inventoryRoot,'hex'),accepted_root:Buffer.from(roots.acceptedRoot,'hex'),declared_count:2,accepted_count:2,unresolved_count:0 } },
});
const started=Date.now();
const {program} = await compile_program(createFileManager(project),project,()=>{});
const noir = new Noir(program);
const { witness } = await noir.execute(vals);
for (const name of ['expected_policy_root','expected_inventory_root','expected_accepted_root'] as const) {
  const mutated={...vals,[name]:vals[name].map((v,i)=>i===0?v^1:v)};
  let accepted=false; try { await noir.execute(mutated); accepted=true; } catch {} if (accepted) throw new Error(`Mutated ${name} was accepted`);
}
let invalidAccepted=false; try { await noir.execute({...vals, transfer_high: vals.transfer_high+1}); invalidAccepted=true; } catch {} if (invalidAccepted) throw new Error('Mutated transfer accepted');
let omissionAccepted=false; try { const salts=vals.salts.map(a=>[...a]); salts[3][0]^=1; await noir.execute({...vals,salts}); omissionAccepted=true; } catch {} if (omissionAccepted) throw new Error('Changed opening accepted');
const omitted=computeConfidentialInventoryRoots({contractId:contract,networkPassphrase:network,roundId,policyRoot,expiresLedger,records:records.slice(0,1)});
let missingRecordAccepted=false; try { await noir.execute({...vals,expected_inventory_root:[...Buffer.from(omitted.inventoryRoot,'hex')],expected_accepted_root:[...Buffer.from(omitted.acceptedRoot,'hex')]}); missingRecordAccepted=true; } catch {} if (missingRecordAccepted) throw new Error('Omitted accepted record roots were accepted');
const modifiedRecords=records.map((record,i)=>i===0?{...record,ciphertext_hash:sha('different synthetic ciphertext')}:record);
const modified=computeConfidentialInventoryRoots({contractId:contract,networkPassphrase:network,roundId,policyRoot,expiresLedger,records:modifiedRecords});
let modifiedRecordAccepted=false; try { await noir.execute({...vals,expected_inventory_root:[...Buffer.from(modified.inventoryRoot,'hex')],expected_accepted_root:[...Buffer.from(modified.acceptedRoot,'hex')]}); modifiedRecordAccepted=true; } catch {} if (modifiedRecordAccepted) throw new Error('Modified ciphertext record roots were accepted');
for (const key of partialPolicyMode ? ['amount','balance','spend_cap','reserve','min_receipt'] as const : ['amount','balance','spend_cap'] as const) {
  const changed=[...vals[key]]; changed[0]=changed[0]===199?198:changed[0]+1;
  let accepted=false; try { await noir.execute({...vals,[key]:changed}); accepted=true; } catch {} if (accepted) throw new Error(`Changed ${key} opening accepted`);
}
const wrongSelection=partialMode
  ? {...vals,discharge_high:dischargeHigh-1}
  : {...vals,selected_high:!chosen.high,selected_low:!chosen.low,
      transfer_high:!chosen.high?amounts[0]:0,transfer_low:!chosen.low?amounts[1]:0};
let nonoptimalAccepted=false; try { await noir.execute(wrongSelection); nonoptimalAccepted=true; } catch {} if (nonoptimalAccepted) throw new Error('Wrong selection accepted');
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
    throw new TypeError('Unsupported synthetic MPC input field');
  };
  const toml=Object.entries(vals).map(([name,value])=>`${name} = ${render(value)}`).join('\n')+'\n';
  writeFileSync(path.join(parent,path.basename(syntheticInputPath)),toml,{mode:0o600,flag:'wx'});
}
const result:Record<string,unknown>={status:'witness_checks_passed',relation,elapsed_ms:Date.now()-started,source_sha256:sha(source).toString('hex'),synthetic_test_seed:testSeed??null,supported:partialPolicyMode?'fixed metadata, exactly three participants and two accepted divisible obligations, amounts/balances/caps 100..199, reserve and receipt-floor policies 0..9, weights 2/1, star graph':partialMode?'fixed metadata, exactly three participants and two accepted divisible obligations, amounts/balances/caps 100..199, zero reserves/floors, weights 2/1, star graph':'fixed metadata, exactly three participants and two accepted indivisible obligations, amounts/balances/caps 100..199, zero reserves/floors, weights 2/1',checks:['matching roots and optimal outputs','differential canonical optimizer, certificate and deterministic transfer plan','changed policy root','changed inventory root','changed accepted root','omitted accepted record roots','changed ciphertext record roots','changed transfer','changed obligation salt','changed amount, balance or spend cap',...(partialPolicyMode?['changed reserve or receipt-floor opening']:[]),partialMode?'nonoptimal partial discharge':'wrong selection'],limitations:['synthetic witness seen by local prover','fixed identities, round, asset and ciphertext digests','no authenticated chain-state or participant authorizations','no proof that ciphertext encrypts the committed opening','no Soroban verifier or settlement','public transfers can reveal individual obligations'],fixture_round_id:roundId};
if (process.argv.includes('--prove')) {
  const fixtureName=process.env.CC_INVENTORY_FIXTURE_NAME ?? (partialPolicyMode?'fixtures-partial-star-policy-v2':partialMode?'fixtures-partial-star-v1':'fixtures-v1');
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
  const crsPath=process.env.CC_ULTRAHONK_CRS_DIR ?? path.join(workRoot,'crs');
  mkdirSync(crsPath,{recursive:true,mode:0o700});
  const api=await Barretenberg.new({backend:BackendType.Wasm,threads:1,crsPath});
  try {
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
    const crsFiles=['bn254_g1_compressed.dat','bn254_g2.dat','grumpkin_g1_v2.flat.dat'].map(name=>({name,sha256:sha(readFileSync(path.join(crsPath,name))).toString('hex')}));
    Object.assign(result,{status:'local_zk_proof_verified',proof_bytes:proof.proof.length,public_inputs:proof.publicInputs.length,verification_key_bytes:verificationKey.length,proof_sha256:sha(proof.proof).toString('hex'),verification_key_sha256:sha(verificationKey).toString('hex'),circuit_sizes:circuitSizes,verification_key_ms:keyMs,proof_generation_ms:proveMs,verification_ms:verifyMs,peak_process_rss_bytes:process.resourceUsage().maxRSS*1024,altered_public_input_rejected:true,proof_system:'UltraHonk EVM transcript, ZK enabled, single-threaded WASM',runs:1,source_commit:executionCommit,source_dirty:executionDirty,script_sha256:scriptHash,node_version:process.version,noir_version:program.noir_version,bb_js_version:'5.3.0',platform:`${os.platform()} ${os.release()} ${os.arch()}`,cpu_model:os.cpus()[0]?.model,logical_cpus:os.cpus().length,total_memory_bytes:os.totalmem(),crs_files:crsFiles});
    writeFileSync(path.join(output,'result.json'),JSON.stringify(result,null,2)+'\n');
  } finally { await api.destroy(); }
} else result.limitations=(result.limitations as string[]).concat('no proof generated or verified in this run');
process.stdout.write(JSON.stringify(result)+'\n');
