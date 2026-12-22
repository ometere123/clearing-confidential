#!/usr/bin/env node
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
const toolchain = JSON.parse(readFileSync(path.join(moduleDir, "toolchain.json"), "utf8"));
const profileName = process.argv[2] ?? process.env.CC_NETTING_DUAL_PROFILE ?? "three-cycle-v1";
const selectedProfile = toolchain.profiles[profileName];
if (!selectedProfile) throw new Error(`Unsupported netting-dual profile: ${profileName}`);
function resolveProfile(name, ancestry = new Set()) {
  const definition = toolchain.profiles[name];
  if (!definition) throw new Error(`Unknown parent profile ${name} for ${profileName}`);
  if (ancestry.has(name)) throw new Error(`Profile inheritance cycle for ${profileName}: ${[...ancestry, name].join(" -> ")}`);
  if (!definition.extends) return { ...definition };
  return {
    ...resolveProfile(definition.extends, new Set([...ancestry, name])),
    ...definition,
  };
}
const profile = resolveProfile(profileName);
const circuitPath = path.join(moduleDir, profile.source);
const expectedSourceSha256 = profile.source_sha256;
const expectedR1csSha256 = profile.r1cs_sha256;
const defaultFixtureDir = path.join(moduleDir, profile.fixture_directory);
const requestedFixtureDir = process.env.CC_NETTING_DUAL_FIXTURE_DIR;
// Relative paths are rooted at this experiment, not whichever directory a CI
// runner happened to use. Absolute paths remain supported for CI workspaces.
const fixtureDir = requestedFixtureDir
  ? path.resolve(path.isAbsolute(requestedFixtureDir) ? requestedFixtureDir : path.join(moduleDir, requestedFixtureDir))
  : defaultFixtureDir;
const toolRequirePath = path.join(toolRoot, "package.json");
const { buildPoseidon } = await import(path.join(toolRoot, "node_modules/circomlibjs/build/main.cjs"));
const snarkjsApi = await import(path.join(toolRoot, "node_modules/snarkjs/build/main.cjs"));
const timings = {};

