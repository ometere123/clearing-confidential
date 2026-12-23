#!/usr/bin/env node
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, realpathSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Address,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const walletManifestPath = path.join(root, "deployments/testnet-wallets.json");
const deploymentsDir = path.join(root, "deployments");
const deploymentManifestPath = path.resolve(process.env.CC_BLS381_DEPLOYMENT_MANIFEST ?? path.join(deploymentsDir, "testnet-groth16-bls381-verifier.json"));
const fixtureDir = path.resolve(process.env.CC_BLS381_FIXTURE_DIR ?? path.join(root, "experiments/groth16-bls381/fixtures"));
const rpcUrl = "https://soroban-testnet.stellar.org";
const passphrase = Networks.TESTNET;
const maxWaitMs = 90_000;

function fail(message) { throw new Error(message); }

function assertCandidatePaths() {
  const fixtureRelative = path.relative(path.join(root, "experiments"), fixtureDir);
  if (!fixtureRelative || fixtureRelative === ".." || fixtureRelative.startsWith(`..${path.sep}`) || path.isAbsolute(fixtureRelative)) {
    fail("BLS verifier fixture directory must remain inside this repository's experiments tree.");
  }
  if (path.dirname(deploymentManifestPath) !== deploymentsDir
      || !["testnet-groth16-bls381-verifier.json", "testnet-groth16-bls381-poseidon2-verifier.json", "testnet-groth16-bls381-proof-gate-v1.json"].includes(path.basename(deploymentManifestPath))) {
    fail("BLS verifier deployment manifest must use an approved independent Testnet filename inside deployments/.");
  }
}

function installProxyAwareFetch() {
  if (!(process.env.HTTPS_PROXY || process.env.https_proxy)) return;
  globalThis.fetch = async (request, init = {}) => {
    const url = typeof request === "string" ? request : request.url;
    const method = init.method ?? request.method ?? "GET";
    const headers = new Headers(init.headers ?? request.headers ?? {});
    const args = ["--silent", "--show-error", "--max-time", "45", "--request", method, "--output", "-", "--write-out", "\n__CC_HTTP_STATUS__%{http_code}"];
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

function sha256(data) { return createHash("sha256").update(data).digest("hex"); }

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
  const wallets = JSON.parse(readFileSync(walletManifestPath, "utf8"));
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

function proofFixture() {
  assertCandidatePaths();
  const keyBytes = readFileSync(path.join(fixtureDir, "verification-key.json"));
  const key = JSON.parse(keyBytes.toString("utf8"));
  const proof = readFileSync(path.join(fixtureDir, "valid-proof.bin"));
  const inputs = readFileSync(path.join(fixtureDir, "public-inputs.bin"));
  if (key.protocol !== "groth16" || key.curve !== "bls12381" || key.nPublic !== 5) fail("Fixture must be the five-input BLS12-381 weighted-clearing statement.");
  if (proof.length !== 384 || inputs.length !== key.nPublic * 32) fail("BLS proof and input fixture lengths do not match the verification key.");
  return { key, keyBytes, proof, inputs };
}

function decimalToBe48(value) {
  let number = BigInt(value);
  if (number < 0n || number >= (1n << 384n)) fail("BLS verification-key coordinate is outside the 48-byte encoding.");
  const output = Buffer.alloc(48);
  for (let i = 47; i >= 0; i -= 1) { output[i] = Number(number & 255n); number >>= 8n; }
  return output;
}

function g1Bytes(point) { return Buffer.concat([decimalToBe48(point[0]), decimalToBe48(point[1])]); }

function contractArgs(proof, inputs) {
  if (proof.length !== 384 || inputs.length !== 160) fail("Expected a 384-byte proof and five 32-byte public inputs.");
  const proofVal = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("a"), val: xdr.ScVal.scvBytes(proof.subarray(0, 96)) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("b"), val: xdr.ScVal.scvBytes(proof.subarray(96, 288)) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("c"), val: xdr.ScVal.scvBytes(proof.subarray(288, 384)) }),
  ]);
  const inputsVal = xdr.ScVal.scvVec(Array.from({ length: 5 }, (_, index) => xdr.ScVal.scvBytes(inputs.subarray(index * 32, (index + 1) * 32))));
  return [proofVal, inputsVal];
}

async function submitSimulated(server, keypair, operation) {
  const draft = new TransactionBuilder(await server.getAccount(keypair.publicKey()), { fee: "100", networkPassphrase: passphrase })
    .addOperation(operation).setTimeout(120).build();
  const simulation = await server.simulateTransaction(draft);
  if (!rpc.Api.isSimulationSuccess(simulation)) fail(`Soroban Testnet simulation failed: ${simulation.error ?? "unknown simulation error"}`);
  const transaction = rpc.assembleTransaction(draft, simulation).build();
  transaction.sign(keypair);
  const sent = await server.sendTransaction(transaction);
  if (!["PENDING", "DUPLICATE"].includes(sent.status)) fail(`Testnet RPC did not accept the transaction (${sent.status}).`);
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const result = await server.getTransaction(sent.hash);
    if (result.status === "SUCCESS" || result.status === "FAILED") return { result, hash: sent.hash, simulation };
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  fail(`Timed out waiting for Testnet transaction ${sent.hash}.`);
}

