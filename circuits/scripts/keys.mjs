#!/usr/bin/env node
// check          recompile the circuit; compare it and every stored key file with artifacts/manifest.json
// check --setup  also prove the proving key belongs to this circuit and the public Powers of Tau file
// setup          make NEW keys (replaces the verifier contract; only for a deliberate change)
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as snarkjs from 'snarkjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artifacts = path.join(root, 'artifacts');
const file = (name) => path.join(artifacts, name);
const PTAU = {
  url: 'https://circom.info/powersOfTau28_hez_final_13.ptau',
  power: 13,
  // Published in the snarkjs 0.8.1 README.
  blake2b: '58efc8bf2834d04768a3d7ffcd8e1e23d461561729beaac4e3e7a47829a1c9066d5320241e124a1a8e8aa6c75be0ba66f65bc8239a0542ed38e11276f6fdb4d9',
};
const hash = (bytes, algorithm = 'sha256') => createHash(algorithm).update(bytes).digest('hex');
const hashFile = (name) => hash(readFileSync(name));

function compile(out) {
  // The compiler is sandboxed to its working directory, so give it real copies.
  cpSync(realpathSync(path.join(root, 'node_modules/circomlib/circuits')), path.join(out, 'circomlib/circuits'), { recursive: true });
  cpSync(path.join(root, 'private_round.circom'), path.join(out, 'private_round.circom'));
  const run = spawnSync(path.join(root, 'node_modules/.bin/circom2'), ['private_round.circom', '--O2', '--r1cs', '--wasm', '-l', '.', '-o', '.'], { cwd: out, encoding: 'utf8' });
  if (run.status !== 0) throw new Error(run.stdout + run.stderr);
  return { r1cs: path.join(out, 'private_round.r1cs'), wasm: path.join(out, 'private_round_js/private_round.wasm') };
}
async function powersOfTau() {
  const cache = path.join(process.env.PTAU_CACHE ?? path.join(os.tmpdir(), 'clearing-ptau'), path.basename(PTAU.url));
  if (!existsSync(cache)) {
    const r = await fetch(PTAU.url, { signal: AbortSignal.timeout(120_000) });
    if (!r.ok) throw new Error(`Powers of Tau download failed: ${r.status}`);
    mkdirSync(path.dirname(cache), { recursive: true });
    writeFileSync(`${cache}.part`, Buffer.from(await r.arrayBuffer()));
    renameSync(`${cache}.part`, cache);
  }
  if (hash(readFileSync(cache), 'blake2b512') !== PTAU.blake2b) throw new Error(`Powers of Tau file ${cache} has the wrong hash; delete it and retry`);
  return cache;
}

const work = mkdtempSync(path.join(os.tmpdir(), 'clearing-circuit-'));
try {
  const command = process.argv[2];
  const built = compile(work);
  const info = await snarkjs.r1cs.info(built.r1cs);
  const circuit = {
    source_sha256: hashFile(path.join(root, 'private_round.circom')), r1cs_sha256: hashFile(built.r1cs), witness_wasm_sha256: hashFile(built.wasm),
    constraints: info.nConstraints, wires: info.nVars, public_inputs: info.nPubInputs + info.nOutputs, private_inputs: info.nPrvInputs,
  };
  if (circuit.public_inputs !== 16) throw new Error(`expected 16 public inputs, found ${circuit.public_inputs}`);

  if (command === 'setup') {
    const ptau = await powersOfTau();
    const first = path.join(work, '0.zkey'); const last = path.join(work, '1.zkey');
    await snarkjs.zKey.newZKey(built.r1cs, ptau, first);
    await snarkjs.zKey.contribute(first, last, 'single demo contributor', randomBytes(64).toString('hex'));
    if (!(await snarkjs.zKey.verifyFromR1cs(built.r1cs, ptau, last))) throw new Error('new proving key does not verify');
    const key = await snarkjs.zKey.exportVerificationKey(last);
    mkdirSync(artifacts, { recursive: true });
    cpSync(last, file('proving_key.zkey')); cpSync(built.wasm, file('private_round.wasm'));
    writeFileSync(file('verification_key.json'), `${JSON.stringify(key, null, 2)}\n`);
    writeFileSync(file('manifest.json'), `${JSON.stringify({
      warning: 'DEMO ONLY. The final setup phase has one contributor, who could forge proofs if they kept their secret. Do not use with real money.',
      proof_system: 'Groth16', curve: 'BN254', circom: '2.2.3', circomlib: '2.0.5', snarkjs: '0.8.1', simplification: '--O2', max_amount: 1000000,
      circuit, powers_of_tau: { ...PTAU, ceremony: 'Hermez / Perpetual Powers of Tau' }, phase_2_contributors: 1,
      files: { 'proving_key.zkey': hashFile(file('proving_key.zkey')), 'verification_key.json': hashFile(file('verification_key.json')), 'private_round.wasm': hashFile(file('private_round.wasm')) },
    }, null, 2)}\n`);
    console.log('new demo-only keys written', circuit);
  } else if (command === 'check') {
    const manifest = JSON.parse(readFileSync(file('manifest.json'), 'utf8'));
    for (const [k, v] of Object.entries(circuit)) if (manifest.circuit[k] !== v) throw new Error(`circuit ${k} is ${v}, manifest says ${manifest.circuit[k]}`);
    for (const [name, digest] of Object.entries(manifest.files)) if (hashFile(file(name)) !== digest) throw new Error(`${name} does not match the manifest`);
    const exported = `${JSON.stringify(await snarkjs.zKey.exportVerificationKey(file('proving_key.zkey')), null, 2)}\n`;
    if (exported !== readFileSync(file('verification_key.json'), 'utf8')) throw new Error('verification key does not come from the proving key');
    console.log(`circuit, keys and hashes agree: ${circuit.constraints} constraints, 16 public inputs`);
    if (process.argv.includes('--setup')) {
      if (!(await snarkjs.zKey.verifyFromR1cs(built.r1cs, await powersOfTau(), file('proving_key.zkey')))) throw new Error('proving key does not match circuit and Powers of Tau');
      console.log('proving key verified against the circuit and the public Powers of Tau file');
    }
  } else throw new Error('usage: keys.mjs check [--setup] | setup');
} finally { rmSync(work, { recursive: true, force: true }); }
process.exit(0);
