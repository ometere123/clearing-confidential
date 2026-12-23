// Serves the exact committed proving files to the browser, after checking them against the deployment record.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const here = new URL("..", import.meta.url).pathname;
const d = JSON.parse(readFileSync(`${here}features/private-round/deployment.json`, "utf8"));
mkdirSync(`${here}public/private-round`, { recursive: true });
for (const [name, want] of [["private_round.wasm", d.witnessWasmSha256], ["proving_key.zkey", d.provingKeySha256]]) {
  const data = readFileSync(`${here}../../circuits/artifacts/${name}`);
  if (createHash("sha256").update(data).digest("hex") !== want) throw new Error(`${name} does not match features/private-round/deployment.json`);
  writeFileSync(`${here}public/private-round/${name}`, data);
}
console.log("private-round: proving files copied and checked");
