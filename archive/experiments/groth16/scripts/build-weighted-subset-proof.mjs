#!/usr/bin/env node
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

process.umask(0o077);

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const tools = process.env.CC_GROTH16_TOOLS;
if (!tools) throw new Error("Set CC_GROTH16_TOOLS to an isolated directory containing circom2, circomlib, circomlibjs and snarkjs.");
const circom = path.join(tools, "node_modules/.bin/circom2");
const snarkjs = path.join(tools, "node_modules/.bin/snarkjs");
const circomlib = path.join(tools, "node_modules/circomlib");
const circuitDir = path.join(repo, "experiments/groth16");
const defaultFixtureDir = path.join(circuitDir, "weighted-subset/fixtures");
const fixtureDir = path.resolve(process.env.CC_GROTH16_WEIGHTED_FIXTURE_DIR ?? defaultFixtureDir);
const fixtureRelative = path.relative(defaultFixtureDir, fixtureDir);
if (fixtureRelative && (fixtureRelative === ".." || fixtureRelative.startsWith(`..${path.sep}`) || path.isAbsolute(fixtureRelative))) {
  throw new Error("Weighted-subset benchmark fixture directory must remain inside experiments/groth16/weighted-subset/fixtures.");
}
const tempDir = mkdtempSync(path.join(os.tmpdir(), "cc-weighted-subset-"));
const tempCircomlib = path.join(repo, "node_modules/circomlib");
const toolRequire = createRequire(path.join(tools, "package.json"));
const { buildPoseidon } = toolRequire("circomlibjs");
const snarkjsApi = toolRequire("snarkjs");
const timingsMs = {};
async function timed(name, action) {
  const start = performance.now();
  await action();
  timingsMs[name] = Number((performance.now() - start).toFixed(3));
}
function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    samples_ms: samples,
    median_ms: Number(sorted[Math.floor(sorted.length / 2)].toFixed(3)),
    nearest_rank_p95_ms: Number(sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(3)),
  };
}
function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
for (const p of [circom, snarkjs, circomlib, path.join(tools, "node_modules/circomlibjs")]) {
  if (!existsSync(p)) throw new Error(`Missing pinned Groth16 tool dependency: ${p}`);
}
if (existsSync(fixtureDir) && process.env.CC_GROTH16_REPLACE_FIXTURES !== "1") {
  throw new Error(`Refusing to overwrite proof fixtures: ${fixtureDir}. Set CC_GROTH16_REPLACE_FIXTURES=1 to replace this experiment's generated public fixtures.`);
}
if (existsSync(tempCircomlib)) throw new Error(`Refusing to overwrite existing library path: ${tempCircomlib}`);

