import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, realpathSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair, Operation } from "@stellar/stellar-sdk";
import {
  confidentialPolicyCommitmentContext,
  solveAndVerifyAcceptedInventory,
  type ConfidentialObligationValue,
  type ConfidentialPolicyValue,
} from "../packages/clearing-math/src/confidential";
import {
  type AuthenticatedRecipientEnvelope,
  createObligationCommitment,
  createRecipientKeyPair,
  hashCanonicalJson,
  openAuthenticatedForRecipient,
  openCommittedObligationForRecipient,
  sealAuthenticatedForRecipient,
  sealCommittedObligationForRecipient,
  signObligationAcceptance,
  signRecipientOpeningAttestation,
  signRecipientKeyBinding,
  verifyBilateralAcceptance,
  verifyObligationCommitment,
  verifyRecipientKeyBinding,
} from "@clearing-confidential/privacy-core";
import { Chain, ContractCallError, TESTNET, addr, bytes32, struct, u32, vec } from "../packages/stellar/src/client";
import {
  ConfidentialRoundClient,
  computeConfidentialOpeningAttestationRoot,
  type ConfidentialOpeningAttestation,
  type ConfidentialSealedInventory,
} from "../packages/stellar/src/confidential-round";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const walletManifestPath = path.join(root, "deployments/testnet-wallets.json");
const useV2 = process.argv.includes("--v2");
const useV3 = process.argv.includes("--v3");
const proofFixture = process.argv.includes("--proof-fixture");
const verifyOpeningRootOnly = process.argv.includes("--verify-opening-root");
if (useV2 && useV3) fail("Choose exactly one confidential-round contract version.");
if (proofFixture && !useV3) fail("The bounded proof fixture requires --v3.");
if (proofFixture && verifyOpeningRootOnly) fail("The bounded proof fixture creates a round and cannot be combined with read-only verification.");
if (verifyOpeningRootOnly && !useV3) fail("Read-only opening-root verification requires --v3.");
const useConfidential = useV2 || useV3;
const deploymentManifestPath = path.join(root, useV2
  ? "deployments/testnet-confidential-round-v2.json"
  : useV3
    ? "deployments/testnet-confidential-round-v3.json"
    : "deployments/testnet-confidential-round.json");
const wasmPath = path.join(root, "contracts/target/wasm32v1-none/release/clearing_confidential_round.wasm");

function fail(message: string): never { throw new Error(message); }
function hash(data: Uint8Array): string { return createHash("sha256").update(data).digest("hex"); }
function syntheticDigest(label: string): string {
  return hash(Buffer.concat([Buffer.from(`CC-TESTNET-SYNTHETIC-${label}-V1`), randomBytes(32)]));
}
async function expectContractError(run: () => Promise<unknown>, expectedCode: number, label: string) {
  try {
    await run();
  } catch (error) {
    if (error instanceof ContractCallError && error.code === expectedCode) {
      return { rejected: true, stage: "Testnet RPC simulation", contract_error: expectedCode, submitted: false };
    }
    fail(`${label} returned an unexpected error: ${error instanceof Error ? error.message : String(error)}`);
  }
  fail(`${label} was not rejected with contract error ${expectedCode}.`);
}
function rawSecret(pair: Keypair): string { return Buffer.from(pair.rawSecretKey()).toString("base64url"); }
function rawPublic(pair: Keypair): string { return Buffer.from(pair.rawPublicKey()).toString("base64url"); }

async function confirmedTransactionFee(txHash: string): Promise<string> {
  const response = await fetch(`https://horizon-testnet.stellar.org/transactions/${txHash}`, { headers: { accept: "application/json" } });
  if (!response.ok) fail(`Horizon could not confirm submitted Testnet transaction ${txHash}: HTTP ${response.status}`);
  const record = await response.json() as { hash?: string; successful?: boolean; fee_charged?: string };
  if (record.hash !== txHash || record.successful !== true || !record.fee_charged || !/^[0-9]+$/.test(record.fee_charged)) {
    fail(`Horizon returned incomplete fee evidence for transaction ${txHash}.`);
  }
  return record.fee_charged;
}

async function recordConfirmedTransactionFees(calls: Record<string, unknown>): Promise<string> {
  const targets: Array<{ call: Record<string, unknown>; hash: string; feeField: string }> = [];
  const feeKeys: Array<[string, string]> = [
    ["tx_hash", "fee_charged_stroops"],
    ["register_tx_hash", "register_fee_charged_stroops"],
    ["accept_tx_hash", "accept_fee_charged_stroops"],
  ];
  for (const value of Object.values(calls)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const call = value as Record<string, unknown>;
    for (const [hashField, feeField] of feeKeys) {
      const txHash = call[hashField];
      if (typeof txHash === "string" && /^[0-9a-f]{64}$/.test(txHash)) targets.push({ call, hash: txHash, feeField });
    }
  }
  const fees = await Promise.all(targets.map(({ hash: txHash }) => confirmedTransactionFee(txHash)));
  let total = 0n;
  targets.forEach(({ call, feeField }, index) => {
    call[feeField] = fees[index]!;
    total += BigInt(fees[index]!);
  });
  return total.toString();
}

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
  const directory = realpathSync(manifest.walletSecretDirectory);
  if (path.relative(root, directory) === "" || !path.relative(root, directory).startsWith("..")) {
    fail("Refusing to read wallet material stored inside the repository.");
  }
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
  return { manifest, byRole };
}

