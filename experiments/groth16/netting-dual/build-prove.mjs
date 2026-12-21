#!/usr/bin/env node
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

process.umask(0o077);
const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(moduleDir, "../../..");
const toolRoot = path.resolve(moduleDir, "..");
const circom = path.join(toolRoot, "node_modules/.bin/circom2");
const snarkjs = path.join(toolRoot, "node_modules/.bin/snarkjs");
const circuitPath = path.join(moduleDir, "three-cycle.circom");
const toolchain = JSON.parse(readFileSync(path.join(moduleDir, "toolchain.json"), "utf8"));
const expectedSourceSha256 = toolchain.source_sha256;
const expectedR1csSha256 = toolchain.r1cs_sha256;
const defaultFixtureDir = path.join(moduleDir, "fixtures-three-cycle-v1");
const requestedFixtureDir = process.env.CC_NETTING_DUAL_FIXTURE_DIR;
// Relative paths are rooted at this experiment, not whichever directory a CI
// runner happened to use. Absolute paths remain supported for CI workspaces.
const fixtureDir = requestedFixtureDir
  ? path.resolve(path.isAbsolute(requestedFixtureDir) ? requestedFixtureDir : path.join(moduleDir, requestedFixtureDir))
  : defaultFixtureDir;
const tempDir = mkdtempSync(path.join(os.tmpdir(), "cc-netting-dual-groth16-"));
const toolRequirePath = path.join(toolRoot, "package.json");
const { buildPoseidon } = await import(path.join(toolRoot, "node_modules/circomlibjs/build/main.cjs"));
const snarkjsApi = await import(path.join(toolRoot, "node_modules/snarkjs/build/main.cjs"));
const timings = {};

