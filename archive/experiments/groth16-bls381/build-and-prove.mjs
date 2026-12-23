#!/usr/bin/env node
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { chmodSync, cpSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { commitmentHashBls381, renderCircom } from "./poseidon2-bls381.mjs";

process.umask(0o077);

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tools = process.env.CC_GROTH16_TOOLS;
if (!tools) throw new Error("Set CC_GROTH16_TOOLS to an isolated directory containing circom2, circomlib, circomlibjs and snarkjs.");
const circom = path.join(tools, "node_modules/.bin/circom2");
const snarkjs = path.join(tools, "node_modules/.bin/snarkjs");
const circomlib = path.join(tools, "node_modules/circomlib");
const fixtureRoot = path.join(repo, "experiments/groth16-bls381/fixtures");
const fixtureDir = process.env.CC_GROTH16_BLS381_FIXTURE_DIR
  ? path.resolve(repo, process.env.CC_GROTH16_BLS381_FIXTURE_DIR)
  : path.join(fixtureRoot, "poseidon2");
const reuseZkeyPath = process.env.CC_GROTH16_BLS381_REUSE_ZKEY
  ? path.resolve(repo, process.env.CC_GROTH16_BLS381_REUSE_ZKEY)
  : null;
const exportZkeyPath = process.env.CC_GROTH16_BLS381_EXPORT_ZKEY
  ? path.resolve(repo, process.env.CC_GROTH16_BLS381_EXPORT_ZKEY)
  : null;
if (reuseZkeyPath && exportZkeyPath) {
  throw new Error("Select either a new proving-key export or a reusable proving key, not both.");
}
const baseCircuitPath = path.join(repo, "experiments/groth16/weighted_subset.circom");
const paramsPath = path.join(repo, "experiments/groth16-bls381/parameters/poseidon2-bls381-width3.json");
const tempDir = mkdtempSync(path.join(os.tmpdir(), "cc-groth16-bls381-"));
const repoCircomlib = path.join(repo, "node_modules/circomlib");
const toolRequire = createRequire(path.join(tools, "package.json"));
const snarkjsApi = toolRequire("snarkjs");
const { getCurveFromName } = toolRequire("ffjavascript");
const timingsMs = {};
const BLS12_381_FP_MODULUS = BigInt("0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaaab");
const BLS12_381_FR_MODULUS = BigInt("0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001");

function requestedDomainTag() {
  const raw = process.env.CC_GROTH16_BLS381_DOMAIN_TAG ?? "52225";
  const decimal = /^0x[0-9a-f]{64}$/.test(raw) ? BigInt(raw).toString() : raw;
  if (!/^(0|[1-9][0-9]*)$/.test(decimal)) throw new Error("CC_GROTH16_BLS381_DOMAIN_TAG must be canonical decimal or 0x-prefixed 32-byte lowercase hex.");
  if (BigInt(decimal) >= BLS12_381_FR_MODULUS) throw new Error("CC_GROTH16_BLS381_DOMAIN_TAG is not a canonical BLS12-381 Fr element.");
  return decimal;
}

function timed(name, action) {
  const start = performance.now();
  const result = action();
  timingsMs[name] = Number((performance.now() - start).toFixed(3));
  return result;
}
function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
function assertOutsideRepository(filePath, label) {
  const relative = path.relative(repo, filePath);
  if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))) {
    throw new Error(`${label} must be stored outside the Git repository.`);
  }
}
function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    samplesMs: samples,
    medianMs: Number(sorted[Math.floor(sorted.length / 2)].toFixed(3)),
    nearestRankP95Ms: Number(sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(3)),
  };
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
let exitCode = 0;
try {
  const fixtureRelative = path.relative(fixtureRoot, fixtureDir);
  if (!fixtureRelative || fixtureRelative.startsWith(`..${path.sep}`) || path.isAbsolute(fixtureRelative)) {
    throw new Error(`Refusing to write BLS12-381 fixtures outside a product-specific subdirectory of ${fixtureRoot}.`);
  }
  for (const dependency of [circom, snarkjs, circomlib]) {
    if (!existsSync(dependency)) throw new Error(`Missing pinned Groth16 tool dependency: ${dependency}`);
  }
  if (existsSync(fixtureDir) && process.env.CC_GROTH16_BLS381_POSEIDON2_REPLACE_FIXTURES !== "1") {
    throw new Error(`Refusing to overwrite Poseidon2 candidate fixtures: ${fixtureDir}. Set CC_GROTH16_BLS381_POSEIDON2_REPLACE_FIXTURES=1 to replace these generated public fixtures.`);
  }
  if (existsSync(repoCircomlib)) throw new Error(`Refusing to overwrite existing library path: ${repoCircomlib}`);

  const curve = await getCurveFromName("bls12381", true);
  if (BigInt(curve.q) !== BLS12_381_FP_MODULUS) throw new Error("ffjavascript returned an unexpected BLS12-381 base field.");

  const poseidonHelperPath = path.join(tempDir, "poseidon_helper.circom");
  const poseidonHelperWasm = path.join(tempDir, "poseidon_helper_js/poseidon_helper.wasm");
  const circuitPath = path.join(tempDir, "weighted_subset_bls381.circom");
  const poseidonCircuit = renderCircom();
  const baseCircuit = readFileSync(baseCircuitPath, "utf8");
  const specializedCircuit = baseCircuit
    .replace(
      'include "circomlib/circuits/poseidon.circom";\ninclude "circomlib/circuits/bitify.circom";\ninclude "circomlib/circuits/comparators.circom";',
      `include "circomlib/circuits/bitify.circom";\ninclude "circomlib/circuits/comparators.circom";\n${poseidonCircuit}`,
    )
    .replace("component obligationHash = Poseidon(5);", "component obligationHash = Poseidon2Bls381Commitment(5, 1);")
    .replace("component policyHash = Poseidon(14);", "component policyHash = Poseidon2Bls381Commitment(14, 2);");
  if (specializedCircuit === baseCircuit || specializedCircuit.includes("Poseidon(5)") || specializedCircuit.includes("Poseidon(14)")) {
    throw new Error("Could not specialize the canonical weighted-subset relation for the BLS12-381 Poseidon2 field commitment.");
  }
  writeFileSync(circuitPath, specializedCircuit);
  cpSync(circomlib, repoCircomlib, { recursive: true, errorOnExist: true });
  try {
    timed("circuit_compile", () => must(circom, [
      circuitPath, "--prime", "bls12381", "--r1cs", "--wasm", "--sym", "--inspect",
      "-l", "node_modules", "-o", tempDir,
    ], { cwd: repo }));
    writeFileSync(poseidonHelperPath, `pragma circom 2.2.0;\n${poseidonCircuit}\ntemplate Main() {\n signal input obligation_inputs[5];\n signal input policy_inputs[14];\n signal output obligation_commitment;\n signal output policy_commitment;\n component oh = Poseidon2Bls381Commitment(5, 1);\n component ph = Poseidon2Bls381Commitment(14, 2);\n for (var i = 0; i < 5; i++) { oh.inputs[i] <== obligation_inputs[i]; }\n for (var i = 0; i < 14; i++) { ph.inputs[i] <== policy_inputs[i]; }\n obligation_commitment <== oh.out;\n policy_commitment <== ph.out;\n}\ncomponent main {public [obligation_inputs, policy_inputs]} = Main();\n`);
    timed("poseidon_helper_compile", () => must(circom, [poseidonHelperPath, "--prime", "bls12381", "--r1cs", "--wasm", "-l", "node_modules", "-o", tempDir], { cwd: repo }));
  } finally {
    rmSync(repoCircomlib, { recursive: true, force: true });
  }

  const r1cs = path.join(tempDir, "weighted_subset_bls381.r1cs");
  const wasm = path.join(tempDir, "weighted_subset_bls381_js/weighted_subset_bls381.wasm");
  const ptau0 = path.join(tempDir, "powersoftau_0000.ptau");
  const ptau1 = path.join(tempDir, "powersoftau_0001.ptau");
  const ptauFinal = path.join(tempDir, "powersoftau_final.ptau");
  const zkey0 = path.join(tempDir, "weighted_0000.zkey");
  const zkeyFinal = path.join(tempDir, "weighted_final.zkey");
  const vkPath = path.join(tempDir, "verification-key.json");
  const witnessPath = path.join(tempDir, "witness.wtns");
  const proofPath = path.join(tempDir, "proof.json");
  const publicPath = path.join(tempDir, "public.json");

  if (reuseZkeyPath) {
    assertOutsideRepository(reuseZkeyPath, "Reusable Groth16 proving key");
    const stat = lstatSync(reuseZkeyPath);
    const sidecarPath = `${reuseZkeyPath}.json`;
    const sidecarStat = lstatSync(sidecarPath);
    const sidecar = JSON.parse(readFileSync(sidecarPath, "utf8"));
    if (!stat.isFile() || stat.isSymbolicLink() || !sidecarStat.isFile() || sidecarStat.isSymbolicLink()
      || sidecar.schema !== "cc-groth16-bls381-zkey-v1"
      || sidecar.zkeySha256 !== sha256(readFileSync(reuseZkeyPath))
      || sidecar.r1csSha256 !== sha256(readFileSync(r1cs))
      || sidecar.specializedCircuitSha256 !== sha256(Buffer.from(specializedCircuit))
      || sidecar.poseidon2ParametersSha256 !== sha256(readFileSync(paramsPath))) {
      throw new Error("Reusable proving key does not match the exact BLS12-381 circuit and Poseidon2 parameters.");
    }
  }

  const r1csInfo = run(snarkjs, ["r1cs", "info", r1cs]);
  if (r1csInfo.status !== 0) throw new Error("snarkjs could not read the generated BLS12-381 R1CS.");
  const r1csSummary = `${r1csInfo.stdout}\n${r1csInfo.stderr}`;
  const constraints = Number(r1csSummary.match(/Constraints:\s*(\d+)/i)?.[1]);
  const wires = Number(r1csSummary.match(/Wires:\s*(\d+)/i)?.[1]);
  if (!Number.isSafeInteger(constraints) || !Number.isSafeInteger(wires)) throw new Error("Could not parse the BLS12-381 R1CS resource counts.");

  const domainTag = requestedDomainTag();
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
  if (BigInt(obligationCommitment) !== commitmentHashBls381(obligationHashInputs, 1)) {
    throw new Error("The Circom BLS12-381 obligation commitment disagrees with the independent field-arithmetic reference.");
  }
  if (BigInt(policyCommitment) !== commitmentHashBls381(policyHashInputs, 2)) {
    throw new Error("The Circom BLS12-381 policy commitment disagrees with the independent field-arithmetic reference.");
  }
  const setupStarted = performance.now();
  if (reuseZkeyPath) {
    copyFileSync(reuseZkeyPath, zkeyFinal);
  } else {
    must(snarkjs, ["powersoftau", "new", "bls12381", "14", ptau0]);
    let entropy = randomBytes(64).toString("hex");
    try {
      await snarkjsApi.powersOfTau.contribute(ptau0, ptau1, "CCC BLS12-381 weighted subset local experiment", entropy);
    } finally {
      entropy = "";
    }
    must(snarkjs, ["powersoftau", "verify", ptau1]);
    must(snarkjs, ["powersoftau", "prepare", "phase2", ptau1, ptauFinal]);
    must(snarkjs, ["groth16", "setup", r1cs, ptauFinal, zkey0]);
    entropy = randomBytes(64).toString("hex");
    try {
      await snarkjsApi.zKey.contribute(zkey0, zkeyFinal, "CCC BLS12-381 weighted subset local experiment", entropy);
    } finally {
      entropy = "";
    }
    must(snarkjs, ["zkey", "verify", r1cs, ptauFinal, zkeyFinal]);
    if (exportZkeyPath) {
      assertOutsideRepository(exportZkeyPath, "Exported Groth16 proving key");
      if (existsSync(exportZkeyPath) || existsSync(`${exportZkeyPath}.json`)) {
        throw new Error("Refusing to overwrite an existing external proving-key artifact or sidecar.");
      }
      mkdirSync(path.dirname(exportZkeyPath), { recursive: true, mode: 0o700 });
      copyFileSync(zkeyFinal, exportZkeyPath);
      chmodSync(exportZkeyPath, 0o600);
      writeFileSync(`${exportZkeyPath}.json`, `${JSON.stringify({
        schema: "cc-groth16-bls381-zkey-v1",
        zkeySha256: sha256(readFileSync(exportZkeyPath)),
        r1csSha256: sha256(readFileSync(r1cs)),
        specializedCircuitSha256: sha256(Buffer.from(specializedCircuit)),
        poseidon2ParametersSha256: sha256(readFileSync(paramsPath)),
        setupContributors: 1,
        trustWarning: "Single-contributor research setup only; not security-qualified or production parameters.",
        createdAt: new Date().toISOString(),
      }, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    }
  }
  must(snarkjs, ["zkey", "export", "verificationkey", zkeyFinal, vkPath]);
  timingsMs.singleContributorSetup = reuseZkeyPath ? 0 : Number((performance.now() - setupStarted).toFixed(3));
  timingsMs.provingKeyReused = Boolean(reuseZkeyPath);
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
  timingsMs.proof_generation = summarize(proofGenerationSamples).medianMs;
  timingsMs.proof_verification = summarize(proofVerificationSamples).medianMs;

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
    domainTag,
    limits: "Same bounded financial constraints and private witness shape as the BN254 weighted-subset fixture: three indexed participants, two indivisible obligations, weights 2/1, amounts and policies ≤200. BLS12-381 commitments use a pinned Poseidon2 width-3 BLS Fr parameter set with separate obligation and policy domains.",
    curve: "BLS12-381",
    commitment: "Poseidon2 width 3 over BLS12-381 Fr; sponge rate 2; obligation domain 1; policy domain 2; input length bound in initial state.",
  }, null, 2)}\n`);
  const experiment = {
    experiment: "BLS12-381 Groth16 bounded weighted-subset curve comparison",
    circuit: "experiments/groth16/weighted_subset.circom specialized with experiments/groth16-bls381/poseidon2-bls381.mjs",
    baseCircuitSha256: sha256(readFileSync(baseCircuitPath)),
    poseidon2ParametersSha256: sha256(readFileSync(paramsPath)),
    specializedCircuitSha256: sha256(Buffer.from(specializedCircuit)),
    toolchain: { circom2: "0.2.23 / compiler 2.2.3", circomlib: "2.0.5", circomlibjs: "0.1.7", snarkjs: "0.8.1", ffjavascript: "0.4.0", sorobanSdk: "30.1.0" },
    curve: "BLS12-381",
    publicInputs: publicInputs.length,
    privateInputs: 17,
    wires,
    constraints,
    proofBytes: publicProof.length,
    publicInputBytes: publicInputBytes.length,
    verificationKeyBytes: verificationKeyBytes.length,
    timingsMs,
    repeatedProofMeasurements: {
      runs: proofGenerationSamples.length,
      generation: summarize(proofGenerationSamples),
      verification: summarize(proofVerificationSamples),
      setupAndCircuitAreReused: true,
    },
    provingKeyArtifact: {
      sha256: sha256(readFileSync(zkeyFinal)),
      reusedForThisRun: Boolean(reuseZkeyPath),
      externallyExported: Boolean(exportZkeyPath),
      contributors: 1,
      storage: "The proving key is not included in the repository; its exact hash is recorded for controlled reuse.",
    },
    orchestratorPeakRssBytes: process.resourceUsage().maxRSS * 1024,
    childPeakRss: "not measured; circom and snarkjs execute as child processes",
    validProofVerified: true,
    alteredPublicInputRejected: true,
    wrongSelectionRejected: true,
    infeasibleFloorRejected: true,
    sha256: { proof: sha256(publicProof), publicInputs: sha256(publicInputBytes), verificationKey: sha256(verificationKeyBytes) },
    setupWarning: "Local Powers-of-Tau and zkey each have one contributor. This is not a production or multiparty trusted setup.",
    commitmentParameters: {
      source: "HorizenLabs/poseidon2",
      sourceCommit: "055bde3f4782731ba5f5ce5888a440a94327eaf3",
      sourcePath: "plain_implementations/src/poseidon2/poseidon2_instance_bls12.rs",
      width: 3,
      sboxDegree: 5,
      fullRounds: 8,
      partialRounds: 56,
      parameterSha256: sha256(readFileSync(paramsPath)),
      warning: "The field-specific parameters follow the pinned implementation and Poseidon2 design. This is still an unaudited experimental commitment construction; parameter provenance does not establish security review.",
    },
    contextDomainTag: {
      field: "BLS12-381 Fr",
      decimal: domainTag,
      source: process.env.CC_GROTH16_BLS381_DOMAIN_TAG_SOURCE
        ?? (process.env.CC_GROTH16_BLS381_DOMAIN_TAG ? "explicit CLI/environment input; caller-provided provenance" : "fixed candidate baseline fixture"),
      binding: process.env.CC_GROTH16_BLS381_DOMAIN_TAG
        ? "The runner's caller must validate this value against the matching confidential-proof-gate open_round return value. The proof relation itself does not prove accepted-record linkage or settlement outputs."
        : "Not tied to any live round.",
    },
    scopeWarning: "Fixed synthetic 3-party/2-obligation candidate only. A stateful gate may bind a proof to round context and participant authorization, but this relation does not prove accepted-set completeness, operator-private computation, canonical Clearing optimality, or asset settlement.",
  };
  writeFileSync(path.join(fixtureDir, "experiment-results.json"), `${JSON.stringify(experiment, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(experiment, null, 2)}\n`);
  await curve.terminate();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  exitCode = 1;
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
await new Promise((resolve) => process.stdout.write("", () => process.stderr.write("", resolve)));
process.exit(exitCode);
