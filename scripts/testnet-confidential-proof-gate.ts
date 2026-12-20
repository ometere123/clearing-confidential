import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair, Operation } from "@stellar/stellar-sdk";
import {
  Chain,
  ContractCallError,
  TESTNET,
  addr,
  bytes32,
} from "../packages/stellar/src/client";
import { ConfidentialProofGateClient } from "../packages/stellar/src/confidential-proof-gate";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const walletManifestPath = path.join(root, "deployments/testnet-wallets.json");
const inventoryManifestPath = path.resolve(root, process.env.CC_CONFIDENTIAL_GATE_INVENTORY_MANIFEST
  ?? "deployments/testnet-confidential-round.json");
const verifierManifestPath = path.resolve(root, process.env.CC_CONFIDENTIAL_GATE_VERIFIER_MANIFEST
  ?? "deployments/testnet-groth16-bls381-poseidon2-verifier.json");
const deploymentManifestPath = path.resolve(root, process.env.CC_CONFIDENTIAL_GATE_DEPLOYMENT_MANIFEST
  ?? "deployments/testnet-confidential-proof-gate.json");
const wasmPath = path.join(root, "contracts/target/wasm32v1-none/release/clearing_confidential_proof_gate.wasm");
const proofFixturePath = path.join(root, "experiments/groth16-bls381/fixtures/poseidon2/valid-proof.bin");
const inputFixturePath = path.join(root, "experiments/groth16-bls381/fixtures/poseidon2/valid-proof.json");

function fail(message: string): never { throw new Error(message); }
function hash(data: Uint8Array): string { return createHash("sha256").update(data).digest("hex"); }

function installProxyAwareFetch() {
  if (!(process.env.HTTPS_PROXY || process.env.https_proxy)) return;
  globalThis.fetch = async (request: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = typeof request === "string" ? request : request instanceof URL ? request.toString() : request.url;
    const method = init.method ?? (request instanceof Request ? request.method : "GET");
    const headers = new Headers(init.headers ?? (request instanceof Request ? request.headers : undefined));
    const args = ["--silent", "--show-error", "--max-time", "45", "--request", method, "--output", "-", "--write-out", "\n__CC_HTTP_STATUS__%{http_code}"];
    headers.forEach((value, name) => args.push("--header", `${name}: ${value}`));
    const body = init.body ?? (request instanceof Request ? await request.arrayBuffer() : undefined);
    if (body !== undefined && body !== null) args.push("--data-binary", "@-");
    args.push(url);
    const input = body === undefined || body === null
      ? undefined
      : typeof body === "string"
        ? Buffer.from(body)
        : body instanceof ArrayBuffer
          ? Buffer.from(new Uint8Array(body))
          : ArrayBuffer.isView(body)
            ? Buffer.from(body.buffer, body.byteOffset, body.byteLength)
            : body instanceof Blob
              ? Buffer.from(await body.arrayBuffer())
              : body instanceof URLSearchParams
                ? Buffer.from(body.toString())
                : undefined;
    if (body !== undefined && body !== null && input === undefined) fail("Unsupported proxy request body type.");
    const output = execFileSync("curl", args, { input, maxBuffer: 16 * 1024 * 1024, encoding: "buffer" });
    const marker = Buffer.from("\n__CC_HTTP_STATUS__");
    const at = output.lastIndexOf(marker);
    if (at < 0) throw new TypeError("HTTP request returned no status code.");
    const status = Number(output.subarray(at + marker.length).toString("ascii"));
    return new Response(output.subarray(0, at), { status, headers: { "content-type": "application/json" } });
  };
}

function assertIndependentOrigin() {
  const remote = execFileSync("git", ["-C", root, "remote", "get-url", "origin"], { encoding: "utf8" }).trim();
  if (!/(?:github\.com[:/]ometere123\/clearing-confidential(?:\.git)?|clearing-confidential)$/.test(remote)
      || /ometere123\/clearing(?:\.git)?$/.test(remote)) {
    fail("Git origin is not the independent Clearing Confidential repository; refusing Testnet deployment.");
  }
}

