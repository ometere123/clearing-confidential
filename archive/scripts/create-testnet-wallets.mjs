import { mkdir, open, chmod, lstat, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative, isAbsolute, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { Keypair, Networks } from '@stellar/stellar-sdk';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const ROLES = ['deployer', 'relayer', 'participant-a', 'participant-b', 'participant-c'];
const RPC_URL = 'https://soroban-testnet.stellar.org';
const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const MANIFEST_PATH = resolve(REPO_ROOT, 'deployments/testnet-wallets.json');
const STATUS_MARKER = '\n__CC_HTTP_STATUS__';

function abort(message) {
  console.error(message);
  process.exitCode = 1;
  throw new Error(message);
}

function assertSecretPath(path) {
  if (!isAbsolute(path)) abort('CLEARING_CONFIDENTIAL_SECRET_DIR must be an absolute path.');
  const rel = relative(REPO_ROOT, path);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    abort('Secret directory must be outside the clearing-confidential Git repository.');
  }
}

async function writePrivateSeed(path, seed) {
  const file = await open(path, 'wx', 0o600);
  try {
    await file.writeFile(`${seed}\n`, { encoding: 'utf8' });
    await file.sync();
  } finally {
    await file.close();
  }
  await chmod(path, 0o600);
}

async function ensureSecretDirectory(path) {
  const parent = await realpath(dirname(path));
  path = resolve(parent, basename(path));
  assertSecretPath(path);
  try {
    await mkdir(path, { recursive: false, mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Secret directory must be a real directory, not a symlink.');
  await chmod(path, 0o700);
  const privateInfo = await lstat(path);
  if ((privateInfo.mode & 0o077) !== 0) throw new Error('Secret directory permissions are broader than owner-only.');
  return path;
}

function curlRequest(url, { method = 'GET', body } = {}) {
  const args = ['--silent', '--show-error', '--max-time', '25', '--output', '-', '--write-out', `${STATUS_MARKER}%{http_code}`];
  if (method !== 'GET') args.push('--request', method);
  if (body !== undefined) args.push('--header', 'content-type: application/json', '--data-binary', body);
  args.push(url);
  const output = execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
  const marker = output.lastIndexOf(STATUS_MARKER);
  if (marker < 0) throw new Error('HTTP request returned no status code.');
  return { body: output.slice(0, marker), status: Number(output.slice(marker + STATUS_MARKER.length)) };
}

async function readTestnetProtocol() {
  const response = curlRequest(RPC_URL, {
    method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getNetwork', params: {} }),
  });
  if (response.status < 200 || response.status >= 300) throw new Error(`Testnet RPC getNetwork failed (HTTP ${response.status}).`);
  const data = JSON.parse(response.body);
  if (data.error || data.result?.passphrase !== Networks.TESTNET) throw new Error('RPC did not identify the expected Stellar Testnet passphrase.');
  if (!Number.isInteger(data.result.protocolVersion)) throw new Error('Testnet RPC returned no protocol version.');
  return { passphrase: data.result.passphrase, protocolVersion: data.result.protocolVersion, friendbotUrl: data.result.friendbotUrl };
}

async function main() {
  if (process.argv[2] !== '--create') {
    console.log('No action taken. Run with --create after setting CLEARING_CONFIDENTIAL_SECRET_DIR to a new private directory outside this repository.');
    return;
  }
  let secretDir = process.env.CLEARING_CONFIDENTIAL_SECRET_DIR;
  if (!secretDir) abort('Set CLEARING_CONFIDENTIAL_SECRET_DIR to an absolute, private path outside the repository.');
  assertSecretPath(secretDir);
  try {
    await lstat(MANIFEST_PATH);
    abort('Public Testnet wallet manifest already exists; refusing to generate or fund another set.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const net = await readTestnetProtocol();
  if (!net.friendbotUrl?.startsWith('https://friendbot.stellar.org/')) throw new Error('Unexpected Friendbot URL; refusing to fund accounts.');

  secretDir = await ensureSecretDirectory(secretDir);

  const addresses = new Set();
  const wallets = [];
  for (const role of ROLES) {
    const seedPath = resolve(secretDir, `${role}.seed`);
    let pair;
    try {
      const info = await lstat(seedPath);
      if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) throw new Error('Existing seed file must be a regular file with owner-only permissions.');
      pair = Keypair.fromSecret((await readFile(seedPath, 'utf8')).trim());
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      pair = Keypair.random();
      await writePrivateSeed(seedPath, pair.secret());
    }
    const publicKey = pair.publicKey();
    if (addresses.has(publicKey)) throw new Error('Random key collision; stopping.');
    addresses.add(publicKey);
    let account;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const accountResponse = curlRequest(`${HORIZON_URL}/accounts/${encodeURIComponent(publicKey)}`);
      if (accountResponse.status === 200) { account = JSON.parse(accountResponse.body); break; }
    }
    let faucetHash = null;
    if (!account) {
      const faucetUrl = new URL(net.friendbotUrl);
      faucetUrl.searchParams.set('addr', publicKey);
      const funded = curlRequest(faucetUrl.toString());
      if (funded.status < 200 || funded.status >= 300) throw new Error(`Official Friendbot rejected ${role} (HTTP ${funded.status}); seed remains in the restricted directory.`);
      const faucetResult = JSON.parse(funded.body);
      faucetHash = faucetResult.hash ?? null;
      for (let attempt = 0; attempt < 8; attempt += 1) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 1000));
        const accountResponse = curlRequest(`${HORIZON_URL}/accounts/${encodeURIComponent(publicKey)}`);
        if (accountResponse.status === 200) { account = JSON.parse(accountResponse.body); break; }
      }
    }
    if (account?.account_id !== publicKey || !Array.isArray(account.balances) || account.balances.length === 0) {
      throw new Error(`Could not confirm funded ${role} account through public Testnet Horizon; seed remains in the restricted directory.`);
    }
    const nativeBalance = account.balances.find((balance) => balance.asset_type === 'native')?.balance ?? null;
    wallets.push({ role, publicKey, faucetTransactionHash: faucetHash, nativeBalance });
    console.log(`Funded ${role}: ${publicKey}`);
  }

  const manifest = {
    product: 'clearing-confidential',
    network: 'stellar-testnet',
    networkPassphrase: net.passphrase,
    protocolVersionObserved: net.protocolVersion,
    observedAt: new Date().toISOString(),
    walletSecretDirectory: secretDir,
    wallets,
    note: 'Disposable Testnet accounts funded through official Stellar Friendbot. Seeds are stored outside this repository with owner-only permissions; never commit or publish them.',
  };
  await mkdir(resolve(REPO_ROOT, 'deployments'), { recursive: true });
  await writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx', mode: 0o644 });
  console.log(`Public wallet manifest: ${relative(REPO_ROOT, MANIFEST_PATH)}`);
}

main().catch((error) => {
  if (process.exitCode !== 1) console.error(error.message);
  process.exitCode = 1;
});