async function main() {
  assertIndependentOrigin();
  const reuse = process.argv.includes("--reuse");
  const executionSourceCommit = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const executionSourceDirty = execFileSync("git", ["-C", root, "status", "--porcelain"], { encoding: "utf8" }).trim() !== "";
  const existing = existsSync(deploymentManifestPath) ? JSON.parse(readFileSync(deploymentManifestPath, "utf8")) : null;
  const interfaceVersion = useV3 ? 3 : useV2 ? 2 : 1;
  if (existing && !reuse && !verifyOpeningRootOnly) fail(`The experimental round v${interfaceVersion} manifest already exists; use --reuse to append a round to that recorded contract.`);
  if (!existing && reuse) fail(`No independent round v${interfaceVersion} contract manifest is available to reuse.`);
  if (verifyOpeningRootOnly && !existing) fail("Read-only opening-root verification requires an existing independent V3 deployment manifest.");
  if (!existsSync(wasmPath)) fail(`Testnet-compatible WASM is missing: ${wasmPath}`);
  const wasm = readFileSync(wasmPath);
  const wasmHash = hash(wasm);
  if (verifyOpeningRootOnly) {
    if (existing.product !== "clearing-confidential" || existing.network !== "stellar-testnet"
      || existing.network_passphrase !== TESTNET.passphrase || Number(existing.contract_interface_version) !== 3
      || existing.wasm_sha256 !== wasmHash || typeof existing.contract_id !== "string"
      || typeof existing.relayer_public_key !== "string") {
      fail("The V3 deployment manifest, local WASM and Stellar Testnet identity do not match.");
    }
    installProxyAwareFetch();
    const chain = new Chain(TESTNET);
    const netResponse = await fetch(TESTNET.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getNetwork", params: {} }),
    });
    if (!netResponse.ok) fail(`Testnet getNetwork returned HTTP ${netResponse.status}.`);
    const network = (await netResponse.json() as { result?: { passphrase?: string; protocolVersion?: number } }).result;
    if (network?.passphrase !== TESTNET.passphrase || Number(network.protocolVersion) < 22) fail("RPC is not Stellar Testnet or lacks required Soroban host support.");
    const requestedRound = process.argv.find((argument) => argument.startsWith("--round="))?.slice("--round=".length);
    const latestRound = existing.round_history.at(-1)?.round_id;
    const roundId = requestedRound ?? latestRound;
    if (typeof roundId !== "string" || !/^[0-9a-f]{64}$/.test(roundId)) fail("A valid V3 round id is required in the manifest or --round=<64 lowercase hex>.");
    const client = new ConfidentialRoundClient(chain, existing.contract_id);
    const inventory = await client.getSealedInventory(existing.relayer_public_key, roundId);
    const onChainRoot = await client.getOpeningAttestationRoot(existing.relayer_public_key, roundId);
    const attestations: ConfidentialOpeningAttestation[] = [];
    for (const record of inventory.records) {
      if (String(record.state) !== "Accepted" && Number(record.state) !== 1) continue;
      attestations.push(await client.getOpeningAttestation(
        existing.relayer_public_key,
        roundId,
        Buffer.from(record.id).toString("hex"),
      ));
    }
    const computedRoot = computeConfidentialOpeningAttestationRoot({
      contractId: existing.contract_id,
      networkPassphrase: TESTNET.passphrase,
      inventory,
      attestations,
    });
    if (computedRoot !== Buffer.from(onChainRoot.attestation_root).toString("hex")
      || Buffer.from(onChainRoot.round_id).toString("hex") !== roundId
      || Buffer.from(onChainRoot.policy_root).toString("hex") !== Buffer.from(inventory.round.policy_root).toString("hex")
      || Buffer.from(onChainRoot.inventory_root).toString("hex") !== Buffer.from(inventory.round.inventory_root!).toString("hex")
      || Buffer.from(onChainRoot.accepted_root).toString("hex") !== Buffer.from(inventory.round.accepted_root!).toString("hex")
      || Number(onChainRoot.declared_count) !== inventory.round.declared_count
      || Number(onChainRoot.accepted_count) !== inventory.round.accepted_count) {
      fail("The independent SDK opening-root verification did not match the live Testnet state.");
    }
    process.stdout.write(`${JSON.stringify({
      contract_id: existing.contract_id,
      round_id: roundId,
      declared_count: inventory.round.declared_count,
      accepted_count: inventory.round.accepted_count,
      policy_root: Buffer.from(inventory.round.policy_root).toString("hex"),
      inventory_root: Buffer.from(inventory.round.inventory_root!).toString("hex"),
      accepted_root: Buffer.from(inventory.round.accepted_root!).toString("hex"),
      attestation_root: computedRoot,
      independently_recomputed_from_testnet_state: true,
      read_only: true,
      wallet_secrets_loaded: false,
      proof_of_opening_or_settlement: false,
    }, null, 2)}\n`);
    return;
  }
  const { manifest: wallets, byRole } = loadWallets();
  const deployer = byRole.get("deployer")!;
  const relayer = byRole.get("relayer")!;
  const a = byRole.get("participant-a")!;
  const b = byRole.get("participant-b")!;
  const c = byRole.get("participant-c")!;
  installProxyAwareFetch();
  const chain = new Chain(TESTNET);

  const netResponse = await fetch(TESTNET.rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getNetwork", params: {} }),
  });
  if (!netResponse.ok) fail(`Testnet getNetwork returned HTTP ${netResponse.status}.`);
  const network = (await netResponse.json() as { result?: { passphrase?: string; protocolVersion?: number } }).result;
  if (network?.passphrase !== TESTNET.passphrase || Number(network.protocolVersion) < 22) fail("RPC is not Stellar Testnet or lacks required Soroban host support.");
  for (const pair of [deployer, relayer, a, b, c]) await chain.server.getAccount(pair.publicKey());

  if (existing && (existing.product !== "clearing-confidential" || existing.network !== "stellar-testnet" || existing.wasm_sha256 !== wasmHash
      || Number(existing.contract_interface_version ?? 1) !== interfaceVersion)) {
    fail("Existing contract manifest does not match this product, network and local round-contract WASM.");
  }
  let contractId: string;
  let deployment: Record<string, unknown>;
  let deployedAt: string | null = existing?.deployed_at ?? null;
  if (existing) {
    contractId = existing.contract_id;
    deployment = existing.deployment;
  } else {
    const uploaded = await chain.invokeOp(deployer, Operation.uploadContractWasm({ wasm: Buffer.from(wasm) }));
    const deployed = await chain.deploy(deployer, wasmHash, [u32(16)]);
    contractId = deployed.contractId;
    const uploadFee = await confirmedTransactionFee(uploaded.txHash);
    const deployFee = await confirmedTransactionFee(deployed.txHash);
    deployment = {
      upload_tx_hash: uploaded.txHash,
      upload_ledger: uploaded.ledger,
      upload_fee_charged_stroops: uploadFee,
      deploy_tx_hash: deployed.txHash,
      deploy_ledger: deployed.ledger,
      deploy_fee_charged_stroops: deployFee,
      confirmed_fee_total_stroops: (BigInt(uploadFee) + BigInt(deployFee)).toString(),
    };
    deployedAt = new Date().toISOString();
    writeFileSync(deploymentManifestPath, `${JSON.stringify({
      product: "clearing-confidential",
      network: "stellar-testnet",
      network_passphrase: TESTNET.passphrase,
      status: "deployed-awaiting-round-evidence",
      contract_id: contractId,
      contract_interface_version: interfaceVersion,
      wasm_sha256: wasmHash,
      wasm_bytes: wasm.length,
      deployer_public_key: deployer.publicKey(),
      deployment,
      round_history: [],
      source_commit: execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      deployed_at: deployedAt,
    }, null, 2)}\n`, { flag: "wx", mode: 0o644 });
  }
  const roundId = syntheticDigest("ROUND");
  const latestLedger = await chain.latestLedger();
  const expiresLedger = latestLedger + 1_000;
  const policyBinding = {
    networkPassphrase: TESTNET.passphrase,
    contractId,
    assetId: "native:XLM:stellar-testnet",
    roundEpoch: "1",
    ledger: latestLedger,
    objectiveVersion: 1,
  };
  const participantPairs = [a, b, c]
    .map((pair) => ({ pair }))
    .sort((left, right) => Buffer.compare(left.pair.rawPublicKey(), right.pair.rawPublicKey()));
  const policyProfiles = [
    ...(proofFixture
      ? [
          { balance: "16", reserve: "1", max_debit: "13", min_receipt: "0", policy_version: 1 },
          { balance: "15", reserve: "1", max_debit: "12", min_receipt: "1", policy_version: 1 },
          { balance: "14", reserve: "0", max_debit: "13", min_receipt: "0", policy_version: 1 },
        ]
      : [
          { balance: "1000000000", reserve: "0", max_debit: "125000000", min_receipt: "0", policy_version: 1 },
          { balance: "1000000000", reserve: "0", max_debit: "73000000", min_receipt: "52000000", policy_version: 1 },
          { balance: "1000000000", reserve: "0", max_debit: "0", min_receipt: "73000000", policy_version: 1 },
        ]),
  ];
  const policyOpenings = participantPairs.map(({ pair }, index) => {
    const value: ConfidentialPolicyValue = { address: pair.publicKey(), ...policyProfiles[index]! };
    const commitment = createObligationCommitment(
      value,
      confidentialPolicyCommitmentContext(policyBinding, roundId, value.address, Number(value.policy_version)),
    );
    return { value, commitment };
  });
  const participants = participantPairs.map(({ pair }, index) => ({
    pair,
    commitment: useConfidential ? policyOpenings[index]!.commitment.digest : syntheticDigest(`POLICY-${index + 1}`),
  }));
  const participantSet = vec(participants.map(({ pair, commitment }) => struct({
    address: addr(pair.publicKey()),
    version: u32(1),
    commitment: bytes32(commitment),
  })));
  const calls: Record<string, unknown> = {};
  const opened = await chain.invoke(relayer, contractId, "open_round", [bytes32(roundId), participantSet, u32(expiresLedger)], participants.map(({ pair }) => pair));
  calls.open_round = { tx_hash: opened.txHash, ledger: opened.ledger };

  const obligations = proofFixture
    ? [
        { id: hash(Buffer.from("CC private synthetic proof edge v1/7/0")), debtor: participants[0]!.pair, creditor: participants[1]!.pair, amountStroops: "4", priorityWeight: 2, partialAllowed: true },
        { id: hash(Buffer.from("CC private synthetic proof edge v1/7/1")), debtor: participants[1]!.pair, creditor: participants[2]!.pair, amountStroops: "3", priorityWeight: 1, partialAllowed: false },
        { id: hash(Buffer.from("CC private synthetic proof edge v1/7/2")), debtor: participants[2]!.pair, creditor: participants[0]!.pair, amountStroops: "2", priorityWeight: 3, partialAllowed: true },
        { id: hash(Buffer.from("CC private synthetic proof edge v1/7/3")), debtor: participants[0]!.pair, creditor: participants[1]!.pair, amountStroops: "1", priorityWeight: 2, partialAllowed: false },
      ]
    : [
        { id: syntheticDigest("OBLIGATION-A-B"), debtor: participants[0]!.pair, creditor: participants[1]!.pair, amountStroops: "125000000", priorityWeight: 2, partialAllowed: false },
        { id: syntheticDigest("OBLIGATION-B-C"), debtor: participants[1]!.pair, creditor: participants[2]!.pair, amountStroops: "73000000", priorityWeight: 1, partialAllowed: true },
      ];
  const roundBindingBase = {
    networkPassphrase: TESTNET.passphrase,
    contractId,
    assetId: "native:XLM:stellar-testnet",
    roundId,
    roundEpoch: "1",
    obligationVersion: 1,
    policyVersion: 1,
    validUntilLedger: expiresLedger,
  };
  const obligationEvidence: Array<Record<string, unknown>> = [];
  const obligationOpenings: Array<{
    commitment: ReturnType<typeof createObligationCommitment>;
    value: ConfidentialObligationValue;
    ciphertextHash: string;
    ciphertextEnvelope: AuthenticatedRecipientEnvelope;
    recipientEncryptionPublicKey: string;
    recipientKeyBinding: ReturnType<typeof signRecipientKeyBinding>;
    recipientOpeningAttestation: ReturnType<typeof signRecipientOpeningAttestation>;
  }> = [];
  for (const [index, item] of obligations.entries()) {
    const context = `${TESTNET.passphrase}/${contractId}/${roundId}/${roundBindingBase.roundEpoch}`;
    const confidentialValue: ConfidentialObligationValue = {
      schema_version: 1,
      obligation_id: item.id,
      debtor: item.debtor.publicKey(),
      creditor: item.creditor.publicKey(),
      asset_id: roundBindingBase.assetId,
      amount: item.amountStroops,
      obligation_version: 1,
      inventory_record_version: 2,
      weight: item.priorityWeight,
      partial_allowed: item.partialAllowed,
    };
    const legacyValue = {
      schema_version: 1,
      obligation_id: item.id,
      debtor: item.debtor.publicKey(),
      creditor: item.creditor.publicKey(),
      asset: roundBindingBase.assetId,
      amount_stroops: item.amountStroops,
      priority_weight: item.priorityWeight,
      due_ledger: expiresLedger - 100,
      synthetic: true,
    };
    const value = useConfidential ? confidentialValue : legacyValue;
    const recipient = createRecipientKeyPair();
    const debtorRaw = rawPublic(item.debtor);
    const creditorRaw = rawPublic(item.creditor);
    const recipientKeyBinding = signRecipientKeyBinding({
      binding: roundBindingBase,
      participantKey: creditorRaw,
      encryptionPublicKey: recipient.publicKeyPem,
      privateSeed: rawSecret(item.creditor),
    });
    if (!verifyRecipientKeyBinding({ signedBinding: recipientKeyBinding, encryptionPublicKey: recipient.publicKeyPem, currentLedger: await chain.latestLedger() })) {
      fail(`Creditor recipient-key binding failed for obligation ${index + 1}.`);
    }
    const sealed = useConfidential ? sealCommittedObligationForRecipient({
      value, recipientPublicKey: recipient.publicKeyPem, context, senderPrivateSeed: rawSecret(item.debtor),
    }) : null;
    const envelope = sealed?.envelope ?? sealAuthenticatedForRecipient({
      value, recipientPublicKey: recipient.publicKeyPem, context, senderPrivateSeed: rawSecret(item.debtor),
    });
    const ciphertextHash = hashCanonicalJson(envelope);
    const legacyCommitment = sealed ? null : createObligationCommitment(value, context);
    const opening = sealed ? openCommittedObligationForRecipient({
      envelope, recipientPrivateKey: recipient.privateKeyPem, expectedSenderPublicKey: debtorRaw,
      expectedContext: context, expectedCommitmentDigest: sealed.commitment.digest, expectedCiphertextHash: sealed.ciphertextHash,
    }) : null;
    const commitment = opening?.commitment ?? legacyCommitment!;
    if (useConfidential) obligationOpenings.push({
      value: confidentialValue,
      commitment,
      ciphertextHash,
      ciphertextEnvelope: envelope,
      recipientEncryptionPublicKey: recipient.publicKeyPem,
      recipientKeyBinding,
      recipientOpeningAttestation: signRecipientOpeningAttestation({
        binding: roundBindingBase,
        participantKey: creditorRaw,
        encryptionPublicKey: recipient.publicKeyPem,
        privateSeed: rawSecret(item.creditor),
        envelope,
        expectedSenderPublicKey: debtorRaw,
        obligationId: item.id,
        inventoryRecordVersion: 2,
        commitmentDigest: commitment.digest,
        ciphertextHash,
        recipientPrivateKey: recipient.privateKeyPem,
        expectedDebtorAddress: item.debtor.publicKey(),
        expectedCreditorAddress: item.creditor.publicKey(),
      }),
    });
    const openedValue = opening?.value ?? openAuthenticatedForRecipient(envelope, recipient.privateKeyPem, debtorRaw, context);
    if (hashCanonicalJson(openedValue) !== hashCanonicalJson(value) || !verifyObligationCommitment(commitment, openedValue, context)) {
      fail(`Recipient opening or commitment check failed for obligation ${index + 1}.`);
    }
    const debtorAcceptance = signObligationAcceptance({
      commitment,
      binding: roundBindingBase,
      participantKey: debtorRaw,
      counterpartyKey: creditorRaw,
      role: "debtor",
      privateSeed: rawSecret(item.debtor),
    });
    const creditorAcceptance = signObligationAcceptance({
      commitment,
      binding: roundBindingBase,
      participantKey: creditorRaw,
      counterpartyKey: debtorRaw,
      role: "creditor",
      privateSeed: rawSecret(item.creditor),
    });
    if (!verifyBilateralAcceptance({ debtor: debtorAcceptance, creditor: creditorAcceptance, currentLedger: await chain.latestLedger() })) {
      fail(`Bilateral acceptance signature check failed for obligation ${index + 1}.`);
    }
    const registered = await chain.invoke(relayer, contractId, "register_obligation", [
      bytes32(roundId), bytes32(item.id), addr(item.debtor.publicKey()), addr(item.creditor.publicKey()),
      bytes32(commitment.digest), bytes32(ciphertextHash),
    ], [item.debtor]);
    if (sealed) {
      const proposed = await chain.read<Record<string, unknown>>(relayer.publicKey(), contractId, "get_obligation", [bytes32(roundId), bytes32(item.id)]);
      if (Number(proposed.state) !== 0 || Number(proposed.version) !== 1
        || proposed.debtor !== item.debtor.publicKey() || proposed.creditor !== item.creditor.publicKey()) {
        fail(`Registered obligation parties or state did not match for obligation ${index + 1}.`);
      }
      const checked = openCommittedObligationForRecipient({
        envelope, recipientPrivateKey: recipient.privateKeyPem, expectedSenderPublicKey: debtorRaw, expectedContext: context,
        expectedCommitmentDigest: Buffer.from(proposed.commitment as Uint8Array).toString("hex"),
        expectedCiphertextHash: Buffer.from(proposed.ciphertext_hash as Uint8Array).toString("hex"),
      });
      if (hashCanonicalJson(checked.value) !== hashCanonicalJson(value)) fail(`Registered obligation opening differs for obligation ${index + 1}.`);
    }
    const accepted = await chain.invoke(relayer, contractId, "accept_obligation", [bytes32(roundId), bytes32(item.id), u32(1)], [item.creditor]);
    const duplicateRegistration = await expectContractError(() => chain.invoke(relayer, contractId, "register_obligation", [
      bytes32(roundId), bytes32(item.id), addr(item.debtor.publicKey()), addr(item.creditor.publicKey()),
      bytes32(commitment.digest), bytes32(ciphertextHash),
    ], [item.debtor]), 10, `Duplicate registration for obligation ${index + 1}`);
    const staleAcceptance = await expectContractError(() => chain.invoke(relayer, contractId, "accept_obligation", [
      bytes32(roundId), bytes32(item.id), u32(1),
    ], [item.creditor]), 12, `Stale acceptance for obligation ${index + 1}`);
    const onchainObligation = await chain.read<Record<string, unknown>>(relayer.publicKey(), contractId, "get_obligation", [bytes32(roundId), bytes32(item.id)]);
    if (Number(onchainObligation.state) !== 1 || Number(onchainObligation.version) !== 2
      || Buffer.from(onchainObligation.commitment as Uint8Array).toString("hex") !== commitment.digest
      || Buffer.from(onchainObligation.ciphertext_hash as Uint8Array).toString("hex") !== ciphertextHash) {
      fail(`On-chain accepted obligation did not match the verified envelope commitment for obligation ${index + 1}.`);
    }
    calls[`obligation_${index + 1}`] = {
      register_tx_hash: registered.txHash,
      register_ledger: registered.ledger,
      accept_tx_hash: accepted.txHash,
      accept_ledger: accepted.ledger,
    };
    obligationEvidence.push({
      id: item.id,
      debtor: item.debtor.publicKey(),
      creditor: item.creditor.publicKey(),
      state: "Accepted",
      version: 2,
      commitment_sha256: commitment.digest,
      ciphertext_sha256: ciphertextHash,
      encryption_algorithm: envelope.envelope.algorithm,
      recipient_key_fingerprint: recipientKeyBinding.statement.encryptionKeyFingerprint,
      recipient_key_binding_verified: true,
      debtor_and_creditor_acceptances_verified: true,
      recipient_opened_and_commitment_verified: true,
      duplicate_registration_rejected: duplicateRegistration,
      stale_acceptance_rejected: staleAcceptance,
      plaintext_persisted: false,
      envelope_persisted: false,
    });
  }

  if (proofFixture) {
    const witnessDirectory = path.resolve(root, "..", ".cc-proof-work", "testnet-proof-witnesses");
    mkdirSync(witnessDirectory, { recursive: true, mode: 0o700 });
    const witnessDirectoryStat = lstatSync(witnessDirectory);
    const relativeWitnessDirectory = path.relative(root, realpathSync(witnessDirectory));
    if (!witnessDirectoryStat.isDirectory() || witnessDirectoryStat.isSymbolicLink() || (witnessDirectoryStat.mode & 0o077) !== 0
      || relativeWitnessDirectory === "" || !relativeWitnessDirectory.startsWith("..")) {
      fail("Private proof witness handoff must use an owner-only directory outside the repository.");
    }
    const witnessPath = path.join(witnessDirectory, `${roundId}.json`);
    const witnessHandoff = {
      format: "clearing-confidential/private-proof-salts/1",
      round_id: roundId,
      policy_salts: policyOpenings.map(({ commitment }) => commitment.salt),
      obligation_salts: obligationOpenings.map(({ commitment }) => commitment.salt),
    };
    writeFileSync(witnessPath, `${JSON.stringify(witnessHandoff)}\n`, { flag: "wx", mode: 0o600 });
  }

  const roots = await chain.read<Record<string, Uint8Array | number>>(relayer.publicKey(), contractId, "preview_roots", [bytes32(roundId)]);
  const inventoryRoot = Buffer.from(roots.inventory_root as Uint8Array).toString("hex");
  const acceptedRoot = Buffer.from(roots.accepted_root as Uint8Array).toString("hex");
  if (Number(roots.declared_count) !== obligations.length || Number(roots.accepted_count) !== obligations.length || Number(roots.unresolved_count) !== 0) {
    fail("The live round root preview did not match the declared accepted synthetic record set.");
  }

  let invalidRootRejected = false;
  let invalidRootError = "";
  try {
    await chain.invoke(relayer, contractId, "seal_round", [bytes32(roundId), bytes32(syntheticDigest("WRONG-ROOT")), bytes32(acceptedRoot)], participants.map(({ pair }) => pair));
  } catch (error) {
    invalidRootRejected = error instanceof ContractCallError && error.code === 16;
    invalidRootError = error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240);
  }
  if (!invalidRootRejected) fail(`Wrong inventory root was not rejected with RootMismatch: ${invalidRootError || "no error"}`);

  const sealed = await chain.invoke(relayer, contractId, "seal_round", [bytes32(roundId), bytes32(inventoryRoot), bytes32(acceptedRoot)], participants.map(({ pair }) => pair));
  calls.seal_round = { tx_hash: sealed.txHash, ledger: sealed.ledger };
  const round = await chain.read<Record<string, unknown>>(relayer.publicKey(), contractId, "get_round", [bytes32(roundId)]);
  if (String(round.state) !== "Sealed" && Number(round.state) !== 1) fail(`Live round did not seal as expected: ${String(round.state)}`);

  let inventoryPageEvidence: Record<string, unknown> | null = null;
  let canonicalClearingEvidence: Record<string, unknown> | null = null;
  let sealedInventory: ConfidentialSealedInventory | null = null;
  if (useConfidential) {
    const v2Client = new ConfidentialRoundClient(chain, contractId);
    const complete = await v2Client.getSealedInventory(relayer.publicKey(), roundId);
    sealedInventory = complete;
    const acceptedFromPages = complete.records.filter((record) => String(record.state) === "Accepted" || Number(record.state) === 1).length;
    if (complete.records.length !== obligations.length || acceptedFromPages !== obligations.length
      || Number(complete.preview.declared_count) !== obligations.length || Number(complete.preview.accepted_count) !== obligations.length) {
      fail("The bounded V3 inventory pages did not cover the exact accepted synthetic round.");
    }
    const canonical = solveAndVerifyAcceptedInventory({
      binding: { ...policyBinding, ledger: await chain.latestLedger() },
      inventory: complete,
      openings: { policies: policyOpenings, obligations: obligationOpenings },
    });
    const totalDischarged = canonical.result.discharge.reduce((sum: bigint, item: { amount: string }) => sum + BigInt(item.amount), 0n);
    const expectedDischarge = obligations.reduce((sum, item) => sum + BigInt(item.amountStroops), 0n);
    if (canonical.result.status !== "OPTIMAL" || !canonical.verification.verified || totalDischarged !== expectedDischarge) {
      fail("The accepted sealed inventory did not yield the expected independently verified canonical optimum.");
    }
    canonicalClearingEvidence = {
      engine: "inherited Clearing optimizer and independent certificate verifier",
      privacy_mode: canonical.privacy_mode,
      operator_has_all_openings: true,
      accepted_obligation_openings_verified: true,
      participant_policy_openings_verified: true,
      proof_generated: false,
      soroban_proof_verifier_invoked: false,
      settlement_submitted: false,
      certificate_status: canonical.verification.status,
      certificate_verified: canonical.verification.verified,
      snapshot_hash: canonical.result.snapshot_hash,
      weighted_discharge: canonical.result.W,
      cash_moved_stroops: canonical.result.cash_moved,
      total_discharged_stroops: totalDischarged.toString(),
      discharge_count: canonical.result.discharge.length,
      plaintext_persisted: false,
      opening_material_persisted: false,
      run_location: "single local Testnet harness process; this is not an operator-private configuration",
    };
    inventoryPageEvidence = {
      method: "get_inventory_page",
      page_size_limit: 32,
      returned_record_count: complete.records.length,
      accepted_record_count: acceptedFromPages,
      duplicate_ids: false,
      all_declared_records_read: true,
      sealed_counts_checked: true,
      local_policy_root_recomputed: true,
      local_inventory_roots_recomputed: true,
      preview_roots_match_sealed_roots: true,
      accepted_openings_reconstructed_canonical_clearing: true,
      preview_source: `same v${interfaceVersion} inventory contract; local recomputation independently matched sealed roots, then trusted local openings were checked and passed to the inherited optimizer/verifier`,
    };
  }

  let openingAttestationEvidence: Record<string, unknown> | null = null;
  if (useV3) {
    const v3Client = new ConfidentialRoundClient(chain, contractId);
    const beforeAttestations = await expectContractError(
      () => v3Client.sealOpeningAttestations(relayer, roundId, participants.map(({ pair }) => pair)),
      17,
      "Opening-attestation root sealed before all creditors attested",
    );
    const attestationTransactions: Array<Record<string, unknown>> = [];
    const attestationReadbacks: ConfidentialOpeningAttestation[] = [];
    for (const item of obligations) {
      const submitted = await v3Client.submitCreditorOpeningAttestation(
        relayer,
        roundId,
        item.id,
        item.creditor,
      );
      calls[`opening_attestation_${attestationTransactions.length + 1}`] = {
        tx_hash: submitted.txHash,
        ledger: submitted.ledger,
      };
      const onChain = await v3Client.getOpeningAttestation(relayer.publicKey(), roundId, item.id);
      const expected = obligationOpenings.find(({ value }) => value.obligation_id === item.id);
      if (!expected
        || Buffer.from(onChain.round_id).toString("hex") !== roundId
        || Buffer.from(onChain.id).toString("hex") !== item.id
        || onChain.creditor !== item.creditor.publicKey()
        || Number(onChain.record_version) !== 2
        || Buffer.from(onChain.commitment).toString("hex") !== expected.commitment.digest
        || Buffer.from(onChain.ciphertext_hash).toString("hex") !== expected.ciphertextHash) {
        fail("The on-chain creditor attestation did not match the accepted record context.");
      }
      attestationReadbacks.push(onChain);
      attestationTransactions.push({
        obligation_id: item.id,
        creditor_public_key: item.creditor.publicKey(),
        accepted_record_version: 2,
        commitment_sha256: expected.commitment.digest,
        ciphertext_sha256: expected.ciphertextHash,
        tx_hash: submitted.txHash,
        ledger: submitted.ledger,
        metadata_readback_verified: true,
      });
    }
    const firstOpening = obligationOpenings.find(({ value }) => value.obligation_id === obligations[0]!.id);
    if (!firstOpening) fail("The first accepted opening is missing from the local confidential witness.");
    const staleVersionRejected = await expectContractError(() => chain.invoke(
      relayer,
      contractId,
      "attest_accepted_opening",
      [
        bytes32(roundId),
        bytes32(obligations[0]!.id),
        u32(1),
        bytes32(firstOpening.commitment.digest),
        bytes32(firstOpening.ciphertextHash),
      ],
      [obligations[0]!.creditor],
    ), 18, "Stale accepted-record version opening attestation");
    const rootTx = await v3Client.sealOpeningAttestations(relayer, roundId, participants.map(({ pair }) => pair));
    calls.seal_opening_attestations = { tx_hash: rootTx.txHash, ledger: rootTx.ledger };
    const duplicateRootRejected = await expectContractError(
      () => v3Client.sealOpeningAttestations(relayer, roundId, participants.map(({ pair }) => pair)),
      19,
      "Duplicate opening-attestation root",
    );
    const attestationRoot = await v3Client.getOpeningAttestationRoot(relayer.publicKey(), roundId);
    if (Buffer.from(attestationRoot.round_id).toString("hex") !== roundId
      || Buffer.from(attestationRoot.policy_root).toString("hex") !== Buffer.from(round.policy_root as Uint8Array).toString("hex")
      || Buffer.from(attestationRoot.inventory_root).toString("hex") !== inventoryRoot
      || Buffer.from(attestationRoot.accepted_root).toString("hex") !== acceptedRoot
      || Number(attestationRoot.expires_ledger) !== expiresLedger
      || Number(attestationRoot.declared_count) !== obligations.length
      || Number(attestationRoot.accepted_count) !== obligations.length) {
      fail("The creditor-authorized opening-root readback did not match the sealed round.");
    }
    if (!sealedInventory) fail("The sealed inventory snapshot is unavailable for independent root verification.");
    const recomputedAttestationRoot = computeConfidentialOpeningAttestationRoot({
      contractId,
      networkPassphrase: TESTNET.passphrase,
      inventory: sealedInventory,
      attestations: attestationReadbacks,
    });
    if (recomputedAttestationRoot !== Buffer.from(attestationRoot.attestation_root).toString("hex")) {
      fail("The independent SDK opening-attestation root computation differs from Testnet readback.");
    }
    openingAttestationEvidence = {
      status: "testnet-creditor-assertions-and-aggregate-root-verified",
      assertions: attestationTransactions,
      root_tx_hash: rootTx.txHash,
      root_ledger: rootTx.ledger,
      attestation_root: Buffer.from(attestationRoot.attestation_root).toString("hex"),
      independent_root_recomputed: true,
      binds_sealed_policy_inventory_and_accepted_roots: true,
      binds_record_versions_commitments_and_ciphertext_hashes: true,
      every_accepted_record_attested: attestationTransactions.length === obligations.length,
      all_participants_authorized_root: true,
      missing_assertion_rejected_before_submission: beforeAttestations,
      stale_record_version_rejected_before_submission: staleVersionRejected,
      duplicate_root_rejected_before_submission: duplicateRootRejected,
      proves_decryption_or_commitment_opening: false,
      proof_bound_settlement_enabled: false,
      settlement_submitted: false,
    };
  }

  const confirmedFeeTotal = await recordConfirmedTransactionFees(calls);

  const roundEvidence = {
    round_id: roundId,
    expires_ledger: expiresLedger,
    participant_public_keys: participants.map(({ pair }) => pair.publicKey()),
    ...(proofFixture ? {
      proof_relation_context: {
        format: "clearing-confidential/inventory-proof-context/1",
        network_passphrase: TESTNET.passphrase,
        contract_id: contractId,
        asset_id: "native:XLM:stellar-testnet",
        round_epoch: "1",
        round_id: roundId,
        expires_ledger: expiresLedger,
        participant_public_keys: participants.map(({ pair }) => pair.publicKey()),
        obligation_ids: obligations.map((item) => item.id),
        ciphertext_hashes: obligationEvidence.map((item) => item.ciphertext_sha256),
      },
    } : {}),
    inventory_root: inventoryRoot,
    accepted_root: acceptedRoot,
    harness_source_commit: executionSourceCommit,
    harness_source_dirty: executionSourceDirty,
    policy_root: Buffer.from(round.policy_root as Uint8Array).toString("hex"),
    declared_count: Number(roots.declared_count),
    accepted_count: Number(roots.accepted_count),
    evidence_kind: useConfidential ? "encrypted-synthetic-obligations-with-ephemeral-openings" : "encrypted-synthetic-obligations",
    obligations: obligationEvidence,
    inventory_page_read: inventoryPageEvidence,
    canonical_clearing: canonicalClearingEvidence,
    opening_attestation: openingAttestationEvidence,
    wrong_root_rejected: true,
    wrong_root_rejection: { stage: "simulation", contract_error: 16, submitted: false },
    transactions: calls,
    fee_source: "successful Stellar Testnet Horizon transaction records",
    confirmed_fee_total_stroops: confirmedFeeTotal,
    sealed_state: round.state,
  };
  const result = {
    ...(existing ?? {}),
    product: "clearing-confidential",
    network: "stellar-testnet",
    network_passphrase: TESTNET.passphrase,
    protocol_version_observed: Number(network.protocolVersion),
    status: useV3
      ? "experimental-inventory-with-creditor-assertion-root-and-trusted-canonical-clearing"
      : useV2 ? "experimental-inventory-with-trusted-canonical-clearing" : "experimental-inventory-only",
    contract_id: contractId,
    contract_interface_version: interfaceVersion,
    wasm_sha256: wasmHash,
    wasm_bytes: wasm.length,
    deployer_public_key: deployer.publicKey(),
    relayer_public_key: relayer.publicKey(),
    deployment,
    round_history: [...(existing?.round_history ?? []), roundEvidence],
    source_note: "This deployment history includes synthetic inventory rounds. The harness may reconstruct policy and obligation openings in local process memory and run the inherited Clearing optimizer plus independent verifier. All inputs are synthetic; the harness process sees all openings, which are not persisted. Version 3 additionally records creditor-authenticated assertions against exact accepted metadata and seals an aggregate root. Those assertions do not prove decryption or commitment opening. No clearing proof, token transfer or settlement is submitted.",
    wallet_manifest_product: wallets.product,
    source_commit: existing?.source_commit ?? execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    latest_harness_source_commit: executionSourceCommit,
    latest_harness_source_dirty: executionSourceDirty,
    deployed_at: deployedAt,
    updated_at: new Date().toISOString(),
  };
  writeFileSync(deploymentManifestPath, `${JSON.stringify(result, null, 2)}\n`, { flag: "w", mode: 0o644 });
  process.stdout.write(`${JSON.stringify({ contract_id: contractId, round_id: roundId, wasm_sha256: wasmHash, inventory_root: inventoryRoot, accepted_root: acceptedRoot, canonical_clearing: canonicalClearingEvidence, wrong_root_rejected: true, tx_hashes: Object.values(calls).flatMap((v) => Object.values(v as Record<string, unknown>).filter((x) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x as string))) }, null, 2)}\n`);
}

main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exit(1); });
