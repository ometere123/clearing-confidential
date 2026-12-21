/** Export only the public fixed research circuit, never witness or input values. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile_program, createFileManager } from '@noir-lang/noir_wasm';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const source = readFileSync(path.join(root, 'experiments/ultrahonk/inventory-link/generated.nr'));
const sha = (data) => createHash('sha256').update(data).digest('hex');
if (sha(source) !== '450b8d5371820c8fa4fef0a79925a7fd2dd21d171bcc05bffc55f4520f313050') throw new Error('Unexpected research circuit source');
const work = process.env.CC_INVENTORY_CIRCUIT_WORK_DIR;
if (!work || !path.isAbsolute(work)) throw new Error('CC_INVENTORY_CIRCUIT_WORK_DIR must be an absolute disposable directory');
mkdirSync(path.join(work, 'src'), { recursive: true, mode: 0o700 });
writeFileSync(path.join(work, 'Nargo.toml'), '[package]\nname = "cc_inventory_link"\ntype = "bin"\nauthors = ["Clearing Confidential"]\n');
writeFileSync(path.join(work, 'src/main.nr'), source, { mode: 0o600 });
const { program } = await compile_program(createFileManager(work), work, () => {});
const data = Buffer.from(JSON.stringify(program));
const output = path.join(work, 'circuit.json');
writeFileSync(output, data, { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify({ circuit_path: output, circuit_sha256: sha(data), bytecode_sha256: sha(Buffer.from(program.bytecode, 'base64')), source_sha256: sha(source), noir_version: program.noir_version,
  scope: 'public fixed research circuit only; no inputs, witness, proof or settlement' }));
