#!/usr/bin/env node
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.umask(0o077);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../");
const tools = process.env.CC_GROTH16_TOOLS;
if (!tools) throw new Error("Set CC_GROTH16_TOOLS to a directory containing circom2 and snarkjs 0.8.1.");
const circom = path.join(tools, "node_modules/.bin/circom2");
const snarkjs = path.join(tools, "node_modules/.bin/snarkjs");
const toolRequire = createRequire(path.join(tools, "package.json"));
const snarkjsApi = toolRequire("snarkjs");
const root = path.join(repo, "experiments/groth16/verifier-scale-bench");
const fixtureRoot = path.resolve(process.env.CC_GROTH16_PACKED_FIXTURE_ROOT ?? path.join(root, "fixtures"));
const source = path.join(root, "public-bool-130-packed.circom");
const sourceSha256 = "752e1b3e5a20faf97f3655f7b919d68f2113a608d71e394ef3622ec11ed1d956";
const expectedR1csSha256 = {
  bn254: "62719d51cdab18b65cb38067bcd9dff4a8683638bcda9dbc49dd74921a85e3c4",
  bls12381: "d0d221f1682a435f494e6294dda6cee26560dcb708e11031f726940cf0de7690",
};
const temp = path.join(os.tmpdir(), `cc-groth16-packed-${process.pid}-${Date.now()}`);
const bits = Array.from({ length: 130 }, (_, index) => String(index % 2));
const packed = bits.reduce((value, bit, index) => value + (bit === "1" ? 1n << BigInt(index) : 0n), 0n).toString();