async function deploy() {
  assertIndependentRepository();
  const wasmPath = process.env.CC_BLS381_VERIFIER_WASM;
  if (!wasmPath || !existsSync(wasmPath)) fail("Set CC_BLS381_VERIFIER_WASM to the already built verifier WASM.");
  if (existsSync(deploymentManifestPath)) fail("A BLS verifier manifest already exists; deployment is one-shot and will not overwrite it.");
  const fixture = proofFixture();
  const { keypair, publicKey } = privateDeployerKeypair();
  installProxyAwareFetch();
  const server = new rpc.Server(rpcUrl);
  const networkResponse = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getNetwork", params: {} }),
  });
  if (!networkResponse.ok) fail(`Testnet getNetwork returned HTTP ${networkResponse.status}.`);
  const networkInfo = (await networkResponse.json()).result;
  if (networkInfo.passphrase !== passphrase || Number(networkInfo.protocolVersion) < 22) fail("RPC is not Stellar Testnet or lacks Protocol 22 BLS12-381 host support.");
  const wasm = readFileSync(wasmPath);
  const upload = await submitSimulated(server, keypair, Operation.uploadContractWasm({ wasm }));
  if (upload.result.status !== "SUCCESS") fail(`WASM upload failed (${upload.result.status}).`);
  const salt = randomBytes(32);
  const create = await submitSimulated(server, keypair, Operation.createCustomContract({ address: new Address(publicKey), wasmHash: createHash("sha256").update(wasm).digest(), salt }));
  if (create.result.status !== "SUCCESS" || !create.result.returnValue) fail(`Verifier contract creation failed (${create.result.status}).`);
  const returnedAddress = scValToNative(create.result.returnValue);
  const contractId = typeof returnedAddress === "string" ? returnedAddress : returnedAddress.toString();
  if (!/^C[A-Z2-7]{55}$/.test(contractId)) fail("Soroban returned an unexpected contract address.");
  writeFileSync(deploymentManifestPath, `${JSON.stringify({
    product: "clearing-confidential",
    network: "stellar-testnet",
    networkPassphrase: passphrase,
    protocolVersionObserved: Number(networkInfo.protocolVersion),
    contractId,
    deployerPublicKey: publicKey,
    wasmUploadTransactionHash: upload.hash,
    deploymentTransactionHash: create.hash,
    deploymentSalt: salt.toString("hex"),
    wasmSha256: sha256(wasm),
    wasmBytes: wasm.length,
    verificationKeySha256: sha256(fixture.keyBytes),
    proofFixtureDirectory: path.relative(root, fixtureDir),
    proofSha256: sha256(fixture.proof),
    publicInputsSha256: sha256(fixture.inputs),
    sourceCommit: execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    source: "contracts/groth16-bls381-verifier (Soroban SDK 30.1.0, Rust 1.100.1, Stellar CLI 30.0.1)",
    purpose: "Research-only, stateless verification of one bounded weighted-clearing statement. It does not register obligations, enforce authorization, maintain nullifiers, or settle assets.",
    deployedAt: new Date().toISOString(),
  }, null, 2)}\n`, { flag: "wx", mode: 0o644 });
  process.stdout.write(`BLS12-381 verifier deployed to Stellar Testnet: ${contractId}\n`);
}

