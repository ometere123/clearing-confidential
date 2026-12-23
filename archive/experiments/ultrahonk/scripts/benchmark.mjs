#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { gunzipSync } from "node:zlib";
import { Barretenberg, BackendType, UltraHonkBackend } from "@aztec/bb.js";
import { pinnedCrsDirectory, verifyExistingCrsEntries, verifyPinnedCrsDirectory } from "./crs-integrity.mjs";
import { Noir } from "@noir-lang/noir_js";
import { compile_program, createFileManager } from "@noir-lang/noir_wasm";

const experimentRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = path.resolve(experimentRoot, "../..");
const tempRoot = mkdtempSync(path.join(os.tmpdir(), "cc-ultrahonk-"));
const project = path.join(tempRoot, "project");
const poseidonPath = path.join(tempRoot, "poseidon");
const poseidonCommit = "0880c371e88e583d39515fd3f877538657ac41eb";
const srsCacheRoot = process.env.CC_ULTRAHONK_CRS_DIR ?? path.join(os.tmpdir(), "cc-ultrahonk-crs");
const srsPath = pinnedCrsDirectory(srsCacheRoot, "bb-default-v1");
const fixtureDir = path.join(experimentRoot, "fixtures");
const sampleCount = 5;
const requiredSrsFiles = ["bn254_g1_compressed.dat", "bn254_g2.dat", "grumpkin_g1_v2.flat.dat"];

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function installProxyAwareFetch() {
  if (!(process.env.HTTPS_PROXY || process.env.https_proxy)) return;
  globalThis.fetch = async (request, init = {}) => {
    const url = typeof request === "string" ? request : request.url;
    const method = init.method ?? request.method ?? "GET";
    const headers = new Headers(init.headers ?? request.headers ?? {});
    const args = ["--silent", "--show-error", "--max-time", "180", "--request", method, "--output", "-", "--write-out", "\n__CC_HTTP_STATUS__%{http_code}"];
    headers.forEach((value, name) => args.push("--header", `${name}: ${value}`));
    const body = init.body;
    const input = body == null ? undefined : Buffer.from(body instanceof ArrayBuffer ? new Uint8Array(body) : body);
    if (input) args.push("--data-binary", "@-");
    args.push(url);
    const output = execFileSync("curl", args, { input, maxBuffer: 256 * 1024 * 1024, encoding: "buffer" });
    const marker = Buffer.from("\n__CC_HTTP_STATUS__");
    const at = output.lastIndexOf(marker);
    if (at < 0) throw new TypeError("UltraHonk dependency fetch returned no HTTP status.");
    return new Response(output.subarray(0, at), {
      status: Number(output.subarray(at + marker.length).toString("ascii")),
      headers: { "content-type": "application/octet-stream" },
    });
  };
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
}

function fieldBytes(value) {
  const bytes = Buffer.alloc(32);
  let n = BigInt(value);
  if (n < 0n || n >= (1n << 256n)) throw new Error("Field value is outside a 32-byte encoding.");
  for (let i = 31; i >= 0; i -= 1) {
    bytes[i] = Number(n & 255n);
    n >>= 8n;
  }
  return bytes;
}

function percentileNearestRank(values, p) {
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.ceil(p * ordered.length) - 1];
}