function sha256(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
function byteWidth(value, width) {
  let number = BigInt(value);
  if (number < 0n || number >= (1n << BigInt(width * 8))) throw new Error(`coordinate does not fit ${width} bytes`);
  const out = Buffer.alloc(width);
  for (let index = width - 1; index >= 0; index -= 1) {
    out[index] = Number(number & 255n);
    number >>= 8n;
  }
  return out;
}
function run(executable, args, options = {}) {
  const result = spawnSync(executable, args, { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(executable)} exited ${result.status}`);
  return result.stdout;
}
function g1(point, width) { return Buffer.concat([byteWidth(point[0], width), byteWidth(point[1], width)]); }
function g2(point, width) {
  return Buffer.concat([
    byteWidth(point[0][1], width), byteWidth(point[0][0], width),
    byteWidth(point[1][1], width), byteWidth(point[1][0], width),
  ]);
}
function packageFixture(curveName, snarkCurve, width, sourcePath, r1csPath, proofPath, publicPath, vkPath, r1csInfo) {
  const fixtureDir = path.join(fixtureRoot, `${curveName}-packed`);
  if (existsSync(fixtureDir)) throw new Error(`Refusing to replace existing fixture ${fixtureDir}`);
  mkdirSync(fixtureDir, { recursive: true });
  const proof = JSON.parse(readFileSync(proofPath, "utf8"));
  const publicInputs = JSON.parse(readFileSync(publicPath, "utf8"));
  const vk = JSON.parse(readFileSync(vkPath, "utf8"));
  if (vk.curve !== snarkCurve || vk.nPublic !== 1 || publicInputs.length !== 1 || BigInt(publicInputs[0]) !== BigInt(packed)) {
    throw new Error(`Unexpected packed ${curveName} proof shape or statement`);
  }
  const proofBytes = Buffer.concat([g1(proof.pi_a, width), g2(proof.pi_b, width), g1(proof.pi_c, width)]);
  const publicBytes = byteWidth(publicInputs[0], 32);
  const vkBytes = Buffer.from(`${JSON.stringify(vk, null, 2)}\n`);
  const sourceRelativePath = path.relative(repo, sourcePath);
  const sourceCommit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" });
  const sourceStatus = spawnSync("git", ["status", "--porcelain", "--", sourceRelativePath], { cwd: repo, encoding: "utf8" });
  if (sourceCommit.status !== 0 || sourceStatus.status !== 0) throw new Error("Could not record circuit Git provenance.");
  writeFileSync(path.join(fixtureDir, "valid-proof.bin"), proofBytes);
  writeFileSync(path.join(fixtureDir, "public-inputs.bin"), publicBytes);
  writeFileSync(path.join(fixtureDir, "verification-key.json"), vkBytes);
  const actualSourceHash = sha256(readFileSync(sourcePath));
  const actualR1csHash = sha256(readFileSync(r1csPath));
  if (actualSourceHash !== sourceSha256 || actualR1csHash !== expectedR1csSha256[curveName]) {
    throw new Error(`${curveName} generated source/R1CS hash drift: ${actualSourceHash} / ${actualR1csHash}`);
  }
  const manifest = {
    schema: "cc-soroban-groth16-verifier-scale-bench-v1",
    curve: curveName,
    statement: "130 Boolean values are packed little-endian into one canonical public field scalar; the circuit privately reopens and constrains every bit",
    publicInputCount: 1,
    packedValueDecimal: packed,
    circuitConstraints: Number(r1csInfo.match(/Constraints:\s*(\d+)/i)?.[1]),
    wires: Number(r1csInfo.match(/Wires:\s*(\d+)/i)?.[1]),
    sourceCircuitSha256: actualSourceHash,
    r1csSha256: actualR1csHash,
    sourceCommit: sourceCommit.stdout.trim(),
    sourceDirtyAtGeneration: sourceStatus.stdout.trim().length > 0,
    proofBytes: proofBytes.length,
    publicInputsBytes: publicBytes.length,
    proofSha256: sha256(proofBytes),
    publicInputsSha256: sha256(publicBytes),
    verificationKeySha256: sha256(vkBytes),
    tools: { circom: "2.2.3", snarkjs: "0.8.1" },
    setup: "disposable single-contributor local phase-1/phase-2 and Groth16 setup; not security-qualified",
    sourceCircuit: "public-bool-130-packed.circom",
  };
  writeFileSync(path.join(fixtureDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  process.stdout.write(`${curveName}: ${JSON.stringify(manifest)}\n`);
}

if (!existsSync(circom) || !existsSync(snarkjs)) throw new Error("Missing pinned Circom/snarkjs tool binaries.");
const circomVersion = spawnSync(circom, ["--version"], { encoding: "utf8" });
const snarkjsPackage = JSON.parse(readFileSync(path.join(tools, "node_modules/snarkjs/package.json"), "utf8"));
if (circomVersion.status !== 0 || !circomVersion.stdout.includes("circom compiler 2.2.3") || snarkjsPackage.version !== "0.8.1") {
  throw new Error(`Expected Circom 2.2.3 and snarkjs 0.8.1; got ${circomVersion.stdout.trim()} and snarkjs ${snarkjsPackage.version}`);
}
if (sha256(readFileSync(source)) !== sourceSha256) throw new Error("Packed circuit source differs from the pinned source hash.");
mkdirSync(temp, { mode: 0o700 });
try {
  for (const [curveName, snarkCurve, circomPrime, width] of [
    ["bn254", "bn128", "bn128", 32],
    ["bls12381", "bls12381", "bls12381", 48],
  ]) {
    const curveDir = path.join(temp, curveName);
    mkdirSync(curveDir, { mode: 0o700 });
    run(circom, [source, "--prime", circomPrime, "--r1cs", "--wasm", "--sym", "--inspect", "-o", curveDir]);
    const basename = "public-bool-130-packed";
    const r1cs = path.join(curveDir, `${basename}.r1cs`);
    const wasm = path.join(curveDir, `${basename}_js/${basename}.wasm`);
    const ptau0 = path.join(curveDir, "powersoftau-0000.ptau");
    const ptau1 = path.join(curveDir, "powersoftau-0001.ptau");
    const ptauFinal = path.join(curveDir, "powersoftau-final.ptau");
    const zkey0 = path.join(curveDir, "setup-0000.zkey");
    const zkeyFinal = path.join(curveDir, "setup-final.zkey");
    const vkPath = path.join(curveDir, "verification-key.json");
    const witnessPath = path.join(curveDir, "witness.wtns");
    const inputPath = path.join(curveDir, "private-input.json");
    const proofPath = path.join(curveDir, "proof.json");
    const publicPath = path.join(curveDir, "public.json");
    writeFileSync(inputPath, `${JSON.stringify({ packed_statement: packed, statement_bits: bits })}\n`, { mode: 0o600 });

    run(snarkjs, ["powersoftau", "new", snarkCurve, "10", ptau0]);
    let entropy = randomBytes(64).toString("hex");
    try {
      await snarkjsApi.powersOfTau.contribute(ptau0, ptau1, `CCC verifier-scale ${curveName} local benchmark`, entropy);
    } finally { entropy = ""; }
    run(snarkjs, ["powersoftau", "verify", ptau1]);
    run(snarkjs, ["powersoftau", "prepare", "phase2", ptau1, ptauFinal]);
    run(snarkjs, ["groth16", "setup", r1cs, ptauFinal, zkey0]);
    entropy = randomBytes(64).toString("hex");
    try {
      await snarkjsApi.zKey.contribute(zkey0, zkeyFinal, `CCC verifier-scale ${curveName} local benchmark`, entropy);
    } finally { entropy = ""; }
    run(snarkjs, ["zkey", "verify", r1cs, ptauFinal, zkeyFinal]);
    run(snarkjs, ["zkey", "export", "verificationkey", zkeyFinal, vkPath]);
    run(snarkjs, ["wtns", "calculate", wasm, inputPath, witnessPath]);
    run(snarkjs, ["groth16", "prove", zkeyFinal, witnessPath, proofPath, publicPath]);
    run(snarkjs, ["groth16", "verify", vkPath, publicPath, proofPath]);
    const info = run(snarkjs, ["r1cs", "info", r1cs]);
    packageFixture(curveName, snarkCurve, width, source, r1cs, proofPath, publicPath, vkPath, info);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
await new Promise((resolve) => process.stdout.write("", resolve));
process.exit(0);
