import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, realpathSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { Chain, ContractCallError, TESTNET, addr, bytes32, struct, u32, vec } from "../packages/stellar/src/client";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const walletManifestPath = path.join(root, "deployments/testnet-wallets.json");
const deploymentManifestPath = path.join(root, "deployments/testnet-confidential-round.json");
const wasmPath = path.join(root, "contracts/target/wasm32v1-none/release/clearing_confidential_round.wasm");

function fail(message: string): never { throw new Error(message); }
function hash(data: Uint8Array): string { return createHash("sha256").update(data).digest("hex"); }
function syntheticDigest(label: string): string {
  return hash(Buffer.concat([Buffer.from(`CC-TESTNET-SYNTHETIC-${label}-V1`), randomBytes(32)]));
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
  if (existsSync(deploymentManifestPath)) fail("The experimental round contract manifest already exists; refusing a second deployment.");
  if (!existsSync(wasmPath)) fail(`Testnet-compatible WASM is missing: ${wasmPath}`);
  const wasm = readFileSync(wasmPath);
  const wasmHash = hash(wasm);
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

  const uploaded = await chain.uploadWasm(deployer, wasm);
  if (uploaded !== wasmHash) fail("Uploaded round-contract WASM hash differs from the local SHA-256.");
  const deployed = await chain.deploy(deployer, wasmHash, [u32(16)]);
  const contractId = deployed.contractId;
  const roundId = syntheticDigest("ROUND");
  const latestLedger = await chain.latestLedger();
  const expiresLedger = latestLedger + 1_000;
  const participants = [a, b, c]
    .map((pair, index) => ({ pair, commitment: syntheticDigest(`POLICY-${index + 1}`) }))
    .sort((left, right) => left.pair.publicKey().localeCompare(right.pair.publicKey()));
  const participantSet = vec(participants.map(({ pair, commitment }) => struct({
    address: addr(pair.publicKey()),
    version: u32(1),
    commitment: bytes32(commitment),
  })));
  const tx: Record<string, unknown> = {
    deploy: { tx_hash: deployed.txHash, ledger: deployed.ledger },
    calls: {},
  };
  const calls = tx.calls as Record<string, unknown>;
  const opened = await chain.invoke(relayer, contractId, "open_round", [bytes32(roundId), participantSet, u32(expiresLedger)], participants.map(({ pair }) => pair));
  calls.open_round = { tx_hash: opened.txHash, ledger: opened.ledger };

  const obligations = [
    { id: syntheticDigest("OBLIGATION-A-B"), debtor: participants[0]!.pair, creditor: participants[1]!.pair },
    { id: syntheticDigest("OBLIGATION-B-C"), debtor: participants[1]!.pair, creditor: participants[2]!.pair },
  ];
  for (const [index, item] of obligations.entries()) {
    const commitment = syntheticDigest(`OPAQUE-COMMITMENT-${index + 1}`);
    const ciphertextHash = syntheticDigest(`DUMMY-CIPHERTEXT-DIGEST-${index + 1}`);
    const registered = await chain.invoke(relayer, contractId, "register_obligation", [
      bytes32(roundId), bytes32(item.id), addr(item.debtor.publicKey()), addr(item.creditor.publicKey()),
      bytes32(commitment), bytes32(ciphertextHash),
    ], [item.debtor]);
    const accepted = await chain.invoke(relayer, contractId, "accept_obligation", [bytes32(roundId), bytes32(item.id), u32(1)], [item.creditor]);
    calls[`obligation_${index + 1}`] = {
      register_tx_hash: registered.txHash,
      register_ledger: registered.ledger,
      accept_tx_hash: accepted.txHash,
      accept_ledger: accepted.ledger,
    };
  }

  const roots = await chain.read<Record<string, Uint8Array | number>>(relayer.publicKey(), contractId, "preview_roots", [bytes32(roundId)]);
  const inventoryRoot = Buffer.from(roots.inventory_root as Uint8Array).toString("hex");
  const acceptedRoot = Buffer.from(roots.accepted_root as Uint8Array).toString("hex");
  if (Number(roots.declared_count) !== obligations.length || Number(roots.accepted_count) !== obligations.length || Number(roots.unresolved_count) !== 0) {
    fail("The live round root preview did not match the two accepted synthetic records.");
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
  if (String(round.state) !== "Sealed") fail(`Live round did not seal as expected: ${String(round.state)}`);

  const result = {
    product: "clearing-confidential",
    network: "stellar-testnet",
    network_passphrase: TESTNET.passphrase,
    protocol_version_observed: Number(network.protocolVersion),
    status: "experimental-inventory-only",
    contract_id: contractId,
    wasm_sha256: wasmHash,
    wasm_bytes: wasm.length,
    deployer_public_key: deployer.publicKey(),
    relayer_public_key: relayer.publicKey(),
    participant_public_keys: participants.map(({ pair }) => pair.publicKey()),
    round_id: roundId,
    expires_ledger: expiresLedger,
    inventory_root: inventoryRoot,
    accepted_root: acceptedRoot,
    policy_root: Buffer.from(round.policy_root as Uint8Array).toString("hex"),
    declared_count: Number(roots.declared_count),
    accepted_count: Number(roots.accepted_count),
    wrong_root_rejected: true,
    wrong_root_rejection: invalidRootError,
    transactions: tx,
    source_note: "Synthetic digests only; no financial data, ciphertext, token transfer, clearing proof, or settlement was submitted.",
    wallet_manifest_product: wallets.product,
    source_commit: execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    deployed_at: new Date().toISOString(),
  };
  writeFileSync(deploymentManifestPath, `${JSON.stringify(result, null, 2)}\n`, { flag: "wx", mode: 0o644 });
  process.stdout.write(`${JSON.stringify({ contract_id: contractId, round_id: roundId, wasm_sha256: wasmHash, inventory_root: inventoryRoot, accepted_root: acceptedRoot, wrong_root_rejected: true, tx_hashes: [deployed.txHash, opened.txHash, ...Object.values(calls).flatMap((v) => Object.values(v as Record<string, unknown>).filter((x) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x as string)))].filter((value) => typeof value === "string") }, null, 2)}\n`);
}

main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exit(1); });
