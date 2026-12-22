/** Export only the public fixed research circuit, never witness or input values. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile_program, createFileManager } from '@noir-lang/noir_wasm';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const relation = process.env.CC_INVENTORY_RELATION ?? 'indivisible-star-v1';
if (!['indivisible-star-v1', 'partial-star-policy-v2', 'partial-cycle-private-records-v1', 'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1', 'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1'].includes(relation)) throw new Error('Unsupported collaborative research relation');
const sourceName = relation === 'partial-star-policy-v2' ? 'generated-partial-star-policy-v2.nr'
  : relation === 'partial-cycle-private-records-v1' ? 'generated-partial-cycle-private-records-v1.nr'
  : relation === 'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1' ? 'generated-partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1.nr'
  : relation === 'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1' ? 'generated-partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1.nr' : 'generated.nr';
const source = readFileSync(path.join(root, 'experiments/ultrahonk/inventory-link', sourceName));
const sha = (data) => createHash('sha256').update(data).digest('hex');
const sourcePins = {
  'indivisible-star-v1': '450b8d5371820c8fa4fef0a79925a7fd2dd21d171bcc05bffc55f4520f313050',
  'partial-star-policy-v2': '5e4020903785c5420feb87ff129670213ef21bd56c47712944eb960a78c923e9',
  'partial-cycle-private-records-v1': '518d90cec58554a4387d98cc81f35717e9feb1ff21a4d7691506badf2a7b82f6',
  'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1': '480dce130add265964abc12985f1f55197cf600ac98ff6c95c76c382e8002158',
  'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1': 'bdbdf3cb6b36c5f08ff44700155457b19492b116049ee3cba2bb8a7e38727835',
};
if (sha(source) !== sourcePins[relation]) throw new Error('Unexpected research circuit source');
const work = process.env.CC_INVENTORY_CIRCUIT_WORK_DIR;
if (!work || !path.isAbsolute(work)) throw new Error('CC_INVENTORY_CIRCUIT_WORK_DIR must be an absolute disposable directory');
mkdirSync(path.join(work, 'src'), { recursive: true, mode: 0o700 });
const packageName = relation === 'partial-star-policy-v2' ? 'cc_inventory_partial_star_policy_v2'
  : relation === 'partial-cycle-private-records-v1' ? 'cc_inventory_partial_cycle_private_records_v1'
  : relation === 'partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1' ? 'cc_inventory_rootpack_tie_v1'
  : relation === 'partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1' ? 'cc_inventory_rootpack_dual_v1' : 'cc_inventory_link';
writeFileSync(path.join(work, 'Nargo.toml'), `[package]\nname = "${packageName}"\ntype = "bin"\nauthors = ["Clearing Confidential"]\n`);
writeFileSync(path.join(work, 'src/main.nr'), source, { mode: 0o600 });
const { program } = await compile_program(createFileManager(work), work, () => {});
const data = Buffer.from(JSON.stringify(program));
const output = path.join(work, 'circuit.json');
writeFileSync(output, data, { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify({ circuit_path: output, circuit_sha256: sha(data), bytecode_sha256: sha(Buffer.from(program.bytecode, 'base64')), source_sha256: sha(source), noir_version: program.noir_version,
  relation, scope: 'public fixed research circuit only; no inputs, witness, proof or settlement' }));
