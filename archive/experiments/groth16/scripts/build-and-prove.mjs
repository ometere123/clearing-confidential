#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.umask(0o077);

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const tools = process.env.CC_GROTH16_TOOLS;
if (!tools) throw new Error("Set CC_GROTH16_TOOLS to the isolated directory containing circom2, circomlib and snarkjs.");
const circom = path.join(tools, "node_modules/.bin/circom2");
const snarkjs = path.join(tools, "node_modules/.bin/snarkjs");
const circomlib = path.join(tools, "node_modules/circomlib");
for (const p of [circom, snarkjs, circomlib]) if (!existsSync(p)) throw new Error(`Missing pinned Groth16 tool dependency: ${p}`);

const out = process.env.CC_GROTH16_OUT ?? path.join(os.tmpdir(), "clearing-confidential-groth16");
mkdirSync(out, { recursive: true, mode: 0o700 });
const toolCopy = path.join(repo, "node_modules/circomlib");
const fixtureDir = path.join(repo, "experiments/groth16/fixtures");
mkdirSync(path.dirname(toolCopy), { recursive: true });
if (existsSync(toolCopy)) throw new Error("Refusing to overwrite an existing node_modules/circomlib directory.");

function run(exe, args, options = {}) {
  const result = spawnSync(exe, args, { cwd: repo, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, ...options });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  return result;
}
function must(exe, args, options) {
  const result = run(exe, args, options);
  if (result.status !== 0) throw new Error(`${path.basename(exe)} exited with status ${result.status}`);
}
function expectFailure(exe, args, options) {
  const result = run(exe, args, options);
  if (result.status === 0) throw new Error(`${path.basename(exe)} unexpectedly accepted an invalid statement`);
  process.stdout.write(`Expected rejection observed (${path.basename(exe)} exit ${result.status}).\n`);
}
function decimalBytes32(value) {
  let n = BigInt(value);
  if (n < 0n || n >= (1n << 256n)) throw new Error("coordinate is outside the 32-byte encoding");
  const out = Buffer.alloc(32);
  for (let i = 31; i >= 0; i -= 1) {
    out[i] = Number(n & 255n);
    n >>= 8n;
  }
  return out;
}
function g1Bytes(point) {
  return Buffer.concat([decimalBytes32(point[0]), decimalBytes32(point[1])]);
}
function g2Bytes(point) {
  return Buffer.concat([
    decimalBytes32(point[0][1]), decimalBytes32(point[0][0]),
    decimalBytes32(point[1][1]), decimalBytes32(point[1][0]),
  ]);
}

try {
  cpSync(circomlib, toolCopy, { recursive: true, errorOnExist: true });
  must(circom, [
    "experiments/groth16/amount_commitment.circom", "--r1cs", "--wasm", "--sym", "--inspect",
    "-l", "node_modules", "-o", out,
  ]);
} finally {
  rmSync(toolCopy, { recursive: true, force: true });
}

const ptau0 = path.join(out, "powersoftau_0000.ptau");
const ptau1 = path.join(out, "powersoftau_0001.ptau");
const ptauFinal = path.join(out, "powersoftau_final.ptau");
const zkey0 = path.join(out, "amount_0000.zkey");
const zkeyFinal = path.join(out, "amount_final.zkey");
const r1cs = path.join(out, "amount_commitment.r1cs");
const wasm = path.join(out, "amount_commitment_js/amount_commitment.wasm");
const vk = path.join(out, "verification_key.json");
const input = path.join(out, "witness-input.json");
const witness = path.join(out, "witness.wtns");
const proof = path.join(out, "proof.json");
const publicSignals = path.join(out, "public.json");

// This is disposable test setup material. It is deliberately not represented
// as a multiparty ceremony or used for production financial statements.
must(snarkjs, ["powersoftau", "new", "bn128", "10", ptau0]);
let entropy = randomBytes(64).toString("hex");
must(snarkjs, ["powersoftau", "contribute", ptau0, ptau1, "--name=Clearing Confidential local experiment", `--entropy=${entropy}`]);
entropy = "";
must(snarkjs, ["powersoftau", "verify", ptau1]);
must(snarkjs, ["powersoftau", "prepare", "phase2", ptau1, ptauFinal]);
must(snarkjs, ["groth16", "setup", r1cs, ptauFinal, zkey0]);
entropy = randomBytes(64).toString("hex");
must(snarkjs, ["zkey", "contribute", zkey0, zkeyFinal, "--name=Clearing Confidential local experiment", `--entropy=${entropy}`]);
entropy = "";
must(snarkjs, ["zkey", "verify", r1cs, ptauFinal, zkeyFinal]);
must(snarkjs, ["zkey", "export", "verificationkey", zkeyFinal, vk]);
must(snarkjs, ["r1cs", "info", r1cs]);

const amount = 71_000n;
const cap = 100_000n;
const blinding = BigInt(`0x${randomBytes(31).toString("hex")}`).toString();
writeFileSync(input, JSON.stringify({ amount: amount.toString(), blinding, cap: cap.toString() }), { mode: 0o600 });
must(snarkjs, ["wtns", "calculate", wasm, input, witness]);
must(snarkjs, ["wtns", "check", r1cs, witness]);
must(snarkjs, ["groth16", "prove", zkeyFinal, witness, proof, publicSignals]);
must(snarkjs, ["groth16", "verify", vk, publicSignals, proof]);

const invalidInput = path.join(out, "invalid-witness-input.json");
writeFileSync(invalidInput, JSON.stringify({ amount: amount.toString(), blinding, cap: "70000" }), { mode: 0o600 });
expectFailure(snarkjs, ["wtns", "calculate", wasm, invalidInput, path.join(out, "invalid.wtns")]);

const proofJson = JSON.parse(readFileSync(proof, "utf8"));
const inputs = JSON.parse(readFileSync(publicSignals, "utf8"));
const vkJson = JSON.parse(readFileSync(vk, "utf8"));
if (inputs.length !== 2 || vkJson.nPublic !== 2 || vkJson.IC.length !== 3) throw new Error("Unexpected circuit public-input shape");
const changedInputs = [...inputs];
changedInputs[1] = (BigInt(changedInputs[1]) - 1n).toString();
const changedPath = path.join(out, "changed-public.json");
writeFileSync(changedPath, JSON.stringify(changedInputs), { mode: 0o600 });
expectFailure(snarkjs, ["groth16", "verify", vk, changedPath, proof]);

mkdirSync(fixtureDir, { recursive: true });
writeFileSync(path.join(fixtureDir, "verification-key.json"), `${JSON.stringify(vkJson, null, 2)}\n`);
writeFileSync(path.join(fixtureDir, "valid-proof.json"), `${JSON.stringify({ proof: proofJson, publicInputs: inputs }, null, 2)}\n`);
writeFileSync(path.join(fixtureDir, "valid-proof.bin"), Buffer.concat([
  g1Bytes(proofJson.pi_a), g2Bytes(proofJson.pi_b), g1Bytes(proofJson.pi_c),
]));
writeFileSync(path.join(fixtureDir, "public-inputs.bin"), Buffer.concat(inputs.map(decimalBytes32)));
writeFileSync(path.join(fixtureDir, "public-statement.json"), `${JSON.stringify({
  description: "Synthetic proof fixture; no real obligation or asset.",
  publicInputOrder: ["commitment", "cap"],
  commitment: inputs[0],
  cap: inputs[1],
}, null, 2)}\n`);
process.stdout.write(`Public fixtures written to ${path.relative(repo, fixtureDir)}. Synthetic witness files remain in ${out}.\n`);
