#!/usr/bin/env node
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Contract,
  Address,
  Networks,
  Operation,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
  Keypair,
} from "@stellar/stellar-sdk";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicManifestPath = path.join(root, "deployments/testnet-wallets.json");
const requestedManifest = process.env.CC_VERIFIER_MANIFEST ?? "deployments/testnet-groth16-verifier.json";
const deploymentManifestPath = path.resolve(root, requestedManifest);
const requestedFixtureDir = process.env.CC_VERIFIER_FIXTURE_DIR ?? "experiments/groth16/fixtures";
const verifierFixtureDir = path.resolve(root, requestedFixtureDir);
const manifestRelativePath = path.relative(root, deploymentManifestPath);
if (manifestRelativePath.startsWith("..") || path.isAbsolute(manifestRelativePath) || !manifestRelativePath.startsWith("deployments/") || !manifestRelativePath.endsWith(".json")) {
  throw new Error("CC_VERIFIER_MANIFEST must name a JSON file inside this repository's deployments directory.");
}
const fixtureRelativePath = path.relative(root, verifierFixtureDir);
if (fixtureRelativePath.startsWith("..") || path.isAbsolute(fixtureRelativePath) || !fixtureRelativePath.startsWith("experiments/groth16/")) {
  throw new Error("CC_VERIFIER_FIXTURE_DIR must name a proof fixture directory inside experiments/groth16.");
}
const contractWasm = process.env.CC_VERIFIER_WASM;
const rpcUrl = "https://soroban-testnet.stellar.org";
const passphrase = Networks.TESTNET;
const maxWaitMs = 90_000;

function fail(message) {
  throw new Error(message);
}
function installProxyAwareFetch() {
  if (!(process.env.HTTPS_PROXY || process.env.https_proxy)) return;
  globalThis.fetch = async (request, init = {}) => {
    const url = typeof request === "string" ? request : request.url;
    const method = init.method ?? request.method ?? "GET";
    const headers = new Headers(init.headers ?? request.headers ?? {});
    const args = ["--silent", "--show-error", "--max-time", "45", "--request", method, "--output", "-", "--write-out", "\\n__CC_HTTP_STATUS__%{http_code}"];
    headers.forEach((value, name) => args.push("--header", `${name}: ${value}`));
    const body = init.body ?? (request instanceof Request ? await request.arrayBuffer() : undefined);
    if (body !== undefined && body !== null) args.push("--data-binary", "@-");
    args.push(url);
    const input = body === undefined || body === null ? undefined : Buffer.from(body instanceof ArrayBuffer ? new Uint8Array(body) : body);
    let output;
    try {
      output = execFileSync("curl", args, { input, maxBuffer: 16 * 1024 * 1024, encoding: "buffer" });
    } catch (error) {
      throw new TypeError(`HTTP request via the configured proxy failed: ${error.message}`);
    }
    const marker = Buffer.from("\n__CC_HTTP_STATUS__");
    const at = output.lastIndexOf(marker);
    if (at < 0) throw new TypeError("HTTP request returned no status code.");
    const status = Number(output.subarray(at + marker.length).toString("ascii"));
    return new Response(output.subarray(0, at), { status, headers: { "content-type": "application/json" } });
  };
}
function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}
function loadProofFixture() {
  const verificationKeyBytes = readFileSync(path.join(verifierFixtureDir, "verification-key.json"));
  const verificationKey = JSON.parse(verificationKeyBytes.toString("utf8"));
  const proof = readFileSync(path.join(verifierFixtureDir, "valid-proof.bin"));
  const publicInputs = readFileSync(path.join(verifierFixtureDir, "public-inputs.bin"));
  if (verificationKey.protocol !== "groth16" || verificationKey.curve !== "bn128") fail("Fixture verification key must be Groth16 BN254.");
  if (proof.length !== 256 || publicInputs.length !== Number(verificationKey.nPublic) * 32) fail("Proof and public-input fixtures do not match the verification key.");
  return { verificationKey, verificationKeyBytes, proof, publicInputs };
}
function fieldElementBytes32(value) {
  let number = BigInt(value);
  if (number < 0n || number >= (1n << 256n)) fail("Verification-key coordinate is outside the 32-byte encoding.");
  const result = Buffer.alloc(32);
  for (let i = 31; i >= 0; i -= 1) {
    result[i] = Number(number & 255n);
    number >>= 8n;
  }
  return result;
}
function g1Bytes(point) {
  return Buffer.concat([fieldElementBytes32(point[0]), fieldElementBytes32(point[1])]);
}
function assertIndependentRepository() {
  let remote;
  try {
    remote = execFileSync("git", ["-C", root, "remote", "get-url", "origin"], { encoding: "utf8" }).trim();
  } catch {
    fail("Cannot verify the product's Git origin; refusing Testnet deployment.");
  }
  if (!/(?:github\.com[:/]ometere123\/clearing-confidential(?:\.git)?|clearing-confidential)$/.test(remote) || /ometere123\/clearing(?:\.git)?$/.test(remote)) {
    fail("Git origin is not the independent ometere123/clearing-confidential repository; refusing Testnet deployment.");
  }
}
function privateDeployerKeypair() {
  const wallets = JSON.parse(readFileSync(publicManifestPath, "utf8"));
  if (wallets.product !== "clearing-confidential" || wallets.network !== "stellar-testnet" || wallets.networkPassphrase !== passphrase) {
    fail("The isolated wallet manifest does not match Clearing Confidential Stellar Testnet.");
  }
  const wallet = wallets.wallets.find((item) => item.role === "deployer");
  if (!wallet) fail("No deployer address is recorded in this product's wallet manifest.");
  const secretDir = realpathSync(wallets.walletSecretDirectory);
  if (path.relative(root, secretDir) === "" || !path.relative(root, secretDir).startsWith("..")) {
    fail("Refusing to read a deployer key stored inside the repository.");
  }
  const dirStat = lstatSync(secretDir);
  const seedPath = path.join(secretDir, "deployer.seed");
  const seedStat = lstatSync(seedPath);
  if (!dirStat.isDirectory() || (dirStat.mode & 0o077) !== 0 || !seedStat.isFile() || seedStat.isSymbolicLink() || (seedStat.mode & 0o077) !== 0) {
    fail("Deployer key directory or file permissions are not owner-only.");
  }
  const keypair = Keypair.fromSecret(readFileSync(seedPath, "utf8").trim());
  if (keypair.publicKey() !== wallet.publicKey) fail("Deployer key does not match the product's public manifest.");
  return { keypair, publicKey: wallet.publicKey };
}

