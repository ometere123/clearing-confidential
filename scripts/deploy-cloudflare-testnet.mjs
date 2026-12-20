import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const apiDir = resolve(root, "apps/api");
const config = JSON.parse(readFileSync(resolve(apiDir, "wrangler.jsonc"), "utf8"));
const dryRun = process.argv.includes("--dry-run");

function fail(message) {
  console.error(`Cloudflare deployment guard: ${message}`);
  process.exit(1);
}

if (config.name !== "clearing-confidential-api") fail("unexpected Worker name");
if (config.vars?.STELLAR_NETWORK !== "testnet") fail("only Stellar Testnet is allowed");
if (config.vars?.STELLAR_RPC_URL !== "https://soroban-testnet.stellar.org") fail("unexpected Stellar RPC URL");
if (config.vars?.DEMO_LIVE_ENABLED !== "false") fail("live demonstration mode must remain disabled until independent acceptance");
if (!Array.isArray(config.triggers?.crons) || config.triggers.crons.length !== 1 || config.triggers.crons[0] !== "*/5 * * * *") {
  fail("the independent CCC Worker must use its reviewed five-minute Cron trigger");
}
if (config.d1_databases?.length !== 1) fail("expected exactly one D1 binding");
const [db] = config.d1_databases;
if (db.binding !== "DB") fail("unexpected D1 binding name");
if (db.database_name !== "clearing-confidential" || db.database_id !== "e988dd2b-e849-4a14-890e-69112d8921df") {
  fail("D1 binding is not the independently provisioned Clearing Confidential database");
}
const forbiddenIds = [
  "22acb1a9-b65a-4b5d-a184-daede64f2db9",
  "650cc433-ba03-4e83-ab80-241e31edc7d6",
];
if (forbiddenIds.includes(db.database_id)) fail("a standard Clearing D1 database is forbidden");
if (config.vars?.CLEARING_CONTRACT_ID || config.vars?.SETTLEMENT_TOKEN_ID) {
  const idText = `${config.vars.CLEARING_CONTRACT_ID ?? ""} ${config.vars.SETTLEMENT_TOKEN_ID ?? ""}`;
  if (/CBYTDWS4P7RJR73UTXCF23FZ5HESZIQ7HG655Z3RWJZ2ODQABTQGBTSW|CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA|CAVLOS45PYAXMLD4ACFPEQEF47QL5XL3E5BO2JVZZGLUXSMH4SKMGMMA|CDKZBYEH5Z6MYPUEORZC6WQIPYODL5HPNQL2TVBMLL4EYKHZYWXGPRBN/.test(idText)) {
    fail("a standard Clearing contract or token is forbidden");
  }
  fail("settlement contract and asset must remain unset until CCC Testnet deployments are recorded");
}

const git = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
if (git.status !== 0) fail("could not determine the source commit");
const releaseSha = git.stdout.trim();
const prepare = spawnSync("pnpm", ["run", "prepare:solver"], { cwd: apiDir, stdio: "inherit" });
if (prepare.status !== 0) process.exit(prepare.status ?? 1);
const wasm = readFileSync(resolve(apiDir, "src/solver/clearing_optimizer.wasm"));
const wasmSha = createHash("sha256").update(wasm).digest("hex");

const isolation = spawnSync("node", [resolve(root, "scripts/check-infrastructure-isolation.mjs")], {
  cwd: root,
  stdio: "inherit",
});
if (isolation.status !== 0) process.exit(isolation.status ?? 1);

const deploy = spawnSync("pnpm", ["exec", "wrangler", "deploy", "--strict", ...(dryRun ? ["--dry-run"] : []), "--var", `RELEASE_SHA:${releaseSha}`, "--var", `SOLVER_WASM_SHA256:${wasmSha}`], {
  cwd: apiDir,
  stdio: "inherit",
  env: process.env,
});
if (deploy.status !== 0) process.exit(deploy.status ?? 1);