function sourceRevision() {
  const revision = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" });
  const status = spawnSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" });
  if (revision.status !== 0 || status.status !== 0) throw new Error("Could not capture local Git source provenance.");
  return { source_commit: revision.stdout.trim(), source_dirty: status.stdout.trim().length > 0 };
}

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
function bn254ScalarBytes(value, field) {
  const scalar = BigInt(value);
  if (scalar < 0n || scalar >= BigInt("0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001")) {
    throw new RangeError(`${field} is outside the canonical BN254 scalar field`);
  }
  return decimalBytes32(scalar);
}
function hashBn254Scalar(label, context) {
  let digest = createHash("sha256").update(label, "utf8").update(context).digest();
  const modulus = BigInt("0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001");
  if (BigInt(`0x${digest.toString("hex")}`) < modulus) return digest;
  for (let counter = 1; counter <= 32; counter++) {
    const suffix = Buffer.alloc(4);
    suffix.writeUInt32BE(counter);
    digest = createHash("sha256").update(Buffer.concat([Buffer.from("CC-BN254-FR-RETRY-V1"), digest, suffix])).digest();
    if (BigInt(`0x${digest.toString("hex")}`) < modulus) return digest;
  }
  throw new Error("BN254 scalar rejection sampling exhausted");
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
function policyCommitmentFor(poseidon, value) {
  return poseidonDecimal(poseidon, [
    value.domain_tag, value.policy_salt,
    ...value.balance.flatMap((balance, i) => [balance, value.reserve[i], value.spend_cap[i], value.min_receipt[i]]),
  ]);
}
function refreshCommitments(poseidon, value) {
  if (profile.inventory_output_commitments === true) {
    value.obligation_commitment = value.amount.map((amount, index) => poseidonDecimal(poseidon, [
      value.domain_tag, value.record_id_scalar[index], index, amount, value.obligation_salt[index],
    ]));
    value.policy_commitment = value.balance.map((balance, party) => poseidonDecimal(poseidon, [
      value.domain_tag, party, balance, value.reserve[party], value.spend_cap[party], value.min_receipt[party], value.policy_salt[party],
    ]));
    return value;
  }
  value.inventory_commitment = poseidonDecimal(poseidon, [value.domain_tag, value.inventory_salt, ...value.amount]);
  value.policy_commitment = policyCommitmentFor(poseidon, value);
  return value;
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
const poseidon = await buildPoseidon();
let input = structuredClone(profile.input);
let expectedPublicCommitments = null;
if (process.env.CC_NETTING_DUAL_PRIVATE_INPUT_FILE) {
  const privateInputPath = path.resolve(process.env.CC_NETTING_DUAL_PRIVATE_INPUT_FILE);
  const relativeToRepo = path.relative(repo, realpathSync(privateInputPath));
  const stat = lstatSync(privateInputPath);
  const isInsideRepo = relativeToRepo === "" || (relativeToRepo !== ".." && !relativeToRepo.startsWith(`..${path.sep}`) && !path.isAbsolute(relativeToRepo));
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0
      || isInsideRepo
      || stat.size > 64 * 1024) {
    throw new Error("Dynamic witness input must be an owner-only regular file outside the repository and at most 64 KiB.");
  }
  const envelope = JSON.parse(readFileSync(privateInputPath, "utf8"));
  if (!envelope || typeof envelope !== "object" || !envelope.witness || typeof envelope.witness !== "object"
      || !envelope.expected_public_commitments || !Array.isArray(envelope.record_id_hex)) {
    throw new Error("Dynamic input requires witness, expected_public_commitments and record_id_hex fields.");
  }
  input = structuredClone(envelope.witness);
  expectedPublicCommitments = envelope.expected_public_commitments;
  if (!Array.isArray(expectedPublicCommitments.obligation_commitment)
      || expectedPublicCommitments.obligation_commitment.length !== 4
      || !Array.isArray(expectedPublicCommitments.policy_commitment)
      || expectedPublicCommitments.policy_commitment.length !== 3
      || envelope.record_id_hex.length !== 4) {
    throw new Error("Dynamic input requires four expected record commitments, three policy commitments and four record IDs.");
  }
  const domainBytes = bn254ScalarBytes(input.domain_tag, "domain_tag");
  for (let i = 0; i < 4; i++) {
    const recordId = envelope.record_id_hex[i];
    if (typeof recordId !== "string" || !/^[0-9a-f]{64}$/.test(recordId)) throw new Error("Dynamic record IDs must be 32-byte lowercase hexadecimal.");
    const derived = BigInt(`0x${hashBn254Scalar("CC-BOUNDED-OUTPUT-RECORD-ID-V1", Buffer.concat([domainBytes, Buffer.from(recordId, "hex")])).toString("hex")}`);
    if (BigInt(input.record_id_scalar[i]) !== BigInt(derived)) throw new Error("Dynamic record-ID scalar does not match the bounded gate codec.");
  }
}
if (Number.isSafeInteger(profile.public_net_offset)) {
  const [d0, d1, d2, d3] = input.discharge.map(BigInt);
  const net = [d0 + d3 - d2, d1 - d0 - d3, d2 - d1];
  net.forEach((value, index) => {
    const encoded = value + BigInt(profile.public_net_offset);
    if (encoded < 0n || encoded >= (1n << 5n)) throw new Error(`Net position ${index} is outside the offset-encoded 5-bit range.`);
    input[`output_net_${index}`] = encoded.toString();
  });
}
refreshCommitments(poseidon, input);
if (expectedPublicCommitments) {
  const matchObligations = expectedPublicCommitments.obligation_commitment.every((value, index) => BigInt(value) === BigInt(input.obligation_commitment[index]));
  const matchPolicies = expectedPublicCommitments.policy_commitment.every((value, index) => BigInt(value) === BigInt(input.policy_commitment[index]));
  if (!matchObligations || !matchPolicies) throw new Error("Dynamic witness openings do not match the expected accepted record and policy commitments.");
}

if (process.env.CC_NETTING_DUAL_VALIDATE_ONLY === "1") {
  if (!process.env.CC_NETTING_DUAL_PRIVATE_INPUT_FILE) throw new Error("Validate-only mode requires a dynamic private input file.");
  process.stdout.write("Dynamic bounded witness inputs and public commitment bindings validated; no values emitted.\n");
  process.exit(0);
}
requireSafeFixturePath(fixtureDir);
if (existsSync(fixtureDir)) throw new Error(`Refusing to overwrite existing public fixtures: ${fixtureDir}`);
const tempDir = mkdtempSync(path.join(os.tmpdir(), "cc-netting-dual-groth16-"));

try {
  const circuitBase = path.basename(profile.source, ".circom");
  const r1cs = path.join(tempDir, `${circuitBase}.r1cs`);
  const witnessWasm = path.join(tempDir, `${circuitBase}_js`, `${circuitBase}.wasm`);
  const ptau0 = path.join(tempDir, `pot${profile.powers_of_tau}_0000.ptau`);
  const ptau1 = path.join(tempDir, `pot${profile.powers_of_tau}_0001.ptau`);
  const ptauFinal = path.join(tempDir, `pot${profile.powers_of_tau}_final.ptau`);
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
  const privateCount = Number(r1csInfo.stdout.match(/# of Private Inputs: (\d+)/)?.[1]);
  if (sourceHash !== expectedSourceSha256 || r1csHash !== expectedR1csSha256) {
    throw new Error(`Pinned circuit/R1CS digest mismatch; got source=${sourceHash}, r1cs=${r1csHash}`);
  }
  if (constraints !== profile.constraints || wires !== profile.wires || publicCount !== profile.public_inputs || privateCount !== profile.private_inputs) {
    throw new Error(`Unexpected R1CS profile (${constraints} constraints, ${wires} wires, ${privateCount} private and ${publicCount} public inputs).`);
  }

  // Disposable, single-contributor local setup. It is explicitly not a
  // production ceremony and is never retained in the fixture directory.
  const entropy = randomBytes(64).toString("hex");
  const setupStart = performance.now();
  must(snarkjs, ["powersoftau", "new", "bn128", String(profile.powers_of_tau), ptau0]);
  await snarkjsApi.powersOfTau.contribute(ptau0, ptau1, `Clearing Confidential ${profileName} local research`, entropy);
  must(snarkjs, ["powersoftau", "verify", ptau1]);
  must(snarkjs, ["powersoftau", "prepare", "phase2", ptau1, ptauFinal]);
  must(snarkjs, ["groth16", "setup", r1cs, ptauFinal, zkey0]);
  await snarkjsApi.zKey.contribute(zkey0, zkeyFinal, `Clearing Confidential ${profileName} local research`, randomBytes(64).toString("hex"));
  must(snarkjs, ["zkey", "verify", r1cs, ptauFinal, zkeyFinal]);
  must(snarkjs, ["zkey", "export", "verificationkey", zkeyFinal, vkPath]);
  timings.disposable_single_contributor_setup_ms = Number((performance.now() - setupStart).toFixed(3));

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
  if (Number.isSafeInteger(profile.public_net_offset)) {
    const invalidNetOutput = { ...input, output_net_0: (BigInt(input.output_net_0) + 1n).toString() };
    const invalidNetOutputPath = path.join(tempDir, "invalid-net-output.json");
    writeFileSync(invalidNetOutputPath, JSON.stringify(invalidNetOutput), { mode: 0o600 });
    expectFailure(snarkjs, ["wtns", "calculate", witnessWasm, invalidNetOutputPath, path.join(tempDir, "invalid-net-output.wtns")]);
  }
  const invalidPotential = { ...input, potential: ["32770", ...input.potential.slice(1)] };
  const invalidPotentialPath = path.join(tempDir, "invalid-potential.json");
  writeFileSync(invalidPotentialPath, JSON.stringify(invalidPotential), { mode: 0o600 });
  expectFailure(snarkjs, ["wtns", "calculate", witnessWasm, invalidPotentialPath, path.join(tempDir, "invalid-potential.wtns")]);
  const potentialLimit = 1n << BigInt(profile.dual_potential_bits ?? 16);
  const outOfRangePotential = { ...input, potential: [potentialLimit.toString(), ...input.potential.slice(1)] };
  const outOfRangePotentialPath = path.join(tempDir, "out-of-range-potential.json");
  writeFileSync(outOfRangePotentialPath, JSON.stringify(outOfRangePotential), { mode: 0o600 });
  expectFailure(snarkjs, ["wtns", "calculate", witnessWasm, outOfRangePotentialPath, path.join(tempDir, "out-of-range-potential.wtns")]);
  let derivedPotentialBoundaryAccepted = null;
  let derivedPotentialBoundaryPlusOneRejected = null;
  if (profile.enforce_derived_dual_potential_bound === true
      && Number.isSafeInteger(profile.derived_dual_potential_upper_bound)) {
    const derivedPotentialBound = BigInt(profile.derived_dual_potential_upper_bound);
    const originalPotentialMax = input.potential.reduce((max, value) => BigInt(value) > max ? BigInt(value) : max, 0n);
    const boundaryShift = derivedPotentialBound - originalPotentialMax;
    const atDerivedBound = { ...input, potential: input.potential.map((value) => (BigInt(value) + boundaryShift).toString()) };
    const atDerivedBoundPath = path.join(tempDir, "derived-potential-boundary.json");
    const atDerivedBoundWtnsPath = path.join(tempDir, "derived-potential-boundary.wtns");
    writeFileSync(atDerivedBoundPath, JSON.stringify(atDerivedBound), { mode: 0o600 });
    must(snarkjs, ["wtns", "calculate", witnessWasm, atDerivedBoundPath, atDerivedBoundWtnsPath]);
    must(snarkjs, ["wtns", "check", r1cs, atDerivedBoundWtnsPath]);
    derivedPotentialBoundaryAccepted = true;
    const aboveDerivedBound = { ...atDerivedBound, potential: atDerivedBound.potential.map((value) => (BigInt(value) + 1n).toString()) };
    const aboveDerivedBoundPath = path.join(tempDir, "above-derived-potential-bound.json");
    writeFileSync(aboveDerivedBoundPath, JSON.stringify(aboveDerivedBound), { mode: 0o600 });
    expectFailure(snarkjs, ["wtns", "calculate", witnessWasm, aboveDerivedBoundPath, path.join(tempDir, "above-derived-potential-bound.wtns")]);
    derivedPotentialBoundaryPlusOneRejected = true;
  }
  const outOfRangeAmount = { ...input, amount: [...input.amount] };
  outOfRangeAmount.amount[0] = "5";
  refreshCommitments(poseidon, outOfRangeAmount);
  const outOfRangeAmountPath = path.join(tempDir, "out-of-range-amount.json");
  writeFileSync(outOfRangeAmountPath, JSON.stringify(outOfRangeAmount), { mode: 0o600 });
  expectFailure(snarkjs, ["wtns", "calculate", witnessWasm, outOfRangeAmountPath, path.join(tempDir, "out-of-range-amount.wtns")]);
  const outOfRangePolicy = { ...input, balance: [...input.balance] };
  outOfRangePolicy.balance[0] = "101";
  refreshCommitments(poseidon, outOfRangePolicy);
  const outOfRangePolicyPath = path.join(tempDir, "out-of-range-policy.json");
  writeFileSync(outOfRangePolicyPath, JSON.stringify(outOfRangePolicy), { mode: 0o600 });
  expectFailure(snarkjs, ["wtns", "calculate", witnessWasm, outOfRangePolicyPath, path.join(tempDir, "out-of-range-policy.wtns")]);

  let changedRecordOpeningRejected = null;
  if (profile.inventory_output_commitments === true) {
    const changedRecordOpening = { ...input, obligation_commitment: [...input.obligation_commitment] };
    changedRecordOpening.obligation_commitment[0] = (BigInt(changedRecordOpening.obligation_commitment[0]) + 1n).toString();
    const changedRecordOpeningPath = path.join(tempDir, "changed-record-opening.json");
    writeFileSync(changedRecordOpeningPath, JSON.stringify(changedRecordOpening), { mode: 0o600 });
    expectFailure(snarkjs, ["wtns", "calculate", witnessWasm, changedRecordOpeningPath, path.join(tempDir, "changed-record-opening.wtns")]);
    changedRecordOpeningRejected = true;

    const changedRecordId = { ...input, record_id_scalar: [...input.record_id_scalar] };
    changedRecordId.record_id_scalar[0] = (BigInt(changedRecordId.record_id_scalar[0]) + 1n).toString();
    const changedRecordIdPath = path.join(tempDir, "changed-record-id.json");
    writeFileSync(changedRecordIdPath, JSON.stringify(changedRecordId), { mode: 0o600 });
    expectFailure(snarkjs, ["wtns", "calculate", witnessWasm, changedRecordIdPath, path.join(tempDir, "changed-record-id.wtns")]);
  }

  let positiveNetReceiptFloorWitnessAccepted = null;
  let grossOffsetReceiptFloorRejected = null;
  if (profile.enforce_net_receipt_floor === true) {
    const positiveNetReceiptFloor = {
      ...input,
      min_receipt: ["0", "2", "1"],
    };
    refreshCommitments(poseidon, positiveNetReceiptFloor);
    const positiveNetReceiptFloorPath = path.join(tempDir, "positive-net-receipt-floor.json");
    const positiveNetReceiptFloorWtnsPath = path.join(tempDir, "positive-net-receipt-floor.wtns");
    writeFileSync(positiveNetReceiptFloorPath, JSON.stringify(positiveNetReceiptFloor), { mode: 0o600 });
    must(snarkjs, ["wtns", "calculate", witnessWasm, positiveNetReceiptFloorPath, positiveNetReceiptFloorWtnsPath]);
    must(snarkjs, ["wtns", "check", r1cs, positiveNetReceiptFloorWtnsPath]);
    positiveNetReceiptFloorWitnessAccepted = true;

    // This has the same obligation net positions as the fixture but gives the
    // net payer a gross credit of one and an extra debit of one. A gross-credit
    // lower bound accepts it; an exact net-receipt policy must reject it.
    const grossOffsetReceiptFloor = {
      ...input,
      min_receipt: ["1", "0", "0"],
      debit: ["4", input.debit[1], input.debit[2]],
      credit: ["1", input.credit[1], input.credit[2]],
      output_cash: "4",
    };
    refreshCommitments(poseidon, grossOffsetReceiptFloor);
    const grossOffsetReceiptFloorPath = path.join(tempDir, "gross-offset-receipt-floor.json");
    writeFileSync(grossOffsetReceiptFloorPath, JSON.stringify(grossOffsetReceiptFloor), { mode: 0o600 });
    expectFailure(snarkjs, ["wtns", "calculate", witnessWasm, grossOffsetReceiptFloorPath, path.join(tempDir, "gross-offset-receipt-floor.wtns")]);
    grossOffsetReceiptFloorRejected = true;
  }

  const proof = JSON.parse(readFileSync(proofPath, "utf8"));
  const publicInputs = JSON.parse(readFileSync(publicPath, "utf8"));
  const verificationKey = JSON.parse(readFileSync(vkPath, "utf8"));
  const verificationKeyFile = `${JSON.stringify(verificationKey, null, 2)}\n`;
  const verificationKeyCanonical = JSON.stringify(verificationKey);
  if (publicInputs.length !== profile.public_inputs || verificationKey.nPublic !== profile.public_inputs || verificationKey.IC.length !== profile.public_inputs + 1) throw new Error("Unexpected public statement shape.");
  const alteredPublic = [...publicInputs];
  const alteredPublicIndex = publicInputs.length - 1;
  alteredPublic[alteredPublicIndex] = (BigInt(alteredPublic[alteredPublicIndex]) + 1n).toString();
  const alteredPublicPath = path.join(tempDir, "altered-public.json");
  writeFileSync(alteredPublicPath, JSON.stringify(alteredPublic), { mode: 0o600 });
  expectFailure(snarkjs, ["groth16", "verify", vkPath, alteredPublicPath, proofPath]);

  const r1csBytes = readFileSync(r1cs);
  const proofBytes = Buffer.concat([g1Bytes(proof.pi_a), g2Bytes(proof.pi_b), g1Bytes(proof.pi_c)]);
  const inputBytes = Buffer.concat(publicInputs.map(decimalBytes32));
  const fixtureManifest = {
    schema_version: profile.result_schema,
    status: "experimental_bounded_proof_valid; local_single_contributor_setup; no_inventory_auth_or_settlement",
    ...sourceRevision(),
    source_sha256: sourceHash,
    r1cs_sha256: r1csHash,
    constraints,
    wires,
    public_inputs: publicInputs.length,
    private_inputs: profile.private_inputs,
    proof_bytes: proofBytes.length,
    verification_key_canonical_json_bytes: Buffer.byteLength(verificationKeyCanonical),
    verification_key_canonical_json_sha256: sha256(Buffer.from(verificationKeyCanonical)),
    verification_key_file_bytes: Buffer.byteLength(verificationKeyFile),
    verification_key_file_sha256: sha256(Buffer.from(verificationKeyFile)),
    proof_sha256: sha256(proofBytes),
    public_inputs_sha256: sha256(inputBytes),
    public_statement: profile.inventory_output_commitments === true
      ? {
          domain_tag: input.domain_tag,
          record_id_scalars: input.record_id_scalar,
          obligation_commitments: input.obligation_commitment,
          policy_commitments: input.policy_commitment,
          output_weighted: input.output_weighted,
          output_total: input.output_total,
          output_cash: input.output_cash,
          net_positions_encoded: [input.output_net_0, input.output_net_1, input.output_net_2],
        }
      : {
          domain_tag: input.domain_tag,
          inventory_commitment: input.inventory_commitment,
          policy_commitment: input.policy_commitment,
          output_weighted: input.output_weighted,
          output_total: input.output_total,
          output_cash: input.output_cash,
          ...(Number.isSafeInteger(profile.public_net_offset)
            ? { net_positions_encoded: [input.output_net_0, input.output_net_1, input.output_net_2] }
            : {}),
        },
    ...(Number.isSafeInteger(profile.public_net_offset)
      ? { signed_net_position_encoding: `public_net_i = signed_net_i + ${profile.public_net_offset}; fixed supported graph proves values in [8,24]` }
      : {}),
    public_disclosure: profile.inventory_output_commitments === true
      ? "domain tag, four record-ID field encodings, four amount commitments, three policy commitments, aggregate objective values and three offset-encoded participant net positions; no per-obligation amount, discharge, balance, reserve, spend cap or receipt floor is public"
      : Number.isSafeInteger(profile.public_net_offset)
        ? "domain tag, two Poseidon commitments, weighted/total/cash objective and offset-encoded participant net positions; no per-obligation amount, discharge or participant policy is public"
        : "domain tag, two Poseidon commitments and aggregate (weighted discharge,total discharge,cash); no per-obligation amount, discharge or participant policy is public",
    proof_relation: profile.proof_relation,
    dual_potential_bits: profile.dual_potential_bits,
    derived_dual_potential_upper_bound: profile.derived_dual_potential_upper_bound,
    setup: `BN254 Groth16; disposable local powers-of-tau power ${profile.powers_of_tau} and one contributor; not independently contributed or security-qualified`,
    toolchain: { compiler: toolchain.compiler, npm_packages: toolchain.npm_packages, node: process.version },
    timing_ms: timings,
    adversarial_checks: {
      altered_public_output_rejected: true,
      invalid_primal_output_witness_rejected: true,
      invalid_dual_potential_witness_rejected: true,
      derived_potential_boundary_accepted: derivedPotentialBoundaryAccepted,
      derived_potential_boundary_plus_one_rejected: derivedPotentialBoundaryPlusOneRejected,
      amount_above_supported_range_rejected: true,
      policy_balance_above_supported_range_rejected: true,
      dual_potential_above_supported_range_rejected: true,
      positive_net_receipt_floor_witness_accepted: positiveNetReceiptFloorWitnessAccepted,
      gross_credit_offset_for_positive_net_payer_rejected: grossOffsetReceiptFloorRejected,
      changed_record_opening_rejected: changedRecordOpeningRejected,
    },
    limitations: [
      "The fixed circuit proves only its synthetic fixed-topology obligation amounts; it does not link to the Soroban inventory contract or prove completeness against real participant inventories.",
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
