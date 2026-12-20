#!/usr/bin/env node
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

process.umask(0o077);

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tools = process.env.CC_GROTH16_TOOLS;
if (!tools) throw new Error("Set CC_GROTH16_TOOLS to an isolated directory containing circom2, circomlib, circomlibjs and snarkjs.");
const circom = path.join(tools, "node_modules/.bin/circom2");
const snarkjs = path.join(tools, "node_modules/.bin/snarkjs");
const circomlib = path.join(tools, "node_modules/circomlib");
const fixtureDir = path.join(repo, "experiments/groth16-bls381/fixtures");
const circuitPath = path.join(repo, "experiments/groth16/weighted_subset.circom");
const tempDir = mkdtempSync(path.join(os.tmpdir(), "cc-groth16-bls381-"));
const repoCircomlib = path.join(repo, "node_modules/circomlib");
const toolRequire = createRequire(path.join(tools, "package.json"));
const { getCurveFromName } = toolRequire("ffjavascript");
const timingsMs = {};
const BLS12_381_FP_MODULUS = BigInt("0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaaab");

function timed(name, action) {
  const start = performance.now();
  const result = action();
  timingsMs[name] = Number((performance.now() - start).toFixed(3));
  return result;
}
function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
function run(exe, args, options = {}) {
  const result = spawnSync(exe, args, { cwd: tools, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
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
function bytes(value, size) {
  let n = BigInt(value);
  if (n < 0n || n >= 1n << BigInt(size * 8)) throw new Error(`coordinate does not fit ${size} bytes`);
  const out = Buffer.alloc(size);
  for (let i = size - 1; i >= 0; i -= 1) { out[i] = Number(n & 255n); n >>= 8n; }
  return out;
}
function g1Bytes(point) {
  return Buffer.concat([bytes(point[0], 48), bytes(point[1], 48)]);
}
function g2Bytes(point) {
  return Buffer.concat([bytes(point[0][1], 48), bytes(point[0][0], 48), bytes(point[1][1], 48), bytes(point[1][0], 48)]);
}
try {
  for (const dependency of [circom, snarkjs, circomlib]) {
    if (!existsSync(dependency)) throw new Error(`Missing pinned Groth16 tool dependency: ${dependency}`);
  }
  if (existsSync(fixtureDir) && process.env.CC_GROTH16_BLS381_REPLACE_FIXTURES !== "1") {
    throw new Error(`Refusing to overwrite proof fixtures: ${fixtureDir}. Set CC_GROTH16_BLS381_REPLACE_FIXTURES=1 to replace this experiment's generated public fixtures.`);
  }
  if (existsSync(repoCircomlib)) throw new Error(`Refusing to overwrite existing library path: ${repoCircomlib}`);

  const curve = await getCurveFromName("bls12381", true);
  if (BigInt(curve.q) !== BLS12_381_FP_MODULUS) throw new Error("ffjavascript returned an unexpected BLS12-381 base field.");

  const poseidonHelperPath = path.join(tempDir, "poseidon_helper.circom");
  const poseidonHelperWasm = path.join(tempDir, "poseidon_helper_js/poseidon_helper.wasm");
  cpSync(circomlib, repoCircomlib, { recursive: true, errorOnExist: true });
  try {
    timed("circuit_compile", () => must(circom, [
      circuitPath, "--prime", "bls12381", "--r1cs", "--wasm", "--sym", "--inspect",
      "-l", "node_modules", "-o", tempDir,
    ], { cwd: repo }));
    writeFileSync(poseidonHelperPath, `pragma circom 2.2.0;\ninclude "circomlib/circuits/poseidon.circom";\ntemplate Main() {\n signal input obligation_inputs[5];\n signal input policy_inputs[14];\n signal output obligation_commitment;\n signal output policy_commitment;\n component oh = Poseidon(5);\n component ph = Poseidon(14);\n for (var i = 0; i < 5; i++) { oh.inputs[i] <== obligation_inputs[i]; }\n for (var i = 0; i < 14; i++) { ph.inputs[i] <== policy_inputs[i]; }\n obligation_commitment <== oh.out;\n policy_commitment <== ph.out;\n}\ncomponent main {public [obligation_inputs, policy_inputs]} = Main();\n`);
    timed("poseidon_helper_compile", () => must(circom, [poseidonHelperPath, "--prime", "bls12381", "--r1cs", "--wasm", "-l", "node_modules", "-o", tempDir], { cwd: repo }));
  } finally {
    rmSync(repoCircomlib, { recursive: true, force: true });
  }

  const r1cs = path.join(tempDir, "weighted_subset.r1cs");
  const wasm = path.join(tempDir, "weighted_subset_js/weighted_subset.wasm");
  const ptau0 = path.join(tempDir, "powersoftau_0000.ptau");
  const ptau1 = path.join(tempDir, "powersoftau_0001.ptau");
  const ptauFinal = path.join(tempDir, "powersoftau_final.ptau");
  const zkey0 = path.join(tempDir, "weighted_0000.zkey");
  const zkeyFinal = path.join(tempDir, "weighted_final.zkey");
  const vkPath = path.join(tempDir, "verification-key.json");
  const witnessPath = path.join(tempDir, "witness.wtns");
  const proofPath = path.join(tempDir, "proof.json");
  const publicPath = path.join(tempDir, "public.json");

  timed("single_contributor_setup", () => {
    must(snarkjs, ["powersoftau", "new", "bls12381", "12", ptau0]);
    let entropy = randomBytes(64).toString("hex");
    must(snarkjs, ["powersoftau", "contribute", ptau0, ptau1, "--name=CCC BLS12-381 weighted subset local experiment", `--entropy=${entropy}`]);
    entropy = "";
    must(snarkjs, ["powersoftau", "verify", ptau1]);
    must(snarkjs, ["powersoftau", "prepare", "phase2", ptau1, ptauFinal]);
    must(snarkjs, ["groth16", "setup", r1cs, ptauFinal, zkey0]);
    entropy = randomBytes(64).toString("hex");
    must(snarkjs, ["zkey", "contribute", zkey0, zkeyFinal, "--name=CCC BLS12-381 weighted subset local experiment", `--entropy=${entropy}`]);
    entropy = "";
    must(snarkjs, ["zkey", "verify", r1cs, ptauFinal, zkeyFinal]);
    must(snarkjs, ["zkey", "export", "verificationkey", zkeyFinal, vkPath]);
  });
  must(snarkjs, ["r1cs", "info", r1cs]);

  const domainTag = "52225";
  const blindingHigh = "13";
  const blindingLow = "17";
  const blindingPolicy = "19";
  const amountHigh = "1";
  const amountLow = "100";
  const balances = ["100", "0", "0"];
  const reserves = ["0", "0", "0"];
  const spendCaps = ["100", "0", "0"];
  const minReceipts = ["0", "0", "0"];
  const obligationHashInputs = [domainTag, amountHigh, blindingHigh, amountLow, blindingLow];
  const policyHashInputs = [domainTag, ...balances.flatMap((value, index) => [value, reserves[index], spendCaps[index], minReceipts[index]]), blindingPolicy];
  const hashInputPath = path.join(tempDir, "commitment-hash-inputs.json");
  const hashWitnessPath = path.join(tempDir, "commitment-hashes.wtns");
  const hashWitnessJsonPath = path.join(tempDir, "commitment-hashes.json");
  writeFileSync(hashInputPath, JSON.stringify({ obligation_inputs: obligationHashInputs, policy_inputs: policyHashInputs }), { mode: 0o600 });
  timed("commitment_hash_generation", () => {
    must(snarkjs, ["wtns", "calculate", poseidonHelperWasm, hashInputPath, hashWitnessPath]);
    must(snarkjs, ["wtns", "export", "json", hashWitnessPath, hashWitnessJsonPath]);
  });
  const hashWitness = JSON.parse(readFileSync(hashWitnessJsonPath, "utf8"));
  const obligationCommitment = hashWitness[1];
  const policyCommitment = hashWitness[2];
  const input = {
    domain_tag: domainTag,
    obligation_commitment: obligationCommitment,
    policy_commitment: policyCommitment,
    selected_high: "0",
    selected_low: "1",
    amount_high: amountHigh,
    amount_low: amountLow,
    blinding_high: blindingHigh,
    blinding_low: blindingLow,
    balances,
    reserves,
    spend_caps: spendCaps,
    min_receipts: minReceipts,
    blinding_policy: blindingPolicy,
  };
  const witnessInputPath = path.join(tempDir, "private-witness.json");
  writeFileSync(witnessInputPath, JSON.stringify(input), { mode: 0o600 });
  timed("witness_generation_and_check", () => {
    must(snarkjs, ["wtns", "calculate", wasm, witnessInputPath, witnessPath]);
    must(snarkjs, ["wtns", "check", r1cs, witnessPath]);
  });
  timed("proof_generation", () => must(snarkjs, ["groth16", "prove", zkeyFinal, witnessPath, proofPath, publicPath]));
  timed("proof_verification", () => must(snarkjs, ["groth16", "verify", vkPath, publicPath, proofPath]));

  const wrongSelectionPath = path.join(tempDir, "wrong-selection.json");
  writeFileSync(wrongSelectionPath, JSON.stringify({ ...input, selected_high: "1", selected_low: "0" }));
  expectFailure(snarkjs, ["wtns", "calculate", wasm, wrongSelectionPath, path.join(tempDir, "wrong-selection.wtns")]);
  const impossibleFloor = { ...input, min_receipts: ["0", "0", "101"], selected_high: "0", selected_low: "0" };
  const impossibleHashInputPath = path.join(tempDir, "impossible-hash-inputs.json");
  const impossibleHashWitnessPath = path.join(tempDir, "impossible-hashes.wtns");
  const impossibleHashWitnessJsonPath = path.join(tempDir, "impossible-hashes.json");
  writeFileSync(impossibleHashInputPath, JSON.stringify({ obligation_inputs: obligationHashInputs, policy_inputs: [domainTag, ...balances.flatMap((value, index) => [value, reserves[index], spendCaps[index], impossibleFloor.min_receipts[index]]), blindingPolicy] }), { mode: 0o600 });
  must(snarkjs, ["wtns", "calculate", poseidonHelperWasm, impossibleHashInputPath, impossibleHashWitnessPath]);
  must(snarkjs, ["wtns", "export", "json", impossibleHashWitnessPath, impossibleHashWitnessJsonPath]);
  impossibleFloor.policy_commitment = JSON.parse(readFileSync(impossibleHashWitnessJsonPath, "utf8"))[2];
  const impossibleFloorPath = path.join(tempDir, "impossible-floor.json");
  writeFileSync(impossibleFloorPath, JSON.stringify(impossibleFloor));
  expectFailure(snarkjs, ["wtns", "calculate", wasm, impossibleFloorPath, path.join(tempDir, "impossible-floor.wtns")]);

  const proof = JSON.parse(readFileSync(proofPath, "utf8"));
  const publicInputs = JSON.parse(readFileSync(publicPath, "utf8"));
  const verificationKey = JSON.parse(readFileSync(vkPath, "utf8"));
  const expectedPublic = [domainTag, obligationCommitment, policyCommitment, "0", "1"];
  if (publicInputs.length !== 5 || verificationKey.nPublic !== 5 || verificationKey.IC.length !== 6) throw new Error("Unexpected BLS12-381 weighted-subset public-input shape.");
  if (publicInputs.some((value, index) => BigInt(value) !== BigInt(expectedPublic[index]))) throw new Error("Unexpected BLS12-381 public-input order or values.");
  const alteredPublic = [...publicInputs];
  alteredPublic[1] = (BigInt(alteredPublic[1]) + 1n).toString();
  const alteredPublicPath = path.join(tempDir, "altered-public.json");
  writeFileSync(alteredPublicPath, JSON.stringify(alteredPublic));
  expectFailure(snarkjs, ["groth16", "verify", vkPath, alteredPublicPath, proofPath]);

  const publicProof = Buffer.concat([g1Bytes(proof.pi_a), g2Bytes(proof.pi_b), g1Bytes(proof.pi_c)]);
  const publicInputBytes = Buffer.concat(publicInputs.map((value) => bytes(value, 32)));
  const verificationKeyBytes = Buffer.from(JSON.stringify(verificationKey, null, 2) + "\n");
  mkdirSync(fixtureDir, { recursive: true, mode: 0o700 });
  writeFileSync(path.join(fixtureDir, "verification-key.json"), `${JSON.stringify(verificationKey, null, 2)}\n`);
  writeFileSync(path.join(fixtureDir, "valid-proof.json"), `${JSON.stringify({ proof, publicInputs }, null, 2)}\n`);
  writeFileSync(path.join(fixtureDir, "valid-proof.bin"), publicProof);
  writeFileSync(path.join(fixtureDir, "public-inputs.bin"), publicInputBytes);
  writeFileSync(path.join(fixtureDir, "public-statement.json"), `${JSON.stringify({
    description: "Synthetic BLS12-381 Groth16 proof of the same fixed weighted-subset clearing relation. No real obligation, participant or asset.",
    publicInputOrder: ["domain_tag", "obligation_commitment", "policy_commitment", "selected_high", "selected_low"],
    limits: "Same circuit source, fixed three participants/two indivisible obligations, weights 2/1, and values ≤200 as the BN254 weighted-subset fixture. Poseidon constants were originally generated for BN254 and are experimentally reused over BLS12-381 Fr.",
    curve: "BLS12-381",
  }, null, 2)}\n`);
  const experiment = {
    experiment: "BLS12-381 Groth16 bounded weighted-subset curve comparison",
    circuit: "experiments/groth16/weighted_subset.circom",
    circuitSha256: sha256(readFileSync(circuitPath)),
    toolchain: { circom2: "0.2.23 / compiler 2.2.3", circomlib: "2.0.5", circomlibjs: "0.1.7", snarkjs: "0.8.1", ffjavascript: "0.4.0", sorobanSdk: "30.1.0" },
    curve: "BLS12-381",
    publicInputs: publicInputs.length,
    privateInputs: 17,
    wires: 3895,
    constraints: 3987,
    proofBytes: publicProof.length,
    publicInputBytes: publicInputBytes.length,
    verificationKeyBytes: verificationKeyBytes.length,
    timingsMs,
    orchestratorPeakRssBytes: process.resourceUsage().maxRSS * 1024,
    childPeakRss: "not measured; circom and snarkjs execute as child processes",
    validProofVerified: true,
    alteredPublicInputRejected: true,
    wrongSelectionRejected: true,
    infeasibleFloorRejected: true,
    sha256: { proof: sha256(publicProof), publicInputs: sha256(publicInputBytes), verificationKey: sha256(verificationKeyBytes) },
    setupWarning: "Local Powers-of-Tau and zkey each have one contributor. This is not a production or multiparty trusted setup.",
    commitmentWarning: "The same circomlib Poseidon constants generated for BN254 were reduced over BLS12-381 Fr to retain the same circuit structure. This parameterization is experimental and not independently reviewed.",
    scopeWarning: "Fixed synthetic 3-party/2-obligation relation only; no accepted-set completeness, identity binding, operator-private computation, stateful contract or settlement.",
  };
  writeFileSync(path.join(fixtureDir, "experiment-results.json"), `${JSON.stringify(experiment, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(experiment, null, 2)}\n`);
  await curve.terminate();
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