try {
  installProxyAwareFetch();
  mkdirSync(project, { recursive: true });
  mkdirSync(srsPath, { recursive: true, mode: 0o700 });
  verifyExistingCrsEntries(srsPath, "bb-default-v1");
  git(["clone", "--depth", "1", "--branch", "v0.3.0", "https://github.com/noir-lang/poseidon.git", poseidonPath]);
  const observedPoseidonCommit = git(["-C", poseidonPath, "rev-parse", "HEAD"]);
  if (observedPoseidonCommit !== poseidonCommit) throw new Error(`Poseidon v0.3.0 resolved to unexpected commit ${observedPoseidonCommit}.`);

  writeFileSync(path.join(project, "Nargo.toml"), `[package]\nname = "clearing_subset_ultrahonk"\nversion = "0.1.0"\ntype = "bin"\nauthors = ["Clearing Confidential research"]\n\n[dependencies]\nposeidon = { path = "../poseidon" }\n`);
  mkdirSync(path.join(project, "src"), { recursive: true });
  writeFileSync(path.join(project, "src/main.nr"), readFileSync(path.join(experimentRoot, "src/main.nr")));

  const compileStarted = performance.now();
  const compilation = await compile_program(createFileManager(project), project, () => {});
  const compileMs = performance.now() - compileStarted;
  const artifact = compilation.program;

  const apiStarted = performance.now();
  const srsCacheWarmAtStart = requiredSrsFiles.every((file) => existsSync(path.join(srsPath, file)));
  const api = await Barretenberg.new({
    backend: BackendType.Wasm,
    threads: 1,
    crsPath: srsPath,
    logger: (message) => process.stderr.write(`${message}\n`),
  });
  verifyPinnedCrsDirectory(srsPath, "bb-default-v1");
  const backendAndSrsInitMs = performance.now() - apiStarted;
  const circuitSizes = await api.acirGetCircuitSizes(gunzipSync(Buffer.from(artifact.bytecode, "base64")), false, false);

  const values = {
    domain_tag: "52225",
    amount_high: "1",
    amount_low: "100",
    blinding_high: "13",
    blinding_low: "17",
    balance: ["100", "0", "0"],
    reserve: ["0", "0", "0"],
    spend_cap: ["100", "0", "0"],
    min_receipt: ["0", "0", "0"],
    blinding_policy: "19",
    selected_high: false,
    selected_low: true,
  };

  const poseidon2 = async (input) => {
    const result = await api.poseidon2Hash({ inputs: input.map(fieldBytes) });
    return BigInt(`0x${Buffer.from(result.hash).toString("hex")}`).toString();
  };
  values.obligation_commitment = await poseidon2([
    values.domain_tag, values.amount_high, values.blinding_high, values.amount_low, values.blinding_low,
  ]);
  values.policy_commitment = await poseidon2([
    values.domain_tag,
    ...values.balance.flatMap((value, index) => [value, values.reserve[index], values.spend_cap[index], values.min_receipt[index]]),
    values.blinding_policy,
  ]);

  const noir = new Noir(artifact);
  let wrongSelectionRejected = false;
  try {
    await noir.execute({ ...values, selected_high: true, selected_low: false });
  } catch {
    wrongSelectionRejected = true;
  }
  if (!wrongSelectionRejected) throw new Error("UltraHonk circuit accepted a nonoptimal selected subset.");

  const impossibleFloor = { ...values, min_receipt: ["0", "0", "101"] };
  impossibleFloor.policy_commitment = await poseidon2([
    impossibleFloor.domain_tag,
    ...impossibleFloor.balance.flatMap((value, index) => [value, impossibleFloor.reserve[index], impossibleFloor.spend_cap[index], impossibleFloor.min_receipt[index]]),
    impossibleFloor.blinding_policy,
  ]);
  let infeasibleFloorRejected = false;
  try {
    await noir.execute(impossibleFloor);
  } catch {
    infeasibleFloorRejected = true;
  }
  if (!infeasibleFloorRejected) throw new Error("UltraHonk circuit accepted an infeasible receipt-floor witness.");

  const witnessStarted = performance.now();
  const { witness } = await noir.execute(values);
  const witnessGenerationMs = performance.now() - witnessStarted;

  const backend = new UltraHonkBackend(artifact.bytecode, api);
  // `evm` selects the full-ZK UltraHonk mode (`disableZk: false`) with a Keccak transcript.
  const options = { verifierTarget: "evm" };
  const verificationKey = await backend.getVerificationKey(options);
  const proofTimesMs = [];
  const verificationTimesMs = [];
  const proofHashes = new Set();
  let proofData;
  for (let run = 0; run < sampleCount; run += 1) {
    const proofStarted = performance.now();
    proofData = await backend.generateProof(witness, options);
    proofTimesMs.push(performance.now() - proofStarted);
    proofHashes.add(sha256(proofData.proof));

    const verifyStarted = performance.now();
    const accepted = await backend.verifyProof(proofData, options);
    verificationTimesMs.push(performance.now() - verifyStarted);
    if (!accepted) throw new Error(`UltraHonk proof ${run + 1} failed local verification.`);
  }

  // Make verification of the altered statement the final backend operation. bb.js 5.3.0's
  // WASM backend is not reused after a failed verification in this experiment.
  const alteredInputs = [...proofData.publicInputs];
  alteredInputs[1] = `0x${(BigInt(alteredInputs[1]) + 1n).toString(16).padStart(64, "0")}`;
  const alteredPublicInputRejected = !(await backend.verifyProof({ ...proofData, publicInputs: alteredInputs }, options));

  mkdirSync(fixtureDir, { recursive: true });
  writeFileSync(path.join(fixtureDir, "valid-proof.bin"), proofData.proof);
  writeFileSync(path.join(fixtureDir, "public-inputs.json"), `${JSON.stringify(proofData.publicInputs, null, 2)}\n`);
  writeFileSync(path.join(fixtureDir, "verification-key.bin"), verificationKey);

  const srsHashes = {};
  for (const [name, file] of [
    ["bn254_g1_compressed", "bn254_g1_compressed.dat"],
    ["bn254_g2", "bn254_g2.dat"],
    ["grumpkin_g1", "grumpkin_g1_v2.flat.dat"],
  ]) {
    const filePath = path.join(srsPath, file);
    srsHashes[name] = { bytes: readFileSync(filePath).length, sha256: sha256(readFileSync(filePath)) };
  }

  const result = {
    experiment: "UltraHonk full-ZK bounded weighted-subset comparison",
    toolchain: {
      noir: artifact.noir_version,
      bbJs: "5.3.0",
      poseidonTag: "v0.3.0",
      poseidonGitCommit: poseidonCommit,
    },
    backend: "single-threaded bb.js WASM; Node.js",
    proverMode: options.verifierTarget,
    zeroKnowledge: true,
    statement: "Same fixed three-party/two-obligation weighted/total/cash relation and Poseidon2 commitment openings; amounts and policies <=200; selected bits public.",
    publicInputs: proofData.publicInputs.length,
    proofBytes: proofData.proof.length,
    verificationKeyBytes: verificationKey.length,
    acirGates: circuitSizes[0],
    acirDyadicGates: circuitSizes[1],
    compileMs: Number(compileMs.toFixed(3)),
    backendAndSrsInitMs: Number(backendAndSrsInitMs.toFixed(3)),
    srsCacheWarmAtStart,
    witnessGenerationMs: Number(witnessGenerationMs.toFixed(3)),
    repeatedRuns: sampleCount,
    proofGenerationMs: {
      all: proofTimesMs.map((value) => Number(value.toFixed(3))),
      median: Number(percentileNearestRank(proofTimesMs, 0.5).toFixed(3)),
      p95NearestRank: Number(percentileNearestRank(proofTimesMs, 0.95).toFixed(3)),
    },
    verificationMs: {
      all: verificationTimesMs.map((value) => Number(value.toFixed(3))),
      median: Number(percentileNearestRank(verificationTimesMs, 0.5).toFixed(3)),
      p95NearestRank: Number(percentileNearestRank(verificationTimesMs, 0.95).toFixed(3)),
    },
    validProofsAccepted: sampleCount,
    alteredPublicInputRejected,
    wrongSelectionRejected,
    infeasibleFloorRejected,
    distinctProofs: proofHashes.size,
    peakRssBytes: process.resourceUsage().maxRSS * 1024,
    proofSha256: sha256(proofData.proof),
    verificationKeySha256: sha256(verificationKey),
    srsSourceFiles: srsHashes,
    measurementNotes: [
      "The p95 nearest-rank value equals the sample maximum at n=5.",
      "UltraHonkBackend.verifyProof recomputes the verification key for every sample; measured verification includes this step.",
      "Compile time and backend/SRS initialization are separate from witness and proof timings; srsCacheWarmAtStart records whether all expected CRS files existed before backend initialization.",
      "The universal CRS came from the Barretenberg CDN/fallback. Hashes pin these bytes but do not establish ceremony provenance or remove its trust assumptions.",
      "Poseidon2 commitments are used here; the Groth16 comparator uses Circomlib Poseidon. The financial constraints, candidate set and objective ordering match, while commitment hash families differ.",
    ],
    limitations: [
      "Synthetic fixed three-party/two-obligation graph, fixed weights 2/1 and bounded values only.",
      "No accepted-set completeness, identity binding, participant authorization, settlement output binding or stateful contract.",
      "The prover receives the full witness; this experiment gives no operator-private computation.",
      "The `evm` transcript mode is not a Stellar verifier. No Soroban UltraHonk verifier or contract resource measurement was implemented.",
    ],
  };

  writeFileSync(path.join(fixtureDir, "experiment-results.json"), `${JSON.stringify(result, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  await api.destroy();
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