function sha256(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
function must(executable, args, options = {}) {
  const result = spawnSync(executable, args, { cwd: repo, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    throw new Error(`${path.basename(executable)} exited with status ${result.status}`);
  }
  return result;
}
function expectFailure(executable, args, options = {}) {
  const result = spawnSync(executable, args, { cwd: repo, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  if (result.status === 0) throw new Error(`${path.basename(executable)} unexpectedly accepted a mutated statement`);
}
function decimalBytes32(value) {
  let n = BigInt(value);
  if (n < 0n || n >= (1n << 256n)) throw new RangeError("value is outside the 32-byte encoding");
  const result = Buffer.alloc(32);
  for (let i = 31; i >= 0; i--) { result[i] = Number(n & 255n); n >>= 8n; }
  return result;
}
function g1Bytes(point) { return Buffer.concat([decimalBytes32(point[0]), decimalBytes32(point[1])]); }
function g2Bytes(point) {
  return Buffer.concat([
    decimalBytes32(point[0][1]), decimalBytes32(point[0][0]),
    decimalBytes32(point[1][1]), decimalBytes32(point[1][0]),
  ]);
}
function poseidonDecimal(poseidon, values) {
  return poseidon.F.toObject(poseidon(values.map((value) => BigInt(value)))).toString();
}
function requireSafeFixturePath(directory) {
  const experimentRoot = path.resolve(moduleDir);
  const relative = path.relative(experimentRoot, directory);
  if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("Fixture output must be a child of experiments/groth16/netting-dual/.");
  }
}

for (const dependency of [circom, snarkjs, path.join(toolRoot, "node_modules/circomlib"), toolRequirePath]) {
  if (!existsSync(dependency)) throw new Error(`Missing pinned Groth16 lab dependency: ${dependency}`);
}
const packageManifest = JSON.parse(readFileSync(toolRequirePath, "utf8"));
for (const [name, version] of Object.entries(toolchain.npm_packages)) {
  if (packageManifest.devDependencies[name] !== version) throw new Error(`Groth16 package manifest drift for ${name}.`);
}
requireSafeFixturePath(fixtureDir);
if (existsSync(fixtureDir)) throw new Error(`Refusing to overwrite existing public fixtures: ${fixtureDir}`);

try {
  const r1cs = path.join(tempDir, "three-cycle.r1cs");
  const witnessWasm = path.join(tempDir, "three-cycle_js/three-cycle.wasm");
  const ptau0 = path.join(tempDir, "pot12_0000.ptau");
  const ptau1 = path.join(tempDir, "pot12_0001.ptau");
  const ptauFinal = path.join(tempDir, "pot12_final.ptau");
  const zkey0 = path.join(tempDir, "netting_dual_0000.zkey");
  const zkeyFinal = path.join(tempDir, "netting_dual_final.zkey");
  const vkPath = path.join(tempDir, "verification-key.json");
  const witnessPath = path.join(tempDir, "private-witness.wtns");
  const proofPath = path.join(tempDir, "proof.json");
  const publicPath = path.join(tempDir, "public-inputs.json");
  const compileStart = performance.now();
  must(circom, [circuitPath, "--r1cs", "--wasm", "--sym", "--inspect", "-l", path.join(toolRoot, "node_modules"), "-o", tempDir]);
  timings.circuit_compile_ms = Number((performance.now() - compileStart).toFixed(3));
  const r1csInfo = must(snarkjs, ["r1cs", "info", r1cs]);
  const sourceHash = sha256(readFileSync(circuitPath));
  const r1csHash = sha256(readFileSync(r1cs));
  const constraints = Number(r1csInfo.stdout.match(/# of Constraints: (\d+)/)?.[1]);
  const wires = Number(r1csInfo.stdout.match(/# of Wires: (\d+)/)?.[1]);
  const publicCount = Number(r1csInfo.stdout.match(/# of Public Inputs: (\d+)/)?.[1]);
  if (sourceHash !== expectedSourceSha256 || r1csHash !== expectedR1csSha256) {
    throw new Error(`Pinned circuit/R1CS digest mismatch; got source=${sourceHash}, r1cs=${r1csHash}`);
  }
  if (!Number.isInteger(constraints) || constraints >= 4096 || publicCount !== 6) {
    throw new Error(`Unexpected R1CS profile (${constraints} constraints, ${publicCount} public inputs).`);
  }

  // Disposable, single-contributor local setup. It is explicitly not a
  // production ceremony and is never retained in the fixture directory.
  const entropy = randomBytes(64).toString("hex");
  const setupStart = performance.now();
  must(snarkjs, ["powersoftau", "new", "bn128", "12", ptau0]);
  await snarkjsApi.powersOfTau.contribute(ptau0, ptau1, "Clearing Confidential bounded netting dual local research", entropy);
  must(snarkjs, ["powersoftau", "verify", ptau1]);
  must(snarkjs, ["powersoftau", "prepare", "phase2", ptau1, ptauFinal]);
  must(snarkjs, ["groth16", "setup", r1cs, ptauFinal, zkey0]);
  await snarkjsApi.zKey.contribute(zkey0, zkeyFinal, "Clearing Confidential bounded netting dual local research", randomBytes(64).toString("hex"));
  must(snarkjs, ["zkey", "verify", r1cs, ptauFinal, zkeyFinal]);
  must(snarkjs, ["zkey", "export", "verificationkey", zkeyFinal, vkPath]);
  timings.disposable_single_contributor_setup_ms = Number((performance.now() - setupStart).toFixed(3));

  const poseidon = await buildPoseidon();
  const input = {
    domain_tag: "20261221",
    inventory_salt: "881199",
    policy_salt: "774411",
    amount: ["4", "3", "2"],
    discharge: ["4", "3", "2"],
    balance: ["10", "10", "10"],
    reserve: ["0", "0", "0"],
    spend_cap: ["4", "4", "4"],
    min_receipt: ["0", "0", "0"],
    debit: ["2", "0", "0"],
    credit: ["0", "1", "1"],
    // Potentials are shifted by 2^15. Values correspond to pi=[1,0,0,0].
    potential: ["32769", "32768", "32768", "32768"],
  };
  input.inventory_commitment = poseidonDecimal(poseidon, [input.domain_tag, input.inventory_salt, ...input.amount]);
  input.policy_commitment = poseidonDecimal(poseidon, [
    input.domain_tag, input.policy_salt,
    ...input.balance.flatMap((balance, i) => [balance, input.reserve[i], input.spend_cap[i], input.min_receipt[i]]),
  ]);
  input.output_weighted = "17";
  input.output_total = "9";
  input.output_cash = "2";
  const witnessInputPath = path.join(tempDir, "private-witness.json");
  writeFileSync(witnessInputPath, JSON.stringify(input), { mode: 0o600 });
  const witnessStart = performance.now();
  must(snarkjs, ["wtns", "calculate", witnessWasm, witnessInputPath, witnessPath]);
  must(snarkjs, ["wtns", "check", r1cs, witnessPath]);
  timings.witness_generation_ms = Number((performance.now() - witnessStart).toFixed(3));
  const proofStart = performance.now();
  must(snarkjs, ["groth16", "prove", zkeyFinal, witnessPath, proofPath, publicPath]);
  timings.proof_generation_ms = Number((performance.now() - proofStart).toFixed(3));
  const verificationStart = performance.now();
  must(snarkjs, ["groth16", "verify", vkPath, publicPath, proofPath]);
  timings.public_verification_ms = Number((performance.now() - verificationStart).toFixed(3));

  const invalidOutput = { ...input, output_weighted: "16" };
  const invalidOutputPath = path.join(tempDir, "invalid-output.json");
  writeFileSync(invalidOutputPath, JSON.stringify(invalidOutput), { mode: 0o600 });
  expectFailure(snarkjs, ["wtns", "calculate", witnessWasm, invalidOutputPath, path.join(tempDir, "invalid-output.wtns")]);
  const invalidPotential = { ...input, potential: ["32770", ...input.potential.slice(1)] };
  const invalidPotentialPath = path.join(tempDir, "invalid-potential.json");
  writeFileSync(invalidPotentialPath, JSON.stringify(invalidPotential), { mode: 0o600 });
  expectFailure(snarkjs, ["wtns", "calculate", witnessWasm, invalidPotentialPath, path.join(tempDir, "invalid-potential.wtns")]);

  const proof = JSON.parse(readFileSync(proofPath, "utf8"));
  const publicInputs = JSON.parse(readFileSync(publicPath, "utf8"));
  const verificationKey = JSON.parse(readFileSync(vkPath, "utf8"));
  const verificationKeyFile = `${JSON.stringify(verificationKey, null, 2)}\n`;
  const verificationKeyCanonical = JSON.stringify(verificationKey);
  if (publicInputs.length !== 6 || verificationKey.nPublic !== 6 || verificationKey.IC.length !== 7) throw new Error("Unexpected public statement shape.");
  const alteredPublic = [...publicInputs];
  alteredPublic[5] = (BigInt(alteredPublic[5]) + 1n).toString();
  const alteredPublicPath = path.join(tempDir, "altered-public.json");
  writeFileSync(alteredPublicPath, JSON.stringify(alteredPublic), { mode: 0o600 });
  expectFailure(snarkjs, ["groth16", "verify", vkPath, alteredPublicPath, proofPath]);

  const r1csBytes = readFileSync(r1cs);
  const proofBytes = Buffer.concat([g1Bytes(proof.pi_a), g2Bytes(proof.pi_b), g1Bytes(proof.pi_c)]);
  const inputBytes = Buffer.concat(publicInputs.map(decimalBytes32));
  const fixtureManifest = {
    schema_version: "cc-groth16-three-cycle-netting-dual-v1",
    status: "experimental_bounded_proof_valid; local_single_contributor_setup; no_inventory_auth_or_settlement",
    source_sha256: sourceHash,
    r1cs_sha256: r1csHash,
    constraints,
    wires,
    public_inputs: publicInputs.length,
    private_inputs: 30,
    proof_bytes: proofBytes.length,
    verification_key_canonical_json_bytes: Buffer.byteLength(verificationKeyCanonical),
    verification_key_canonical_json_sha256: sha256(Buffer.from(verificationKeyCanonical)),
    verification_key_file_bytes: Buffer.byteLength(verificationKeyFile),
    verification_key_file_sha256: sha256(Buffer.from(verificationKeyFile)),
    proof_sha256: sha256(proofBytes),
    public_inputs_sha256: sha256(inputBytes),
    public_statement: {
      domain_tag: input.domain_tag,
      inventory_commitment: input.inventory_commitment,
      policy_commitment: input.policy_commitment,
      output_weighted: input.output_weighted,
      output_total: input.output_total,
      output_cash: input.output_cash,
    },
    public_disclosure: "domain tag, two Poseidon commitments and aggregate (weighted discharge,total discharge,cash); no per-obligation amount, discharge or participant policy is public",
    proof_relation: "fixed three-participant directed cycle; three accepted partial obligations; weights [2,1,3]; amount range 1..4; participant balance<=100, spend cap<=20, receipt floor<=4; exact integer conservation; policy and amount commitments; canonical objective tuple; residual primal/dual optimality checks",
    setup: "BN254 Groth16; disposable local powers-of-tau power 12 and one contributor; not independently contributed or security-qualified",
    toolchain: { compiler: toolchain.compiler, npm_packages: toolchain.npm_packages },
    timing_ms: timings,
    adversarial_checks: { altered_public_output_rejected: true, invalid_primal_output_witness_rejected: true, invalid_dual_potential_witness_rejected: true },
    limitations: [
      "The fixed circuit proves only its three synthetic accepted obligation amounts; it does not link to the Soroban inventory contract or prove completeness against real participant inventories.",
      "No participant identity/acceptance signatures, ciphertext-opening relation, asset or ledger freshness binding, MPC, operator-private proving, settlement or receipt is included.",
      "The public aggregate cash and objective values may leak information; this relation does not hide settlement transfers or define selective disclosure.",
      "The verifier setup is single-contributor and experimental; no independent cryptographic audit or trusted ceremony is claimed.",
      "The host-side circuit is fixed to one topology and narrow arithmetic bounds; no scalability claim beyond this statement is established.",
    ],
  };
  mkdirSync(fixtureDir, { recursive: true, mode: 0o700 });
  writeFileSync(path.join(fixtureDir, "verification-key.json"), verificationKeyFile);
  writeFileSync(path.join(fixtureDir, "valid-proof.json"), `${JSON.stringify({ proof, publicInputs }, null, 2)}\n`);
  writeFileSync(path.join(fixtureDir, "valid-proof.bin"), proofBytes);
  writeFileSync(path.join(fixtureDir, "public-inputs.bin"), inputBytes);
  writeFileSync(path.join(fixtureDir, "public-statement.json"), `${JSON.stringify(fixtureManifest.public_statement, null, 2)}\n`);
  writeFileSync(path.join(fixtureDir, "experiment-results.json"), `${JSON.stringify(fixtureManifest, null, 2)}\n`);
  await new Promise((resolve, reject) => process.stdout.write(`${JSON.stringify(fixtureManifest, null, 2)}\n`, (error) => error ? reject(error) : resolve(undefined)));
} catch (error) {
  await new Promise((resolve) => process.stderr.write(`${error.message}\n`, resolve));
  process.exitCode = 1;
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

// snarkjs's proving-key contribution path leaves its ffjavascript workers
// referenced after the result is complete. Flush the evidence output above,
// then exit explicitly so local runs and hosted CI cannot hang on idle workers.
process.exit(process.exitCode ?? 0);