function contractArgs(proofBytes, inputBytes) {
  if (proofBytes.length !== 256 || inputBytes.length < 64 || inputBytes.length % 32 !== 0) fail("Expected a 256-byte Groth16 proof and one or more 32-byte public inputs.");
  const proof = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("a"), val: xdr.ScVal.scvBytes(proofBytes.subarray(0, 64)) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("b"), val: xdr.ScVal.scvBytes(proofBytes.subarray(64, 192)) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("c"), val: xdr.ScVal.scvBytes(proofBytes.subarray(192, 256)) }),
  ]);
  const publicInputs = xdr.ScVal.scvVec(Array.from(
    { length: inputBytes.length / 32 },
    (_, index) => xdr.ScVal.scvBytes(inputBytes.subarray(index * 32, (index + 1) * 32)),
  ));
  return [proof, publicInputs];
}

async function submit(server, keypair, operation, { sorobanData, totalFee } = {}) {
  const account = await server.getAccount(keypair.publicKey());
  const fee = totalFee ?? "100";
  const builder = new TransactionBuilder(account, { fee, networkPassphrase: passphrase })
    .addOperation(operation)
    .setTimeout(120);
  if (sorobanData) builder.setSorobanData(sorobanData);
  const transaction = builder.build();
  transaction.sign(keypair);
  const sent = await server.sendTransaction(transaction);
  if (!["PENDING", "DUPLICATE"].includes(sent.status)) fail(`Testnet RPC did not accept the transaction (${sent.status}).`);
  const until = Date.now() + maxWaitMs;
  while (Date.now() < until) {
    const result = await server.getTransaction(sent.hash);
    if (result.status === "SUCCESS" || result.status === "FAILED") return { result, hash: sent.hash, ledger: result.ledger };
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  fail(`Timed out waiting for Testnet transaction ${sent.hash}.`);
}

async function submitSimulated(server, keypair, operation) {
  const draft = new TransactionBuilder(await server.getAccount(keypair.publicKey()), { fee: "100", networkPassphrase: passphrase })
    .addOperation(operation).setTimeout(120).build();
  const simulation = await server.simulateTransaction(draft);
  if (!rpc.Api.isSimulationSuccess(simulation)) fail(`Soroban Testnet simulation failed: ${simulation.error ?? "unknown simulation error"}`);
  const assembled = rpc.assembleTransaction(draft, simulation).build();
  assembled.sign(keypair);
  const sent = await server.sendTransaction(assembled);
  if (!["PENDING", "DUPLICATE"].includes(sent.status)) fail(`Testnet RPC did not accept the transaction (${sent.status}).`);
  const until = Date.now() + maxWaitMs;
  while (Date.now() < until) {
    const result = await server.getTransaction(sent.hash);
    if (result.status === "SUCCESS" || result.status === "FAILED") return { result, hash: sent.hash, simulation };
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  fail(`Timed out waiting for Testnet transaction ${sent.hash}.`);
}

async function invoke(mode) {
  assertIndependentRepository();
  if (!existsSync(deploymentManifestPath)) fail("Deploy the isolated verifier first with --deploy.");
  const deployment = JSON.parse(readFileSync(deploymentManifestPath, "utf8"));
  if (deployment.product !== "clearing-confidential" || deployment.network !== "stellar-testnet") fail("Refusing to invoke a contract from another product or network.");
  const fixture = loadProofFixture();
  if (deployment.verificationKeySha256 && deployment.verificationKeySha256 !== sha256(fixture.verificationKeyBytes)) fail("Fixture verification key does not match the deployed contract manifest.");
  if (deployment.proofFixtureDirectory && deployment.proofFixtureDirectory !== fixtureRelativePath) fail("Proof fixture directory does not match the deployed contract manifest.");
  const { keypair } = privateDeployerKeypair();
  const validProof = Buffer.from(fixture.proof);
  const verificationKey = fixture.verificationKey;
  let proof = Buffer.from(validProof);
  if (mode === "--verify-invalid-proof") {
    // Replace C with another well-formed G1 point, so this tests the pairing
    // equation rather than only malformed point decoding.
    proof = Buffer.concat([proof.subarray(0, 192), g1Bytes(verificationKey.vk_alpha_1)]);
  }
  const correctInputs = fixture.publicInputs;
  const badInputs = Buffer.from(correctInputs);
  const lastInputStart = badInputs.length - 32;
  for (let i = badInputs.length - 1; i >= lastInputStart; i -= 1) {
    if (badInputs[i] !== 0) { badInputs[i] -= 1; break; }
    badInputs[i] = 0xff;
  }
  const noncanonicalInputs = Buffer.from(correctInputs);
  Buffer.from("30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001", "hex")
    .copy(noncanonicalInputs, 0);
  const noncanonicalProof = Buffer.from(validProof);
  Buffer.from("30644e72e131a029b85045b68181585d97816a916871ca8d3c208c16d87cfd47", "hex")
    .copy(noncanonicalProof, 192);
  const server = new rpc.Server(rpcUrl);
  const contract = new Contract(deployment.contractId);
  const [validProofArg, goodArg] = contractArgs(validProof, correctInputs);
  const selectedInputs = mode === "--verify-noncanonical-scalar" ? noncanonicalInputs : correctInputs;
  const selectedProof = mode === "--verify-noncanonical-point" ? noncanonicalProof : proof;
  const [proofArg] = contractArgs(selectedProof, selectedInputs);

  if (mode === "--verify-valid") {
    const startedAt = Date.now();
    const operation = contract.call("verify", proofArg, goodArg);
    const tx = new TransactionBuilder(await server.getAccount(keypair.publicKey()), { fee: "100", networkPassphrase: passphrase })
      .addOperation(operation).setTimeout(120).build();
    const simulatedAt = Date.now();
    const simulation = await server.simulateTransaction(tx);
    const simulationMs = Date.now() - simulatedAt;
    if (!rpc.Api.isSimulationSuccess(simulation) || !simulation.result) fail("The valid proof failed Soroban Testnet simulation.");
    const simulationValue = scValToNative(simulation.result.retval);
    if (simulationValue !== true) fail("Soroban Testnet returned false for the valid proof.");
    const transactionData = simulation.transactionData.build();
    const assembled = rpc.assembleTransaction(tx, simulation).build();
    assembled.sign(keypair);
    const sent = await server.sendTransaction(assembled);
    if (!["PENDING", "DUPLICATE"].includes(sent.status)) fail(`Testnet RPC did not accept the valid-proof transaction (${sent.status}).`);
    const deadline = Date.now() + maxWaitMs;
    let final;
    while (Date.now() < deadline) {
      final = await server.getTransaction(sent.hash);
      if (final.status === "SUCCESS" || final.status === "FAILED") break;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    if (final?.status !== "SUCCESS") fail(`Valid-proof transaction did not succeed (status ${final?.status ?? "timeout"}).`);
    const chargedFees = rpc.inspectChargedFees(final);
    const record = {
      ...deployment,
      validVerification: {
        transactionHash: sent.hash,
        ledger: final.ledger,
        returnedTrue: simulationValue,
        proofBytes: proof.length,
        publicInputBytes: correctInputs.length,
        simulationMs,
        endToEndMs: Date.now() - startedAt,
        resourceBudget: {
          instructions: transactionData.resources.instructions,
          diskReadBytes: transactionData.resources.diskReadBytes,
          writeBytes: transactionData.resources.writeBytes,
          readOnlyFootprintEntries: transactionData.resources.footprint.readOnly.length,
          readWriteFootprintEntries: transactionData.resources.footprint.readWrite.length,
        },
        declaredTransactionFeeStroops: assembled.fee,
        chargedFees,
      },
    };
    writeFileSync(deploymentManifestPath, `${JSON.stringify(record, null, 2)}\n`);
    process.stdout.write(`Valid proof verified on Stellar Testnet.\nTransaction: ${sent.hash}\nLedger: ${final.ledger}\n`);
    return;
  }

  const [_, badArg] = contractArgs(proof, badInputs);
  const [__, noncanonicalScalarArg] = contractArgs(validProof, noncanonicalInputs);
  const [noncanonicalPointArg] = contractArgs(noncanonicalProof, correctInputs);
  // First simulate the same `require_valid` operation with the authentic
  // statement. Reuse only its read-only footprint and resource budget so that
  // the invalid proof itself can be submitted and recorded as a failed tx.
  const startedAt = Date.now();
  const validOp = contract.call("require_valid", validProofArg, goodArg);
  const validDraft = new TransactionBuilder(await server.getAccount(keypair.publicKey()), { fee: "100", networkPassphrase: passphrase })
    .addOperation(validOp).setTimeout(120).build();
  const simulation = await server.simulateTransaction(validDraft);
  if (!rpc.Api.isSimulationSuccess(simulation)) fail("The valid proof could not produce resource data for the negative Testnet call.");
  const transactionData = simulation.transactionData.build();
  let invalidOp;
  let evidenceKey;
  let statement;
  if (mode === "--verify-invalid") {
    invalidOp = contract.call("require_valid", validProofArg, badArg);
    evidenceKey = "invalidVerification";
    statement = "same proof with the last public statement field decremented";
  } else if (mode === "--verify-invalid-proof") {
    invalidOp = contract.call("require_valid", proofArg, goodArg);
    evidenceKey = "invalidProofVerification";
    statement = "proof point C replaced by a different valid G1 point";
  } else if (mode === "--verify-noncanonical-scalar") {
    invalidOp = contract.call("require_valid", validProofArg, noncanonicalScalarArg);
    evidenceKey = "noncanonicalScalarRejection";
    statement = "public input equal to the BN254 scalar modulus";
  } else {
    invalidOp = contract.call("require_valid", noncanonicalPointArg, goodArg);
    evidenceKey = "noncanonicalPointRejection";
    statement = "G1 coordinate equal to the BN254 base-field modulus";
  }
  const { result, hash, ledger } = await submit(server, keypair, invalidOp, {
    sorobanData: simulation.transactionData.build(),
    totalFee: "100",
  });
  if (result.status !== "FAILED") fail(`The altered public statement was not rejected on ledger (${result.status}).`);
  const chargedFees = rpc.inspectChargedFees(result);
  const failureRecord = {
    transactionHash: hash,
    ledger,
    status: result.status,
    statement,
    endToEndMs: Date.now() - startedAt,
    proofBytes: proof.length,
    publicInputBytes: correctInputs.length,
    resourceBudget: {
      instructions: transactionData.resources.instructions,
      diskReadBytes: transactionData.resources.diskReadBytes,
      writeBytes: transactionData.resources.writeBytes,
      readOnlyFootprintEntries: transactionData.resources.footprint.readOnly.length,
      readWriteFootprintEntries: transactionData.resources.footprint.readWrite.length,
    },
    declaredFeeStroops: (BigInt(simulation.minResourceFee) + 100n).toString(),
    chargedFees,
  };
  const record = {
    ...deployment,
    [evidenceKey]: failureRecord,
  };
  writeFileSync(deploymentManifestPath, `${JSON.stringify(record, null, 2)}\n`);
  const rejected = evidenceKey === "invalidVerification" ? "Altered public statement rejected" : evidenceKey === "invalidProofVerification" ? "Altered proof rejected" : "Noncanonical encoding rejected";
  process.stdout.write(`${rejected} on Stellar Testnet.\nTransaction: ${hash}\nLedger: ${ledger}; status FAILED\n`);
}

async function deploy() {
  assertIndependentRepository();
  if (!contractWasm || !existsSync(contractWasm)) fail("Set CC_VERIFIER_WASM to the already built test verifier WASM.");
  if (existsSync(deploymentManifestPath)) fail("A verifier manifest already exists; deployment is one-shot and will not overwrite it.");
  const walletManifest = JSON.parse(readFileSync(publicManifestPath, "utf8"));
  const { keypair, publicKey } = privateDeployerKeypair();
  if (!walletManifest.wallets.some((wallet) => wallet.role === "deployer" && wallet.publicKey === publicKey)) fail("No matching Clearing Confidential deployer in the isolated manifest.");
  installProxyAwareFetch();
  const server = new rpc.Server(rpcUrl);
  const wasm = readFileSync(contractWasm);
  const fixture = loadProofFixture();
  const verificationKey = fixture.verificationKey;
  const wasmHash = createHash("sha256").update(wasm).digest();
  const network = execFileSync("curl", ["--silent", "--show-error", "--max-time", "20", "-X", "POST", "-H", "content-type: application/json", "--data", '{"jsonrpc":"2.0","id":1,"method":"getNetwork","params":{}}', rpcUrl], { encoding: "utf8" });
  const networkInfo = JSON.parse(network).result;
  if (networkInfo.passphrase !== passphrase || Number(networkInfo.protocolVersion) < 26) fail("RPC does not identify Stellar Testnet with BN254 host support.");
  const upload = await submitSimulated(server, keypair, Operation.uploadContractWasm({ wasm }));
  if (upload.result.status !== "SUCCESS") fail(`WASM upload transaction failed (${upload.result.status}).`);
  const salt = randomBytes(32);
  const create = await submitSimulated(server, keypair, Operation.createCustomContract({
    address: new Address(publicKey), wasmHash, salt,
  }));
  if (create.result.status !== "SUCCESS" || !create.result.returnValue) fail(`Verifier contract creation transaction failed (${create.result.status}).`);
  const returnedAddress = scValToNative(create.result.returnValue);
  const contractId = typeof returnedAddress === "string" ? returnedAddress : returnedAddress.toString();
  if (!/^C[A-Z2-7]{55}$/.test(contractId)) fail("Soroban returned an unexpected contract address.");
  const record = {
    product: "clearing-confidential",
    network: "stellar-testnet",
    networkPassphrase: passphrase,
    protocolVersionObserved: Number(networkInfo.protocolVersion),
    contractId,
    wasmUploadTransactionHash: upload.hash,
    deploymentTransactionHash: create.hash,
    deploymentSalt: salt.toString("hex"),
    wasmSha256: sha256(wasm),
    wasmBytes: wasm.length,
    verificationKeyPublicInputs: Number(verificationKey.nPublic),
    verificationKeySha256: sha256(fixture.verificationKeyBytes),
    proofFixtureDirectory: fixtureRelativePath,
    source: "contracts/groth16-verifier (Soroban SDK 30.1.0, Rust 1.100.1, Stellar CLI 30.0.1)",
    purpose: `Stateless Groth16 proof verification for ${fixtureRelativePath} only; no obligation registration, authorization, settlement, or production trusted setup.`,
    deployedAt: new Date().toISOString(),
  };
  writeFileSync(deploymentManifestPath, `${JSON.stringify(record, null, 2)}\n`, { flag: "wx", mode: 0o644 });
  process.stdout.write(`Isolated verifier contract recorded in ${path.relative(root, deploymentManifestPath)}.\n`);
}

const mode = process.argv[2];
try {
  installProxyAwareFetch();
  if (mode === "--deploy") await deploy();
  else if (mode === "--check-fixture") {
    const fixture = loadProofFixture();
    process.stdout.write(`${JSON.stringify({ fixtureDirectory: fixtureRelativePath, curve: fixture.verificationKey.curve, publicInputs: fixture.verificationKey.nPublic, proofBytes: fixture.proof.length, publicInputBytes: fixture.publicInputs.length, verificationKeySha256: sha256(fixture.verificationKeyBytes) }, null, 2)}\n`);
  }
  else if (["--verify-valid", "--verify-invalid", "--verify-invalid-proof", "--verify-noncanonical-scalar", "--verify-noncanonical-point"].includes(mode)) await invoke(mode);
  else fail("Use --check-fixture, --deploy, --verify-valid, --verify-invalid, --verify-invalid-proof, --verify-noncanonical-scalar or --verify-noncanonical-point.");
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