async function invoke(mode) {
  assertIndependentRepository();
  if (!existsSync(deploymentManifestPath)) fail("Deploy the isolated BLS verifier first with --deploy.");
  const deployment = JSON.parse(readFileSync(deploymentManifestPath, "utf8"));
  if (deployment.product !== "clearing-confidential" || deployment.network !== "stellar-testnet" || deployment.networkPassphrase !== passphrase) fail("Refusing a contract from another product or network.");
  const fixture = proofFixture();
  if (deployment.verificationKeySha256 !== sha256(fixture.keyBytes)) fail("Fixture verification key differs from the deployed key.");
  const { keypair } = privateDeployerKeypair();
  const server = new rpc.Server(rpcUrl);
  const contract = new Contract(deployment.contractId);
  const proof = Buffer.from(fixture.proof);
  const inputs = Buffer.from(fixture.inputs);
  const [validProofArg, validInputsArg] = contractArgs(proof, inputs);
  const validCall = contract.call("verify", validProofArg, validInputsArg);
  if (mode === "--verify-valid") {
    const startedAt = Date.now();
    const { result, hash, simulation } = await submitSimulated(server, keypair, validCall);
    if (result.status !== "SUCCESS" || scValToNative(result.returnValue) !== true) fail(`Valid BLS proof failed on Testnet (${result.status}).`);
    const resources = simulation.transactionData.build().resources;
    const chargedFees = rpc.inspectChargedFees(result);
    writeFileSync(deploymentManifestPath, `${JSON.stringify({ ...deployment, validVerification: {
      transactionHash: hash,
      ledger: result.ledger,
      returnedTrue: true,
      proofBytes: proof.length,
      publicInputBytes: inputs.length,
      endToEndMs: Date.now() - startedAt,
      resourceBudget: {
        instructions: resources.instructions,
        diskReadBytes: resources.diskReadBytes,
        writeBytes: resources.writeBytes,
        readOnlyFootprintEntries: resources.footprint.readOnly.length,
        readWriteFootprintEntries: resources.footprint.readWrite.length,
      },
      declaredTransactionFeeStroops: result.feeCharged,
      chargedFees,
    } }, null, 2)}\n`);
    process.stdout.write(`Valid BLS proof accepted on Stellar Testnet.\nTransaction: ${hash}\nLedger: ${result.ledger}\n`);
    return;
  }

  const alteredProof = Buffer.from(proof);
  const alteredInputs = Buffer.from(inputs);
  let statement;
  let evidenceKey;
  if (mode === "--verify-invalid-proof") {
    g1Bytes(fixture.key.vk_alpha_1).copy(alteredProof, 288);
    statement = "proof C replaced with the verification key's well-formed alpha G1 point";
    evidenceKey = "invalidProofRejection";
  } else {
    for (let index = alteredInputs.length - 1; index >= alteredInputs.length - 32; index -= 1) {
      if (alteredInputs[index] !== 0) { alteredInputs[index] -= 1; break; }
      alteredInputs[index] = 0xff;
    }
    statement = "same proof with the final public selection field decremented";
    evidenceKey = "invalidStatementRejection";
  }
  const [badProofArg, badInputsArg] = contractArgs(alteredProof, alteredInputs);
  const validDraft = new TransactionBuilder(await server.getAccount(keypair.publicKey()), { fee: "100", networkPassphrase: passphrase })
    .addOperation(contract.call("require_valid", validProofArg, validInputsArg)).setTimeout(120).build();
  const simulation = await server.simulateTransaction(validDraft);
  if (!rpc.Api.isSimulationSuccess(simulation)) fail("Could not get valid-proof resource data for negative call.");
  const badArgs = mode === "--verify-invalid-proof" ? [badProofArg, validInputsArg] : [validProofArg, badInputsArg];
  const badOp = contract.call("require_valid", ...badArgs);
  const draft = new TransactionBuilder(await server.getAccount(keypair.publicKey()), { fee: "100", networkPassphrase: passphrase })
    .addOperation(badOp).setTimeout(120).setSorobanData(simulation.transactionData.build()).build();
  const signed = draft;
  signed.sign(keypair);
  const sent = await server.sendTransaction(signed);
  if (!["PENDING", "DUPLICATE"].includes(sent.status)) fail(`Testnet RPC did not accept negative call (${sent.status}).`);
  const deadline = Date.now() + maxWaitMs;
  let result;
  while (Date.now() < deadline) {
    result = await server.getTransaction(sent.hash);
    if (result.status === "SUCCESS" || result.status === "FAILED") break;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  if (result?.status !== "FAILED") fail(`Invalid BLS call was not rejected on Testnet (${result?.status ?? "timeout"}).`);
  const resources = simulation.transactionData.build().resources;
  writeFileSync(deploymentManifestPath, `${JSON.stringify({ ...deployment, [evidenceKey]: {
    transactionHash: sent.hash,
    ledger: result.ledger,
    status: result.status,
    statement,
    proofBytes: proof.length,
    publicInputBytes: inputs.length,
    resourceBudget: { instructions: resources.instructions, diskReadBytes: resources.diskReadBytes, writeBytes: resources.writeBytes },
    chargedFees: rpc.inspectChargedFees(result),
  } }, null, 2)}\n`);
  process.stdout.write(`Invalid BLS ${mode === "--verify-invalid-proof" ? "proof" : "statement"} rejected on Stellar Testnet.\nTransaction: ${sent.hash}\nLedger: ${result.ledger}; status FAILED\n`);
}

const mode = process.argv[2];
try {
  installProxyAwareFetch();
  if (mode === "--deploy") await deploy();
  else if (mode === "--check-fixture") {
    const fixture = proofFixture();
    process.stdout.write(`${JSON.stringify({ curve: fixture.key.curve, publicInputs: fixture.key.nPublic, proofBytes: fixture.proof.length, publicInputBytes: fixture.inputs.length, verificationKeySha256: sha256(fixture.keyBytes) }, null, 2)}\n`);
  }
  else if (["--verify-valid", "--verify-invalid-proof", "--verify-invalid-statement"].includes(mode)) await invoke(mode);
  else fail("Use --check-fixture, --deploy, --verify-valid, --verify-invalid-proof or --verify-invalid-statement.");
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
