// Installs packed @clearing-confidential archives into an empty consumer and runs the synthetic CLI sample.
import { readdirSync, mkdtempSync, writeFileSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [archiveDir, version] = [resolve(process.argv[2]), process.argv[3]];
const names = ["schema", "verifier", "optimizer", "soroban", "sdk", "cli", "baselines"];
const archives = Object.fromEntries(names.map((name) => {
  const file = readdirSync(archiveDir).find((entry) => entry === `clearing-confidential-${name}-${version}.tgz`);
  if (!file) throw new Error(`missing archive for ${name} ${version}`);
  return [name, `file:${join(archiveDir, file)}`];
}));
const consumer = mkdtempSync(join(tmpdir(), "clearing-confidential-smoke-"));
writeFileSync(join(consumer, "package.json"), JSON.stringify({
  name: "clearing-confidential-consumer-smoke",
  private: true,
  type: "module",
  dependencies: { "@clearing-confidential/cli": archives.cli },
  overrides: Object.fromEntries(names.map((name) => [`@clearing-confidential/${name}`, archives[name]])),
}, null, 2));
const run = (command, args) => execFileSync(command, args, { cwd: consumer, stdio: "inherit" });
run("npm", ["install", "--no-audit", "--no-fund"]);
copyFileSync(resolve("examples/flagship-snapshot.json"), join(consumer, "snapshot.json"));
const output = execFileSync("node", ["node_modules/@clearing-confidential/cli/dist/main.js", "solve", "snapshot.json"], { cwd: consumer, encoding: "utf8" });
const result = JSON.parse(output);
if (!result.verdict?.verified || result.result?.status !== "OPTIMAL" || result.result?.D !== "2100000000") {
  throw new Error(`packed CLI sample did not verify: ${output}`);
}
console.log("packed consumer smoke passed: synthetic certificate verified");