function run(exe, args, options = {}) {
  const result = spawnSync(exe, args, { cwd: repo, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, ...options });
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
  const bytes = Buffer.alloc(32);
  for (let i = 31; i >= 0; i -= 1) {
    bytes[i] = Number(n & 255n);
    n >>= 8n;
  }
  return bytes;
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
function fieldBlinding() {
  return BigInt(`0x${randomBytes(31).toString("hex")}`).toString();
}
function poseidonDecimal(poseidon, values) {
  return poseidon.F.toObject(poseidon(values.map((value) => BigInt(value)))).toString();
}

try {
  cpSync(circomlib, tempCircomlib, { recursive: true, errorOnExist: true });
  try {
    await timed("circuit_compile_and_inspect", () => must(circom, [
        "experiments/groth16/weighted_subset.circom", "--r1cs", "--wasm", "--sym", "--inspect",
        "-l", "node_modules", "-o", tempDir,
      ]));
  } finally {
    rmSync(tempCircomlib, { recursive: true, force: true });
  }

  const poseidon = await buildPoseidon();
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

  // Disposable local setup only. This is not a multiparty ceremony.
  await timed("local_single_contributor_setup", async () => {
    must(snarkjs, ["powersoftau", "new", "bn128", "12", ptau0]);
    let entropy = randomBytes(64).toString("hex");
    try {
      await snarkjsApi.powersOfTau.contribute(ptau0, ptau1, "CCC weighted subset local experiment", entropy);
    } finally {
      entropy = "";
    }
    must(snarkjs, ["powersoftau", "verify", ptau1]);
    must(snarkjs, ["powersoftau", "prepare", "phase2", ptau1, ptauFinal]);
    must(snarkjs, ["groth16", "setup", r1cs, ptauFinal, zkey0]);
    entropy = randomBytes(64).toString("hex");
    try {
      await snarkjsApi.zKey.contribute(zkey0, zkeyFinal, "CCC weighted subset local experiment", entropy);
    } finally {
      entropy = "";
    }
    must(snarkjs, ["zkey", "verify", r1cs, ptauFinal, zkeyFinal]);
    must(snarkjs, ["zkey", "export", "verificationkey", zkeyFinal, vkPath]);
  });
  must(snarkjs, ["r1cs", "info", r1cs]);

  const domainTag = fieldBlinding();
  const blindingHigh = fieldBlinding();
  const blindingLow = fieldBlinding();
  const blindingPolicy = fieldBlinding();
  const amountHigh = "1";
  const amountLow = "100";
  const balances = ["100", "0", "0"];
  const reserves = ["0", "0", "0"];
  const spendCaps = ["100", "0", "0"];
  const minReceipts = ["0", "0", "0"];
  const obligationCommitment = poseidonDecimal(poseidon, [domainTag, amountHigh, blindingHigh, amountLow, blindingLow]);
  const policyInputs = [domainTag, ...balances.flatMap((x, i) => [x, reserves[i], spendCaps[i], minReceipts[i]]), blindingPolicy];
  const policyCommitment = poseidonDecimal(poseidon, policyInputs);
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
  await timed("witness_generation_and_check", () => {
    must(snarkjs, ["wtns", "calculate", wasm, witnessInputPath, witnessPath]);
    must(snarkjs, ["wtns", "check", r1cs, witnessPath]);
  });
  const proofGenerationSamples = [];
  const proofVerificationSamples = [];
  for (let runIndex = 0; runIndex < 5; runIndex += 1) {
    let started = performance.now();
    must(snarkjs, ["groth16", "prove", zkeyFinal, witnessPath, proofPath, publicPath]);
    proofGenerationSamples.push(Number((performance.now() - started).toFixed(3)));
    started = performance.now();
    must(snarkjs, ["groth16", "verify", vkPath, publicPath, proofPath]);
    proofVerificationSamples.push(Number((performance.now() - started).toFixed(3)));
  }
  timingsMs.proof_generation_median = summarize(proofGenerationSamples).median_ms;
  timingsMs.proof_verification_median = summarize(proofVerificationSamples).median_ms;

  const wrongSelection = { ...input, selected_high: "1", selected_low: "0" };
  const wrongSelectionPath = path.join(tempDir, "wrong-selection.json");
  writeFileSync(wrongSelectionPath, JSON.stringify(wrongSelection), { mode: 0o600 });
  expectFailure(snarkjs, ["wtns", "calculate", wasm, wrongSelectionPath, path.join(tempDir, "wrong-selection.wtns")]);

  const impossibleFloor = { ...input, min_receipts: ["0", "0", "101"], selected_high: "0", selected_low: "0" };
  impossibleFloor.policy_commitment = poseidonDecimal(poseidon, [
    domainTag,
    ...impossibleFloor.balances.flatMap((x, i) => [x, impossibleFloor.reserves[i], impossibleFloor.spend_caps[i], impossibleFloor.min_receipts[i]]),
    blindingPolicy,
  ]);
  const impossibleFloorPath = path.join(tempDir, "impossible-floor.json");
  writeFileSync(impossibleFloorPath, JSON.stringify(impossibleFloor), { mode: 0o600 });
  expectFailure(snarkjs, ["wtns", "calculate", wasm, impossibleFloorPath, path.join(tempDir, "impossible-floor.wtns")]);

  const proof = JSON.parse(readFileSync(proofPath, "utf8"));
  const publicInputs = JSON.parse(readFileSync(publicPath, "utf8"));
  const verificationKey = JSON.parse(readFileSync(vkPath, "utf8"));
  if (publicInputs.length !== 5 || verificationKey.nPublic !== 5 || verificationKey.IC.length !== 6) {
    throw new Error("Unexpected weighted subset circuit public-input shape");
  }
  const expectedPublic = [domainTag, obligationCommitment, policyCommitment, "0", "1"];
  if (publicInputs.some((value, index) => BigInt(value) !== BigInt(expectedPublic[index]))) {
    throw new Error(`Unexpected public-input order or values: ${JSON.stringify(publicInputs)}`);
  }
  const alteredPublic = [...publicInputs];
  alteredPublic[1] = (BigInt(alteredPublic[1]) + 1n).toString();
  const alteredPublicPath = path.join(tempDir, "altered-public.json");
  writeFileSync(alteredPublicPath, JSON.stringify(alteredPublic), { mode: 0o600 });
  expectFailure(snarkjs, ["groth16", "verify", vkPath, alteredPublicPath, proofPath]);

  const statement = {
    description: "Synthetic two-obligation optimality proof. No real obligation, participant or asset.",
    publicInputOrder: ["domain_tag", "obligation_commitment", "policy_commitment", "selected_high", "selected_low"],
    domain_tag: publicInputs[0],
    obligation_commitment: publicInputs[1],
    policy_commitment: publicInputs[2],
    selected_high: publicInputs[3],
    selected_low: publicInputs[4],
    limits: "Two fixed indivisible obligations; each amount and policy input is at most 200; weights are fixed in circuit to 2 and 1.",
  };
  mkdirSync(fixtureDir, { recursive: true, mode: 0o700 });
  writeFileSync(path.join(fixtureDir, "verification-key.json"), `${JSON.stringify(verificationKey, null, 2)}\n`);
  writeFileSync(path.join(fixtureDir, "valid-proof.json"), `${JSON.stringify({ proof, publicInputs }, null, 2)}\n`);
  writeFileSync(path.join(fixtureDir, "valid-proof.bin"), Buffer.concat([g1Bytes(proof.pi_a), g2Bytes(proof.pi_b), g1Bytes(proof.pi_c)]));
  writeFileSync(path.join(fixtureDir, "public-inputs.bin"), Buffer.concat(publicInputs.map(decimalBytes32)));
  writeFileSync(path.join(fixtureDir, "public-statement.json"), `${JSON.stringify(statement, null, 2)}\n`);
  const publicProofBytes = readFileSync(path.join(fixtureDir, "valid-proof.bin"));
  const publicInputBytes = readFileSync(path.join(fixtureDir, "public-inputs.bin"));
  const verificationKeyBytes = readFileSync(path.join(fixtureDir, "verification-key.json"));
  const experiment = {
    experiment: "bounded two-obligation weighted subset proof",
    circuit: "experiments/groth16/weighted_subset.circom",
    circuit_sha256: sha256(readFileSync(path.join(circuitDir, "weighted_subset.circom"))),
    toolchain: { circom2: "0.2.23 (compiler 2.2.3)", circomlib: "2.0.5", circomlibjs: "0.1.7", snarkjs: "0.8.1" },
    curve: "BN254",
    r1cs_constraints: 3987,
    wires: 3895,
    private_inputs: 17,
    public_inputs: publicInputs.length,
    proof_bytes: publicProofBytes.length,
    public_input_bytes: publicInputBytes.length,
    verification_key_bytes: verificationKeyBytes.length,
    timings_ms: timingsMs,
    repeated_proof_measurements: {
      runs: proofGenerationSamples.length,
      generation: summarize(proofGenerationSamples),
      verification: summarize(proofVerificationSamples),
      setup_and_circuit_reused: true,
    },
    orchestrator_peak_rss_bytes: process.resourceUsage().maxRSS * 1024,
    prover_child_peak_rss: "not measured; snarkjs and circom run as child processes",
    sha256: {
      proof: sha256(publicProofBytes),
      public_inputs: sha256(publicInputBytes),
      verification_key: sha256(verificationKeyBytes),
    },
    setup_warning: "Disposable single-contributor local setup only; not a production or multiparty trusted setup.",
    scope_warning: "Synthetic three-party/two-obligation statement only; no operator-private computation, complete inventory, participant authentication, settlement binding, or on-chain verification.",
  };
  writeFileSync(path.join(fixtureDir, "experiment-results.json"), `${JSON.stringify(experiment, null, 2)}\n`);
  process.stdout.write(`Valid weighted subset proof and public verification fixtures written to ${path.relative(repo, fixtureDir)}. Synthetic witness and setup intermediates in ${tempDir} will be removed.\n`);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
await new Promise((resolve) => process.stdout.write("", resolve));
process.exit(0);