function loadWallets() {
  const manifest = JSON.parse(readFileSync(walletManifestPath, "utf8"));
  if (manifest.product !== "clearing-confidential" || manifest.network !== "stellar-testnet" || manifest.networkPassphrase !== TESTNET.passphrase) {
    fail("The independent wallet manifest does not match Clearing Confidential Stellar Testnet.");
  }
  const directory = manifest.walletSecretDirectory;
  const relative = path.relative(root, directory);
  if (!relative.startsWith("..") || path.isAbsolute(relative)) fail("Refusing wallet material inside the repository.");
  const dirStat = lstatSync(directory);
  if (!dirStat.isDirectory() || (dirStat.mode & 0o077) !== 0) fail("Independent wallet directory is not owner-only.");
  const byRole = new Map<string, Keypair>();
  for (const role of ["deployer", "relayer", "participant-a", "participant-b", "participant-c"]) {
    const wallet = manifest.wallets.find((item: { role: string }) => item.role === role);
    if (!wallet) fail(`Independent wallet role is missing: ${role}`);
    const seedPath = path.join(directory, `${role}.seed`);
    const seedStat = lstatSync(seedPath);
    if (!seedStat.isFile() || seedStat.isSymbolicLink() || (seedStat.mode & 0o077) !== 0) fail(`Wallet seed permissions are unsafe for ${role}.`);
    const pair = Keypair.fromSecret(readFileSync(seedPath, "utf8").trim());
    if (pair.publicKey() !== wallet.publicKey) fail(`Wallet seed does not match the independent ${role} manifest entry.`);
    byRole.set(role, pair);
  }
  return byRole;
}

function stateIs(actual: unknown, number: number, name: string): boolean {
  return actual === number || actual === name;
}

function scalarHex(value: string): string {
  const scalar = BigInt(value);
  if (scalar < 0n || scalar >= (1n << 256n)) fail("Public scalar does not fit 32 bytes.");
  return scalar.toString(16).padStart(64, "0");
}

function writeManifest(value: unknown) {
  const temporary = `${deploymentManifestPath}.tmp-${process.pid}`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o644, flag: "wx" });
  renameSync(temporary, deploymentManifestPath);
}

function generateContextProof(domainTag: string, gateRoundId: string, expectedVerificationKeyHash: string) {
  const relativeFixtureDir = path.join("experiments/groth16-bls381/fixtures/proof-gate-testnet-rounds", gateRoundId);
  const fixtureDir = path.join(root, relativeFixtureDir);
  if (existsSync(fixtureDir)) fail("Context-specific proof fixture directory already exists; refusing to overwrite it.");
  const domainDecimal = BigInt(`0x${domainTag}`).toString(10);
  const generator = path.join(root, "experiments/groth16-bls381/build-and-prove.mjs");
  const generated = execFileSync(process.execPath, [generator], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: {
      ...process.env,
      CC_GROTH16_BLS381_DOMAIN_TAG: domainDecimal,
      CC_GROTH16_BLS381_DOMAIN_TAG_SOURCE: "CCC Testnet confidential-proof-gate open_round return; checked against the on-chain domain tag",
      CC_GROTH16_BLS381_FIXTURE_DIR: relativeFixtureDir,
      CC_GROTH16_BLS381_EXPORT_ZKEY: "",
    },
  });
  process.stdout.write(generated);
  const generatedKeyPath = path.join(fixtureDir, "verification-key.json");
  if (hash(readFileSync(generatedKeyPath)) !== expectedVerificationKeyHash) {
    fail("Context proof generator emitted a verification key different from the deployed candidate verifier.");
  }
  const proofBytes = readFileSync(path.join(fixtureDir, "valid-proof.bin"));
  const fixture = JSON.parse(readFileSync(path.join(fixtureDir, "valid-proof.json"), "utf8")) as { publicInputs: string[] };
  const results = JSON.parse(readFileSync(path.join(fixtureDir, "experiment-results.json"), "utf8"));
  if (proofBytes.length !== 384 || !Array.isArray(fixture.publicInputs) || fixture.publicInputs.length !== 5) {
    fail("Generated BLS fixture has an unexpected proof or public-input shape.");
  }
  const publicInputs = fixture.publicInputs.map(scalarHex);
  if (publicInputs[0] !== domainTag) fail("Generated proof public input does not match the gate-derived context tag.");
  return { fixtureDir, proofBytes, publicInputs, results };
}

