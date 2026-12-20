#!/usr/bin/env -S pnpm exec tsx
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Noir } from '@noir-lang/noir_js';
import { compile_program, createFileManager } from '@noir-lang/noir_wasm';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const helper=readFileSync(path.join(root,'experiments/ultrahonk/inventory-link/fixed-sha256.nr'),'utf8');
const project=path.join(process.env.CC_INVENTORY_WORK_DIR ?? path.resolve(root,'..','.cc-proof-work'),'sha256-vectors');
const lengths=[1,55,56,63,64,65,128,512];
mkdirSync(path.join(project,'src'),{recursive:true,mode:0o700});
writeFileSync(path.join(project,'Nargo.toml'),'[package]\nname = "cc_hash_vectors"\ntype = "bin"\nauthors = ["Clearing Confidential"]\n');
const args=lengths.flatMap(n=>[`m${n}: [u8; ${n}]`,`h${n}: pub [u8; 32]`]).join(', ');
const checks=lengths.map(n=>`assert(fixed_sha256(m${n}) == h${n});`).join('\n');
writeFileSync(path.join(project,'src/main.nr'),`${helper}\nfn main(${args}) {\n${checks}\n}\n`,{mode:0o600});
const {program}=await compile_program(createFileManager(project),project,()=>{});
const noir=new Noir(program);
const values:Record<string,number[]>={};
for(const n of lengths){ const m=Buffer.from(Array.from({length:n},(_,i)=>(i*37+n)%256)); values[`m${n}`]=[...m]; values[`h${n}`]=[...createHash('sha256').update(m).digest()]; }
await noir.execute(values);
const wrong={...values,h56:values.h56.map((x,i)=>i===0?x^1:x)};
let accepted=false; try {await noir.execute(wrong); accepted=true;} catch {} if(accepted) throw new Error('Altered digest was accepted');
console.log(JSON.stringify({status:'passed',message_lengths:lengths,expected_source:'Node.js SHA-256',altered_digest_rejected:true}));