async function main() {
  assertIndependentOrigin();
  const approvedVerifierManifests = [
    "testnet-groth16-bls381-poseidon2-verifier.json",
    "testnet-groth16-bls381-proof-gate-v1.json",
  ];
  const approvedGateManifests = [
    "testnet-confidential-proof-gate.json",
    "testnet-confidential-proof-gate-v1.json",
    "testnet-confidential-proof-gate-v2.json",
    "testnet-confidential-proof-gate-v2-key-v1.json",
  ];
  const approvedInventoryManifests = [
    "testnet-confidential-round.json",
    "testnet-confidential-round-v2.json",
  ];
  if (path.dirname(verifierManifestPath) !== path.join(root, "deployments")
      || !approvedVerifierManifests.includes(path.basename(verifierManifestPath))
      || path.dirname(deploymentManifestPath) !== path.join(root, "deployments")
      || !approvedGateManifests.includes(path.basename(deploymentManifestPath))
      || path.dirname(inventoryManifestPath) !== path.join(root, "deployments")
      || !approvedInventoryManifests.includes(path.basename(inventoryManifestPath))) {
    fail("Proof-gate, inventory and verifier manifests must use approved Clearing Confidential filenames inside deployments/.");
  }
  if (!existsSync(wasmPath)) fail(`Build the gate with Stellar CLI before deployment: ${wasmPath}`);
  const wasm = readFileSync(wasmPath);
  const wasmHash = hash(wasm);
  const reuse = process.argv.includes("--reuse");
  const existing = existsSync(deploymentManifestPath) ? JSON.parse(readFileSync(deploymentManifestPath, "utf8")) : null;
  if (existing && !reuse) fail("The proof-gate manifest already exists; pass --reuse to run another round on the recorded Testnet contract.");
  if (!existing && reuse) fail("No proof-gate deployment manifest exists to reuse.");

  const walletByRole = loadWallets();
  const deployer = walletByRole.get("deployer")!;
  const relayer = walletByRole.get("relayer")!;
  const participants = [walletByRole.get("participant-a")!, walletByRole.get("participant-b")!, walletByRole.get("participant-c")!];
  const positive = process.argv.includes("--positive");
  if (positive && (!process.env.CC_GROTH16_TOOLS || !process.env.CC_GROTH16_BLS381_REUSE_ZKEY)) {
    fail("A context-bound proof run requires CC_GROTH16_TOOLS and the matching external CC_GROTH16_BLS381_REUSE_ZKEY.");
  }
  const inventoryManifest = JSON.parse(readFileSync(inventoryManifestPath, "utf8"));
  const verifierManifest = JSON.parse(readFileSync(verifierManifestPath, "utf8"));
  const gateProtocolVersion = ["testnet-confidential-proof-gate-v2.json", "testnet-confidential-proof-gate-v2-key-v1.json"]
    .includes(path.basename(deploymentManifestPath)) ? 2 : 1;
  if (inventoryManifest.product !== "clearing-confidential" || inventoryManifest.network !== "stellar-testnet"
      || verifierManifest.product !== "clearing-confidential" || verifierManifest.network !== "stellar-testnet") {
    fail("Refusing to use a non-CCC or non-Testnet dependency manifest.");
  }
  if (gateProtocolVersion === 2 && existing?.gate_protocol_version !== undefined && existing.gate_protocol_version !== 2) {
    fail("The v2 deployment manifest contains another proof-gate protocol version.");
  }
  if (positive) {
    const keyFixtureDirectory = path.resolve(root, verifierManifest.proofFixtureDirectory);
    const experimentsRoot = path.join(root, "experiments", "groth16-bls381", "fixtures");
    const fixtureRelative = path.relative(experimentsRoot, keyFixtureDirectory);
    if (!fixtureRelative || fixtureRelative === ".." || fixtureRelative.startsWith(`..${path.sep}`) || path.isAbsolute(fixtureRelative)) {
      fail("The configured verifier key fixture must be inside the BLS experiment fixture tree.");
    }
    const configuredKeyPath = path.join(keyFixtureDirectory, "verification-key.json");
    if (!existsSync(configuredKeyPath) || hash(readFileSync(configuredKeyPath)) !== verifierManifest.verificationKeySha256) {
      fail("The configured verifier manifest does not match its local verification-key fixture.");
    }
  }
  const inventoryContractId = inventoryManifest.contract_id;
  const verifierContractId = verifierManifest.contractId;
  const inventoryHistory = inventoryManifest.round_history as Array<{ round_id: string }>;
  const inventoryRoundId = inventoryHistory.at(-1)?.round_id;
  if (!inventoryRoundId || !/^[0-9a-f]{64}$/.test(inventoryRoundId)) fail("A sealed CCC Testnet inventory round is required.");

  installProxyAwareFetch();
  const chain = new Chain(TESTNET);
  const netResponse = await fetch(TESTNET.rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getNetwork", params: {} }),
  });
  if (!netResponse.ok) fail(`Testnet getNetwork returned HTTP ${netResponse.status}.`);
  const network = (await netResponse.json() as { result?: { passphrase?: string; protocolVersion?: number } }).result;
  if (network?.passphrase !== TESTNET.passphrase || Number(network.protocolVersion) < 30) fail("RPC is not Stellar Testnet Protocol 30.");
  for (const pair of [deployer, relayer, ...participants]) await chain.server.getAccount(pair.publicKey());

  let contractId: string;
  let deployment: Record<string, unknown>;
  if (existing) {
    if (existing.product !== "clearing-confidential" || existing.network !== "stellar-testnet"
        || existing.wasm_sha256 !== wasmHash || existing.inventory_contract_id !== inventoryContractId
        || existing.verifier_contract_id !== verifierContractId) {
      fail("Existing proof-gate manifest does not match this product, network, WASM and configured dependencies.");
    }
    contractId = existing.contract_id;
    deployment = existing.deployment;
  } else {
    const uploaded = await chain.invokeOp(deployer, Operation.uploadContractWasm({ wasm: Buffer.from(wasm) }));
    const deployed = await chain.deploy(deployer, wasmHash, [addr(verifierContractId), addr(inventoryContractId)]);
    contractId = deployed.contractId;
    deployment = {
      upload_tx_hash: uploaded.txHash,
      upload_ledger: uploaded.ledger,
      deploy_tx_hash: deployed.txHash,
      deploy_ledger: deployed.ledger,
    };
    writeManifest({
      product: "clearing-confidential",
      network: "stellar-testnet",
      network_passphrase: TESTNET.passphrase,
      status: "deployed-experimental-proof-authorization-only",
      gate_protocol_version: gateProtocolVersion,
      contract_id: contractId,
      inventory_contract_id: inventoryContractId,
      verifier_contract_id: verifierContractId,
      wasm_sha256: wasmHash,
      wasm_bytes: wasm.length,
      deployer_public_key: deployer.publicKey(),
      deployment,
      rounds: [],
      source_commit: execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      deployed_at: new Date().toISOString(),
      purpose: "Candidate stateful proof authorization and failure-path validation. No financial output or asset settlement.",
    });
  }

  const configuredVerifier = await chain.read<string>(relayer.publicKey(), contractId, "verifier", []);
  const configuredInventory = await chain.read<string>(relayer.publicKey(), contractId, "inventory_contract", []);
  if (configuredVerifier !== verifierContractId || configuredInventory !== inventoryContractId) fail("On-chain verifier or inventory contract does not match the independent manifest.");

  const gate = new ConfidentialProofGateClient(chain, contractId);
  const gateRoundId = randomBytes(32).toString("hex");
  const opened = await gate.openRound(relayer, gateRoundId, inventoryRoundId, participants);
  const domainTag = Buffer.from(opened.returnValue as Uint8Array).toString("hex");
  if (!/^[0-9a-f]{64}$/.test(domainTag)) fail("Gate open_round returned a malformed BLS Fr domain tag.");
  let inventoryBindingEvidence: Record<string, unknown> = {};
  if (gateProtocolVersion === 2) {
    const [gateRound, sourceRound] = await Promise.all([
      gate.getRound<any>(relayer.publicKey(), gateRoundId),
      chain.read<any>(relayer.publicKey(), inventoryContractId, "get_round", [bytes32(inventoryRoundId)]),
    ]);
    const sameBytes = (left: unknown, right: unknown) => left instanceof Uint8Array && right instanceof Uint8Array
      && left.length === 32 && right.length === 32 && Buffer.from(left).equals(Buffer.from(right));
    if (!sameBytes(gateRound.inventory_root, sourceRound.inventory_root)
        || !sameBytes(gateRound.accepted_root, sourceRound.accepted_root)
        || !sameBytes(gateRound.policy_root, sourceRound.policy_root)
        || gateRound.declared_count !== sourceRound.declared_count
        || gateRound.accepted_count !== sourceRound.accepted_count
        || gateRound.expires_ledger !== sourceRound.expires_ledger) {
      fail("Proof-gate v2 did not persist the exact sealed inventory root, counts, policy root and expiry.");
    }
    inventoryBindingEvidence = {
      inventory_binding_verified: true,
      inventory_root_hex: Buffer.from(gateRound.inventory_root).toString("hex"),
      accepted_root_hex: Buffer.from(gateRound.accepted_root).toString("hex"),
      policy_root_hex: Buffer.from(gateRound.policy_root).toString("hex"),
      declared_count: gateRound.declared_count,
      accepted_count: gateRound.accepted_count,
      expires_ledger: gateRound.expires_ledger,
    };
  }

  // Persist the round ID as soon as the open transaction is confirmed. A
  // later RPC or verifier failure must leave enough public state to recover.
  const current = JSON.parse(readFileSync(deploymentManifestPath, "utf8"));
  const roundEvidence: Record<string, unknown> = {
    gate_round_id: gateRoundId,
    source_inventory_round_id: inventoryRoundId,
    opened_domain_tag_hex: domainTag,
    gate_open_tx_hash: opened.txHash,
    gate_open_ledger: opened.ledger,
    ...inventoryBindingEvidence,
    status: positive ? "open-awaiting-context-bound-proof-generation" : "open-awaiting-negative-proof-check-and-participant-cancellation",
    private_witness_used: false,
    asset_transfer_attempted: false,
  };
  current.rounds.push(roundEvidence);
  current.last_open_round_at = new Date().toISOString();
  writeManifest(current);

  let selectedProofFixturePath = proofFixturePath;
  let selectedInputFixturePath = inputFixturePath;
  let contextualProof: ReturnType<typeof generateContextProof> | null = null;
  if (positive) {
    contextualProof = generateContextProof(domainTag, gateRoundId, verifierManifest.verificationKeySha256);
    selectedProofFixturePath = path.join(contextualProof.fixtureDir, "valid-proof.bin");
    selectedInputFixturePath = path.join(contextualProof.fixtureDir, "valid-proof.json");
  }
  const fixtureProofBytes = readFileSync(selectedProofFixturePath);
  if (fixtureProofBytes.length !== 384) fail("The fixed BLS fixture proof does not have the expected 384-byte shape.");
  const fixture = JSON.parse(readFileSync(selectedInputFixturePath, "utf8")) as { publicInputs: string[] };
  if (!Array.isArray(fixture.publicInputs) || fixture.publicInputs.length !== 5) fail("The fixed BLS fixture has an unexpected public-input shape.");
  const publicInputs = positive
    ? fixture.publicInputs.map(scalarHex)
    : [domainTag, ...fixture.publicInputs.slice(1).map(scalarHex)];
  if (positive && publicInputs[0] !== domainTag) fail("Generated proof public input does not match the gate-derived context tag.");
  if (positive) {
    if (!contextualProof) fail("Context-specific proof generation did not run.");
    const verified = await gate.verifyRound(relayer, gateRoundId, {
      a: contextualProof.proofBytes.subarray(0, 96).toString("hex"),
      b: contextualProof.proofBytes.subarray(96, 288).toString("hex"),
      c: contextualProof.proofBytes.subarray(288, 384).toString("hex"),
    }, contextualProof.publicInputs, participants);
    const verifiedRound = await gate.getRound<any>(relayer.publicKey(), gateRoundId);
    if (!stateIs(verifiedRound.state, 1, "Verified") || verifiedRound.statement_hash == null || verifiedRound.nullifier == null) {
      fail("A successful gate call did not persist proof authorization state and nullifier.");
    }
    Object.assign(roundEvidence, {
      status: "context-bound-candidate-proof-verified",
      proof_fixture_dir: path.relative(root, contextualProof.fixtureDir),
      proof_sha256: hash(contextualProof.proofBytes),
      public_inputs_sha256: hash(Buffer.from(contextualProof.publicInputs.join(""), "hex")),
      proof_verified_tx_hash: verified.txHash,
      proof_verified_ledger: verified.ledger,
      statement_hash_hex: Buffer.from(verifiedRound.statement_hash).toString("hex"),
      nullifier_hex: Buffer.from(verifiedRound.nullifier).toString("hex"),
      final_state: verifiedRound.state,
      private_witness_used: true,
      private_witness_kind: "synthetic bounded weighted-subset witness; the local prover sees this synthetic witness and no inventory plaintext was supplied",
      constraint_count: contextualProof.results.constraints,
      proof_generation_ms: contextualProof.results.repeatedProofMeasurements.generation,
      offchain_verification_ms: contextualProof.results.repeatedProofMeasurements.verification,
      proving_key_sha256: contextualProof.results.provingKeyArtifact.sha256,
      asset_transfer_attempted: false,
      scope: "A genuine context-specific BLS12-381 Groth16 proof was generated under the same verification key deployed in the configured verifier and accepted by the stateful gate after three participant authorizations. The local prover sees the synthetic witness, no inventory plaintext was supplied, and the proof relation remains a fixed 3-participant/2-obligation candidate not linked to each accepted inventory record. No asset transfer or clearing settlement claim.",
    });
    const finalized = JSON.parse(readFileSync(deploymentManifestPath, "utf8"));
    const recorded = finalized.rounds.find((round: { gate_round_id: string }) => round.gate_round_id === gateRoundId);
    if (!recorded) fail("Open gate round is missing from its recovery manifest.");
    Object.assign(recorded, roundEvidence);
    finalized.last_verified_at = new Date().toISOString();
    writeManifest(finalized);
    const replayRoundId = randomBytes(32).toString("hex");
    const replayOpened = await gate.openRound(relayer, replayRoundId, inventoryRoundId, participants);
    const replayDomainTag = Buffer.from(replayOpened.returnValue as Uint8Array).toString("hex");
    const replayEvidence: Record<string, unknown> = {
      gate_round_id: replayRoundId,
      source_inventory_round_id: inventoryRoundId,
      opened_domain_tag_hex: replayDomainTag,
      gate_open_tx_hash: replayOpened.txHash,
      gate_open_ledger: replayOpened.ledger,
      status: "open-awaiting-valid-proof-replay-rejection",
      private_witness_used: false,
      asset_transfer_attempted: false,
    };
    const withReplayOpen = JSON.parse(readFileSync(deploymentManifestPath, "utf8"));
    withReplayOpen.rounds.push(replayEvidence);
    withReplayOpen.last_open_round_at = new Date().toISOString();
    writeManifest(withReplayOpen);
    const replayProof = generateContextProof(replayDomainTag, replayRoundId, verifierManifest.verificationKeySha256);
    const replayRejected: Record<string, unknown> = { rejected: false, stage: "Testnet RPC simulation", submitted: false };
    try {
      await gate.verifyRound(relayer, replayRoundId, {
        a: replayProof.proofBytes.subarray(0, 96).toString("hex"),
        b: replayProof.proofBytes.subarray(96, 288).toString("hex"),
        c: replayProof.proofBytes.subarray(288, 384).toString("hex"),
      }, replayProof.publicInputs, participants);
    } catch (error) {
      if (error instanceof ContractCallError && error.code === 9) {
        replayRejected.rejected = true;
        replayRejected.contract_error = error.code;
      } else {
        fail(`Same-root valid candidate proof replay returned an unexpected error: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (!replayRejected.rejected) fail("The gate accepted a second proof for an already consumed accepted-root/policy-root nullifier.");
    const replayBeforeCancel = await gate.getRound<any>(relayer.publicKey(), replayRoundId);
    if (!stateIs(replayBeforeCancel.state, 0, "Open") || replayBeforeCancel.statement_hash != null || replayBeforeCancel.nullifier != null) {
      fail("Rejected replay changed the second gate round or consumed another nullifier.");
    }
    const replayCancelled = await gate.cancelRound(relayer, replayRoundId, participants);
    const replayAfterCancel = await gate.getRound<any>(relayer.publicKey(), replayRoundId);
    if (!stateIs(replayAfterCancel.state, 2, "Cancelled")) fail("Replay-test gate round did not persist participant-authorized cancellation.");
    Object.assign(replayEvidence, {
      status: "valid-context-proof-replay-rejected-and-round-cancelled",
      proof_fixture_dir: path.relative(root, replayProof.fixtureDir),
      proof_sha256: hash(replayProof.proofBytes),
      public_inputs_sha256: hash(Buffer.from(replayProof.publicInputs.join(""), "hex")),
      valid_proof_replay_rejected: replayRejected,
      round_state_after_rejection: replayBeforeCancel.state,
      statement_hash_after_rejection: replayBeforeCancel.statement_hash ?? null,
      nullifier_after_rejection: replayBeforeCancel.nullifier ?? null,
      cancelled_tx_hash: replayCancelled.txHash,
      cancelled_ledger: replayCancelled.ledger,
      final_state: replayAfterCancel.state,
      private_witness_used: true,
      private_witness_kind: "synthetic bounded weighted-subset witness; local prover sees this synthetic witness and no inventory plaintext was supplied",
      constraint_count: replayProof.results.constraints,
      proof_generation_ms: replayProof.results.repeatedProofMeasurements.generation,
      offchain_verification_ms: replayProof.results.repeatedProofMeasurements.verification,
      proving_key_sha256: replayProof.results.provingKeyArtifact.sha256,
      asset_transfer_attempted: false,
      scope: "A separately generated, locally verified valid candidate proof for the same accepted-root/policy-root pair and a fresh gate context was rejected with Replay before transaction submission. The second gate round remained Open and was then cancelled by all participants. No settlement claim.",
    });
    const replayFinalized = JSON.parse(readFileSync(deploymentManifestPath, "utf8"));
    const replayRecorded = replayFinalized.rounds.find((round: { gate_round_id: string }) => round.gate_round_id === replayRoundId);
    if (!replayRecorded) fail("Replay-test gate round is missing from its recovery manifest.");
    Object.assign(replayRecorded, replayEvidence);
    replayFinalized.last_verified_at = new Date().toISOString();
    writeManifest(replayFinalized);
    process.stdout.write(`${JSON.stringify({ contract_id: contractId, wasm_sha256: wasmHash, inventory_round_id: inventoryRoundId, gate_round_id: gateRoundId, domain_tag: domainTag, proof_verified: true, state: verifiedRound.state, valid_proof_replay_rejected: true, replay_error: 9, replay_gate_round_id: replayRoundId, tx_hashes: [opened.txHash, verified.txHash, replayOpened.txHash, replayCancelled.txHash] }, null, 2)}\n`);
    return;
  }
  const negative: Record<string, unknown> = { rejected: false, stage: "Testnet RPC simulation", submitted: false };
  try {
    await gate.verifyRound(relayer, gateRoundId, {
      a: fixtureProofBytes.subarray(0, 96).toString("hex"),
      b: fixtureProofBytes.subarray(96, 288).toString("hex"),
      c: fixtureProofBytes.subarray(288, 384).toString("hex"),
    }, publicInputs, participants);
  } catch (error) {
    if (error instanceof ContractCallError && error.code === 10) {
      negative.rejected = true;
      negative.contract_error = error.code;
    } else {
      fail(`Invalid candidate proof returned an unexpected error: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!negative.rejected) fail("The candidate verifier unexpectedly accepted a proof with a context-altered public input.");

  const beforeCancel = await gate.getRound<any>(relayer.publicKey(), gateRoundId);
  if (!stateIs(beforeCancel.state, 0, "Open") || beforeCancel.statement_hash != null || beforeCancel.nullifier != null) {
    fail("Rejected proof changed the gate round or consumed its nullifier.");
  }
  const cancelled = await gate.cancelRound(relayer, gateRoundId, participants);
  const afterCancel = await gate.getRound<any>(relayer.publicKey(), gateRoundId);
  if (!stateIs(afterCancel.state, 2, "Cancelled")) fail("Participant-authorized cancellation did not persist.");

  Object.assign(roundEvidence, {
    altered_public_statement_rejected: negative,
    round_state_after_rejection: beforeCancel.state,
    statement_hash_after_rejection: beforeCancel.statement_hash ?? null,
    nullifier_after_rejection: beforeCancel.nullifier ?? null,
    cancelled_tx_hash: cancelled.txHash,
    cancelled_ledger: cancelled.ledger,
    final_state: afterCancel.state,
    private_witness_used: false,
    asset_transfer_attempted: false,
    status: "negative-proof-rejected-and-round-cancelled",
    scope: "Real CCC Testnet contract calls and all three participant authorizations. The existing fixed proof was used with a context-altered public input and was rejected; no valid proof for the gate-derived domain tag was generated. No clearing or settlement claim.",
  });
  const finalized = JSON.parse(readFileSync(deploymentManifestPath, "utf8"));
  const recorded = finalized.rounds.find((round: { gate_round_id: string }) => round.gate_round_id === gateRoundId);
  if (!recorded) fail("Open gate round is missing from its recovery manifest.");
  Object.assign(recorded, roundEvidence);
  finalized.last_verified_at = new Date().toISOString();
  writeManifest(finalized);
  process.stdout.write(`${JSON.stringify({ contract_id: contractId, wasm_sha256: wasmHash, inventory_round_id: inventoryRoundId, gate_round_id: gateRoundId, domain_tag: domainTag, rejected_proof_error: 10, canceled: stateIs(afterCancel.state, 2, "Cancelled"), tx_hashes: [opened.txHash, cancelled.txHash] }, null, 2)}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
